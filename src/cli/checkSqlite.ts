import { loadSchema } from '../idl-codegen/Generator';
import { migrationSql } from '../idl-codegen/database/Migration';
import { planSqlite } from '../idl-codegen/database/SqlitePlan';

// Compare managed tables only. History, outbox and unrelated tables belong to their owners.
export function checkSqlite(input: string, file: string) {
  const { DatabaseSync } = require('node:sqlite');
  const schema = loadSchema(input);
  const actual = new DatabaseSync(file, { readOnly: true });
  const expected = new DatabaseSync(':memory:');
  try {
    expected.exec(migrationSql('sqlite', schema));
    for (const t of planSqlite(schema)) {
      for (const query of [
        "SELECT type, wr, strict FROM pragma_table_list WHERE schema='main' AND name=?",
        'SELECT name,type,"notnull",dflt_value,pk,hidden FROM pragma_table_xinfo(?) ORDER BY name',
        'SELECT * FROM pragma_foreign_key_list(?) ORDER BY id,seq',
        `SELECT i.name,i."unique",i.partial,c.seqno,c.name,c.desc,c.coll
         FROM pragma_index_list(?) i, pragma_index_xinfo(i.name) c
         WHERE i.origin <> 'pk' AND c.key=1 ORDER BY i.name,c.seqno`,
      ]) {
        const read = (db: typeof actual) => JSON.stringify(db.prepare(query).all(t.name));
        if (read(actual) !== read(expected)) throw Error('SQLite schema mismatch: ' + t.name + ' (' + query + ')');
      }
    }
    process.stdout.write('SQLite managed tables match\n');
  } finally {
    expected.close();
    actual.close();
  }
}
