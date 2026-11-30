// dppack against the official libraries on .NET: Google.Protobuf and Apache Thrift, same records and values as
// the bench host. This script generates the official code, builds one executable against the bench stage's
// generated library, and runs it:
//   official/csharp/gen         code protoc generated (--csharp_out) from the schema's proto3 definition
//   official/csharp/gen-netstd  code the Apache Thrift compiler generated from official/serializer.thrift
// Needs the stage (npm run bench -- --lang csharp), dotnet, protoc (PATH, mise, or WSL) and the thrift compiler
// (PATH or WSL).
// Run: npx tsx scripts/bench/official-csharp.ts
import * as fs from 'fs';
import * as path from 'path';
import { spawnSync } from 'child_process';
import { loadSchema } from '../../src/idl-codegen/Generator';
import { bindSchema, protoText } from '../compile-gate/serializer-gate';

// eslint-disable-next-line @typescript-eslint/no-var-requires
const { runtimeTargetFramework } = require('../compile-gate/dotnet');

const ROOT = path.resolve(__dirname, '..', '..');
const OFFICIAL = path.join(ROOT, 'test-output', 'bench', 'serializer-deuk', 'official');
const HOME = path.join(OFFICIAL, 'csharp');
const APACHE_THRIFT = '0.22.0';
const relative = (file: string): string => path.relative(ROOT, file).replace(/\\/g, '/');
const mount = `/mnt/${ROOT[0]!.toLowerCase()}${ROOT.slice(2).replace(/\\/g, '/')}`;

function sh(command: string, args: readonly string[], cwd = ROOT): { status: number; out: string } {
  const run = spawnSync(command, args, { cwd, encoding: 'utf8', shell: process.platform === 'win32' });
  return { status: run.status ?? 1, out: `${run.stdout ?? ''}${run.stderr ?? ''}`.replace(/\0/g, '') };
}

// protoc over the proto file; returns its version line. PATH first, then mise's install, then WSL.
function protoc(proto: string, outDir: string): string {
  const args = [`--proto_path=${relative(path.dirname(proto))}`, `--csharp_out=${relative(outDir)}`, path.basename(proto)];
  const candidates: string[] = ['protoc'];
  const mise = sh('mise', ['where', 'protobuf']);
  if (mise.status === 0) candidates.push(`"${path.join(mise.out.trim().split('\n').pop()!.trim(), 'bin', 'protoc')}"`);
  for (const tool of candidates) {
    const version = sh(tool, ['--version']);
    if (version.status !== 0 || !/libprotoc/.test(version.out)) continue;
    const run = sh(tool, args);
    if (run.status !== 0) throw new Error(`protoc failed:\n${run.out}`);
    return version.out.trim();
  }
  const run = sh('wsl', ['-e', 'sh', '-c', `"cd '${mount}' && protoc --version && protoc ${args.join(' ')}"`]);
  if (run.status !== 0) throw new Error(`no protoc on PATH, in mise or in WSL:\n${run.out}`);
  return `${run.out.trim().split('\n')[0]} (WSL)`;
}

function thrift(outDir: string): string {
  const idl = 'scripts/bench/official/serializer.thrift';
  const native = sh('thrift', ['--version']);
  if (native.status === 0) {
    const run = sh('thrift', ['--gen', 'netstd', '-o', relative(outDir), idl]);
    if (run.status !== 0) throw new Error(`thrift compiler failed:\n${run.out}`);
    return native.out.trim();
  }
  const run = sh('wsl', ['-e', 'sh', '-c', `"cd '${mount}' && thrift --version && thrift --gen netstd -o '${relative(outDir)}' '${idl}'"`]);
  if (run.status !== 0) throw new Error(`no thrift compiler on PATH or in WSL:\n${run.out}`);
  return `${run.out.trim().split('\n')[0]} (WSL)`;
}

