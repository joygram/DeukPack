#!/usr/bin/env node
import * as fs from 'fs';
import * as path from 'path';
import { DEUKPACK_ENGINE_VERSION } from '../idl-codegen/core/engineVersion';
import type { PythonBind } from '../idl-codegen/serializer/python/PythonCodecProjector';
import {
  CPP_ALLOCATOR_MODES,
  generate,
  GENERATOR_LANGUAGES,
  isCppAllocatorMode,
  isGeneratorLanguage,
  loadSchema,
  writeOutput,
  type CppAllocatorMode,
  type GeneratorLanguage,
} from '../idl-codegen/Generator';

const CONFIG_FILE = 'deukpack.json';

const USAGE = `deukpack ${DEUKPACK_ENGINE_VERSION}

usage:
  deukpack init --idl <idl-file> --lang <lang>=<out-dir> [--lang ...] [--cpp-allocator <mode>] [--no-serializer] [--force]
  deukpack gen [--config <${CONFIG_FILE}>]
  deukpack gen <idl-file> --lang <${GENERATOR_LANGUAGES.join('|')}> --out <dir> [--no-serializer] [--cpp-allocator <${CPP_ALLOCATOR_MODES.join('|')}>]
  deukpack skill    registers the DeukPack skill for Claude Code, Codex, Gemini CLI; npm i does it too

  init              writes ${CONFIG_FILE} in the current directory: the IDL and, per language, where its code goes
  gen (no idl)      generates every language ${CONFIG_FILE} names, each into its own directory
  <idl-file>        .deuk, .proto or .thrift
  --lang            init: <lang>=<dir>, once per language. gen: language(s), repeat or comma-separate
                    (each goes to <dir>/<lang>)
  --out             output directory
  --no-serializer   objects only: skip codecs and the format runtime
  --cpp-allocator   C++ only. std (default): std containers. pmr: std::pmr containers in allocator-aware records.

  Each language's output carries its own format runtime: no per-language DeukPack package is installed.
`;

// deukpack.json. Paths are relative to the file's own directory.
interface DeukpackConfig {
  readonly idl: string;
  readonly languages: Readonly<Record<string, string>>;
  readonly cppAllocator?: string;
  readonly serializer?: boolean;
  // python output over the caller's own pydantic models: { "models": [module, ...], "scalarChoice": [record, ...] }
  readonly python?: { readonly models?: unknown; readonly scalarChoice?: unknown; readonly native?: unknown };
}

interface GenJob {
  readonly idl: string;
  readonly targets: readonly { readonly language: GeneratorLanguage; readonly out: string }[];
  readonly serializer: boolean;
  readonly cppAllocator: CppAllocatorMode;
  readonly pythonBind?: PythonBind;
  readonly pythonNativeObjects?: boolean;
}

function names(file: string, key: string, value: unknown): string[] {
  if (!Array.isArray(value) || value.some((one) => typeof one !== 'string' || one === '')) {
    fail(`${file}: ${key} must be a list of names`);
  }
  return value as string[];
}

// "native": true with models adds the Rust codec over them; without models the output is the native objects alone
function pythonOf(file: string, python: DeukpackConfig['python']): { pythonBind?: PythonBind; pythonNativeObjects?: boolean } {
  if (python === undefined) return {};
  if (!python || typeof python !== 'object' || Array.isArray(python)) fail(`${file}: "python" must be an object`);
  for (const key of Object.keys(python)) if (!['models', 'scalarChoice', 'native'].includes(key)) fail(`${file}: unknown key "python.${key}"`);
  if (python.native !== undefined && typeof python.native !== 'boolean') fail(`${file}: python.native must be true or false`);
  if (python.models === undefined) {
    // no models of the caller's: the records themselves as native objects, no pydantic
    if (python.scalarChoice !== undefined) fail(`${file}: python.scalarChoice goes with python.models`);
    if (!python.native) fail(`${file}: "python" needs models, or native: true`);
    return { pythonNativeObjects: true };
  }
  const models = names(file, 'python.models', python.models);
  if (models.length === 0) fail(`${file}: python.models must name at least one module`);
  return {
    pythonBind: {
      models,
      scalarChoice: python.scalarChoice === undefined ? [] : names(file, 'python.scalarChoice', python.scalarChoice),
      ...(python.native ? { native: true } : {}),
    },
  };
}

