'use strict';

const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');

const ROOT = path.join(__dirname, '..');
const SOURCE_IDL = path.join(ROOT, 'test', 'fixtures', 'idl', 'catalog.deuk');
const ALL_LANGUAGES_DRIVER = path.join(__dirname, 'compile-gate', 'emit-all-languages.ts');
const LANG_STAGE = process.env.DEUKPACK_COMPILE_STAGE
  ? path.resolve(process.env.DEUKPACK_COMPILE_STAGE)
  : path.join(ROOT, 'test-output', 'generated', 'compile-gate-languages');

function fail(message) {
  console.error(`[compile] ${message}`);
  process.exit(1);
}

function resetStage() {
  for (const dir of [LANG_STAGE]) {
    fs.rmSync(dir, { recursive: true, force: true });
    fs.mkdirSync(dir, { recursive: true });
  }
}

const { COMPILERS, listFiles } = require('./compile-gate/language-compilers');

function runTool(argv, cwd) {
  return spawnSync(argv[0], argv.slice(1), {
    cwd,
    encoding: 'utf8',
    shell: true,
    maxBuffer: 64 * 1024 * 1024,
  });
}

function compileLanguage(language, spec) {
  const dir = path.join(LANG_STAGE, language);
  const files = listFiles(dir, spec.extension);

  if (files.length === 0) {
    fail(`${language}: no ${spec.extension} files to compile`);
  }

  const plan = spec.command(files, dir);
  if (plan.prepare) {
    plan.prepare();
  }

  const invocations = plan.perFile
    ? files.map((file) => ['node', '--check', file])
    : [plan.argv];

  if (plan.configure) {
    invocations.unshift(plan.configure);
  }

  for (const argv of invocations) {
    const run = runTool(argv, dir);
    if (run.error) {
      fail(`${language}: ${spec.describe} failed to start: ${run.error.message}`);
    }
    if (run.status !== 0) {
      process.stdout.write(run.stdout || '');
      process.stderr.write(run.stderr || '');
      fail(`${language}: generated objects did not compile (${spec.describe} exited ${run.status})`);
    }
    if (spec.stderrFailPattern && spec.stderrFailPattern.test(run.stderr || '')) {
      process.stderr.write(run.stderr || '');
      fail(`${language}: ${spec.describe} reported a compile error despite exit 0`);
    }
  }

  return files.length;
}

function emitAllLanguages() {
  const run = runTsx([ALL_LANGUAGES_DRIVER, SOURCE_IDL, LANG_STAGE]);
  if (run.error) {
    fail(`language emit failed to start: ${run.error.message}`);
  }
  process.stderr.write(run.stderr);
  if (run.status !== 0) {
    process.stdout.write(run.stdout);
    fail(`language emit exited ${run.status}`);
  }
  return JSON.parse(run.stdout);
}

function runTsx(argv) {
  const tsx = path.join(ROOT, 'node_modules', 'tsx', 'dist', 'cli.mjs');
  if (!fs.existsSync(tsx)) {
    fail(`tsx runner not found: ${tsx}`);
  }
  return spawnSync(process.execPath, [tsx, ...argv], {
    cwd: ROOT,
    encoding: 'utf8',
    maxBuffer: 64 * 1024 * 1024,
  });
}


resetStage();

if (!fs.existsSync(SOURCE_IDL)) {
  fail(`source idl not found: ${SOURCE_IDL}`);
}

const allLanguages = emitAllLanguages();

// Exercise the Go CLI target and its shipped dppack runtime against an independent wire vector.
const goDir = path.join(LANG_STAGE, 'go-dppack');
const goEmit = runTsx([path.join(ROOT, 'src/cli/main.ts'), 'gen', SOURCE_IDL, '--lang', 'go', '--out', goDir]);
if (goEmit.status !== 0) fail(goEmit.stderr || 'Go generation failed');
fs.copyFileSync(path.join(__dirname, 'compile-gate', 'go_dppack_test.go'), path.join(goDir, 'dp_codec_test.go'));
const goCheck = runTool(['go', 'test', 'dp_model.go', 'dp_codec.go', 'dp_codec_test.go'], goDir);
if (goCheck.status !== 0) fail(goCheck.stdout + goCheck.stderr);
console.log('[compile] Go models and dppack wire vectors passed');


