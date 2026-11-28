'use strict';

const fs = require('fs');
const path = require('path');

function findExecutable(dir) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      const found = findExecutable(full);
      if (found) return found;
    } else if (/^dp_observe(\.exe)?$/.test(entry.name)) {
      return full;
    }
  }
  return null;
}

module.exports = {
  sourceExtensions: ['.hpp'],
  observerExtensions: ['.cpp'],
  prepare: (workDir) => {
    fs.writeFileSync(
      path.join(workDir, 'CMakeLists.txt'),
      [
        'cmake_minimum_required(VERSION 3.16)',
        'project(deukpack_observe_gate LANGUAGES CXX)',
        'set(CMAKE_CXX_STANDARD 20)',
        'set(CMAKE_CXX_STANDARD_REQUIRED ON)',
        'include_directories(${CMAKE_SOURCE_DIR})',
        'add_executable(dp_observe dp_observe.cpp)',
      ].join('\n'),
      'utf8',
    );
  },
  build: (workDir) => [
    ['cmake', '-S', workDir, '-B', path.join(workDir, 'build')],
    ['cmake', '--build', path.join(workDir, 'build')],
  ],
  run: (workDir) => {
    const exe = findExecutable(path.join(workDir, 'build'));
    return [exe ?? path.join(workDir, 'build', 'dp_observe')];
  },
};
