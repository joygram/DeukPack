// MySQL exposes result columns on COM_STMT_PREPARE. No EXECUTE or input values needed.
const fs = require('node:fs');
async function describe() {
  const url = process.env.DPSQL_CONNECTION;
  if (!url) throw new Error('Set DPSQL_CONNECTION to a MySQL connection URL');
  const mysql = require(require.resolve('mysql2/promise', { paths: [process.cwd()] }));
  const db = await mysql.createConnection(url);
  const results = [];
  try {
    for (const q of JSON.parse(fs.readFileSync(0, 'utf8'))) {
      // Named @parameters become positional markers for server-side prepare only.
      const sql = q.sql.replace(/'(?:''|\\.|[^'\\])*'|"(?:\x22\x22|\\.|[^"\\])*"|`(?:``|[^`])*`|--[^\n]*|#[^\n]*|\/\*[\s\S]*?\*\/|@@\w+|@\w+/g,
        token => /^@\w/.test(token) ? '?' : token);
      const prepared = await db.prepare(sql);
      try {
        results.push(prepared.statement.columns.map(c => {
          let type = mysql.Types[c.columnType];
          if (['TINY','SHORT','LONG','LONGLONG','INT24'].includes(type)) type = 'bigint';
          if (['BLOB','TINY_BLOB','MEDIUM_BLOB','LONG_BLOB','VAR_STRING','STRING','VARCHAR'].includes(type))
            type = c.characterSet === 63 ? 'binary' : 'text';
          return { name: c.name, type };
        }));
      } finally { await prepared.close(); }
    }
  } finally { await db.end(); }
  process.stdout.write(JSON.stringify(results));
}
describe().catch(error => { console.error(error.code || error.message); process.exitCode = 1; });
