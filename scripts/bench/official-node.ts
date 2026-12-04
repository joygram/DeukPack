// dppack against the official libraries on Node: Apache Thrift and protobufjs, same records, same values, same
// harness (tinybench, median) as the generated bench host.
//   ours       = the generated JavaScript codec of the bench stage (dppack, xtbinary, xtcompact, xpb)
//   thrift     = code the Apache Thrift compiler generated (thrift --gen js:node) from official/serializer.thrift,
//                on the npm thrift runtime, TBinaryProtocol and TCompactProtocol
//   protobufjs = Type.encode / Type.decode of the reflection types (protobufjs generates the codec functions itself)
// Needs the stage (npm run bench -- --lang javascript) and the thrift compiler (PATH, or WSL).
// Run: npx tsx scripts/bench/official-node.ts [--ms 250]
import * as fs from 'fs';
import * as path from 'path';
import * as inspector from 'inspector';
import { spawnSync } from 'child_process';
import { pathToFileURL } from 'url';
import { Bench } from 'tinybench';
import { loadSchema } from '../../src/idl-codegen/Generator';
import { bindSchema, oracleEncode, protobufjsMessage, sampleRecord } from '../compile-gate/serializer-gate';
// eslint-disable-next-line @typescript-eslint/no-var-requires
const thrift = require('thrift');

const ROOT = path.resolve(__dirname, '..', '..');
const OFFICIAL = path.join(ROOT, 'test-output', 'bench', 'serializer-deuk', 'official');
const READ = Symbol.for('read');
const WRITE = Symbol.for('write');

/* eslint-disable @typescript-eslint/no-explicit-any */

// Runs the Apache Thrift compiler over the bench schema; returns the generated module and the compiler's version.
function thriftGenerated(): { types: any; compiler: string } {
  fs.mkdirSync(OFFICIAL, { recursive: true });
  const idl = 'scripts/bench/official/serializer.thrift';
  const out = path.relative(ROOT, OFFICIAL).replace(/\\/g, '/');
  const native = spawnSync('thrift', ['--version'], { encoding: 'utf8' });
  let compiler: string;
  if (native.status === 0) {
    compiler = native.stdout.trim();
    const run = spawnSync('thrift', ['--gen', 'js:node', '-o', out, idl], { cwd: ROOT, encoding: 'utf8' });
    if (run.status !== 0) throw new Error(`thrift compiler failed:\n${run.stdout}\n${run.stderr}`);
  } else {
    // Windows without a native thrift: the compiler of the WSL distribution, on the same tree
    const mount = `/mnt/${ROOT[0]!.toLowerCase()}${ROOT.slice(2).replace(/\\/g, '/')}`;
    const run = spawnSync('wsl', ['-e', 'sh', '-c', `cd '${mount}' && thrift --version && thrift --gen js:node -o '${out}' '${idl}'`], { encoding: 'utf8' });
    if (run.status !== 0) throw new Error(`no thrift compiler on PATH or in WSL:\n${run.stdout}\n${run.stderr}`);
    compiler = `${run.stdout.replace(/\0/g, '').trim().split('\n')[0]} (WSL)`;
  }
  // eslint-disable-next-line @typescript-eslint/no-var-requires
  return { types: require(path.join(OFFICIAL, 'gen-nodejs', 'serializer_types.js')), compiler };
}

// ── harness: the bench host's (batch of calls per sample, median latency), heap by V8's profiler ──

