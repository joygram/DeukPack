import * as fs from 'fs';
import * as path from 'path';
import { createHash } from 'crypto';
import { sync } from 'cross-spawn';
import { loadSchema } from '../idl-codegen/Generator';
import { projectCsharpRecord } from '../idl-codegen/backend/csharp/CsharpProjector';
import { migrationSql, targets, type Target } from '../idl-codegen/database/Migration';
import { planSqlite } from '../idl-codegen/database/SqlitePlan';
import { checkSqlite } from './checkSqlite';

const hash = (text: string) => createHash('sha256').update(text).digest('hex');
function snapshot(target: Target, schema: ReturnType<typeof loadSchema>) {
  const fields = planSqlite(schema).map(t => [t.record.qualifiedName, t.columns.map(c => [c.field.id, c.field.type])]);
  return hash(migrationSql(target, schema) + JSON.stringify(fields));
}

function readHistory(dir: string, tool: string, target: Target) {
  const folder = tool === 'liquibase' ? path.join(dir, 'changes') : dir;
  const entries = [];
  for (const file of fs.existsSync(folder) ? fs.readdirSync(folder) : []) {
    const match = /^V?(\d+)_.*\.(sql|cs)$/i.exec(file);
    if (!match) continue;
    const body = fs.readFileSync(path.join(folder, file), 'utf8');
    const meta = /^(?:--|\/\/) dpsql (\w+) (\w+) ([a-f0-9]{64})\r?$/m.exec(body);
    if (meta && (meta[1] !== target || meta[2] !== tool)) throw Error('Wrong target or migrator for ' + file);
    entries.push({ file, version: match[1]!, snapshot: meta?.[3] });
  }
  entries.sort((a, b) => BigInt(a.version) < BigInt(b.version) ? -1 : BigInt(a.version) > BigInt(b.version) ? 1 : 0);
  for (let i = 1; i < entries.length; i++) {
    if (BigInt(entries[i - 1]!.version) === BigInt(entries[i]!.version)) throw Error('Duplicate migration version: ' + entries[i]!.file);
  }
  return { folder, last: entries[entries.length - 1] };
}
const tools = ['flyway', 'liquibase', 'dbmate', 'wrangler', 'native'];
const root = `<databaseChangeLog xmlns="http://www.liquibase.org/xml/ns/dbchangelog"
 xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance"
 xsi:schemaLocation="http://www.liquibase.org/xml/ns/dbchangelog http://www.liquibase.org/xml/ns/dbchangelog/dbchangelog-latest.xsd">
  <includeAll path="changes/" relativeToChangelogFile="true"/>
</databaseChangeLog>
`;

function write(file: string, body: string) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, body, { flag: 'wx' });
  process.stdout.write(file + '\n');
}

// The generated game calls each shipped step in order. Take the write lock before reading history.
function nativeStep(namespace: string, version: string, sql: string, from: string, to: string) {
  const digest = hash(from + '\n' + sql + '\n' + to);
  return `namespace ${namespace}
{
    public static class Migration${version}
    {
        public static void Apply(DpSqlite db) => db.Transaction(() =>
        {
            db.Execute("CREATE TABLE IF NOT EXISTS __dpsql_history (version INTEGER PRIMARY KEY, checksum TEXT NOT NULL, snapshot TEXT NOT NULL)");
            using (var seen = db.Prepare("SELECT checksum FROM __dpsql_history WHERE version = ${version}"))
            {
                if (seen.Step())
                {
                    if (seen.Text(0) != "${digest}") throw new System.InvalidOperationException("DpSql checksum mismatch ${version}");
                    return;
                }
            }
            using (var last = db.Prepare("SELECT version, snapshot FROM __dpsql_history ORDER BY version DESC LIMIT 1"))
            {
                if (last.Step() ? last.Int64(0) >= ${BigInt(version)}L || last.Text(1) != "${from}" : ${from ? 'true' : 'false'})
                    throw new System.InvalidOperationException("DpSql unexpected previous schema ${version}");
            }
            db.Execute(@"${sql.replace(/"/g, '""')}");
            using (var check = db.Prepare("PRAGMA foreign_key_check"))
                if (check.Step()) throw new System.InvalidOperationException("DpSql foreign key violation");
            db.Execute("INSERT INTO __dpsql_history VALUES (${version}, '${digest}', '${to}')");
        });
    }
}
`;
}

function execute(tool: string, action: string, dir: string, target: Target, database?: string) {
  if (!['status', 'validate', 'apply'].includes(action)) throw Error('Expected status, validate or apply');
  const url = { flyway: process.env['FLYWAY_URL'], liquibase: process.env['LIQUIBASE_COMMAND_URL'],
    dbmate: process.env['DATABASE_URL'] }[tool];
  const protocol = url?.match(/^(?:jdbc:)?([a-z0-9]+):/i)?.[1]?.toLowerCase();
  const schemes = { sqlite: ['sqlite','sqlite3'], postgres: ['postgres','postgresql'], mysql: ['mysql'], mssql: ['sqlserver'] };
  if (protocol && !schemes[target].includes(protocol)) throw Error('Database URL does not match --target ' + target);
  const apply = action === 'apply', validate = action === 'validate';
  let args: string[];
  switch (tool) {
    case 'flyway':
      args = ['-locations=filesystem:' + dir, '-validateMigrationNaming=true', '-placeholderReplacement=false',
        apply ? 'migrate' : validate ? 'validate' : 'info'];
      break;
    case 'liquibase':
      args = ['--search-path=' + dir, '--changelog-file=changelog.xml', apply ? 'update' : action];
      break;
    case 'dbmate':
      if (validate) throw Error('dbmate has no checksum validation. Use status for strict history checks.');
      args = ['--migrations-dir', dir, '--no-dump-schema', apply ? 'migrate' : 'status', '--strict'];
      break;
    case 'wrangler':
      if (!database || !/^[\w-]+$/.test(database)) throw Error('Expected --database <D1 binding>');
      if (validate) throw Error('Wrangler has no checksum validation. Use status for pending files.');
      if (path.resolve(dir) !== path.resolve('migrations')) throw Error('Run from the Worker project with --out migrations');
      args = ['d1', 'migrations', apply ? 'apply' : 'list', database, '--local'];
      break;
    default: throw Error('Call Migration<version>.Apply(db) in the generated C# project');
  }
  const result = sync(tool, args, { stdio: 'inherit' });
  if (result.error) throw result.error;
  if (result.status !== 0) throw Error(tool + ' failed: ' + (result.status ?? result.signal));
}