// What the fixture must reach is the whole space, not a recorded snapshot of it: every schema kind the
// object contract names, every cardinality, and every language that owns a template directory.
// A language whose records come out of its serializer backend (rust: model and codec are one emission) has no
// standalone object stage; its serializer gate below builds and runs them.
// Native targets are verified through their dedicated gates.
const NATIVE_TARGETS = ['rust', 'go'];
const floor = {
  schemaKinds: ['bigint', 'binary', 'bool', 'enum', 'float', 'integer', 'list', 'map', 'record', 'set', 'string'],
  cardinalities: ['implicit', 'optional', 'required'],
  languages: fs
    .readdirSync(path.join(ROOT, 'templates'), { withFileTypes: true })
    .filter((entry) => entry.isDirectory() && !NATIVE_TARGETS.includes(entry.name))
    .map((entry) => entry.name)
    .sort(),
};

const missingKinds = floor.schemaKinds.filter((kind) => !allLanguages.schemaKinds.includes(kind));
if (missingKinds.length > 0) {
  console.error(`[compile] schema kinds no longer reached: ${missingKinds.join(', ')}`);
  fail('the fixture input no longer covers every recorded schema kind');
}

const missingCardinalities = floor.cardinalities.filter(
  (value) => !allLanguages.cardinalities.includes(value),
);
if (missingCardinalities.length > 0) {
  console.error(`[compile] cardinalities no longer reached: ${missingCardinalities.join(', ')}`);
  fail('the fixture input no longer covers every recorded cardinality');
}

const emittedLanguages = Object.keys(allLanguages.languages).sort();
const missingLanguages = floor.languages.filter((name) => !emittedLanguages.includes(name));
if (missingLanguages.length > 0) {
  console.error(`[compile] languages no longer generated: ${missingLanguages.join(', ')}`);
  fail('generation no longer covers every recorded language');
}

console.log(`[compile] source idl: ${path.relative(ROOT, SOURCE_IDL).replace(/\\/g, '/')}`);
console.log(
  `[compile] languages generated: ${emittedLanguages.length} — ${emittedLanguages.join(', ')}`,
);
for (const language of emittedLanguages) {
  const entry = allLanguages.languages[language];
  console.log(
    `[compile]   ${language}: ${entry.records} record + ${entry.enums} enum files`,
  );
}
const compiledLanguages = [];
for (const [language, spec] of COMPILERS) {
  const count = compileLanguage(language, spec);
  console.log(`[compile]   ${language} compiled: ${count} files via ${spec.describe}`);
  compiledLanguages.push(language);
}

const missingCompiled = floor.languages.filter((name) => !compiledLanguages.includes(name));
if (missingCompiled.length > 0) {
  console.error(`[compile] languages no longer compiled: ${missingCompiled.join(', ')}`);
  fail('compilation no longer covers every recorded language');
}

const audit = spawnSync(
  process.execPath,
  [path.join(__dirname, 'checks', 'audit-generated-objects.js'), LANG_STAGE],
  { encoding: 'utf8', maxBuffer: 16 * 1024 * 1024 },
);
process.stdout.write(audit.stdout ?? '');
if (audit.status !== 0) {
  process.stderr.write(audit.stderr ?? '');
  fail('generated object contract audit reported unmet cells');
}

const triSyntax = spawnSync(
  process.execPath,
  [path.join(__dirname, 'checks', 'compare-syntax-canonical.js')],
  { encoding: 'utf8', maxBuffer: 16 * 1024 * 1024 },
);
process.stdout.write(triSyntax.stdout ?? '');
const triSyntaxAgreed = triSyntax.status === 0;
if (!triSyntaxAgreed) {
  process.stderr.write(triSyntax.stderr ?? '');
}

