// The SQLite surface: declarations it refuses, outputs it leaves alone, and real files written and read by the
// generated C#.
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
  ['no entity', 'namespace bad\nrecord A { 1> int32 x }\n', 'declares no entity'],
  ['no key', entity('1> int32 x'), 'no [key] field'],
  ['an optional key', entity('1> [key] optional int32 x'), 'a key is not optional'],
  ['a real key', entity('1> [key] double x'), 'a key is an integer'],
  ['a list column', entity('1> [key] int32 x\n2> list<int32> y'), 'a list is not a column'],
  ['a record column', entity('1> [key] int32 x\n2> required B y', 'record B { 1> int32 z }'), 'a record is not a column'],
  ['a uint64 column', entity('1> [key] int32 x\n2> uint64 y'), 'uint64 does not fit'],
  ['a reference to nothing', entity('1> [key] int32 x\n2> [fk:B.id] int32 y'), 'names no field of an entity'],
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
const host = put('host', [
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
