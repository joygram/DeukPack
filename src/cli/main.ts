#!/usr/bin/env node
import * as fs from 'fs';
import * as path from 'path';
import { DEUKPACK_ENGINE_VERSION } from '../idl-codegen/core/engineVersion';
import type { PythonBind } from '../idl-codegen/serializer/python/PythonCodecProjector';
import {
  CPP_ALLOCATOR_MODES,
  DATABASE_LANGUAGES,
  DATABASES,
  DEFAULT_SQLITE_LIBRARY,
  ENUM_TEXT_RULES,
  generate,
  GENERATOR_LANGUAGES,
  isCppAllocatorMode,
  isDatabase,
  isEnumTextRule,
  isGeneratorLanguage,
  loadSchema,
  writeOutput,
  type CppAllocatorMode,
  type Database,
  type EnumTextRule,
  type GeneratorLanguage,
} from '../idl-codegen/Generator';

import { schemaFromSources } from '../schema-infer';
import { migrationCommand } from './migration';
import { checkSqlite } from './checkSqlite';
import { addTypeRow, importTable, draftTableSchema, generateCsharpManager } from '../plugin/dptable';

const CONFIG_FILE = 'deukpack.json';
// the skill this package ships; register-skill copies it into each agent's skill folder
const SKILL_FILE = path.join(__dirname, '..', '..', 'skills', 'deukpack', 'SKILL.md');

