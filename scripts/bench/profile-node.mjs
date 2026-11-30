// Where one record's dppack unpack (or pack) spends its heap and its time on Node, by V8's own profilers:
// the sampling heap profiler (bytes by allocating function) and the CPU profiler (self time by function).
// Needs the stage: npm run bench -- --lang javascript
// Run: node scripts/bench/profile-node.mjs <Record> <unpack|pack> [protobufjs]
import * as fs from 'node:fs';
import * as path from 'node:path';
import * as inspector from 'node:inspector';
import { createRequire } from 'node:module';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const stage = path.join(ROOT, 'test-output', 'bench', 'serializer-deuk', 'javascript');
const [leaf = 'Tree', mode = 'unpack', rival = ''] = process.argv.slice(2);
const load = (file) => import(pathToFileURL(path.join(stage, 'src', file)).href);
const codecs = await load('serializer.codec.js');
const codec = codecs[`${leaf}Codec`];
const seed = fs.readFileSync(path.join(stage, 'oracle', `sercat.${leaf}.filled.seed`));
const record = codec.unpack(seed, 'dppack');
const data = codec.pack(record, 'dppack');

let work = mode === 'pack' ? () => codec.pack(record, 'dppack') : () => codec.unpack(data, 'dppack');
if (rival === 'protobufjs') {
  // the same record through protobufjs, for a side-by-side profile
  const protobuf = createRequire(import.meta.url)('protobufjs');
  const type = protobuf.parse(fs.readFileSync(path.join(ROOT, 'test-output', 'bench', 'serializer-deuk', 'official', 'serializer.proto'), 'utf8'), { keepCase: true }).root.lookupType(`gate.sercat_${leaf}`);
  const bytes = codec.pack(record, 'xpb');
  const message = type.decode(bytes);
  work = mode === 'pack' ? () => type.encode(message).finish() : () => type.decode(bytes);
}

const session = new inspector.Session();
session.connect();
const post = (method, params) => new Promise((resolve, reject) => session.post(method, params, (error, result) => (error ? reject(error) : resolve(result))));
for (let i = 0; i < 20000; i += 1) work();

const CALLS = 200000;
// objects a collection already freed count too: what a call allocates, not what is still alive at the end
await post('HeapProfiler.startSampling', { samplingInterval: 65536, includeObjectsCollectedByMajorGC: true, includeObjectsCollectedByMinorGC: true });
for (let i = 0; i < CALLS; i += 1) work();
const heap = (await post('HeapProfiler.stopSampling')).profile;
const bytesBy = new Map();
const walk = (node) => {
  const frame = node.callFrame;
  const name = `${frame.functionName || '(anonymous)'} ${path.basename(frame.url || '')}:${frame.lineNumber + 1}`;
  bytesBy.set(name, (bytesBy.get(name) ?? 0) + node.selfSize);
  for (const child of node.children) walk(child);
};
walk(heap.head);
const total = [...bytesBy.values()].reduce((sum, value) => sum + value, 0);
console.log(`${rival || 'dppack'} ${leaf} ${mode}: heap sampled while ${CALLS} calls ran, ${Math.round(total / CALLS)} B/call sampled`);
for (const [name, size] of [...bytesBy].sort((a, b) => b[1] - a[1]).slice(0, 8)) {
  console.log(`  ${String(Math.round((100 * size) / total)).padStart(3)}%  ${Math.round(size / CALLS)} B/call  ${name}`);
}

await post('Profiler.enable');
await post('Profiler.start');
for (let i = 0; i < CALLS; i += 1) work();
const cpu = (await post('Profiler.stop')).profile;
const selfBy = new Map();
const idToNode = new Map(cpu.nodes.map((node) => [node.id, node]));
const step = cpu.timeDeltas;
cpu.samples.forEach((id, index) => {
  const frame = idToNode.get(id).callFrame;
  const name = `${frame.functionName || '(anonymous)'} ${path.basename(frame.url || '')}:${frame.lineNumber + 1}`;
  selfBy.set(name, (selfBy.get(name) ?? 0) + (step[index] ?? 0));
});
const time = [...selfBy.values()].reduce((sum, value) => sum + value, 0);
console.log(`cpu self time, ${(time / CALLS).toFixed(2)} us/call`);
for (const [name, micros] of [...selfBy].sort((a, b) => b[1] - a[1]).slice(0, 8)) {
  console.log(`  ${String(Math.round((100 * micros) / time)).padStart(3)}%  ${name}`);
}
