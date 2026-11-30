// dppack against the official libraries in C++: protobuf and Apache Thrift, same records and values as the bench
// host. The libraries, protoc and the thrift compiler are the prebuilt ones of the repo's own vcpkg tree
// (.deukpack-tools/vcpkg-standalone/installed); nothing is built but the generated code and the benchmark.
//   official/cpp/gen      code protoc generated (--cpp_out) from the schema's proto3 definition
//   official/cpp/gen-cpp  code the Apache Thrift compiler generated from official/serializer.thrift
// Needs the stage (npm run bench -- --lang cpp) and cmake with a C++20 compiler.
// Run: npx tsx scripts/bench/official-cpp.ts
import * as fs from 'fs';
import * as path from 'path';
import { spawnSync } from 'child_process';
import { loadSchema } from '../../src/idl-codegen/Generator';
import { bindSchema, protoText } from '../compile-gate/serializer-gate';

const ROOT = path.resolve(__dirname, '..', '..');
const OFFICIAL = path.join(ROOT, 'test-output', 'bench', 'serializer-deuk', 'official');
const HOME = path.join(OFFICIAL, 'cpp');
const VCPKG = path.join(ROOT, '.deukpack-tools', 'vcpkg-standalone');
const TRIPLET = 'x64-windows';
const forward = (file: string): string => file.replace(/\\/g, '/');

function sh(command: string, args: readonly string[], cwd = ROOT): { status: number; out: string } {
  const run = spawnSync(command, args, { cwd, encoding: 'utf8' });
  return { status: run.status ?? 1, out: `${run.stdout ?? ''}${run.stderr ?? ''}` };
}

function main(): void {
  const stage = path.join(ROOT, 'test-output', 'bench', 'serializer-deuk', 'cpp');
  const stageSrc = path.join(stage, 'src');
  if (!fs.existsSync(path.join(stageSrc, 'serializer.codec.cpp'))) throw new Error('no bench stage: run npm run bench -- --lang cpp first');
  const tools = path.join(VCPKG, 'installed', TRIPLET, 'tools');
  const protoc = path.join(tools, 'protobuf', 'protoc.exe');
  const thrift = path.join(tools, 'thrift', 'thrift.exe');
  if (!fs.existsSync(protoc) || !fs.existsSync(thrift)) throw new Error(`no prebuilt protobuf / thrift under ${tools}`);

  bindSchema(loadSchema(path.join(ROOT, 'test', 'fixtures', 'idl', 'serializer.deuk')));
  for (const stale of ['gen', 'gen-cpp']) fs.rmSync(path.join(HOME, stale), { recursive: true, force: true });
  fs.mkdirSync(path.join(HOME, 'gen'), { recursive: true });
  fs.writeFileSync(path.join(HOME, 'serializer.proto'), protoText());
  const protocRun = sh(protoc, ['--proto_path=.', '--cpp_out=gen', 'serializer.proto'], HOME);
  if (protocRun.status !== 0) throw new Error(`protoc failed:\n${protocRun.out}`);
  const thriftRun = sh(thrift, ['--gen', 'cpp', '-o', HOME, path.join(ROOT, 'scripts', 'bench', 'official', 'serializer.thrift')]);
  if (thriftRun.status !== 0) throw new Error(`thrift compiler failed:\n${thriftRun.out}`);

  fs.copyFileSync(path.join(ROOT, 'scripts', 'bench', 'official', 'bench_cpp.cpp'), path.join(HOME, 'bench_cpp.cpp'));
  fs.writeFileSync(path.join(HOME, 'CMakeLists.txt'), [
    'cmake_minimum_required(VERSION 3.16)',
    'project(dp_official_bench LANGUAGES CXX)',
    'set(CMAKE_CXX_STANDARD 20)',
    'set(CMAKE_CXX_STANDARD_REQUIRED ON)',
    'set(CMAKE_CXX_EXTENSIONS OFF)',
    'if(MSVC)',
    '  add_compile_options(/utf-8 /bigobj /MP)',
    'endif()',
    'find_package(Protobuf CONFIG REQUIRED)',
    'find_package(Thrift CONFIG REQUIRED)',
    `set(STAGE "${forward(stageSrc)}")`,
    'add_executable(dp_official_bench bench_cpp.cpp ${STAGE}/dp_serializer.cpp ${STAGE}/serializer.codec.cpp',
    '  gen/serializer.pb.cc gen-cpp/serializer_types.cpp)',
    'target_include_directories(dp_official_bench PRIVATE ${STAGE} gen gen-cpp)',
    'target_link_libraries(dp_official_bench PRIVATE protobuf::libprotobuf thrift::thrift)',
    '',
  ].join('\n'));

  const build = path.join(HOME, 'build');
  const configure = sh('cmake', [
    '-S', HOME, '-B', build,
    `-DCMAKE_TOOLCHAIN_FILE=${forward(path.join(VCPKG, 'scripts', 'buildsystems', 'vcpkg.cmake'))}`,
    `-DVCPKG_TARGET_TRIPLET=${TRIPLET}`, '-DVCPKG_MANIFEST_MODE=OFF', '-DCMAKE_BUILD_TYPE=Release',
  ]);
  if (configure.status !== 0) throw new Error(`cmake configure failed:\n${configure.out}`);
  const compiled = sh('cmake', ['--build', build, '--config', 'Release']);
  if (compiled.status !== 0) throw new Error(`cmake build failed:\n${compiled.out.split('\n').slice(-40).join('\n')}`);

  const info = path.join(VCPKG, 'installed', 'vcpkg', 'info');
  const versionOf = (name: string): string => fs.readdirSync(info).map((file) => new RegExp(`^${name}_([^_]+)_`).exec(file)?.[1]).find(Boolean) ?? '?';
  console.log(`MSVC (cmake Release), protobuf ${versionOf('protobuf')}, thrift ${versionOf('thrift')} (vcpkg prebuilt, ${TRIPLET}), median of 7 calibrated loops\n`);
  const exe = [path.join(build, 'Release', 'dp_official_bench.exe'), path.join(build, 'dp_official_bench.exe')].find((file) => fs.existsSync(file));
  if (!exe) throw new Error('the benchmark executable was not built');
  const run = spawnSync(exe, [stage], { cwd: path.dirname(exe), encoding: 'utf8' });
  process.stdout.write(run.stdout);
  if (run.status !== 0) {
    process.stderr.write(run.stderr);
    process.exit(run.status ?? 1);
  }
}

main();
