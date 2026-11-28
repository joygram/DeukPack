'use strict';

const { spawnSync } = require('child_process');

// C# targets: generated code must build for netstandard2.1 (Unity and older runtimes) and for the
// runtime of whichever .NET SDK is installed. Executables (gate hosts) run on that installed runtime.
const LIBRARY_STANDARD = 'netstandard2.1';
const LANG_VERSION = '9.0';

let cachedRuntime;

function runtimeTargetFramework() {
  if (cachedRuntime) return cachedRuntime;
  const probe = spawnSync('dotnet', ['--version'], { encoding: 'utf8', shell: true });
  const major = /^(\d+)\./m.exec(probe.stdout || '');
  if (probe.status !== 0 || !major) {
    throw new Error(`[dotnet] no usable .NET SDK: ${(probe.stdout || '') + (probe.stderr || '')}`);
  }
  cachedRuntime = `net${major[1]}.0`;
  return cachedRuntime;
}

function libraryProject() {
  return [
    '<Project Sdk="Microsoft.NET.Sdk">',
    '  <PropertyGroup>',
    `    <TargetFrameworks>${LIBRARY_STANDARD};${runtimeTargetFramework()}</TargetFrameworks>`,
    `    <LangVersion>${LANG_VERSION}</LangVersion>`,
    '    <Nullable>enable</Nullable>',
    '    <CodePage>65001</CodePage>',
    '    <EnableDefaultCompileItems>true</EnableDefaultCompileItems>',
    '  </PropertyGroup>',
    '</Project>',
  ].join('\n');
}

// packages: [[name, version], ...] NuGet references (the benchmark host's BenchmarkDotNet)
function hostProject(libraryProjectPath, packages = []) {
  return [
    '<Project Sdk="Microsoft.NET.Sdk">',
    '  <PropertyGroup>',
    '    <OutputType>Exe</OutputType>',
    `    <TargetFramework>${runtimeTargetFramework()}</TargetFramework>`,
    `    <LangVersion>${LANG_VERSION}</LangVersion>`,
    '    <Nullable>enable</Nullable>',
    '    <CodePage>65001</CodePage>',
    '    <EnableDefaultCompileItems>true</EnableDefaultCompileItems>',
    '  </PropertyGroup>',
    ...(libraryProjectPath
      ? ['  <ItemGroup>', `    <ProjectReference Include="${libraryProjectPath}" />`, '  </ItemGroup>']
      : []),
    ...(packages.length > 0
      ? ['  <ItemGroup>', ...packages.map(([name, version]) => `    <PackageReference Include="${name}" Version="${version}" />`), '  </ItemGroup>']
      : []),
    '</Project>',
  ].join('\n');
}

module.exports = { LIBRARY_STANDARD, LANG_VERSION, runtimeTargetFramework, libraryProject, hostProject };
