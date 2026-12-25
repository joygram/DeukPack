const { execFileSync, spawnSync } = require('node:child_process');
const { randomBytes } = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const target = process.argv[2];
if (!['mysql','mssql'].includes(target)) throw Error('Choose mysql or mssql');
const mysql = target === 'mysql';
if (!mysql && process.env.ACCEPT_EULA !== 'Y') throw Error('SQL Server requires ACCEPT_EULA=Y');
const root = path.resolve(__dirname, '..');
fs.mkdirSync(path.join(root,'test-output'), {recursive:true});
const cwd = fs.mkdtempSync(path.join(root,'test-output',target+'-'));
for (const source of ['test/fixtures/sql-common/ParameterQueries.cs', 'examples/csharp/DpAsyncAdapter.cs', 'test/fixtures/sql-common/SqlScenarios.cs', 'test/fixtures/sql-properties/SqlLatency.cs'])
  fs.copyFileSync(path.join(root,source),path.join(cwd,path.basename(source)));
for (const file of ['Game.csproj','Program.cs','Queries.cs'])
  fs.copyFileSync(path.join(root,'test/fixtures/sql-server',file), path.join(cwd,file));
const password = 'Dp9!' + randomBytes(18).toString('hex');
const key = mysql ? 'MYSQL_ROOT_PASSWORD' : 'MSSQL_SA_PASSWORD';
const port = mysql ? '3306' : '1433';
const podman = (...args) => execFileSync('podman', args, {
  encoding:'utf8', env:{...process.env,[key]:password}, timeout:180000
}).trim();
const id = podman('run','--rm','-d','-p','127.0.0.1::'+port,'-e',key,
  ...(mysql ? ['docker.io/library/mysql:8.4'] :
    ['-e','ACCEPT_EULA','-e','MSSQL_PID=Developer','mcr.microsoft.com/mssql/server:2022-latest']));
try {
  const hostPort = podman('port',id,port+'/tcp').split(':').pop();
  const deadline = Date.now() + 90000;
  while (true) {
    const log = spawnSync('podman',['logs',id],{encoding:'utf8'});
    if ((mysql ? /ready for connections.*port: 3306/i : /SQL Server is now ready for client connections/i)
        .test(log.stdout + log.stderr)) break;
    if (log.status || Date.now() > deadline) throw Error(target+' startup failed');
    Atomics.wait(new Int32Array(new SharedArrayBuffer(4)),0,0,1000);
  }
  const tls = mysql ? encodeURIComponent(JSON.stringify({ca: podman('exec',id,'cat','/var/lib/mysql/ca.pem')})) : '';
  const connection = mysql ? 'mysql://root:'+password+'@127.0.0.1:'+hostPort+'/mysql?ssl='+tls
    : 'Server=127.0.0.1,'+hostPort+';User ID=sa;Password='+password+';TrustServerCertificate=True;ConnectRetryCount=0';
  const result = spawnSync('dotnet',['run'],{cwd,timeout:150000,stdio:'inherit',
    env:{...process.env,DPSQL_TEST_TARGET:target,DPSQL_CONNECTION:connection}});
  if (result.error) throw result.error;
  process.exitCode = result.status ?? 1;
} finally { podman('rm','-f',id); }