// Heap bytes one call allocates, by V8's sampling heap profiler with collected objects counted: what a call
// allocates, not what happens to be alive at the end (a heapUsed difference loses whatever a scavenge freed).
const session = new inspector.Session();
session.connect();
function post<T>(method: string, params?: object): Promise<T> {
  return new Promise((resolve, reject) => {
    session.post(method, params, (error: Error | null, result?: object) => (error ? reject(error) : resolve(result as T)));
  });
}
interface HeapNode { selfSize: number; children: HeapNode[] }
async function allocated(work: () => unknown): Promise<number> {
  for (let i = 0; i < 2000; i += 1) work();
  await post('HeapProfiler.startSampling', { samplingInterval: 65536, includeObjectsCollectedByMajorGC: true, includeObjectsCollectedByMinorGC: true });
  let calls = 0;
  for (const until = performance.now() + 300; performance.now() < until; ) {
    for (let i = 0; i < 256; i += 1) work();
    calls += 256;
  }
  const { profile } = await post<{ profile: { head: HeapNode } }>('HeapProfiler.stopSampling');
  const size = (node: HeapNode): number => node.selfSize + node.children.reduce((sum, child) => sum + size(child), 0);
  return Math.round(size(profile.head) / calls);
}

function batchSize(work: () => unknown): number {
  for (let n = 1; ; n *= 2) {
    const start = performance.now();
    for (let i = 0; i < n; i += 1) work();
    if (performance.now() - start >= 0.5) return n;
  }
}

async function opsPerSecond(work: () => unknown, budgetMs: number): Promise<number> {
  const n = batchSize(work);
  const bench = new Bench({ time: budgetMs, warmupTime: Math.max(100, budgetMs / 5) });
  bench.add('work', () => { for (let i = 0; i < n; i += 1) work(); });
  await bench.run();
  const result = bench.tasks[0]!.result as { state: string; latency: { p50: number } };
  if (result.state !== 'completed') throw new Error(`tinybench: ${result.state}`);
  return (1000 * n) / result.latency.p50;
}

interface Row { record: string; codec: string; bytes: number; pack: number; unpack: number; packAlloc: number; unpackAlloc: number }

function rate(x: number): string { return x >= 1e6 ? `${(x / 1e6).toFixed(2)}M` : `${Math.round(x / 1e3)}K`; }

