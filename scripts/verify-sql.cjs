// Run after npm run build. Work only on copies under test-output.
const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { DatabaseSync } = require('node:sqlite');
require('./verify-node-sql.cjs');
require('./verify-table.cjs');
const root = path.resolve(__dirname, '..');
fs.mkdirSync(path.join(root, 'test-output'), { recursive: true });
const dir = fs.mkdtempSync(path.join(root, 'test-output', 'sql-check-'));
const cli = path.join(root,'dist/cli/main.js');
function run(cwd, bin, args, expected = '') {
  const r = spawnSync(bin, args, {cwd, encoding:'utf8'});
  const log = r.stdout + r.stderr;
  if (r.error || (expected ? r.status === 0 || !log.includes(expected) : r.status !== 0))
    throw r.error || new Error(log);
  if (!expected) console.log(log.trim());
}
const copy = (src, name, dst) => fs.copyFileSync(path.join(root,'test/fixtures',src,name), path.join(dst,name));
const copyAdapter = dst => {
  for (const source of ['examples/csharp/DpAsyncAdapter.cs', 'test/fixtures/sql-common/SqlScenarios.cs'])
    fs.copyFileSync(path.join(root,source),path.join(dst,path.basename(source)));
};
const mapper = path.join(dir,'mapper');
fs.mkdirSync(mapper);
for (const name of ['SqlMapper.csproj','Program.cs','game.deuk']) copy('sql-mapper',name,mapper);
run(mapper, process.execPath,[cli,'gen','game.deuk','--lang','csharp','--database','sql','--no-serializer','--out','gen']);
run(mapper, process.execPath,[cli,'sql','ddl','game.deuk','--target','sqlite','--out','ddl.sql']);
function checkResultOnly(project, nested) {
  const read = file => fs.readFileSync(path.join(project, 'gen', file), 'utf8');
  const mapping = read('dp_sql.cs');
  const models = read('game.cs');
  for (const name of nested) {
    if (mapping.includes('typeof(global::Game.' + name + ')')) throw Error(name + ' has a SQL mapper');
    const start = models.indexOf('class ' + name + ' :');
    const end = models.indexOf('public sealed class ', start + 1);
    if (start < 0 || models.slice(start, end < 0 ? undefined : end).includes('DpSqlColumn<'))
      throw Error(name + ' must be a plain DTO');
  }
  if (!mapping.includes('typeof(global::Game.Reward)') || !models.includes('IdColumn'))
    throw Error('Missing SQL result mapping for Reward');
}
checkResultOnly(mapper, ['ItemStack']);
run(mapper,'dotnet',['run']);
for (const [bad, message] of [
  ['1> list<int64> ids', 'without [split]'],
  ['1> [storage:dpjson] string name', 'requires one record'],
  ['1> [storage:dppack] [split:"*"] ItemStack item', 'only support'],
  ['1> Reward item', 'without [split]'],
  ['1> [split:",,"] list<ItemStack> values', 'distinct'],
  ['1> [columns:"a,A"] [split:","] list<int64> ids', 'duplicate'],
]) {
  fs.writeFileSync(path.join(mapper,'bad.deuk'), fs.readFileSync(path.join(mapper,'game.deuk'),'utf8') +
    '\nrecord Bad { ' + bad + ' }\n');
  run(mapper, process.execPath,[cli,'gen','bad.deuk','--lang','csharp','--database','sql','--out','bad'],message);
}
// Validate after C# name normalization, before writing models or SQL output.
for (const name of ['get_type', 'getType', 'GetType', 'GET_TYPE']) {
  fs.writeFileSync(path.join(mapper, 'reserved.deuk'), `namespace game\nrecord TitleRow { 7> optional int32 ${name} }\n`);
  for (const flags of [[], ['--database', 'sql']]) {
    run(mapper, process.execPath, [cli, 'gen', 'reserved.deuk', '--lang', 'csharp', ...flags, '--out', 'reserved'],
      `TitleRow.${name}: reserved C# member object.GetType()`);
    if (fs.existsSync(path.join(mapper, 'reserved'))) throw Error('Reserved field produced partial output');
  }
}
for (const declaration of ['[column:"get_type"] optional int32 method', '[columns:"id,get_type"] [split:","] list<int32> methods']) {
  fs.writeFileSync(path.join(mapper, 'reserved.deuk'), `namespace game\nrecord TitleRow { 7> ${declaration} }\n`);
  run(mapper, process.execPath, [cli, 'gen', 'reserved.deuk', '--lang', 'csharp', '--database', 'sql', '--out', 'reserved'],
    'TitleRow.get_type: reserved C# member object.GetType()');
}
const packed = path.join(dir, 'packed');
fs.mkdirSync(packed);
copy('sql-mapper/packed', 'game.deuk', packed);
run(packed, process.execPath, [cli, 'gen', 'game.deuk', '--lang', 'csharp', '--database', 'sql',
  '--no-serializer', '--out', 'bad'], 'require codecs');