const USAGE = `deukpack ${DEUKPACK_ENGINE_VERSION}

usage:
  deukpack init --idl <idl-file> --lang <lang>=<out-dir> [--lang ...] [--cpp-allocator <mode>] [--enum-text <rule>] [--no-serializer] [--force]
  deukpack gen [--config <${CONFIG_FILE}>]
  deukpack gen <idl-file> --lang <${GENERATOR_LANGUAGES.join('|')}> --out <dir> [--no-serializer] [--cpp-allocator <${CPP_ALLOCATOR_MODES.join('|')}>] [--enum-text <rule>] [--database <${DATABASES.join('|')}>] [--sqlite-library <name>] [--table-readers <table,table>]
  deukpack sql ddl <schema.deuk> --target <sqlite|mysql|postgres|mssql> [--from old.deuk] --out <file.sql>
  deukpack sql migration check <schema.deuk> --target sqlite --database <existing.db>
  deukpack sql migration add <name> <schema.deuk> --version <digits> --target <db> --migrator <flyway|liquibase|dbmate|wrangler|native> [--from old.deuk] --out <directory>
  deukpack sql migration <status|validate|apply> --migrator <tool> --target <db> --out <directory> [--database <D1 binding>]
  deukpack sql python <Name.sql|query-dir> (--sqlite <schema.db> [--schema <schema.deuk>] | --schema <schema.deuk>) --out <package-dir>
  deukpack sql node <Name.sql> [--sqlite <schema.db>] [--schema <schema.deuk>] --out <generated-dir>
  deukpack sql <csharp-dir> --target <sqlite|mysql|postgres|mssql> [--sqlite <schema.db>] [--schema <schema.deuk>] --out <generated-dir> [--namespace <ns>]
  deukpack native pyodide --version <pyodide version> [--config <${CONFIG_FILE}>] [--out <dir>]
  deukpack schema <source...> --out <file.deuk> [--namespace <ns>] [--python <exe>] [--force]
  deukpack table schema <file.csv|file.tsv> --namespace <ns> --record <name> --table <name> --key <col,col> --out <file.deuk> [--type-row]
  deukpack table migrate <file.csv|file.tsv> --schema <file.deuk> --table <name> --out <typed.csv|typed.tsv>
  deukpack table import <file.csv|file.tsv> --schema <file.deuk> --table <name> [--type-row] [--sqlite <existing.db>]
  deukpack table gen <schema.deuk> --out <dir> [--read-only]
  deukpack skill    registers deukpack, dptable and dpsql for Claude Code, Codex, Gemini CLI; npm i does it too

  init              writes ${CONFIG_FILE} in the current directory: the IDL and, per language, where its code goes
  schema            writes a .deuk from what you already have: .ts (interface, type, enum), JSON Schema,
                    JSON samples (.json, .jsonl), <module>:<Model> (pydantic v2). Review its // infer: lines.
                    Other languages: the DeukPack skill has the agent write the .deuk, then deukpack gen checks it
  gen (no idl)      generates every language ${CONFIG_FILE} names, each into its own directory
  native pyodide    builds the python native crate as a Pyodide wheel (wasm32-emscripten) into <python out>/pyodide;
                    runs on Linux (on Windows through WSL): needs rustup, git, a Python of Pyodide's version
  <idl-file>        .deuk, .proto or .thrift
  --lang            init: <lang>=<dir>, once per language. gen: language(s), repeat or comma-separate
                    (each goes to <dir>/<lang>)
  --out             output directory
  --no-serializer   objects only: skip codecs and the format runtime
  --cpp-allocator   C++ only. std (default): std containers. pmr: std::pmr containers in allocator-aware records.
  --enum-text       the json text of an enum member that declares none: ${ENUM_TEXT_RULES.join(', ')}.
                    snake_case is the default; name is the member as the IDL writes it. ${CONFIG_FILE}: "enumText"
  --database        sql: map query results, sqlite: generate entity tables; ${DATABASE_LANGUAGES.join(', ')} only. ${CONFIG_FILE}: "database"
  --sqlite-library  the native library the generated SQLite driver loads (${DEFAULT_SQLITE_LIBRARY}). ${CONFIG_FILE}: "sqliteLibrary"

  Each language's output carries its own format runtime: no per-language DeukPack package is installed.

AI agents (Claude Code, Codex, Gemini CLI):
  Run deukpack skill to register deukpack (IDL), dptable (table readers) and dpsql (typed SQL).
  Agent: load the deukpack skill before writing IDL, generating or calling codecs.
  Without skill support, read ${SKILL_FILE}
                              ${path.resolve(SKILL_FILE, '../../dptable/SKILL.md')}
                              ${path.resolve(SKILL_FILE, '../../dpsql/SKILL.md')}
  It covers: IDL grammar, gen and ${CONFIG_FILE}, codec calls per language, pydantic models, picking a format,
  the rules that bite (never reuse a field id, never edit generated files: change the IDL and regenerate).

Messages (message<N> Name { ... }):
  gen makes the enum MsgId of each namespace (MsgId.Name = N). It makes no dispatcher, handler or IO.
  Agent: write the dispatcher in the project from the skill's "Messages and dispatch" section: one handler
  method per MsgId member, one typed switch over MsgId that unpacks the body and calls it. IO stays with the caller.
`;

// deukpack.json. Paths are relative to the file's own directory.
interface DeukpackConfig {
  readonly idl: string;
  readonly languages: Readonly<Record<string, string>>;
  readonly cppAllocator?: string;
  // the json text of an enum member that declares none (ENUM_TEXT_RULES); snake_case when absent
  readonly enumText?: string;
  readonly serializer?: boolean;
  // typed rows of the entities, for the languages that have them (DATABASE_LANGUAGES)
  readonly database?: string;
  readonly sqliteLibrary?: string;
  // python output over the caller's own pydantic models: { "models": [module, ...], "scalarChoice": [record, ...] }
  readonly python?: { readonly models?: unknown; readonly scalarChoice?: unknown; readonly native?: unknown };
}

