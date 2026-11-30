// dppack against the official libraries in Rust: prost and Apache Thrift, same records and values as the bench
// host. This script assembles one crate and runs it:
//   src/ours/        the bench stage's generated codec (copied, compiled into the same binary)
//   src/serializer.rs  code the Apache Thrift compiler generated from official/serializer.thrift
//   build.rs         prost-build over the schema's proto3 definition (protoc: PATH or mise)
// Needs the stage (npm run bench -- --lang rust), cargo, protoc and the thrift compiler (PATH or WSL).
// Run: npx tsx scripts/bench/official-rust.ts
import * as fs from 'fs';
import * as path from 'path';
import { spawnSync } from 'child_process';
import { loadSchema } from '../../src/idl-codegen/Generator';
import { bindSchema, protoText } from '../compile-gate/serializer-gate';

const ROOT = path.resolve(__dirname, '..', '..');
const OFFICIAL = path.join(ROOT, 'test-output', 'bench', 'serializer-deuk', 'official');
const HOME = path.join(OFFICIAL, 'rust');
const PROST = '0.14';
const THRIFT = '0.17';
const relative = (file: string): string => path.relative(ROOT, file).replace(/\\/g, '/');
const mount = `/mnt/${ROOT[0]!.toLowerCase()}${ROOT.slice(2).replace(/\\/g, '/')}`;

function sh(command: string, args: readonly string[], cwd = ROOT): { status: number; out: string } {
  const run = spawnSync(command, args, { cwd, encoding: 'utf8', shell: process.platform === 'win32' });
  return { status: run.status ?? 1, out: `${run.stdout ?? ''}${run.stderr ?? ''}`.replace(/\0/g, '') };
}

// the protoc prost-build runs: PATH, then mise's install
function protocPath(): { tool: string; version: string } {
  const candidates: string[] = ['protoc'];
  const mise = sh('mise', ['where', 'protobuf']);
  if (mise.status === 0) candidates.push(path.join(mise.out.trim().split('\n').pop()!.trim(), 'bin', process.platform === 'win32' ? 'protoc.exe' : 'protoc'));
  for (const tool of candidates) {
    const version = sh(`"${tool}"`, ['--version']);
    if (version.status === 0 && /libprotoc/.test(version.out)) return { tool, version: version.out.trim() };
  }
  throw new Error('no protoc on PATH or in mise (prost-build needs one on this machine)');
}

function thrift(outDir: string): string {
  const idl = 'scripts/bench/official/serializer.thrift';
  const native = sh('thrift', ['--version']);
  if (native.status === 0) {
    const run = sh('thrift', ['--gen', 'rs', '-out', relative(outDir), idl]);
    if (run.status !== 0) throw new Error(`thrift compiler failed:\n${run.out}`);
    return native.out.trim();
  }
  const run = sh('wsl', ['-e', 'sh', '-c', `"cd '${mount}' && thrift --version && thrift --gen rs -out '${relative(outDir)}' '${idl}'"`]);
  if (run.status !== 0) throw new Error(`no thrift compiler on PATH or in WSL:\n${run.out}`);
  return `${run.out.trim().split('\n')[0]} (WSL)`;
}

function main(): void {
  const stage = path.join(ROOT, 'test-output', 'bench', 'serializer-deuk', 'rust');
  const stageSrc = path.join(stage, 'src', 'src');
  if (!fs.existsSync(path.join(stageSrc, 'dp_codec.rs'))) throw new Error('no bench stage: run npm run bench -- --lang rust first');

  bindSchema(loadSchema(path.join(ROOT, 'test', 'fixtures', 'idl', 'serializer.deuk')));
  const src = path.join(HOME, 'src');
  fs.rmSync(src, { recursive: true, force: true });
  fs.mkdirSync(path.join(src, 'ours'), { recursive: true });
  // the generated codec and model, without the stage's own hosts
  for (const file of fs.readdirSync(stageSrc)) {
    if (['main.rs', 'bench_main.rs', 'dp_gate_diff.rs'].includes(file)) continue;
    fs.copyFileSync(path.join(stageSrc, file), path.join(src, 'ours', file));
  }
  fs.copyFileSync(path.join(ROOT, 'scripts', 'bench', 'official', 'bench_rust.rs'), path.join(src, 'main.rs'));
  fs.writeFileSync(path.join(HOME, 'serializer.proto'), protoText());
  const thriftVersion = thrift(src);
  const protoc = protocPath();

  fs.writeFileSync(path.join(HOME, 'build.rs'), [
    'fn main() {',
    '    prost_build::compile_protos(&["serializer.proto"], &["."]).expect("prost-build");',
    '}',
    '',
  ].join('\n'));
  fs.writeFileSync(path.join(HOME, 'Cargo.toml'), [
    '[package]',
    'name = "dp_official_bench"',
    'version = "0.0.0"',
    'edition = "2021"',
    '',
    '[dependencies]',
    `prost = "${PROST}"`,
    `thrift = "${THRIFT}"`,
    '',
    '[build-dependencies]',
    `prost-build = "${PROST}"`,
    '',
    '# the bench stage\'s own release profile',
    '[profile.release]',
    'opt-level = 2',
    'debug = false',
    '',
  ].join('\n'));

  const env = { ...process.env, PROTOC: protoc.tool };
  const build = spawnSync('cargo', ['build', '--release', '--quiet'], { cwd: HOME, encoding: 'utf8', env, shell: process.platform === 'win32' });
  if (build.status !== 0) throw new Error(`cargo build failed:\n${build.stdout}\n${build.stderr}`);
  const lock = fs.readFileSync(path.join(HOME, 'Cargo.lock'), 'utf8');
  const locked = (name: string): string => new RegExp(`name = "${name}"\\nversion = "([^"]+)"`).exec(lock)?.[1] ?? '?';
  const rustc = sh('rustc', ['--version']).out.trim();
  console.log(`${rustc}, prost ${locked('prost')} (${protoc.version}), thrift ${locked('thrift')} (compiler: ${thriftVersion}), opt-level 2, median of 7 calibrated loops\n`);
  const exe = path.join(HOME, 'target', 'release', process.platform === 'win32' ? 'dp_official_bench.exe' : 'dp_official_bench');
  const run = spawnSync(exe, [stage], { cwd: HOME, encoding: 'utf8' });
  process.stdout.write(run.stdout);
  if (run.status !== 0) {
    process.stderr.write(run.stderr);
    process.exit(run.status ?? 1);
  }
}

main();
