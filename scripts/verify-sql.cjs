// Run after npm run build. Work only on copies under test-output.
const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { DatabaseSync } = require('node:sqlite');
require('./verify-node-sql.cjs');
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
run(mapper,'dotnet',['run']);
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
