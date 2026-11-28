'use strict';

const fs = require('fs');
const path = require('path');

module.exports = {
  sourceExtensions: ['.js'],
  prepare: (workDir) => {
    fs.writeFileSync(
      path.join(workDir, 'package.json'),
      JSON.stringify({ type: 'module' }, null, 2),
      'utf8',
    );
  },
  run: (workDir) => ['node', path.join(workDir, 'dp_observe.js')],
};
