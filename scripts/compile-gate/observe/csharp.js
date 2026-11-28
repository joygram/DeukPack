'use strict';

const fs = require('fs');
const path = require('path');
const { hostProject } = require('../dotnet');

module.exports = {
  sourceExtensions: ['.cs'],
  prepare: (workDir) => {
    fs.writeFileSync(
      path.join(workDir, 'dp_observe.csproj'),
      hostProject(),
      'utf8',
    );
  },
  run: (workDir) => ['dotnet', 'run', '--project', workDir],
};
