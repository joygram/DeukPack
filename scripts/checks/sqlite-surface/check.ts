// The SQLite surface: declarations it refuses, outputs it leaves alone, and real files written and read by the
// generated C#.
import { planSqlite } from '../../../src/idl-codegen/database/SqlitePlan';
import * as fs from 'fs';
import * as path from 'path';
import { spawnSync } from 'child_process';
import { generate, loadSchema, loadSchemaFromSource, writeOutput, type OutputFile } from '../../../src/idl-codegen/Generator';

const { hostProject, libraryProject, runtimeTargetFramework } = require('../../compile-gate/dotnet');

const ROOT = path.join(__dirname, '..', '..', '..');
const STAGE = path.join(ROOT, 'test-output', 'sqlite-surface');
const templateRoot = path.join(ROOT, 'templates');
const SQLITE_PACKAGE: readonly [string, string] = ['SQLitePCLRaw.lib.e_sqlite3', '3.53.3'];
const base = { templateRoot, serializer: true, gateArtifacts: false };

const problems: string[] = [];
const relations = loadSchemaFromSource(`namespace sample
record ShopLine [table] (relations = "id -> detail.parent_id") {
  1> [key] int32 id
  2> [index] [fk:item.cid] optional int32 item
  3> [fk:item.cid] optional int32 currency
}
struct ItemRow [table:item] {
  1> [key] int32 cid
}
struct Packet { 1> int32 item }
record Detail [table] {
  1> [key] int32 id
  2> int32 parent_id
}
`, 'relations.deuk');
// Both tables exist and have matching keys. Only database ownership differs.
const scopeDir = path.join(STAGE, 'namespaces');
fs.mkdirSync(scopeDir, { recursive: true });
fs.writeFileSync(path.join(scopeDir, 'user.deuk'), `namespace user
struct Auth [table] { 1> [key] int32 cid }
`);
const gameFile = path.join(scopeDir, 'game.deuk');
const game = `include "user.deuk"
namespace game
struct Auth [table:local_auth] { 1> [key] int32 cid }
struct Item [table] {
  1> [key] int32 cid
  2> [fk:game.local_auth.cid] int32 auth_cid
}
struct Packet { 1> int32 auth_cid }
`;
fs.writeFileSync(gameFile, game);
const local = loadSchema(gameFile).records.find(r => r.qualifiedName === 'game.Item');
if (local?.fields[1]?.foreignKey?.record !== 'game.Auth') problems.push('qualified local FK');
fs.writeFileSync(gameFile, game.replace('struct Auth [table:local_auth]', 'struct Account [table:local_auth]'));
const renamed = loadSchema(gameFile);
if (planSqlite(renamed).find(t => t.name === 'item')?.foreignKeys[0]?.table !== 'local_auth')
  problems.push('record rename changed physical FK');
fs.writeFileSync(gameFile, game.replace('fk:game.local_auth', 'fk:user.auth'));
try {
  loadSchema(gameFile);
  problems.push('cross-database FK accepted');
} catch (error) {
  const message = (error as Error).message;
  if (!message.includes('game.Item.auth_cid') || !message.includes('game -> user'))
    problems.push('unexpected cross-database diagnostic: ' + message);
}
const shop = relations.records[0]!;
if (shop.declarationKind !== 'record' || shop.tableName !== 'shop_line' ||
    relations.records[1]!.declarationKind !== 'record' || relations.records[1]!.tableName !== 'item' ||
    relations.records[2]!.tableName !== undefined) problems.push('table attribute changed record identity');
const link = shop.fields[1]!.foreignKey;
if (shop.keyFieldNames.join() !== 'id' || link?.record !== 'sample.ItemRow' || link.field !== 'cid' ||
    relations.records[2]!.fields[0]!.foreignKey) problems.push('table property resolution');
const ddl = planSqlite(relations);
if (ddl.length !== 3 || ddl[0]!.foreignKeys.length !== 2 || !ddl[2]!.lookups.some(l => !l.unique && l.columns[0]?.name === "parent_id") || ddl[0]!.name !== 'shop_line' || ddl[1]!.name !== 'item' ||
    ddl[0]!.foreignKeys[0]?.table !== 'item') problems.push('table name or physical reference');
const schema = loadSchema(path.join(ROOT, 'test', 'fixtures', 'idl', 'store.deuk'));
const plain = generate(schema, 'csharp', base);
const files = generate(schema, 'csharp', { ...base, database: 'sqlite' });
const added = files.filter((file) => file.artifact.startsWith('db-'));
if (JSON.stringify(files.filter((file) => !added.includes(file))) !== JSON.stringify(plain)) {
  problems.push('the database option changed the objects or codecs');
}
if (added.map((file) => file.path).join() !== 'dp_sqlite.cs,store.sqlite.cs') problems.push(`files: ${added.map((file) => file.path).join()}`);
// generated rows are typed code: nothing is looked up by name or by schema while reading (DR-25)
for (const token of ['GetProperty', 'System.Reflection', 'DpSchema', 'DpSet(', 'Activator']) {
  if (added.some((file) => file.content.includes(token))) problems.push(`generated rows use ${token}`);
}

