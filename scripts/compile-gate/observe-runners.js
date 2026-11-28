'use strict';

const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');

const OBSERVE_SPEC_DIR = path.join(__dirname, 'observe');

function loadObserverSpecs() {
  const specs = new Map();
  for (const entry of fs.readdirSync(OBSERVE_SPEC_DIR)) {
    if (!entry.endsWith('.js')) continue;
    const language = path.basename(entry, '.js');
    specs.set(language, require(path.join(OBSERVE_SPEC_DIR, entry)));
  }
  return specs;
}

function copyByExtension(srcDir, destDir, extensions) {
  if (!fs.existsSync(srcDir)) return;
  for (const entry of fs.readdirSync(srcDir, { withFileTypes: true })) {
    const full = path.join(srcDir, entry.name);
    if (entry.isDirectory()) {
      if (!['obj', 'bin', 'build', 'node_modules'].includes(entry.name)) {
        copyByExtension(full, destDir, extensions);
      }
      continue;
    }
    if (!extensions.some((ext) => entry.name.endsWith(ext))) continue;
    fs.copyFileSync(full, path.join(destDir, entry.name));
  }
}

function runObservation(language, stageDir, root) {
  const specs = loadObserverSpecs();
  const spec = specs.get(language);
  if (!spec) {
    return {
      language,
      placed: false,
      stdout: '',
      stderr: `no observation runner spec declared for ${language}`,
      status: 1,
    };
  }

  const genDir = path.join(stageDir, language);
  const obsDir = path.join(stageDir, `${language}-observe`);
  const workDir = path.join(stageDir, `${language}-run`);

  fs.rmSync(workDir, { recursive: true, force: true });
  fs.mkdirSync(workDir, { recursive: true });
  copyByExtension(genDir, workDir, spec.sourceExtensions);
  copyByExtension(obsDir, workDir, spec.sourceExtensions.concat(spec.observerExtensions ?? []));

  if (!fs.existsSync(obsDir) || fs.readdirSync(obsDir).length === 0) {
    return {
      language,
      placed: false,
      stdout: '',
      stderr: `no generated observation program in ${obsDir}`,
      status: 1,
    };
  }

  if (spec.prepare) {
    spec.prepare(workDir, root);
  }

  const spawn = (argv) =>
    spawnSync(argv[0], argv.slice(1), {
      cwd: workDir,
      encoding: 'utf8',
      shell: true,
      maxBuffer: 64 * 1024 * 1024,
    });

  for (const argv of spec.build ? spec.build(workDir, root) : []) {
    const built = spawn(argv);
    if (built.error || built.status !== 0) {
      return {
        language,
        placed: true,
        stdout: built.stdout ?? '',
        stderr: built.error ? `${argv.join(' ')}: ${built.error.message}` : built.stderr ?? '',
        status: built.status ?? 1,
      };
    }
  }

  const ran = spawn(spec.run(workDir, root));
  if (ran.error) {
    return {
      language,
      placed: true,
      stdout: ran.stdout ?? '',
      stderr: ran.error.message,
      status: 1,
    };
  }

  return {
    language,
    placed: true,
    stdout: ran.stdout ?? '',
    stderr: ran.stderr ?? '',
    status: ran.status ?? 1,
  };
}

const OBSERVE_CLAUSES = ['schemaObserved', 'shapesObserved', 'failFirst'];

function parseObservation(stdout) {
  const clauses = {};
  for (const line of stdout.split(/\r?\n/)) {
    const match = /^\[dp-observe\] (\w+) (ok|fail)$/.exec(line.trim());
    if (match && OBSERVE_CLAUSES.includes(match[1])) {
      clauses[match[1]] = match[2] === 'ok';
    }
  }
  return clauses;
}

module.exports = { loadObserverSpecs, runObservation, parseObservation, OBSERVE_CLAUSES };