export function migrationCommand(argv: string[]) {
  const ddl = argv.shift() === 'ddl';
  const action = ddl ? 'ddl' : argv.shift() ?? '';
  const name = action === 'add' ? argv.shift() : undefined;
  const input = ddl || action === 'add' || action === 'check' ? argv.shift() : undefined;
  const flags = new Map<string, string>();
  const allowed = action === 'check' ? ['--target', '--database'] : ['--target', '--out', ...(ddl ? [] : ['--migrator']),
    ...(action === 'add' ? ['--version'] : []), ...(input ? ['--from'] : ['--database'])];
  while (argv.length) {
    const k = argv.shift()!, v = argv.shift();
    if (!allowed.includes(k) || flags.has(k) || !v || v.startsWith('--')) throw Error('Invalid migration option ' + k);
    flags.set(k, v);
  }
  const target = flags.get('--target') as Target;
  if (action === 'check') {
    const file = flags.get('--database');
    if (!input || target !== 'sqlite' || !file) throw Error('Expected check <schema.deuk> --target sqlite --database <existing.db>');
    return checkSqlite(input, file);
  }
  const dir = flags.get('--out'), tool = flags.get('--migrator') ?? '';
  if (!targets.includes(target) || !dir) throw Error('Expected --target sqlite|postgres|mysql|mssql and --out');
  if (!ddl && (!tools.includes(tool) || (['native', 'wrangler'].includes(tool) && target !== 'sqlite') ||
      (tool === 'dbmate' && target === 'mssql'))) throw Error('Unsupported migrator/target: ' + tool + '/' + target);
  const history = ddl ? undefined : readHistory(dir, tool, target);
  if (!input) {
    if (!history?.last) throw Error('No migration files found in ' + dir);
    return execute(tool, action, dir, target, flags.get('--database'));
  }
  const schema = loadSchema(input), from = flags.get('--from');
  const previous = from ? loadSchema(from) : undefined;
  const sql = migrationSql(target, schema, previous);
  if (!sql) throw Error('No schema changes');
  if (ddl) return write(dir, sql);
  const version = flags.get('--version') ?? '';
  if (!name || !/^[A-Za-z][A-Za-z0-9_]*$/.test(name) || !/^\d{1,18}$/.test(version) || BigInt(version) === 0n)
    throw Error('Expected add <name> <schema.deuk> --version <positive integer>');
  const { folder, last } = history!;
  const before = previous ? snapshot(target, previous) : '';
  const after = snapshot(target, schema);
  const meta = 'dpsql ' + target + ' ' + tool + ' ' + after + '\n';
  if (last) {
    if (BigInt(last.version) >= BigInt(version)) throw Error('Version must follow ' + last.file);
    if (['liquibase', 'wrangler', 'dbmate'].includes(tool) && version.length !== last.version.length)
      throw Error('Keep version width for lexical ordering');
    if (!previous) throw Error('Existing migrations require --from <previous.deuk>');
    if (last.snapshot && last.snapshot !== before) throw Error('--from does not match ' + last.file);
  }
  const stem = version + '_' + name;
  if (tool === 'native') {
    const ns = projectCsharpRecord(schema.records[0]!).namespaceName;
    return write(path.join(dir, stem + '.cs'), '// ' + meta + nativeStep(ns, version, sql, before, after));
  }
  if (/\$\{/.test(sql) && ['flyway', 'liquibase'].includes(tool)) throw Error('SQL contains a migrator placeholder');
  if (tool === 'liquibase') {
    const file = path.join(dir, 'changelog.xml');
    if (!fs.existsSync(file)) write(file, root);
    else if (fs.readFileSync(file, 'utf8').replace(/\r\n/g, '\n') !== root) throw Error('Use a dedicated Liquibase output directory');
    return write(path.join(folder, stem + '.sql'), '--liquibase formatted sql\n--changeset dpsql:' + version + '\n-- ' + meta + sql);
  }
  if (tool === 'dbmate') return write(path.join(dir, stem + '.sql'),
    '-- migrate:up' + (target === 'mysql' ? ' transaction:false' : '') + '\n-- ' + meta + sql +
    '\n-- migrate:down\n' + rollbackGuard(target));
  write(path.join(dir, (tool === 'flyway' ? 'V' + version + '__' + name : stem) + '.sql'), '-- ' + meta + sql);
}

// dbmate requires a down section. An empty one would remove the history row without reverting the schema.
function rollbackGuard(target: Target) {
  const message = 'DpSql requires a reviewed rollback script';
  if (target === 'mysql') return "SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = '" + message + "';\n";
  if (target === 'postgres') return "DO $$ BEGIN RAISE EXCEPTION '" + message + "'; END $$;\n";
  return "CREATE TEMP TABLE dpsql_stop (id INT CONSTRAINT \"" + message + "\" CHECK (id = 0));\n" +
    "INSERT INTO dpsql_stop VALUES (1);\n";
}
