'use strict';

const fs = require('fs');
const { libraryProject } = require('./dotnet');
const path = require('path');

function listFiles(dir, extension) {
  const found = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      found.push(...listFiles(full, extension));
    } else if (entry.name.endsWith(extension)) {
      found.push(full);
    }
  }
  return found.sort();
}

const TSC = path.join(__dirname, '..', '..', 'node_modules', '.bin', 'tsc');

const COMPILERS = new Map([
  ['typescript', {
    extension: '.ts',
    describe: 'tsc --noEmit -p',
    command: (files, dir) => ({
      argv: [TSC, '--noEmit', '-p', path.join(dir, 'tsconfig.json')],
      perFile: false,
      prepare: () => {
        fs.writeFileSync(
          path.join(dir, 'tsconfig.json'),
          JSON.stringify({
            compilerOptions: {
              target: 'ES2022',
              module: 'ES2022',
              moduleResolution: 'bundler',
              strict: true,
              noEmit: true,
              skipLibCheck: true,
            },
            files: files.map((file) => path.basename(file)),
          }, null, 2),
          'utf8',
        );
      },
    }),
  }],
  ['javascript', {
    extension: '.js',
    describe: 'node --check',
    command: (files) => ({ argv: ['node', '--check', ...files], perFile: true }),
  }],
  ['python', {
    extension: '.py',
    describe: 'uv run python -m compileall',
    command: (files, dir) => ({
      argv: ['uv', 'run', 'python', '-m', 'compileall', '-q', dir],
      perFile: false,
      unused: files,
    }),
  }],
  ['csharp', {
    extension: '.cs',
    describe: 'dotnet build (netstandard2.1 + installed runtime)',
    command: (files, dir) => ({
      argv: ['dotnet', 'build', '--nologo', '-v', 'quiet', dir],
      perFile: false,
      prepare: () => {
        fs.writeFileSync(path.join(dir, 'catalog.csproj'), libraryProject(), 'utf8');
      },
    }),
  }],
  ['cpp', {
    extension: '.hpp',
    describe: 'cmake --build (C++20)',
    command: (files, dir) => ({
      argv: ['cmake', '--build', path.join(dir, 'build')],
      perFile: false,
      prepare: () => {
        const includes = files
          .map((file) => `#include "${path.basename(file)}"`)
          .join('\n');
        fs.writeFileSync(path.join(dir, 'all.cpp'), `${includes}\nint main() { return 0; }\n`, 'utf8');
        fs.writeFileSync(
          path.join(dir, 'CMakeLists.txt'),
          [
            'cmake_minimum_required(VERSION 3.16)',
            'project(deukpack_compile_gate LANGUAGES CXX)',
            'set(CMAKE_CXX_STANDARD 20)',
            'set(CMAKE_CXX_STANDARD_REQUIRED ON)',
            'add_compile_options($<$<CXX_COMPILER_ID:MSVC>:/utf-8>)',
            'include_directories(${CMAKE_SOURCE_DIR})',
            'add_executable(compile_gate all.cpp)',
          ].join('\n'),
          'utf8',
        );
      },
      configure: ['cmake', '-S', dir, '-B', path.join(dir, 'build')],
    }),
  }],
]);

module.exports = { COMPILERS, listFiles };
