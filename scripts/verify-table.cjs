'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { DatabaseSync } = require('node:sqlite');
const { DpTable } = require('../dist');
const root = path.resolve(__dirname, '..');
fs.mkdirSync(path.join(root, 'test-output'), { recursive: true });
const cwd = fs.mkdtempSync(path.join(root, 'test-output', 'table-'));
function run(args, failure) {
  const result = spawnSync(process.execPath, [path.join(root, 'dist/cli/main.js'), 'table', ...args], { cwd, encoding: 'utf8' });
  if (!failure) return assert.equal(result.status, 0, result.stderr);
  assert.notEqual(result.status, 0);
  assert.match(result.stderr, failure);
}
const write = (file, text) => fs.writeFileSync(path.join(cwd, file), text);
const read = file => fs.readFileSync(path.join(cwd, file), 'utf8');
assert.deepEqual(DpTable.readDelimited('a,b\nstring,int32\n').rows, [['string','int32']]);
assert.throws(() => DpTable.readDelimited('id\n', { typeRow: true }), /missing type row/);
assert.throws(() => DpTable.readDelimited('id:int32\nint32\n', { typeRow: true }), /invalid type row/);
const spec = ['--schema','item.deuk','--table','items'];
const draft = ['--namespace','Game','--record','Item','--table','items','--key','slot,owner','--out','item.deuk'];
const data = '9007199254740993,2,"001,axe\r\nrare"\r\n';
write('in.csv', '\uFEFFowner,slot:int16,label\r\n' + data);
run(['schema','in.csv',...draft]);
run(['migrate','in.csv',...spec,'--out','typed.csv']);
assert.ok(read('typed.csv').endsWith('\r\nint64,int16,string\r\n' + data));
run(['migrate','in.csv',...spec,'--out','typed.csv'], /EEXIST/);
run(['import','typed.csv',...spec,'--type-row']);
const db = new DatabaseSync(path.join(cwd,'items.db'));
for (const sql of DpTable.tablePlan(read('item.deuk'),'items').createSql) db.exec(sql);
const insert = ['import','typed.csv',...spec,'--type-row','--sqlite','items.db'];
run(insert);
assert.equal(db.prepare('SELECT CAST(owner AS TEXT) AS id FROM items').get().id, '9007199254740993');
write('typed.csv','owner,slot,label\nint64,int16,string\n1,1,new\n9007199254740993,2,duplicate\n');
run(insert,/UNIQUE/);
assert.equal(db.prepare('SELECT count(*) AS n FROM items').get().n,1);
db.close();
const tsv = 'label\tslot\towner\nstring\tint16\tint64\n';
write('in.tsv',tsv+'001\t2\t7\n');
run(['import','in.tsv',...spec,'--type-row']);
assert.deepEqual(DpTable.importTable(read('in.tsv'),read('item.deuk'),'items',
  { delimiter: '\t', literal: true, typeRow: true }).bindings, [[7n,2n,'001']]);
run(['schema','in.tsv',...draft.slice(0,-1),'new.deuk','--type-row']);
for (const [body, error] of [
  [tsv.replace('int16','int32'),/differs/],
  [tsv.replace('int16','wrong'),/invalid type row/],
  [tsv+'x\t32768\t7\n',/row 3, column slot/],
  [tsv+'x\t1\t7\ny\t1\t7\n',/duplicate key.*row 4/],
]) {
  write('in.tsv',body);
  run(['import','in.tsv',...spec,'--type-row'], error);
}
console.log('DpTable migration and import OK');
