'use strict';

const fs = require('fs');
const path = require('path');

module.exports = {
  sourceExtensions: ['.py'],
  prepare: (workDir) => {
    const pkgDir = path.join(workDir, 'dp_observe_pkg');
    fs.mkdirSync(pkgDir, { recursive: true });
    for (const entry of fs.readdirSync(workDir)) {
      if (entry.endsWith('.py')) {
        fs.renameSync(path.join(workDir, entry), path.join(pkgDir, entry));
      }
    }
    fs.writeFileSync(path.join(pkgDir, '__init__.py'), '', 'utf8');
  },
  run: () => ['uv', 'run', '--with', 'pydantic~=2.0', 'python', '-m', 'dp_observe_pkg.dp_observe'],
};