interface GenJob {
  readonly idl: string;
  readonly targets: readonly { readonly language: GeneratorLanguage; readonly out: string }[];
  readonly serializer: boolean;
  readonly cppAllocator: CppAllocatorMode;
  readonly enumText?: EnumTextRule;
  readonly pythonBind?: PythonBind;
  readonly pythonNativeObjects?: boolean;
  readonly database?: Database;
  readonly sqliteLibrary?: string;
  readonly tableReaders?: readonly string[];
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

function enumTextRule(rule: string, where: string): EnumTextRule {
  if (!isEnumTextRule(rule)) fail(`unknown ${where} "${rule}"; use one of ${ENUM_TEXT_RULES.join(', ')}`);
  return rule;
}

// The database options of a job, from the command line or deukpack.json.
function databaseOf(
  database: unknown,
  library: unknown,
  targets: GenJob['targets'],
): { database?: Database; sqliteLibrary?: string } {
  if (database === undefined) {
    if (library !== undefined) fail('a sqlite library goes with the sqlite database');
    return {};
  }
  if (typeof database !== 'string' || !isDatabase(database)) fail(`unknown database "${String(database)}"; use ${DATABASES.join(', ')}`);
  if (library !== undefined && (typeof library !== 'string' || library === '')) fail('the sqlite library must be a name');
  if (!targets.some((target) => DATABASE_LANGUAGES.includes(target.language))) {
    fail(`a database needs one of the languages ${DATABASE_LANGUAGES.join(', ')}`);
  }
  return { database, ...(library !== undefined ? { sqliteLibrary: library } : {}) };
}

function init(argv: readonly string[]): void {
  let idl: string | undefined;
  const languages: Record<string, string> = {};
  let cppAllocator: CppAllocatorMode | undefined;
  let enumText: EnumTextRule | undefined;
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
    else if (arg === '--enum-text') enumText = enumTextRule(argv[++i] ?? fail('--enum-text needs a value'), '--enum-text');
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
    ...(enumText ? { enumText } : {}),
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
  const known = new Set(['idl', 'languages', 'cppAllocator', 'enumText', 'serializer', 'python', 'database', 'sqliteLibrary']);
  for (const key of Object.keys(config)) if (!known.has(key)) fail(`${file}: unknown key "${key}"`);
  if (typeof config.idl !== 'string' || config.idl === '') fail(`${file}: "idl" must name the IDL file`);
  const languages = config.languages;
  if (!languages || typeof languages !== 'object' || Object.keys(languages).length === 0) {
    fail(`${file}: "languages" must map at least one language to its output directory`);
  }
  if (config.serializer !== undefined && typeof config.serializer !== 'boolean') fail(`${file}: "serializer" must be true or false`);
  if (config.enumText !== undefined && typeof config.enumText !== 'string') fail(`${file}: "enumText" must be one of ${ENUM_TEXT_RULES.join(', ')}`);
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
    ...(config.enumText !== undefined ? { enumText: enumTextRule(config.enumText, `${file}: "enumText"`) } : {}),
    ...pythonOf(file, config.python),
    ...databaseOf(config.database, config.sqliteLibrary, targets),
  };
}

