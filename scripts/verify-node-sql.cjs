'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { DatabaseSync } = require('node:sqlite');
const root = path.resolve(__dirname, '..');
const cwd = path.join(root, 'test-output/node-sql');
fs.mkdirSync(cwd, { recursive: true });
const db = new DatabaseSync(path.join(cwd, 'game.db'));
function generate(sql, error, schema = []) {
  fs.writeFileSync(path.join(cwd, 'Players.sql'), sql);
  const result = spawnSync(process.execPath, [path.join(root, 'dist/cli/main.js'),
    'sql', 'node', 'Players.sql', '--sqlite', 'game.db', ...schema, '--out', '.'], { cwd, encoding: 'utf8' });
  if (!error) return assert.equal(result.status, 0, result.stderr);
  assert.notEqual(result.status, 0);
  assert.match(result.stderr + result.stdout, error);
}
try {
  db.exec(`DROP TABLE IF EXISTS player; DROP TABLE IF EXISTS zone;
    CREATE TABLE player(id INTEGER, active BOOLEAN, zone_id INTEGER);
    CREATE TABLE zone(id INTEGER, title TEXT);
    INSERT INTO player VALUES(9007199254740993,1,2),(3,0,NULL);
    INSERT INTO zone VALUES(2,'Forest');`);
  const sql = `SELECT p.id, active, z.title AS zoneName FROM player p
    LEFT JOIN zone z ON p.zone_id=z.id WHERE p.id >= ? ORDER BY p.id -- ?`;
  generate(sql);
  const { Players } = require(path.join(cwd, 'Players.cjs'));
  assert.deepEqual(Players(db, 3n), [
    { id: 3n, active: false, zoneName: null },
    { id: 9007199254740993n, active: true, zoneName: 'Forest' }
  ]);
  assert.deepEqual(Players(db, null), []);
  assert.throws(() => Players(db), /expects 1/);
  fs.writeFileSync(path.join(cwd, 'consumer.cts'), `
    import {Players} from './Players.cjs';
    import {DatabaseSync} from 'node:sqlite';
    const rows = Players(new DatabaseSync(':memory:'), 3n);
    const zone: string | null = rows[0].zoneName;
    const id: bigint | null = rows[0].id;
    // @ts-expect-error missing parameter
    Players(new DatabaseSync(':memory:'));
  `);
  function compile() {
    return spawnSync(process.execPath, [path.join(root, 'node_modules/typescript/bin/tsc'),
      '--strict','--noEmit','--module','node16','--target','es2022','consumer.cts'], {cwd,encoding:'utf8'});
  }
  const ok = compile();
  assert.equal(ok.status, 0, ok.stdout);
  generate(sql.replace('zoneName', 'regionName'));
  const stale = compile();
  assert.notEqual(stale.status, 0);
  assert.match(stale.stdout, /zoneName/);
  fs.writeFileSync(path.join(cwd,'game.deuk'), 'namespace game\nentity Zone [table:zone] { 1> [key] [column:"id"] required int32 zone_id }\n');
  generate('SELECT p.id, z.id AS zoneNumber FROM player p LEFT JOIN zone z ON p.zone_id=z.id ORDER BY p.id', null, ['--schema','game.deuk']);
  delete require.cache[require.resolve(path.join(cwd, 'Players.cjs'))];
  const typed = require(path.join(cwd, 'Players.cjs')).Players;
  assert.deepEqual(typed(db), [{id:3n,zoneNumber:null},{id:9007199254740993n,zoneNumber:2}]);
  db.exec('UPDATE zone SET id = 2147483648; UPDATE player SET zone_id = 2147483648');
  assert.throws(() => typed(db), /int32/);
  generate('SELECT id, id FROM player', /duplicate/);
  generate('SELECT id FROM player; DELETE FROM player', /one statement/);
  generate('SELECT id FROM player WHERE id=:id', /anonymous/);
  console.log('Node SQLite JS + TypeScript checks passed');
} finally { db.close(); }
