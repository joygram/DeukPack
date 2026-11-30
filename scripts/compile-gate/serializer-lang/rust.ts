import * as fs from 'fs';
import * as path from 'path';
import { agentPlatform, failed, hostPlatform, place, run, type LanguageSpec } from '../serializer-languages';

const CRATE = 'ser_gate_host';
const BENCH_CRATE = 'ser_bench_host';
const CRITERION = '0.5';

// One cargo package per stage; every stage shares one target directory so dependencies of the build (the
// standard library artifacts, incremental state) are reused from run to run.
export const spec: LanguageSpec = {
  buildAndRun(stage, sources, root, platform) {
    const crate = path.join(stage, 'src');
    place(path.join(crate, 'src'), sources);
    // the benchmark stage (bench.ms) builds the benchmark host, with criterion
    const bench = fs.existsSync(path.join(stage, 'bench.ms'));
    const bin = bench ? BENCH_CRATE : CRATE;
    const manifest = [
      '[package]',
      `name = "${CRATE}"`,
      'version = "0.0.0"',
      'edition = "2021"',
      'autobins = false',
      '',
      '[[bin]]',
      `name = "${bin}"`,
      `path = "src/${bench ? 'bench_main.rs' : 'main.rs'}"`,
      '',
      ...(bench ? ['[dependencies]', `criterion = { version = "${CRITERION}", default-features = false }`, ''] : []),
      '[profile.release]',
      'opt-level = 2',
      'debug = false',
      'incremental = true',
      'codegen-units = 16',
      '',
    ].join('\n');
    const manifestPath = path.join(crate, 'Cargo.toml');
    if (!fs.existsSync(manifestPath) || fs.readFileSync(manifestPath, 'utf8') !== manifest) {
      fs.writeFileSync(manifestPath, manifest, 'utf8');
    }
    // A build agent (linux): cargo there, the target dir inside the mirrored stage (buildagent/ travels up and
    // stays; the agent passes no environment, so the dir goes on the command line).
    if (platform.remote) {
      // No dependencies, so no lock to keep: the host cargo writes a lock format an older agent cargo cannot read.
      fs.rmSync(path.join(crate, 'Cargo.lock'), { force: true });
      const out = path.join(crate, 'buildagent');
      fs.mkdirSync(out, { recursive: true });
      fs.writeFileSync(path.join(out, '.keep'), '', 'utf8');
      const targetDir = platform.pathOf(path.join(out, 'target'));
      const build = platform.remote(
        stage,
        ['cargo', 'build', '--release', '--quiet', '--manifest-path', platform.pathOf(manifestPath), '--target-dir', targetDir],
        true,
      );
      if (build.status !== 0) return failed(`${platform.name}: cargo build`, build);
      return platform.remote(stage, [`${targetDir}/release/${CRATE}`, platform.pathOf(stage)], false);
    }
    const target = path.join(root, 'test-output', 'generated', 'serializer-gate', 'rust-target');
    const env = { ...process.env, CARGO_TARGET_DIR: target };
    const cargo = process.platform === 'win32' ? 'cargo.exe' : 'cargo';
    // Windows: the host that just ran stays locked for a moment (os error 5 / 32 on replacing the exe); retry
    let build = runWith(cargo, ['build', '--release', '--quiet', '--manifest-path', manifestPath], root, env);
    for (let attempt = 0; attempt < 8 && build.status !== 0 && /os error (5|32)\b/.test(build.stderr); attempt += 1) {
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 500 * (attempt + 1));
      build = runWith(cargo, ['build', '--release', '--quiet', '--manifest-path', manifestPath], root, env);
    }
    if (build.status !== 0) return failed('cargo build', build);
    const binary = path.join(target, 'release', process.platform === 'win32' ? `${bin}.exe` : bin);
    const result = run(binary, [stage], root);
    if (!bench || result.status !== 0) return result;
    // the resolved criterion (Cargo.lock) and the compiler, reported like the other benchmark hosts
    const lock = fs.readFileSync(path.join(crate, 'Cargo.lock'), 'utf8');
    const criterion = /name = "criterion"\r?\nversion = "([^"]+)"/.exec(lock)?.[1] ?? 'unknown';
    const rustc = runWith(process.platform === 'win32' ? 'rustc.exe' : 'rustc', ['--version'], root, process.env).stdout.trim();
    return { ...result, stdout: `${result.stdout}tool\tcriterion ${criterion}\t${rustc}\n` };
  },
  platforms(root) {
    // linux on the build agent when one is configured (DEUKPACK_LINUX_AGENT)
    const agent = agentPlatform('linux', root);
    return agent ? [hostPlatform(), agent] : [hostPlatform()];
  },
};

function runWith(command: string, argv: string[], cwd: string, env: NodeJS.ProcessEnv) {
  const { spawnSync } = require('child_process') as typeof import('child_process');
  const result = spawnSync(command, argv, { cwd, env, encoding: 'utf8', maxBuffer: 256 * 1024 * 1024 });
  return {
    status: result.error ? -1 : result.status,
    stdout: result.stdout ?? '',
    stderr: `${result.stderr ?? ''}${result.error ? String(result.error) : ''}`,
  };
}