function genJob(argv: readonly string[]): GenJob {
  let idl: string | undefined;
  let out: string | undefined;
  let config: string | undefined;
  const languages: string[] = [];
  let serializer = true;
  let cppAllocator = 'std';
  let enumText: EnumTextRule | undefined;
  let database: string | undefined;
  let sqliteLibrary: string | undefined;
  let tableReaders: string[] | undefined;
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i]!;
    if (arg === '--lang') languages.push(...(argv[++i] ?? fail('--lang needs a value')).split(','));
    else if (arg === '--out') out = argv[++i] ?? fail('--out needs a value');
    else if (arg === '--config') config = argv[++i] ?? fail('--config needs a value');
    else if (arg === '--no-serializer') serializer = false;
    else if (arg === '--cpp-allocator') cppAllocator = argv[++i] ?? fail('--cpp-allocator needs a value');
    else if (arg === '--enum-text') enumText = enumTextRule(argv[++i] ?? fail('--enum-text needs a value'), '--enum-text');
    else if (arg === '--database') database = argv[++i] ?? fail('--database needs a value');
    else if (arg === '--table-readers') {
      if (tableReaders) fail('--table-readers must be specified once');
      tableReaders = (argv[++i] ?? fail('--table-readers needs physical table names')).split(',').map(name => name.trim());
      if (tableReaders.some(name => !name || name.startsWith('--')) || new Set(tableReaders).size !== tableReaders.length)
        fail('--table-readers needs distinct physical table names');
    }
    else if (arg === '--sqlite-library') sqliteLibrary = argv[++i] ?? fail('--sqlite-library needs a value');
    else if (arg.startsWith('--')) fail(`unknown option ${arg}`);
    else if (idl === undefined) idl = arg;
    else fail(`unexpected argument ${arg}`);
  }
  if (idl === undefined) {
    if (out !== undefined || languages.length > 0) fail(`--out and --lang go with an idl file; without one, gen reads ${CONFIG_FILE}`);
    if (enumText !== undefined) fail(`--enum-text goes with an idl file; without one, gen reads "enumText" of ${CONFIG_FILE}`);
    if (database !== undefined || sqliteLibrary !== undefined || tableReaders) {
      fail(`--database goes with an idl file; without one, gen reads "database" of ${CONFIG_FILE}`);
    }
    return readConfig(path.resolve(config ?? CONFIG_FILE));
  }
  if (config !== undefined) fail('--config and an idl file do not go together');
  if (!out) fail('--out is required');
  if (languages.length === 0) fail('--lang is required');
  const root = out;
  const targets = languages.map((name) => ({ language: language(name), out: languages.length === 1 ? root : path.join(root, name) }));
  return {
    idl,
    targets,
    ...databaseOf(database, sqliteLibrary, targets),
    ...(tableReaders ? { tableReaders } : {}),
    serializer,
    cppAllocator: allocator(cppAllocator),
    ...(enumText ? { enumText } : {}),
  };
}

function gen(job: GenJob): void {
  const schema = loadSchema(job.idl, job.enumText ? { enumText: job.enumText } : {});
  const templateRoot = path.join(__dirname, '..', '..', 'templates');
  for (const { language: lang, out } of job.targets) {
    const files = generate(schema, lang, {
      templateRoot,
      serializer: job.serializer,
      gateArtifacts: false,
      cppAllocator: job.cppAllocator,
      ...(job.pythonBind ? { pythonBind: job.pythonBind } : {}),
      ...(job.pythonNativeObjects ? { pythonNativeObjects: true } : {}),
      ...(job.database && DATABASE_LANGUAGES.includes(lang) ? { database: job.database } : {}),
      ...(job.sqliteLibrary !== undefined ? { sqliteLibrary: job.sqliteLibrary } : {}),
      ...(job.tableReaders ? { tableReaders: job.tableReaders } : {}),
    });
    writeOutput(out, lang, files);
    process.stdout.write(`[deukpack] ${lang}: ${files.length} files -> ${out}\n`);
  }
  // what an agent reading this output needs next
  process.stdout.write(
    '[deukpack] agent: use the deukpack skill for the codec calls of each language (deukpack --help shows where it is).\n' +
      '[deukpack] agent: generated files are output; change the IDL and run deukpack gen again, never edit them.\n',
  );
  if (schema.records.some((record) => record.declarationKind === 'message')) {
    process.stdout.write(
      '[deukpack] agent: this schema declares messages; MsgId is generated, the dispatcher is not. Write it from the\n' +
        '[deukpack] agent: skill\'s "Messages and dispatch" section: a handler method and a switch case per MsgId member.\n',
    );
  }
}