function fail(message: string): never {
  process.stderr.write(`[deukpack] ${message}\n\n${USAGE}`);
  process.exit(2);
}

function language(name: string): GeneratorLanguage {
  if (!isGeneratorLanguage(name)) fail(`unsupported language "${name}"; use ${GENERATOR_LANGUAGES.join(', ')}`);
  return name;
}

function allocator(mode: string): CppAllocatorMode {
  if (!isCppAllocatorMode(mode)) fail(`unknown --cpp-allocator "${mode}"; use ${CPP_ALLOCATOR_MODES.join(' or ')}`);
  return mode;
}

function init(argv: readonly string[]): void {
  let idl: string | undefined;
  const languages: Record<string, string> = {};
  let cppAllocator: CppAllocatorMode | undefined;
  let serializer = true;
  let force = false;
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i]!;
    if (arg === '--idl') idl = argv[++i] ?? fail('--idl needs a value');
    else if (arg === '--lang') {
      const value = argv[++i] ?? fail('--lang needs <lang>=<out-dir>');
      const at = value.indexOf('=');
      if (at <= 0 || at === value.length - 1) fail(`--lang "${value}" is not <lang>=<out-dir>`);
      const name = language(value.slice(0, at));
      if (languages[name] !== undefined) fail(`--lang ${name} given twice`);
      languages[name] = value.slice(at + 1).replace(/\\/g, '/');
    } else if (arg === '--cpp-allocator') cppAllocator = allocator(argv[++i] ?? fail('--cpp-allocator needs a value'));
    else if (arg === '--no-serializer') serializer = false;
    else if (arg === '--force') force = true;
    else fail(`unknown init option ${arg}`);
  }
  if (!idl) fail('init needs --idl');
  if (Object.keys(languages).length === 0) fail('init needs at least one --lang <lang>=<out-dir>');
  const file = path.resolve(CONFIG_FILE);
  if (fs.existsSync(file) && !force) fail(`${CONFIG_FILE} already exists; pass --force to replace it`);
  const config: DeukpackConfig = {
    idl: idl.replace(/\\/g, '/'),
    languages,
    ...(cppAllocator ? { cppAllocator } : {}),
    ...(serializer ? {} : { serializer: false }),
  };
  fs.writeFileSync(file, `${JSON.stringify(config, null, 2)}\n`, 'utf8');
  process.stdout.write(`[deukpack] wrote ${file}: ${Object.keys(languages).join(', ')}\n`);
}

function readConfig(file: string): GenJob {
  if (!fs.existsSync(file)) fail(`no ${path.basename(file)} at ${file}; run deukpack init or pass an idl file`);
  let raw: unknown;
  try {
    raw = JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch (error) {
    fail(`${file}: not JSON (${(error as Error).message})`);
  }
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) fail(`${file}: not a JSON object`);
  const config = raw as Partial<DeukpackConfig>;
  const known = new Set(['idl', 'languages', 'cppAllocator', 'serializer', 'python']);
  for (const key of Object.keys(config)) if (!known.has(key)) fail(`${file}: unknown key "${key}"`);
  if (typeof config.idl !== 'string' || config.idl === '') fail(`${file}: "idl" must name the IDL file`);
  const languages = config.languages;
  if (!languages || typeof languages !== 'object' || Object.keys(languages).length === 0) {
    fail(`${file}: "languages" must map at least one language to its output directory`);
  }
  if (config.serializer !== undefined && typeof config.serializer !== 'boolean') fail(`${file}: "serializer" must be true or false`);
  const base = path.dirname(file);
  const targets = Object.entries(languages).map(([name, out]) => {
    if (typeof out !== 'string' || out === '') fail(`${file}: languages.${name} must be an output directory`);
    return { language: language(name), out: path.resolve(base, out) };
  });
  return {
    idl: path.resolve(base, config.idl),
    targets,
    serializer: config.serializer ?? true,
    cppAllocator: allocator(config.cppAllocator ?? 'std'),
    ...pythonOf(file, config.python),
  };
}

