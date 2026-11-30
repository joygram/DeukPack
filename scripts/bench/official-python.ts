// dppack against the official libraries on CPython: protobuf (google.protobuf) and Apache Thrift, same records
// and values as the bench host. This script prepares what the Python side needs and runs it:
//   official/serializer.pbdesc.json  the proto3 messages of the schema (built into a descriptor pool; no protoc)
//   official/gen-py                  code the Apache Thrift compiler generated from official/serializer.thrift
// Needs the stage (npm run bench -- --lang python), uv, and the thrift compiler (PATH, or WSL).
// Run: npx tsx scripts/bench/official-python.ts
import * as fs from 'fs';
import * as path from 'path';
import { spawnSync } from 'child_process';
import type { CanonicalObjectSchema } from '../../src/idl-codegen/contracts/CanonicalObjectSchema';
import { generate, loadSchema } from '../../src/idl-codegen/Generator';
import { generatePythonNativeObjects, PY_NATIVE_OBJECTS_MODULE } from '../../src/idl-codegen/serializer/python/PythonNativeObjects';
import type { SerNode } from '../../src/idl-codegen/serializer/SerializerPlan';
import { bindSchema } from '../compile-gate/serializer-gate';

const ROOT = path.resolve(__dirname, '..', '..');
const OFFICIAL = path.join(ROOT, 'test-output', 'bench', 'serializer-deuk', 'official');
const PROTO_SCALARS: Readonly<Record<string, string>> = {
  bool: 'bool', i8: 'int32', u8: 'uint32', i16: 'int32', u16: 'uint32', i32: 'int32', u32: 'uint32',
  i64: 'int64', u64: 'uint64', f32: 'float', f64: 'double', string: 'string', binary: 'bytes',
};
const pbName = (qualified: string): string => qualified.replace(/::|\./g, '_');

function thriftGenerate(): string {
  const idl = 'scripts/bench/official/serializer.thrift';
  const out = path.relative(ROOT, OFFICIAL).replace(/\\/g, '/');
  const native = spawnSync('thrift', ['--version'], { encoding: 'utf8' });
  if (native.status === 0) {
    const run = spawnSync('thrift', ['--gen', 'py', '-o', out, idl], { cwd: ROOT, encoding: 'utf8' });
    if (run.status !== 0) throw new Error(`thrift compiler failed:\n${run.stdout}\n${run.stderr}`);
    return native.stdout.trim();
  }
  // Windows without a native thrift: the compiler of the WSL distribution, on the same tree
  const mount = `/mnt/${ROOT[0]!.toLowerCase()}${ROOT.slice(2).replace(/\\/g, '/')}`;
  const run = spawnSync('wsl', ['-e', 'sh', '-c', `cd '${mount}' && thrift --version && thrift --gen py -o '${out}' '${idl}'`], { encoding: 'utf8' });
  if (run.status !== 0) throw new Error(`no thrift compiler on PATH or in WSL:\n${run.stdout}\n${run.stderr}`);
  return `${run.stdout.replace(/\0/g, '').trim().split('\n')[0]} (WSL)`;
}

// python.native over the bench stage's own models: the generated pyo3 crate (the DeukPack Rust codec and its bridge
// to the pydantic models), built and placed beside dp_native.py. Returns the directory that holds the package.
function nativeCodec(schema: CanonicalObjectSchema, records: readonly string[]): string {
  const home = path.join(OFFICIAL, 'pynative');
  const pkg = path.join(home, 'dp_native_pkg');
  // the models are the stage's generated object modules: one per IDL file, the classes its codecs read and write
  if (records.length === 0) throw new Error('official-python: the schema declares no record');
  const modules = [...new Set([...schema.records, ...schema.enums].map((item) => `dp_ser_pkg.${item.sourceModule}`))];
  const sources = generate(schema, 'python', {
    templateRoot: path.join(ROOT, 'templates'),
    serializer: true,
    pythonBind: { models: modules, scalarChoice: [], native: true },
  });
  for (const source of sources) {
    const file = path.join(pkg, source.path);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, source.content);
  }
  if (!fs.existsSync(path.join(pkg, '__init__.py'))) fs.writeFileSync(path.join(pkg, '__init__.py'), '');
  const target = path.join(home, 'target');
  const build = spawnSync(
    'cargo',
    ['build', '--release', '--quiet', '--manifest-path', path.join(pkg, 'native', 'Cargo.toml'), '--target-dir', target],
    { cwd: ROOT, stdio: 'inherit', shell: process.platform === 'win32' },
  );
  if (build.status !== 0) throw new Error('python.native crate failed to build');
  // the cdylib's name differs per platform; the extension module's is .pyd (windows) or .abi3.so
  const built = process.platform === 'win32' ? 'dp_native_ext.dll' : process.platform === 'darwin' ? 'libdp_native_ext.dylib' : 'libdp_native_ext.so';
  const placed = process.platform === 'win32' ? 'dp_native_ext.pyd' : 'dp_native_ext.abi3.so';
  fs.copyFileSync(path.join(target, 'release', built), path.join(pkg, placed));
  return home;
}

