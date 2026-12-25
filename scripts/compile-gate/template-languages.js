'use strict';

const fs = require('node:fs');
const path = require('node:path');

// sql-scan is the C# build tool, not a language backend.
module.exports = fs.readdirSync(path.join(__dirname, '..', '..', 'templates'), { withFileTypes: true })
  .filter(entry => entry.isDirectory() && entry.name !== 'sql-scan')
  .map(entry => entry.name)
  .sort();