function genJob(argv: readonly string[]): GenJob {
  let idl: string | undefined;
  let out: string | undefined;
  let config: string | undefined;
  const languages: string[] = [];
  let serializer = true;
  let cppAllocator = 'std';
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i]!;
    if (arg === '--lang') languages.push(...(argv[++i] ?? fail('--lang needs a value')).split(','));
    else if (arg === '--out') out = argv[++i] ?? fail('--out needs a value');
    else if (arg === '--config') config = argv[++i] ?? fail('--config needs a value');
    else if (arg === '--no-serializer') serializer = false;
    else if (arg === '--cpp-allocator') cppAllocator = argv[++i] ?? fail('--cpp-allocator needs a value');
    else if (arg.startsWith('--')) fail(`unknown option ${arg}`);
    else if (idl === undefined) idl = arg;
    else fail(`unexpected argument ${arg}`);
  }
  if (idl === undefined) {
    if (out !== undefined || languages.length > 0) fail(`--out and --lang go with an idl file; without one, gen reads ${CONFIG_FILE}`);
    return readConfig(path.resolve(config ?? CONFIG_FILE));
  }
  if (config !== undefined) fail('--config and an idl file do not go together');
  if (!out) fail('--out is required');
  if (languages.length === 0) fail('--lang is required');
  const root = out;
  return {
    idl,
    targets: languages.map((name) => ({ language: language(name), out: languages.length === 1 ? root : path.join(root, name) })),
    serializer,
    cppAllocator: allocator(cppAllocator),
  };
}

function gen(job: GenJob): void {
  const schema = loadSchema(job.idl);
  const templateRoot = path.join(__dirname, '..', '..', 'templates');
  for (const { language: lang, out } of job.targets) {
    const files = generate(schema, lang, {
      templateRoot,
      serializer: job.serializer,
      gateArtifacts: false,
      cppAllocator: job.cppAllocator,
      ...(job.pythonBind ? { pythonBind: job.pythonBind } : {}),
      ...(job.pythonNativeObjects ? { pythonNativeObjects: true } : {}),
    });
    writeOutput(out, lang, files);
    process.stdout.write(`[deukpack] ${lang}: ${files.length} files -> ${out}\n`);
  }
}

function main(argv: string[]): void {
  if (argv.length === 0 || argv.includes('--help') || argv.includes('-h')) {
    process.stdout.write(USAGE);
    return;
  }
  if (argv[0] === '--version' || argv[0] === '-v') {
    process.stdout.write(`${DEUKPACK_ENGINE_VERSION}\n`);
    return;
  }
  if (argv[0] === 'init') return init(argv.slice(1));
  if (argv[0] === 'gen') return gen(genJob(argv.slice(1)));
  if (argv[0] === 'skill') {
    // AI 에이전트용 득팩 스킬 → Claude Code, Codex, Gemini CLI 스킬 폴더 (설치 때 자동, 이 명령은 다시 등록)
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const { registerSkill } = require(path.join(__dirname, '..', '..', 'scripts', 'register-skill.js')) as { registerSkill(): string[] };
    for (const line of registerSkill()) process.stdout.write(`[deukpack] skill registered: ${line}\n`);
    return;
  }
  fail(`unknown command "${argv[0]}"`);
}

try {
  main(process.argv.slice(2));
} catch (error) {
  process.stderr.write(`${String((error as Error)?.message ?? error)}\n`);
  process.exit(1);
}