// deukpack native pyodide --version <pyodide version> [--config <deukpack.json>] [--out <dir>]
// The python native crate of the config's python output as a Pyodide wheel (wasm32-emscripten). The build runs
// on Linux; on Windows it goes through WSL.
function nativeWheel(argv: readonly string[]): void {
  if (argv[0] !== 'pyodide') fail('native: the target is pyodide (deukpack native pyodide --version <pyodide version>)');
  let version: string | undefined;
  let config: string | undefined;
  let out: string | undefined;
  for (let i = 1; i < argv.length; i += 1) {
    const arg = argv[i]!;
    if (arg === '--version') version = argv[++i] ?? fail('--version needs a value');
    else if (arg === '--config') config = argv[++i] ?? fail('--config needs a value');
    else if (arg === '--out') out = argv[++i] ?? fail('--out needs a value');
    else fail(`unknown option ${arg}`);
  }
  if (!version) fail('--version is required: the Pyodide version the wheel is loaded into');
  const job = readConfig(path.resolve(config ?? CONFIG_FILE));
  const python = job.targets.find((target) => target.language === 'python');
  if (!python) fail(`${config ?? CONFIG_FILE}: no python output`);
  const crate = path.join(python.out, 'native');
  if (!fs.existsSync(path.join(crate, 'pyproject.toml'))) fail(`${crate}: no native crate (python.native and deukpack gen first)`);
  const target = path.resolve(out ?? path.join(python.out, 'pyodide'));
  const script = path.join(__dirname, '..', '..', 'scripts', 'build-native-pyodide.sh');
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const { spawnSync } = require('child_process') as typeof import('child_process');
  const windows = process.platform === 'win32';
  // WSL sees a Windows drive under /mnt/<letter>
  const linux = (file: string): string =>
    (windows ? path.resolve(file).replace(/^([A-Za-z]):/, (_all, drive: string) => `/mnt/${drive.toLowerCase()}`).replace(/\\/g, '/') : file);
  const args = ['bash', linux(script), linux(crate), version, linux(target)];
  const run = windows ? spawnSync('wsl.exe', args, { stdio: 'inherit' }) : spawnSync(args[0]!, args.slice(1), { stdio: 'inherit' });
  if (run.status !== 0) fail(`native pyodide build failed (exit ${run.status ?? 'none'})`);
}

