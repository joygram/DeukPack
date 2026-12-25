'use strict';

const { spawnSync } = require('child_process');
const path = require('path');

const STAGE_VERIFICATIONS = new Map([
  ['audit', {
    label: 'static ownership audit',
    argv: [path.join(__dirname, 'audit-projector-ownership.js')],
    evidence: /^\[audit\] projector files: [1-9]/m,
    evidenceLabel: 'projector file count',
  }],
  ['docs', {
    label: 'document tree boundary',
    argv: [path.join(__dirname, 'checks', 'docs-boundary.js')],
    evidence: /^\[docs\] public documents: [1-9]/m,
    evidenceLabel: 'public document count',
  }],
  ['typecheck', {
    label: 'generator typecheck',
    argv: [
      'node_modules/typescript/bin/tsc',
      '--noEmit', '--listFiles', '-p', 'tsconfig.json',
    ],
    evidence: /idl-codegen[\\/](contracts|backend|lang)[\\/].+\.ts$/m,
    evidenceLabel: 'checked contracts/backend/lang source listing',
  }],
  ['compile', {
    label: 'generated object standalone compile',
    argv: [path.join(__dirname, 'compile-generated-objects.js')],
    evidence: /^\[grid\] \w+ +\|( +O +\|)* +O *$/m,
    evidenceLabel: 'at least one fully observed language row in the clause grid',
  }],
  ['sqlite', {
    label: 'entity rows in real SQLite files',
    argv: [path.join(__dirname, 'checks', 'sqlite-surface.js')],
    evidence: /^\[sqlite\] rows: [1-9]\d* expectations held/m,
    evidenceLabel: 'count of expectations held by the generated rows',
  }],
]);

const STAGE_SUITES = new Map([
  ['verify', ['audit', 'docs', 'typecheck', 'compile', 'sqlite']],
]);

function namedStages() {
  return [...STAGE_SUITES.keys(), ...STAGE_VERIFICATIONS.keys()].join(', ');
}

const requested = process.argv.slice(2);

if (requested.length === 0) {
  console.error('[verify] no command named.');
  console.error(`[verify] stage verifications: ${namedStages()}`);
  process.exit(86);
}

if (requested.length > 1) {
  console.error('[verify] stage verifications take no arguments.');
  console.error(`[verify] denied: ${requested.join(' ')}`);
  process.exit(86);
}

const name = requested[0];

// engineVersion.ts is generated and git-ignored: a fresh checkout has none until this runs.
const versionGen = spawnSync(process.execPath, [path.join(__dirname, 'gen-engine-version.js')], { encoding: 'utf8' });
if (versionGen.status !== 0) {
  console.error(`[verify] gen-engine-version failed:\n${versionGen.stdout}${versionGen.stderr}`);
  process.exit(86);
}

function runStage(stageName) {
  const stage = STAGE_VERIFICATIONS.get(stageName);
  console.error(`[verify] stage verification: ${stageName} — ${stage.label}`);

  const run = spawnSync('mise', ['exec', '--', 'node', ...stage.argv], {
    cwd: path.join(__dirname, '..'),
    encoding: 'utf8',
    shell: true,
    maxBuffer: 64 * 1024 * 1024,
  });

  if (run.error) {
    console.error(`[verify] ${stageName} failed to start: ${run.error.message}`);
    return 86;
  }
  if (run.signal) {
    console.error(`[verify] ${stageName} terminated by ${run.signal}`);
    return 86;
  }

  process.stdout.write(run.stdout);
  process.stderr.write(run.stderr);

  if (run.status !== 0) {
    return run.status;
  }
  if (!stage.evidence.test(run.stdout)) {
    console.error(
      `[verify] ${stageName} exited 0 without ${stage.evidenceLabel}; not a pass.`,
    );
    return 86;
  }
  console.error(`[verify] ${stageName} evidence: ${stage.evidenceLabel} present.`);
  return 0;
}

const suite = STAGE_SUITES.get(name);
if (suite !== undefined) {
  for (const stageName of suite) {
    const status = runStage(stageName);
    if (status !== 0) {
      console.error(`[verify] ${name} stopped at ${stageName} (exit ${status})`);
      process.exit(status);
    }
  }
  process.exit(0);
}

if (!STAGE_VERIFICATIONS.has(name)) {
  console.error(`[verify] unknown stage: ${requested.join(' ')}`);
  console.error(`[verify] stages: ${namedStages()}`);
  process.exit(86);
}

process.exit(runStage(name));
