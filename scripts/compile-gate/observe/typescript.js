'use strict';

const path = require('path');

module.exports = {
  sourceExtensions: ['.ts'],
  run: (workDir, root) => [
    'node',
    path.join(root, 'node_modules', 'tsx', 'dist', 'cli.mjs'),
    path.join(workDir, 'dp_observe.ts'),
  ],
};