function schema(argv: string[]): void {
  const sources: string[] = [];
  let out: string | undefined;
  let namespace = 'Dto';
  let python = process.platform === 'win32' ? 'python' : 'python3';
  let force = false;
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i]!;
    if (arg === '--out') out = argv[++i] ?? fail('--out needs a value');
    else if (arg === '--namespace') namespace = argv[++i] ?? fail('--namespace needs a value');
    else if (arg === '--python') python = argv[++i] ?? fail('--python needs a value');
    else if (arg === '--force') force = true;
    else if (arg.startsWith('--')) fail(`unknown option ${arg}`);
    else sources.push(arg);
  }
  if (!out) fail('schema needs --out <file.deuk>');
  if (!/^[A-Za-z_][\w.]*$/.test(namespace)) fail(`--namespace ${namespace} is not a namespace`);
  if (fs.existsSync(out) && !force) fail(`${out} exists; --force replaces it`);
  const text = schemaFromSources(sources, namespace, python);
  fs.mkdirSync(path.dirname(path.resolve(out)), { recursive: true });
  fs.writeFileSync(out, text);
  const records = (text.match(/^record /gm) ?? []).length;
  const enums = (text.match(/^enum /gm) ?? []).length;
  const review = (text.match(/^\s+\/\/ infer:|^\/\/ infer:/gm) ?? []).length;
  process.stdout.write(`[deukpack] schema: ${records} records, ${enums} enums -> ${out}${review ? ` (${review} // infer: lines to review)` : ''}\n`);
}

function table(argv: string[]): void {
  const [command, source, ...args] = argv;
  if (!source || source.startsWith('--')) fail('table needs an input file');
  if (command === 'gen') {
    const [flag, out, mode, extra] = args;
    if (flag !== '--out' || !out || out.startsWith('--') || (mode && mode !== '--read-only') || extra)
      fail('table gen needs --out <dir> [--read-only]');
    const files = generateCsharpManager(source, mode === '--read-only' ? 'read' : 'sqlite');
    writeOutput(out, 'csharp', files);
    process.stdout.write(`[deukpack] table: ${files.length} files -> ${out}\n`);
    return;
  }
  const flags = command === 'schema' ? ['--namespace', '--record', '--key', '--out']
    : command === 'migrate' ? ['--schema', '--out']
    : command === 'import' ? ['--schema', '--sqlite']
    : fail('table needs schema, migrate, import or gen');
  flags.push('--table');
  const options = new Map<string, string>();
  let typeRow = false;
  for (let index = 0; index < args.length; index++) {
    const flag = args[index]!;
    if (flag === '--type-row' && command !== 'migrate' && !typeRow) {
      typeRow = true;
      continue;
    }
    const value = args[++index];
    if (!flags.includes(flag) || !value || value.startsWith('--') || options.has(flag))
      fail('invalid table ' + command + ' option ' + flag);
    options.set(flag, value);
  }
  const required = (flag: string) => options.get(flag) ?? fail('table ' + command + ' needs ' + flag);
  const ext = path.extname(source).toLowerCase();
  if (ext !== '.csv' && ext !== '.tsv') fail('table needs a CSV or TSV file');
  const dialect = { delimiter: ext === '.tsv' ? '\t' : ',', literal: ext === '.tsv', typeRow } as const;
  const text = fs.readFileSync(source, 'utf8');
  const name = required('--table');
  if (command === 'import') {
    const file = required('--schema');
    const { plan, bindings } = importTable(text, fs.readFileSync(file, 'utf8'), name, dialect);
    const target = options.get('--sqlite');
    if (target) {
      checkSqlite(file, target);
      const { DatabaseSync } = require('node:sqlite');
      const db = new DatabaseSync(target);
      try {
        db.exec('BEGIN IMMEDIATE');
        const insert = db.prepare(plan.insertSql);
        for (const row of bindings) insert.run(Object.fromEntries(row.map((v, i) => ['?' + (i + 1), v])));
        db.exec('COMMIT');
      } finally {
        db.close(); // SQLite rolls back an uncommitted transaction.
      }
    }
    process.stdout.write(name + ': ' + bindings.length + (target ? ' inserted' : ' validated') + '\n');
    return;
  }
  const out = required('--out');
  if (command === 'migrate' && path.extname(out).toLowerCase() !== ext) fail('keep the input file extension');
  const output = command === 'migrate'
    ? addTypeRow(text, fs.readFileSync(required('--schema'), 'utf8'), name, dialect)
    : draftTableSchema(text, {
      namespace: required('--namespace'), record: required('--record'), table: name,
      key: required('--key').split(',').map(part => part.trim()), ...dialect,
    });
  fs.mkdirSync(path.dirname(path.resolve(out)), { recursive: true });
  fs.writeFileSync(out, output, { flag: 'wx' });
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
  if (argv[0] === 'sql' && ['ddl', 'migration'].includes(argv[1] ?? '') && !argv[2]?.startsWith('--')) return migrationCommand(argv.slice(1));
  if (argv[0] === 'sql' && argv[1] === 'python' && argv[2] && !argv[2].startsWith('--'))
    return (require('../plugin/python-sql') as typeof import('../plugin/python-sql')).pythonQueries(argv.slice(2));
  if (argv[0] === 'sql' && argv[1] === 'node' && argv[2]?.endsWith('.sql'))
    return (require('../plugin/node-sql') as typeof import('../plugin/node-sql')).nodeQueries(argv.slice(2));
  if (argv[0] === 'sql') return (require('../plugin/csharp-sql') as typeof import('../plugin/csharp-sql')).sqlQueries(argv.slice(1));
  if (argv[0] === 'gen') return gen(genJob(argv.slice(1)));
  if (argv[0] === 'native') return nativeWheel(argv.slice(1));
  if (argv[0] === 'table') return table(argv.slice(1));
  if (argv[0] === 'schema') return schema(argv.slice(1));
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