const messageRules = spawnSync(
  process.execPath,
  [path.join(__dirname, 'checks', 'message-rules.js')],
  { encoding: 'utf8', maxBuffer: 16 * 1024 * 1024 },
);
process.stdout.write(messageRules.stdout ?? '');
if (messageRules.status !== 0) {
  process.stderr.write(messageRules.stderr ?? '');
  fail('message declarations no longer resolve as the rules say');
}

const declaredLanguages = fs
  .readdirSync(path.join(ROOT, 'templates'), { withFileTypes: true })
  .filter((entry) => entry.isDirectory() && !NATIVE_TARGETS.includes(entry.name))
  .map((entry) => entry.name)
  .sort();

const CLAUSES = [
  'projected',
  'triSyntax',
  'compiled',
  'schemaObserved',
  'shapesObserved',
  'failFirst',
];

const { runObservation, parseObservation } = require('./compile-gate/observe-runners');

const grid = declaredLanguages.map((language) => {
  const observation = runObservation(language, LANG_STAGE, ROOT);
  const clauses = parseObservation(observation.stdout);
  if (observation.status !== 0 || !observation.placed) {
    console.error(`[observe] ${language}: observation exited ${observation.status}`);
    if (observation.stderr) process.stderr.write(observation.stderr);
  }
  for (const line of observation.stdout.split(/\r?\n/)) {
    if (line.trim().length > 0) console.log(`[observe] ${language}: ${line.trim()}`);
  }
  return {
    language,
    projected: Boolean(allLanguages.languages[language]),
    triSyntax: triSyntaxAgreed && Boolean(allLanguages.languages[language]),
    compiled: compiledLanguages.includes(language),
    schemaObserved: observation.status === 0 && clauses.schemaObserved === true,
    shapesObserved: observation.status === 0 && clauses.shapesObserved === true,
    failFirst: observation.status === 0 && clauses.failFirst === true,
  };
});

const width = Math.max(...declaredLanguages.map((name) => name.length), 8);
const cellWidth = Math.max(...CLAUSES.map((clause) => clause.length));
console.log(
  `[grid] ${'language'.padEnd(width)} | ${CLAUSES.map((c) => c.padEnd(cellWidth)).join(' | ')}`,
);
for (const row of grid) {
  const cells = CLAUSES.map((clause) => (row[clause] ? 'O' : 'X').padEnd(cellWidth));
  console.log(`[grid] ${row.language.padEnd(width)} | ${cells.join(' | ')}`);
}

const emptyCells = grid.flatMap((row) =>
  CLAUSES.filter((clause) => !row[clause]).map((clause) => `${row.language}.${clause}`),
);

console.log(`[compile] standalone compile covers: ${compiledLanguages.sort().join(', ')}`);
console.log(`[compile] cardinalities exercised: ${allLanguages.cardinalities.join(', ')}`);
console.log(`[compile] schema kinds exercised: ${allLanguages.schemaKinds.join(', ')}`);


if (!triSyntaxAgreed) {
  fail('the three syntaxes do not reach one canonical schema');
}

if (emptyCells.length > 0) {
  for (const cell of emptyCells) {
    console.error(`[grid] empty cell: ${cell}`);
  }
  fail(
    `${emptyCells.length} language x clause cell(s) are empty — a language observed in one runtime does not carry another`,
  );
}

for (const language of ['typescript', 'javascript', 'python', 'cpp', 'csharp', 'rust']) {
  const serializer = runTsx([path.join(__dirname, 'compile-gate', 'serializer-gate.ts'), language]);
  process.stdout.write(serializer.stdout ?? '');
  if (serializer.status !== 0) {
    process.stderr.write(serializer.stderr ?? '');
    fail(`${language} serializer did not hold the format oracles`);
  }
}
const cross = runTsx([path.join(__dirname, 'compile-gate', 'serializer-cross.ts')]);
process.stdout.write(cross.stdout ?? '');
if (cross.status !== 0) {
  process.stderr.write(cross.stderr ?? '');
  fail('data packed by one language did not read back intact in another');
}
process.exit(0);
