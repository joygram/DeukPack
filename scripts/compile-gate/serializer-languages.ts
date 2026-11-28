import * as fs from 'fs';
import * as path from 'path';
import { spawnSync } from 'child_process';

export interface GeneratedSource {
  readonly artifact: string;
  readonly path: string;
  readonly content: string;
}

export interface HostRun {
  readonly status: number | null;
  readonly stdout: string;
  readonly stderr: string;
}

// A place the generated code is built and run: this machine, or a second OS reachable from it.
export interface Platform {
  readonly name: string;
  readonly native: boolean;
  exec(argv: string[], cwd: string): HostRun;
  pathOf(hostPath: string): string;
  // A build agent on another machine: runs argv against a mirror of the stage; `upload` replaces the mirror with
  // the stage as it is now. Files the run changes come back into the stage.
  remote?(stage: string, argv: string[], upload: boolean): HostRun;
}

const AGENT_EXEC = path.join(__dirname, 'agent-exec.mjs');

// Linux on a build agent of your own (an HTTP service answering POST /exec, see agent-exec.mjs). Off unless
// DEUKPACK_LINUX_AGENT names an alias in the agents file; unreachable = not offered. Without it the gate builds on
// whatever this machine reaches (WSL, a native toolchain).
export function agentPlatform(name: string, root: string): Platform | undefined {
  const alias = process.env.DEUKPACK_LINUX_AGENT;
  if (!alias) return undefined;
  const probed = run('node', [AGENT_EXEC, 'root', alias], root);
  const mirror = probed.stdout.trim();
  if (probed.status !== 0 || !mirror.startsWith('/')) return undefined;
  const pathOf = (hostPath: string): string => `${mirror}/${path.relative(root, hostPath).replace(/\\/g, '/')}`;
  return {
    name,
    native: false,
    exec: () => {
      throw new Error(`[serializer-gate] ${name}: a build agent runs through remote(), not exec()`);
    },
    pathOf,
    remote: (stage, argv, upload) => {
      const argvFile = path.join(stage, '.agent-argv.json');
      fs.writeFileSync(argvFile, JSON.stringify(argv), 'utf8');
      try {
        return run('node', [AGENT_EXEC, 'exec', alias, stage, argvFile, ...(upload ? ['fresh'] : [])], root);
      } finally {
        fs.rmSync(argvFile, { force: true });
      }
    },
  };
}

export interface LanguageSpec {
  // Every platform this language can be built and run on from here. Omitted = this machine only.
  platforms?(root: string): Platform[];
  buildAndRun(stage: string, sources: GeneratedSource[], root: string, platform: Platform): HostRun;
}

export function place(dir: string, sources: GeneratedSource[]): void {
  for (const file of sources) {
    if (file.artifact === 'deukpack-observe') continue;
    const target = path.join(dir, file.path);
    fs.mkdirSync(path.dirname(target), { recursive: true });
    // An unchanged file keeps its timestamp, so a second build of the same sources is incremental.
    if (fs.existsSync(target) && fs.readFileSync(target, 'utf8') === file.content) continue;
    fs.writeFileSync(target, file.content, 'utf8');
  }
}

export function run(command: string, argv: string[], cwd: string, shell = false): HostRun {
  const result = spawnSync(command, argv, { cwd, encoding: 'utf8', shell, maxBuffer: 256 * 1024 * 1024 });
  return {
    status: result.error ? -1 : result.status,
    stdout: result.stdout ?? '',
    stderr: `${result.stderr ?? ''}${result.error ? String(result.error) : ''}`,
  };
}

export function failed(step: string, result: HostRun): HostRun {
  return { status: result.status ?? -1, stdout: result.stdout, stderr: `[${step}]\n${result.stdout}\n${result.stderr}` };
}

export function hostPlatform(name: string = process.platform): Platform {
  return {
    name,
    native: true,
    exec: (argv, cwd) => run(argv[0]!, argv.slice(1), cwd, true),
    pathOf: (hostPath) => hostPath,
  };
}

// Linux reached through WSL from a Windows host. `probe` must print "linux" when run there: a tool on the WSL
// PATH can be a wrapper around the Windows binary, and that would observe Windows a second time.
export function wslPlatform(name: string, root: string, probe: string[]): Platform | undefined {
  if (process.platform !== 'win32') return undefined;
  const probed = run('wsl.exe', ['-e', ...probe], root);
  if (probed.status !== 0 || probed.stdout.trim() !== 'linux') return undefined;
  return {
    name,
    native: false,
    exec: (argv, cwd) => run('wsl.exe', ['-e', ...argv], cwd),
    pathOf: (hostPath) => {
      const mapped = run('wsl.exe', ['-e', 'wslpath', '-a', hostPath.replace(/\\/g, '/')], root);
      if (mapped.status !== 0) throw new Error(`[serializer-gate] wslpath failed for ${hostPath}: ${mapped.stderr}`);
      return mapped.stdout.trim();
    },
  };
}

export const SERIALIZER_LANGUAGES = ['typescript', 'javascript', 'python', 'cpp', 'csharp', 'rust'] as const;

export function loadLanguageSpec(language: string): LanguageSpec {
  if (!(SERIALIZER_LANGUAGES as readonly string[]).includes(language)) {
    throw new Error(`[serializer-gate] unsupported language: ${language}. declared: ${SERIALIZER_LANGUAGES.join(', ')}`);
  }
  const file = path.join(__dirname, 'serializer-lang', `${language}.ts`);
  if (!fs.existsSync(file)) {
    throw new Error(`[serializer-gate] no gate spec for ${language}: ${file}`);
  }
  // eslint-disable-next-line @typescript-eslint/no-var-requires
  return require(file).spec as LanguageSpec;
}