function main(): void {
  const stage = path.join(ROOT, 'test-output', 'bench', 'serializer-deuk', 'csharp');
  const library = path.join(stage, 'src', 'lib', 'dp_generated.csproj');
  if (!fs.existsSync(library)) throw new Error('no bench stage: run npm run bench -- --lang csharp first');

  bindSchema(loadSchema(path.join(ROOT, 'test', 'fixtures', 'idl', 'serializer.deuk')));
  fs.rmSync(HOME, { recursive: true, force: true });
  fs.mkdirSync(path.join(HOME, 'gen'), { recursive: true });
  const proto = path.join(OFFICIAL, 'serializer.proto');
  fs.writeFileSync(proto, protoText());

  const protocVersion = protoc(proto, path.join(HOME, 'gen'));
  const thriftVersion = thrift(HOME);
  // Google.Protobuf of the compiler's own release: libprotoc 35.1 -> 3.35.1, libprotoc 3.21.12 -> 3.21.12
  const numbers = /libprotoc (\d+(?:\.\d+)+)/.exec(protocVersion)![1]!;
  const googleProtobuf = numbers.startsWith('3.') ? numbers : `3.${numbers}`;
  console.log(`protoc: ${protocVersion}; Apache Thrift compiler: ${thriftVersion}`);

  fs.copyFileSync(path.join(ROOT, 'scripts', 'bench', 'official', 'BenchCsharp.cs'), path.join(HOME, 'BenchCsharp.cs'));
  // The thrift compiler's netstd output is guarded to netstandard2.x (its net8 / net9 variants to exactly that
  // runtime), so it builds as its own netstandard2.1 library and the executable references it.
  const thriftHome = path.join(HOME, 'thrift');
  fs.mkdirSync(thriftHome, { recursive: true });
  fs.renameSync(path.join(HOME, 'gen-netstd'), path.join(thriftHome, 'gen-netstd'));
  fs.writeFileSync(path.join(thriftHome, 'ThriftGenerated.csproj'), [
    '<Project Sdk="Microsoft.NET.Sdk">',
    '  <PropertyGroup>',
    '    <TargetFramework>netstandard2.1</TargetFramework>',
    '    <LangVersion>latest</LangVersion>',
    '    <Nullable>disable</Nullable>',
    '  </PropertyGroup>',
    '  <ItemGroup>',
    `    <PackageReference Include="ApacheThrift" Version="${APACHE_THRIFT}" />`,
    '  </ItemGroup>',
    '</Project>',
  ].join('\n'));
  fs.writeFileSync(path.join(HOME, 'BenchCsharp.csproj'), [
    '<Project Sdk="Microsoft.NET.Sdk">',
    '  <PropertyGroup>',
    '    <OutputType>Exe</OutputType>',
    `    <TargetFramework>${runtimeTargetFramework()}</TargetFramework>`,
    '    <LangVersion>latest</LangVersion>',
    '    <Nullable>enable</Nullable>',
    '    <NoWarn>$(NoWarn);CS8981;CS8632</NoWarn>',
    '    <EnableDefaultCompileItems>false</EnableDefaultCompileItems>',
    '  </PropertyGroup>',
    '  <ItemGroup>',
    '    <Compile Include="BenchCsharp.cs" />',
    '    <Compile Include="gen/**/*.cs" />',
    `    <ProjectReference Include="${path.relative(HOME, library)}" />`,
    '    <ProjectReference Include="thrift/ThriftGenerated.csproj" />',
    `    <PackageReference Include="Google.Protobuf" Version="${googleProtobuf}" />`,
    `    <PackageReference Include="ApacheThrift" Version="${APACHE_THRIFT}" />`,
    '  </ItemGroup>',
    '</Project>',
  ].join('\n'));
  const build = sh('dotnet', ['build', '--nologo', '-v', 'quiet', '-c', 'Release', path.join(HOME, 'BenchCsharp.csproj')], HOME);
  if (build.status !== 0) throw new Error(`dotnet build failed:\n${build.out}`);
  const run = spawnSync('dotnet', [path.join(HOME, 'bin', 'Release', runtimeTargetFramework(), 'BenchCsharp.dll'), stage], { cwd: HOME, encoding: 'utf8' });
  process.stdout.write(run.stdout);
  if (run.status !== 0) {
    process.stderr.write(run.stderr);
    process.exit(run.status ?? 1);
  }
}

main();