for (const [database, program] of [['sqlite','Native.cs'], ['sql','Sql.cs']]) {
  const project = path.join(packed, database);
  fs.mkdirSync(project);
  copy('sql-mapper', 'SqlMapper.csproj', project);
  fs.copyFileSync(path.join(root, 'test/fixtures/sql-mapper/packed', program), path.join(project, 'Program.cs'));
  run(packed, process.execPath,[cli,'gen','game.deuk','--lang','csharp','--database',database,'--out',database + '/gen']);
  if (database === 'sql') checkResultOnly(project, ['Payload', 'ItemStack']);
  run(packed, 'dotnet', ['run','--project',database]);
}
if (process.argv.includes('--python')) {
  fs.writeFileSync(path.join(packed, 'Rewards.sql'), 'SELECT id, payload AS detail, packed_copy FROM reward WHERE id=:id');
  run(packed, process.execPath,[cli,'sql','python','Rewards.sql','--schema','game.deuk','--out','generated']);
  copy('sql-mapper/packed','check.py',packed);
  run(packed, 'python', ['check.py']);
  run(root, 'python', ['scripts/verify-python-sql.py']);
}
const app = path.join(dir,'app');
fs.mkdirSync(app);
copyAdapter(app);
copy('sql-common', 'ParameterQueries.cs', app);
for (const name of ['Program.cs','Queries.cs','SqlLatency.cs']) copy('sql-properties',name,app);
const project = fs.readFileSync(path.join(mapper,'SqlMapper.csproj'),'utf8').replace('</Project>',
  '<PropertyGroup><DpSqliteFile>game.db</DpSqliteFile></PropertyGroup>\n' +
  '<Import Project="../../../templates/sql-scan/DeukPack.Sql.targets" />\n</Project>');
fs.writeFileSync(path.join(app,'App.csproj'),project);
const db = new DatabaseSync(path.join(app,'game.db'));
db.exec("CREATE TABLE monster(cid INTEGER,name TEXT,zone_id INTEGER,level INTEGER);" +
  "CREATE TABLE zone(id INTEGER,name TEXT);INSERT INTO zone VALUES(1,'field');" +
  "INSERT INTO monster VALUES(1,'fox',1,6),(2,'bee',2,7),(3,'ant',1,1);");
db.close();
run(app,'dotnet',['run']);
const source = path.join(app,'Queries.cs');
const code = fs.readFileSync(source,'utf8');
const check = ['sql','.', '--sqlite','game.db','--out','obj/check'];
fs.writeFileSync(path.join(app,'models.deuk'), 'namespace game\nentity Monster [table:monster] { 1> [key] required int32 cid }\n');
run(app,process.execPath,[cli,...check,'--schema','models.deuk']);
if (!fs.readFileSync(path.join(app,'obj/check/queries.deuk'),'utf8').includes('optional int32 cid'))
  throw new Error('SQLite lost declared integer width on a joined column');
if (process.argv.includes('--python')) {
  fs.writeFileSync(path.join(app, 'Direct.sql'), 'SELECT cid AS item_id FROM monster');
  for (const options of [[], ['--sqlite','game.db']]) {
    run(app, process.execPath, [cli,'sql','python','Direct.sql','--schema','models.deuk',...options,'--out','obj/direct']);
    if (!fs.readFileSync(path.join(app,'obj/direct/queries.deuk'),'utf8').includes('optional int32 item_id'))
      throw new Error('Python SQLite query lost the aliased int32 column');
  }
}
for (const [from,to,error] of [
  ['/* one statement */', '/* comment */ SELECT 1;', 'expected one statement'],
  ['zone_name','name','duplicate column'],
  ['zone_name','missing alias','syntax error'],
  ['-- dp: total int64','','needs a supported'],
  ['"SELECT name FROM monster ORDER BY cid"','System.Environment.MachineName','constant SQL'],
]) {
  fs.writeFileSync(source,code.replace(from,to));
  run(app,process.execPath,[cli,...check],error);
}
fs.writeFileSync(source,code.replace('SELECT m.cid,','SELECT m.level, m.cid,'));
run(app,'dotnet',['run']);
if (!fs.readFileSync(path.join(app,'obj/Debug/net11.0/dp-sql/sqlite/queries.deuk'),'utf8').includes('int64 level'))
  throw new Error('projection change did not regenerate the record');
console.log('SQL property diagnostics and rebuild OK');
const godot = path.join(dir, 'godot');
fs.mkdirSync(path.join(godot, 'Queries'), {recursive:true});
fs.copyFileSync(path.join(app, 'game.db'), path.join(godot, 'game.db'));
copyAdapter(godot);
copy('sql-common', 'ParameterQueries.cs', path.join(godot, 'Queries'));
copy('sql-properties', 'Program.cs', godot);
copy('sql-properties', 'SqlLatency.cs', godot);
const godotSource = path.join(godot, 'Queries', 'Queries.cs');
fs.writeFileSync(godotSource, code);
fs.writeFileSync(path.join(godot, 'Game.csproj'), project
  .replace('Microsoft.NET.Sdk', 'Godot.NET.Sdk/4.8.0')
  .replace('<DpSqliteFile>', '<DpSqlSource>$(MSBuildProjectDirectory)/Queries</DpSqlSource><DpSqliteFile>'));
run(godot, 'dotnet', ['run']);
fs.copyFileSync(source, godotSource);
run(godot, 'dotnet', ['run']);
const godotIdl = path.join(godot, '.godot/mono/temp/obj/Debug/dp-sql/sqlite/queries.deuk');
if (!fs.readFileSync(godotIdl, 'utf8').includes('int64 level'))
  throw new Error('Godot projection change did not regenerate the record');
console.log('Godot 4.8.0 SQL properties and rebuild OK');