const entity = (fields: string, more = ''): string => `namespace bad\n${more}\nentity A {\n${fields}\n}\n`;
const REFUSED: readonly (readonly [string, string, string])[] = [
  ['missing join table', 'namespace bad\nentity A (relations = "id -> missing.id") { 1> [key] int32 id }', 'names no field'],
  ['missing source column', 'namespace bad\nentity A (relations = "absent -> A.id") { 1> [key] int32 id }', 'invalid relation'],
  ['duplicate join', 'namespace bad\nentity A (relations = "id -> A.id, id -> A.id") { 1> [key] int32 id }', 'duplicate relation'],
  ['key outside table', 'namespace bad\nstruct Plain { 1> [key] int32 id }', 'requires [table]'],
  ['fk outside table', 'namespace bad\nstruct Plain { 1> [fk:B.id] int32 id }', 'requires [table]'],
  ['foreign namespace missing', entity('1> [key] [fk:other.B.id] int32 x', 'entity B { 1> [key] int32 id }'), 'names no field'],
  ['record name is not a table alias', entity('1> [key] [fk:ItemRow.cid] int32 x', 'record ItemRow [table:item] { 1> [key] int32 cid }'), 'names no field on a registered table'],
  ['ordinary target', entity('1> [key] [fk:B.id] int32 x', 'struct B { 1> int32 id }'), 'names no field'],
  ['partial key', entity('1> [key] [fk:b.id] int32 x', 'struct B [table] { 1> [key] int32 id\n2> [key] int32 slot }'), 'neither the whole key'],
  ['integer widths', entity('1> [key] [fk:B.id] int32 x', 'entity B { 1> [key] int64 id }'), 'of another type'],
  ['no entity', 'namespace bad\nrecord A { 1> int32 x }\n', 'declares no entity'],
  ['no key', entity('1> int32 x'), 'no [key] field'],
  ['an optional key', entity('1> [key] optional int32 x'), 'a key is not optional'],
  ['a real key', entity('1> [key] double x'), 'a key is an integer'],
  ['a list column', entity('1> [key] int32 x\n2> list<int32> y'), 'a list is not a column'],
  ['a record column', entity('1> [key] int32 x\n2> required B y', 'record B { 1> int32 z }'), 'a record is not a column'],
  ['a uint64 column', entity('1> [key] int32 x\n2> uint64 y'), 'uint64 does not fit'],
  ['a reference to nothing', entity('1> [key] int32 x\n2> [fk:B.id] int32 y'), 'names no field on a registered table'],
  ['a reference to a loose field', entity('1> [key] int32 x\n2> [fk:B.z] int32 y', 'entity B { 1> [key] int32 id\n2> int32 z }'), 'neither the whole key'],
  ['a reference of another type', entity('1> [key] int32 x\n2> [fk:B.id] string y', 'entity B { 1> [key] int32 id }'), 'of another type'],
  ['one index of two kinds', entity('1> [key] int32 x\n2> [index:i] int32 y\n3> [unique:i] int32 z'), 'both [index] and [unique]'],
  ['two indexes over one field', entity('1> [key] int32 x\n2> [index] [index:i] int32 y'), 'two indexes over'],
  ['columns that differ by case', entity('1> [key] int32 x\n2> int32 yy\n3> int32 YY'), 'two columns named'],
  ['one table of two entities', 'namespace bad\nentity A { 1> [key] int32 x }\nentity B [table:a] { 1> [key] int32 x }\n', 'are both table'],
  ['a tag of a table on a field', entity('1> [key] int32 x\n2> [table:t] int32 y'), 'has no meaning here'],
];
for (const [what, source, says] of REFUSED) {
  let said = 'no error';
  try {
    generate(loadSchemaFromSource(source, 'bad.deuk'), 'csharp', { ...base, database: 'sqlite' });
  } catch (error) {
    said = (error as Error).message;
  }
  if (!said.includes(says)) problems.push(`${what}: expected "${says}", got "${said}"`);
}
try {
  generate(schema, 'python', { ...base, database: 'sqlite' });
  problems.push('python: sqlite rows were promised');
} catch (error) {
  if (!(error as Error).message.includes('generated for csharp')) problems.push(`python: ${(error as Error).message}`);
}

const fail = (lines: readonly string[]): never => {
  for (const line of lines) console.error(`[sqlite] ${line}`);
  process.exit(1);
};
if (problems.length > 0) fail(problems);
console.log(`[sqlite] refused declarations: ${REFUSED.length}`);

const put = (dir: string, list: readonly OutputFile[]): string => {
  writeOutput(path.join(STAGE, dir), 'csharp', list);
  return path.join(STAGE, dir);
};
const file = (name: string, content: string): OutputFile => ({ artifact: 'project', path: name, content });
// the generated field-by-field comparison of two records, which only gates get
const comparisons = generate(schema, 'csharp', { ...base, gateArtifacts: true }).filter((one) => one.path.endsWith('.diff.cs'));
const library = put('lib', [...files, ...comparisons, file('store.csproj', libraryProject())]);
const batchReaders = generate(relations, 'csharp', { ...base, database: 'sql', tableReaders: true });
const host = put('host', [
  ...batchReaders,
  file('Batch.cs', fs.readFileSync(path.join(__dirname, 'Batch.cs'), 'utf8')),
  file('Host.cs', fs.readFileSync(path.join(__dirname, 'Host.cs'), 'utf8')),
  file('host.csproj', hostProject(path.join('..', 'lib', 'store.csproj'), [SQLITE_PACKAGE])),
]);
const run = (...args: string[]): void => {
  const done = spawnSync('dotnet', args, { encoding: 'utf8' });
  if (done.status !== 0) fail([`dotnet ${args[0]} exit ${done.status}`, `${done.stdout ?? ''}${done.stderr ?? ''}`]);
  if (args[0] !== 'build') process.stdout.write(done.stdout);
};
const quiet = ['--nologo', '-v', 'quiet', '-c', 'Release'];
// the library on its own first: a project reference builds one framework only
run('build', ...quiet, library);
run('build', ...quiet, host);
run(path.join(host, 'bin', 'Release', runtimeTargetFramework(), 'host.dll'), STAGE);
