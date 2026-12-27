'use strict';
const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');
const { DatabaseSync } = require('node:sqlite');
const { spawnSync } = require('node:child_process');
const { hostProject, runtimeTargetFramework } = require('./compile-gate/dotnet');
const root = path.resolve(__dirname, '..');
const cli = path.join(root, 'dist/cli/main.js');
fs.mkdirSync(path.join(root, 'test-output'), { recursive: true });
const cwd = fs.mkdtempSync(path.join(root, 'test-output/ddl-'));
console.log(cwd);
const put = (file, body) => fs.writeFileSync(path.join(cwd, file), body);
const read = file => fs.readFileSync(path.join(cwd, file), 'utf8');
function run(cmd, args, error) {
  const p = spawnSync(cmd, args, { cwd, encoding: 'utf8' });
  if (error) {
    assert.notEqual(p.status, 0);
    assert.match(p.stderr, error);
  } else assert.equal(p.status, 0, p.error?.message || p.stdout + p.stderr);
}
const sql = (args, error) => run(process.execPath, [cli, 'sql', ...args.split(' ')], error);
// Composite PK and unique pair from rpg2d zone_gathering_targets.
const v1 = `namespace game
entity Target [table:zone_gathering_targets] {
  1> [key] [unique:by_name] required int64 zone_id
  2> [key] required int32 ord
  3> [unique:by_name] required string name
}`;
const v2 = v1.replace('string name', 'string label\n  4> [index] optional int32 weight\n  5> int32 price = 7');
put('a.deuk', v1);
put('b.deuk', v2);
for (const db of ['sqlite', 'postgres', 'mysql', 'mssql']) {
  sql('ddl a.deuk --target ' + db + ' --out ' + db + '1.sql');
  sql('ddl b.deuk --target ' + db + ' --from a.deuk --out ' + db + '2.sql');
  assert.match(read(db + '2.sql'), /RENAME COLUMN|sp_rename/);
}
for (const [tool, file] of Object.entries({
  flyway: 'V0002__Upgrade.sql', liquibase: 'changes/0002_Upgrade.sql', dbmate: '0002_Upgrade.sql',
  wrangler: '0002_Upgrade.sql', native: '0002_Upgrade.cs'
})) {
  const flags = ' --target sqlite --migrator ' + tool + ' --out ' + (tool === 'wrangler' ? 'migrations' : tool);
  sql('migration add Init a.deuk --version 0001' + flags);
  const add = 'migration add Upgrade b.deuk --version 0002 --from a.deuk' + flags;
  sql(add);
  sql(add, /Version must follow/);
  assert.match(read((tool === 'wrangler' ? 'migrations' : tool) + '/' + file), /RENAME COLUMN/);
}
sql('migration add Init a.deuk --version 1 --target mssql --migrator dbmate --out unsupported', /Unsupported/);
for (const [bad, error] of [
  [v2.replace('optional int32 weight', 'required int32 weight'), /missing backfill/],
  [v1.replace('string name', 'int32 name'), /changed type/],
  [v1.replace('3>', '6>'), /removed column/],
]) {
  put('bad.deuk', bad);
  sql('ddl bad.deuk --target sqlite --from a.deuk --out rejected.sql', error);
  assert(!fs.existsSync(path.join(cwd, 'rejected.sql')));
}
const insert = "INSERT INTO zone_gathering_targets VALUES (42,1,'ore')";
const db = new DatabaseSync(path.join(cwd, 'example.db'));
db.exec(read('sqlite1.sql'));
db.exec(insert);
db.exec(read('sqlite2.sql'));
assert.deepEqual([...Object.values(db.prepare('SELECT label, price FROM zone_gathering_targets').get())], ['ore', 7]);
assert.throws(() => db.exec("INSERT INTO zone_gathering_targets(zone_id,ord,label) VALUES (42,2,'ore')"), /UNIQUE/);
db.close();
sql('migration check b.deuk --target sqlite --database example.db');
sql('migration check a.deuk --target sqlite --database example.db', /schema mismatch/);
sql('migration add Stale b.deuk --from a.deuk --version 0003 --target sqlite --migrator flyway --out flyway', /does not match/);
sql('migration status --target postgres --migrator flyway --out flyway', /Wrong target/);
run(process.execPath, [cli,'gen','b.deuk','--lang','csharp','--database','sqlite','--out','gen']);
put('test.csproj', hostProject(null, [['SQLitePCLRaw.lib.e_sqlite3','3.53.3']]));
put('Program.cs', `using Game;
using System;
using var db = DpSqlite.Open(":memory:");
try { Migration0002.Apply(db); throw new Exception("skipped predecessor"); } catch (InvalidOperationException) {}
Migration0001.Apply(db);
db.Execute("${insert}");
db.Execute("CREATE INDEX zone_gathering_targets_weight ON zone_gathering_targets(ord)");
try { Migration0002.Apply(db); throw new Exception("expected conflict"); } catch (DpSqliteError) {}
db.Execute("SELECT name FROM zone_gathering_targets");
db.Execute("DROP INDEX zone_gathering_targets_weight");
Migration0002.Apply(db);
Migration0002.Apply(db);
using (var row = db.Prepare("SELECT label,price FROM zone_gathering_targets"))
    if (!row.Step() || row.Text(0) != "ore" || row.Int64(1) != 7) throw new Exception("lost data");
db.Execute("UPDATE __dpsql_history SET checksum='bad'");
try { Migration0002.Apply(db); throw new Exception("ignored checksum"); } catch (InvalidOperationException) {}
`);
run('dotnet', ['build','-c','Release','-v','quiet']);
run('dotnet', [path.join('bin/Release', runtimeTargetFramework(), 'test.dll')]);
console.log('DpSql DDL and embedded migrations passed');

// Optional integration gate. Dedicated local databases only. The tools must be on PATH.
if (process.argv.includes('--tools')) {
  put('wrangler.toml', `name="ddl-check"
compatibility_date="2025-01-01"
[[d1_databases]]
binding="DB"
database_name="ddl-check"
database_id="00000000-0000-0000-0000-000000000001"
migrations_dir="migrations"
`);
  Object.assign(process.env, {
    FLYWAY_URL: 'jdbc:sqlite:flyway.db',
    LIQUIBASE_COMMAND_URL: 'jdbc:sqlite:liquibase.db',
    DATABASE_URL: 'sqlite:dbmate.db',
    WRANGLER_SEND_METRICS: 'false',
    LIQUIBASE_ANALYTICS_ENABLED: 'false',
  });
  for (const tool of ['flyway','liquibase','dbmate','wrangler']) {
    const flags = ' --target sqlite --migrator ' + tool + ' --out ' +
      (tool === 'wrangler' ? 'migrations --database DB' : tool);
    for (const action of ['apply', 'apply', 'status']) sql('migration ' + action + flags);
    if (['flyway','liquibase'].includes(tool)) sql('migration validate' + flags);
    if (tool === 'wrangler') {
      const d1 = '.wrangler/state/v3/d1/miniflare-D1DatabaseObject';
      const files = fs.readdirSync(path.join(cwd,d1)).filter(f => /^[a-f0-9]+\.sqlite$/.test(f));
      assert.equal(files.length, 1);
      sql('migration check b.deuk --target sqlite --database ' + d1 + '/' + files[0]);
    } else sql('migration check b.deuk --target sqlite --database ' + tool + '.db');
    console.log(tool + ' passed');
  }
  if (process.argv.includes('--python')) {
    run('python', [path.join(root, 'scripts/verify-python-sql.py'), cwd]);
    console.log('Python read all four migrated databases');
  }
}