async function main(): Promise<void> {
  const msAt = process.argv.indexOf('--ms');
  const budgetMs = msAt > 0 ? Number(process.argv[msAt + 1]) : 250;
  const typescript = process.argv.includes('--typescript');
  const ext = typescript ? 'ts' : 'js';
  const stage = path.join(ROOT, 'test-output', 'bench', 'serializer-deuk', typescript ? 'typescript' : 'javascript', 'src');
  if (!fs.existsSync(path.join(stage, `sercat.codec.${ext}`))) throw new Error('no bench stage: run npm run bench -- --lang javascript first');
  const load = (file: string): Promise<any> => import(pathToFileURL(path.join(stage, file)).href);
  const runtime = await load(`dp_serializer.${ext}`);
  const codecs = await load(`sercat.codec.${ext}`);
  const classes = await load(`sercat.${ext}`);

  const plans = bindSchema(loadSchema(path.join(ROOT, 'test', 'fixtures', 'idl', 'serializer.deuk')));
  const generated = thriftGenerated();
  const rows: Row[] = [];
  const notes: string[] = [];

  for (const plan of plans) {
    const leaf = plan.name.split('.').pop()!;
    const value = sampleRecord(plan, plan.name.length, false, 0);
    const codec = codecs[`${leaf}Codec`];
    const make = (): unknown => new classes[leaf]();
    const ours = codec.read(make(), runtime.createReader('dppack', new runtime.DpInput(oracleEncode('dppack', plan, value))));
    const oursBytes = (format: string): Uint8Array => { const out = new runtime.DpOutput(); codec.write(ours, runtime.createWriter(format, out)); return out.toBytes(); };

    const measure = async (name: string, pack: () => Uint8Array, unpackOf: (data: Uint8Array) => () => unknown): Promise<Row> => {
      const data = pack();
      const unpack = unpackOf(data);
      unpack();
      const row: Row = {
        record: leaf, codec: name, bytes: data.length,
        pack: await opsPerSecond(pack, budgetMs), unpack: await opsPerSecond(unpack, budgetMs),
        packAlloc: await allocated(pack), unpackAlloc: await allocated(unpack),
      };
      rows.push(row);
      console.error(`[official] ${leaf} ${name}`);
      return row;
    };

    // the codec's own entry points (dppack = its dedicated path)
    const oursFormat = (format: string): Promise<Row> => measure(
      `${format} (DeukPack)`,
      () => codec.pack(ours, format),
      (data) => () => codec.unpack(data, format),
    );
    // The thrift-generated object carries the same value: it reads the bytes our xtbinary codec wrote.
    const thriftFormat = async (label: string, format: string, Protocol: any): Promise<void> => {
      const Type = generated.types[leaf];
      const obj = new Type();
      obj[READ](new thrift.TBinaryProtocol(new thrift.TFramedTransport(Buffer.from(oursBytes('xtbinary')))));
      const row = await measure(
        label,
        () => {
          let captured: Buffer = Buffer.alloc(0);
          const transport = new thrift.TBufferedTransport(undefined, (message: Buffer) => { captured = message; });
          obj[WRITE](new Protocol(transport));
          transport.flush();
          return captured;
        },
        (data) => () => { const fresh = new Type(); fresh[READ](new Protocol(new thrift.TFramedTransport(data))); return fresh; },
      );
      const mine = oursBytes(format).length;
      if (row.bytes !== mine) notes.push(`${leaf} ${label}: ${row.bytes} B, ours ${mine} B`);
    };

    await oursFormat('dppack');
    await oursFormat('xtbinary');
    await thriftFormat('TBinaryProtocol (Apache Thrift)', 'xtbinary', thrift.TBinaryProtocol);
    await oursFormat('xtcompact');
    await thriftFormat('TCompactProtocol (Apache Thrift)', 'xtcompact', thrift.TCompactProtocol);
    if (plan.proto) {
      await oursFormat('xpb');
      const { type, message } = protobufjsMessage(plan, value);
      await measure('protobufjs', () => type.encode(message).finish(), (data) => () => type.decode(data));
    }
  }

  const version = (name: string): string => JSON.parse(fs.readFileSync(path.join(ROOT, 'node_modules', name, 'package.json'), 'utf8')).version;
  console.log(`Node.js ${process.version}, ${generated.compiler} compiler, npm thrift ${version('thrift')}, protobufjs ${version('protobufjs')}, tinybench median, ${budgetMs} ms per measurement\n`);
  console.log('| record | codec | bytes | pack ops/s | unpack ops/s | pack heap B | unpack heap B |');
  console.log('|---|---|---:|---:|---:|---:|---:|');
  for (const r of rows) console.log(`| ${r.record} | ${r.codec} | ${r.bytes} | ${rate(r.pack)} | ${rate(r.unpack)} | ${r.packAlloc} | ${r.unpackAlloc} |`);

  const records = [...new Set(rows.map((r) => r.record))];
  for (const mine of ['dppack (DeukPack)']) for (const name of ['', 'TBinaryProtocol (Apache Thrift)', 'TCompactProtocol (Apache Thrift)', 'protobufjs']) {
    if (name === '') {
      console.log(`\n| ${mine} vs official (pack / unpack speed, heap) | Point | Flat | Bundles | Tree |`);
      console.log('|---|---:|---:|---:|---:|');
      continue;
    }
    const cells = records.map((record) => {
      const dp = rows.find((r) => r.record === record && r.codec === mine)!;
      const other = rows.find((r) => r.record === record && r.codec === name);
      if (!other) return '';
      const x = (a: number, b: number): string => `×${(a / b).toFixed(1)}`;
      return `${x(dp.pack, other.pack)} / ${x(dp.unpack, other.unpack)}, heap ${x(other.packAlloc, Math.max(1, dp.packAlloc))} / ${x(other.unpackAlloc, Math.max(1, dp.unpackAlloc))}`;
    });
    console.log(`| ${name} | ${cells.join(' | ')} |`);
  }
  if (notes.length > 0) console.log(`\nbyte counts that differ from ours:\n${notes.map((n) => `- ${n}`).join('\n')}`);
  fs.writeFileSync(path.join(OFFICIAL, typescript ? 'official-typescript.json' : 'official-node.json'), JSON.stringify({ rows, notes }, null, 2));
}

main().catch((error) => { console.error(error); process.exit(1); });
