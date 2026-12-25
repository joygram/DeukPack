const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
if (!process.env.DPSQL_CONNECTION) throw new Error('Set DPSQL_CONNECTION for a test PostgreSQL database');
const root = path.resolve(__dirname, '..');
fs.mkdirSync(path.join(root, 'test-output'), { recursive: true });
const cwd = fs.mkdtempSync(path.join(root, 'test-output', 'pg-check-'));
for (const source of ['test/fixtures/sql-common/ParameterQueries.cs', 'examples/csharp/DpAsyncAdapter.cs', 'test/fixtures/sql-common/SqlScenarios.cs', 'test/fixtures/sql-properties/SqlLatency.cs'])
  fs.copyFileSync(path.join(root,source),path.join(cwd,path.basename(source)));
for (const file of ['Game.csproj', 'Program.cs', 'Queries.cs'])
  fs.copyFileSync(path.join(root, 'test/fixtures/sql-postgres', file), path.join(cwd, file));
const run = spawnSync('dotnet', ['run'], { cwd, stdio: 'inherit', timeout: 120000 });
if (run.error) throw run.error;
process.exitCode = run.status ?? 1;