// python native objects (no pydantic): the generated pyo3 crate whose classes hold the Rust records, built and
// placed as an importable module. Returns the directory that holds it.
function nativeObjects(schema: CanonicalObjectSchema): string {
  const home = path.join(OFFICIAL, 'pynative-obj');
  for (const source of generatePythonNativeObjects(schema, path.join(ROOT, 'templates'))) {
    const file = path.join(home, source.path);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, source.content);
  }
  const target = path.join(home, 'target');
  const build = spawnSync(
    'cargo',
    ['build', '--release', '--quiet', '--manifest-path', path.join(home, 'native', 'Cargo.toml'), '--target-dir', target],
    { cwd: ROOT, stdio: 'inherit', shell: process.platform === 'win32' },
  );
  if (build.status !== 0) throw new Error('python native objects crate failed to build');
  const name = PY_NATIVE_OBJECTS_MODULE;
  const built = process.platform === 'win32' ? `${name}.dll` : process.platform === 'darwin' ? `lib${name}.dylib` : `lib${name}.so`;
  fs.copyFileSync(path.join(target, 'release', built), path.join(home, process.platform === 'win32' ? `${name}.pyd` : `${name}.abi3.so`));
  return home;
}

function main(): void {
  const stage = path.join(ROOT, 'test-output', 'bench', 'serializer-deuk', 'python', 'src');
  if (!fs.existsSync(path.join(stage, 'dp_ser_pkg'))) throw new Error('no bench stage: run npm run bench -- --lang python first');
  fs.mkdirSync(OFFICIAL, { recursive: true });

  const schema = loadSchema(path.join(ROOT, 'test', 'fixtures', 'idl', 'serializer.deuk'));
  const plans = bindSchema(schema);
  const recordName = new Map(plans.flatMap((plan) => [[plan.name, plan.name], [plan.name.replace(/\./g, '::'), plan.name]] as [string, string][]));
  const enumName = new Map(schema.enums.flatMap((item) => [[item.qualifiedName.replace(/::/g, '.'), item.qualifiedName], [item.qualifiedName, item.qualifiedName], [item.name, item.qualifiedName]] as [string, string][]));
  const typeOf = (node: SerNode): unknown => {
    if (node.kind === 'scalar') return { kind: 'scalar', proto: PROTO_SCALARS[node.op] };
    if (node.kind === 'enum') return { kind: 'enum', name: pbName(enumName.get(node.typeName) ?? node.typeName) };
    if (node.kind === 'record') return { kind: 'message', name: pbName(recordName.get(node.typeName) ?? node.typeName) };
    throw new Error('official-python: a collection has no proto element type');
  };
  const described = {
    enums: schema.enums.map((item) => ({
      name: pbName(item.qualifiedName),
      // proto3: the zero member first
      values: [...item.values]
        .sort((a, b) => (a.integer.decimal === '0' ? -1 : b.integer.decimal === '0' ? 1 : 0))
        .map((value) => ({ name: `${pbName(item.qualifiedName)}_${value.name}`, number: Number(value.integer.decimal) })),
    })),
    messages: plans.filter((plan) => plan.proto).map((plan) => ({
      name: pbName(plan.name),
      record: plan.name,
      fields: plan.fields.map((field) => {
        const node = field.node;
        if (node.kind === 'map') throw new Error(`official-python: ${plan.name}.${field.schemaName} is a map (not described here)`);
        const repeated = node.kind === 'list' || node.kind === 'set';
        return {
          name: field.schemaName,
          id: field.id,
          repeated,
          optional: !repeated && field.cardinality === 'optional' && node.kind !== 'record',
          unpacked: repeated && field.unpacked,
          type: typeOf(repeated ? (node as { element: SerNode }).element : node),
        };
      }),
    })),
  };
  fs.writeFileSync(path.join(OFFICIAL, 'serializer.pbdesc.json'), JSON.stringify(described, null, 2));

  const compiler = thriftGenerate();
  console.log(`Apache Thrift compiler: ${compiler}`);
  const native = nativeCodec(schema, plans.map((plan) => plan.name));
  const objects = nativeObjects(schema);
  const run = spawnSync(
    'uv',
    ['run', '--with', 'pydantic~=2.0', '--with', 'protobuf', '--with', 'thrift', 'python', path.join(ROOT, 'scripts', 'bench', 'official', 'bench_python.py'), stage, OFFICIAL, native, objects],
    { cwd: ROOT, encoding: 'utf8', shell: process.platform === 'win32' },
  );
  process.stdout.write(run.stdout);
  if (run.status !== 0) {
    process.stderr.write(run.stderr);
    process.exit(run.status ?? 1);
  }
}

main();
