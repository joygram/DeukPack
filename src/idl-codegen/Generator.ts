import * as fs from 'fs';
import { bindTypeNameScope } from './lang/TypeNameScope';
import * as path from 'path';
import { DeukLexer } from './lexer/DeukLexer';
import { DeukPackASTBuilder } from './ast/DeukPackASTBuilder';
import { DeukPackASTResolver } from './ast/DeukPackASTResolver';
import { ThriftParser } from './core/ThriftParser';
import { ProtoLexer } from './proto/ProtoLexer';
import { ProtoASTBuilder } from './ast/ProtoASTBuilder';
import type { DeukPackAST } from './types/DeukPackASTTypes';
import { DpWireType, type DpSchemaField } from './core-types/DeukProtocolCore';
import { DeukPackASTUtils } from './utils/DeukPackASTUtils';
import {
  ENUM_TEXT_RULES,
  isEnumTextRule,
  projectCanonicalSchema,
  type EnumTextRule,
  type ProjectSchemaOptions,
} from './contracts/projectCanonicalSchema';
import { generateProtoSchemaFromAst } from './schema/ProtoSchemaEmit';
import { generateThriftSchemaFromAst } from './schema/ThriftSchemaEmit';
import type { CanonicalObjectSchema } from './contracts/CanonicalObjectSchema';
import { StrictTemplateRenderer } from './backend/StrictTemplateRenderer';
import type { IdlBackend } from './backend/IdlBackendRegistry';
import type { SerializerBackend } from './serializer/SerializerPlan';
import { createTypescriptManifest, TypescriptIdlBackend } from './backend/typescript/TypescriptIdlBackend';
import { createJavascriptManifest, JavascriptIdlBackend } from './backend/javascript/JavascriptIdlBackend';
import { createPythonManifest, PythonIdlBackend } from './backend/python/PythonIdlBackend';
import { createCppManifest, CppIdlBackend } from './backend/cpp/CppIdlBackend';
import { CPP_ALLOCATOR_MODES, type CppAllocatorMode } from './backend/cpp/CppContext';
import { createCsharpManifest, CsharpIdlBackend } from './backend/csharp/CsharpIdlBackend';
import { TypescriptSerializerBackend } from './serializer/typescript/TypescriptSerializerBackend';
import { JavascriptSerializerBackend } from './serializer/javascript/JavascriptSerializerBackend';
import { PythonSerializerBackend } from './serializer/python/PythonSerializerBackend';
import type { PythonBind } from './serializer/python/PythonCodecProjector';
import { generatePythonNativeObjects } from './serializer/python/PythonNativeObjects';
import { projectPythonNative } from './serializer/python/PythonNativeBridge';
import { CppSerializerBackend } from './serializer/cpp/CppSerializerBackend';
import { CsharpSerializerBackend } from './serializer/csharp/CsharpSerializerBackend';
import { RustIdlBackend, RustSerializerBackend } from './serializer/rust/RustSerializerBackend';

import { goObjects, goSerializer } from './serializer/go/GoBackend';
import { pythonCells } from './database/PythonCells';
import { generateCsharpSql } from './database/CsharpSqlBackend';
import { generateCsharpTableReaders } from './database/CsharpTableReaders';
import { DEFAULT_SQLITE_LIBRARY, generateCsharpSqlite } from './database/CsharpSqliteBackend';

export const GENERATOR_LANGUAGES = ['typescript', 'javascript', 'python', 'cpp', 'csharp', 'rust', 'go'] as const;
export type GeneratorLanguage = (typeof GENERATOR_LANGUAGES)[number];

// The databases an `entity` can be a table of, and the languages that have typed rows for them.
export const DATABASES = ['sqlite', 'sql'] as const;
export type Database = (typeof DATABASES)[number];
export const DATABASE_LANGUAGES: readonly GeneratorLanguage[] = ['csharp'];
export function isDatabase(value: string): value is Database {
  return (DATABASES as readonly string[]).includes(value);
}
export { DEFAULT_SQLITE_LIBRARY };

export { CPP_ALLOCATOR_MODES, type CppAllocatorMode };
export { ENUM_TEXT_RULES, isEnumTextRule, type EnumTextRule };

export class GeneratorError extends Error {
  constructor(message: string) {
    super(`[deukpack] ${message}`);
    this.name = 'GeneratorError';
  }
}

export interface OutputFile {
  readonly artifact: string;
  readonly path: string;
  readonly content: string;
}

export interface GenerateOptions {
  readonly templateRoot: string;
  // The serializer layer: codecs plus dppack, xpb, xtbinary, xtcompact, dpjson, dpcsv and stream/file I/O.
  readonly serializer: boolean;
  // Gate-only artifacts: observation programs and gate hosts.
  readonly gateArtifacts: boolean;
  // C++ only. 'std' (default): records hold std::vector / std::map / std::set / std::string. 'pmr': records
  // hold the std::pmr containers and are allocator-aware, so a record constructed over a memory resource
  // (an arena) keeps every nested allocation in it. Other languages ignore it.
  readonly cppAllocator?: CppAllocatorMode;
  // Python only. The caller's pydantic models stand for the schema: codecs read into and write from them, and no
  // object module is generated (deukpack.json python.models).
  readonly pythonBind?: PythonBind;
  // Python only. The output is the native objects alone: a pyo3 crate whose classes hold the Rust records. No
  // pydantic model and no python codec is generated (deukpack.json python.native without python.models).
  readonly pythonNativeObjects?: boolean;
  // Typed rows of the schema's entities. Absent: no database code, whether or not the schema declares an entity.
  readonly database?: Database;
  // Inferred query projections have a fixed column set even when values are nullable.
  readonly strictSqlProjection?: boolean;
  readonly tableReaders?: true | readonly string[];
  // The native library the generated driver loads. Absent: DEFAULT_SQLITE_LIBRARY.
  readonly sqliteLibrary?: string;
}

const GATE_ARTIFACTS: readonly string[] = ['deukpack-observe', 'ser-gate-host', 'ser-bench-host'];

// A file is its own namespace: a declaration before (or without) a namespace line lives in the namespace named
// by the file's stem. One namespace shared by several files is the explicit DeukPack extension (namespace line).
// `protoPackage`: the namespace of a package-less .proto file; protobuf shares one package among them all.
function parseSource(source: string, fileName: string, protoPackage?: string): DeukPackAST {
  const extension = path.extname(fileName).toLowerCase();
  const defaultNamespace = path.basename(fileName, path.extname(fileName));
  switch (extension) {
    case '.deuk':
      return new DeukPackASTBuilder().build(new DeukLexer().tokenize(source), fileName, { deuk: true, defaultNamespace });
    case '.thrift':
      return new ThriftParser().parse(source, fileName, { defaultNamespace });
    case '.proto':
      return new ProtoASTBuilder().build(new ProtoLexer().tokenize(source), fileName, {
        defaultNamespace: protoPackage ?? defaultNamespace,
      });
    default:
      throw new GeneratorError(`unsupported idl extension "${extension}" (${fileName}); use .deuk, .proto or .thrift`);
  }
}

export function loadSchemaFromSource(source: string, fileName: string, options: ProjectSchemaOptions = {}): CanonicalObjectSchema {
  return finishSchema(parseSource(source, fileName), fileName, options);
}

// Every record and enum a field names must be declared somewhere in the loaded files.
function assertTypesResolved(ast: DeukPackAST, fileName: string): void {
  const records = new Set(ast.records.map((r) => r.name));
  const enums = new Set(ast.enums.map((e) => e.name));
  const missing = new Set<string>();
  const walk = (schema: DpSchemaField | undefined, where: string): void => {
    if (!schema) return;
    if (schema.recordType !== undefined && !records.has(schema.recordType)) missing.add(`${where}: ${schema.recordType}`);
    if (schema.enumType !== undefined && !enums.has(schema.enumType)) missing.add(`${where}: ${schema.enumType}`);
    walk(schema.elementType, where);
    walk(schema.keyType, where);
    walk(schema.valueType, where);
  };
  for (const record of ast.records) for (const field of record.fields) walk(field.schema, `${record.name}.${field.name}`);
  if (missing.size > 0) {
    const list = [...missing];
    throw new GeneratorError(
      `${fileName}: ${list.length} type reference(s) declared nowhere — ${list.slice(0, 10).join('; ')}${list.length > 10 ? '; …' : ''}`,
    );
  }
}

function finishSchema(ast: DeukPackAST, fileName: string, options: ProjectSchemaOptions = {}): CanonicalObjectSchema {
  DeukPackASTResolver.resolveMessages(ast);
  DeukPackASTResolver.resolveExtends(ast);
  DeukPackASTResolver.resolveTypeNames(ast);
  const errors = DeukPackASTResolver.validateSchema(ast);
  if (errors.length > 0) {
    throw new GeneratorError(
      `${fileName}: schema invalid — ${errors.map((entry) => String(entry.message ?? entry)).join('; ')}`,
    );
  }
  assertTypesResolved(ast, fileName);
  return projectCanonicalSchema(ast, options);
}

export interface LoadSchemaOptions extends ProjectSchemaOptions {
  // Directories searched for an include after the including file's own directory (thrift -I).
  readonly includeDirs?: readonly string[];
  // Directories searched with every directory below them.
  readonly includeTrees?: readonly string[];
}

function directoriesUnder(root: string): string[] {
  const out = [root];
  for (const entry of fs.readdirSync(root, { withFileTypes: true })) {
    if (entry.isDirectory() && !entry.name.startsWith('.')) out.push(...directoriesUnder(path.join(root, entry.name)));
  }
  return out;
}

// Thrift include: the included file is looked up beside the including file, then in the include directories;
// its declarations join one schema, and its types are named `<file stem>.<Type>` from the including file.
function loadWithIncludes(entry: string, options: LoadSchemaOptions): DeukPackAST {
  const searchDirs = [
    ...(options.includeDirs ?? []).map((dir) => path.resolve(dir)),
    ...(options.includeTrees ?? []).flatMap((dir) => directoriesUnder(path.resolve(dir))),
  ];
  const loaded = new Set<string>();
  const asts: DeukPackAST[] = [];
  // One include name is one file in a schema: the first file it resolved to. A same-named file elsewhere would
  // declare the same file namespace a second time, so it is passed over, and said so.
  const fileByName = new Map<string, string>();
  const passedOver = new Set<string>();
  // every package-less .proto of the schema shares one package, named after the entry file
  const protoPackage = path.basename(entry, path.extname(entry));
  const visit = (file: string): void => {
    const key = path.resolve(file);
    if (loaded.has(key)) return;
    loaded.add(key);
    const ast = parseSource(fs.readFileSync(key, 'utf8'), key, protoPackage);
    const namespace = ast.namespaces.find((ns) => ns.language === '*') ?? ast.namespaces[0];
    ast.fileNamespaceMap = { [key]: namespace?.name ?? '' };
    asts.push(ast);
    for (const include of ast.includes) {
      const name = include.trim();
      const found = [path.dirname(key), ...searchDirs]
        .map((dir) => path.resolve(dir, name))
        .find((candidate) => fs.existsSync(candidate));
      if (!found) throw new GeneratorError(`include "${name}" not found (from ${key})`);
      const first = fileByName.get(path.basename(found));
      if (first !== undefined && first !== found) {
        if (!passedOver.has(found)) {
          passedOver.add(found);
          console.warn(`[deukpack] include "${name}" from ${key}: using ${first}, passing over ${found}`);
        }
        continue;
      }
      fileByName.set(path.basename(found), found);
      visit(found);
    }
  };
  fileByName.set(path.basename(path.resolve(entry)), path.resolve(entry));
  visit(entry);
  const merged = DeukPackASTUtils.mergeASTs(asts);
  joinProtoExtensions(merged, asts);
  retypeCrossFileEnums(merged);
  return merged;
}

// proto `extend Target { ... }`: the fields are Target's own on the wire, so they join Target's field list.
function joinProtoExtensions(merged: DeukPackAST, asts: readonly DeukPackAST[]): void {
  for (const ast of asts) {
    for (const extension of ast.protoExtensions ?? []) {
      const dotted = extension.target.replace(/\./g, '::');
      const candidates = [dotted, extension.namespace ? `${extension.namespace}::${dotted}` : dotted];
      const target = merged.records.find((record) => candidates.includes(record.name));
      if (!target) {
        throw new GeneratorError(`extend ${extension.target}: the message it extends is declared nowhere`);
      }
      for (const field of extension.fields) {
        const clash = target.fields.find((existing) => existing.id === field.id);
        if (clash) {
          throw new GeneratorError(
            `extend ${extension.target}: field ${field.name} = ${field.id} takes the number of ${clash.name}`,
          );
        }
        target.fields.push(field);
      }
    }
  }
}

// A proto file tells an enum from a message only among its own declarations, so a field naming an enum of an
// imported file arrives as a message reference. Once every file is merged, such a reference is the enum.
function retypeCrossFileEnums(ast: DeukPackAST): void {
  const records = new Set(ast.records.map((record) => record.name));
  const enums = new Set(ast.enums.map((entry) => entry.name));
  const resolve = (name: string, namespace: string): string | undefined => {
    const dotted = name.replace(/\./g, '::');
    const candidates = [name, dotted, namespace ? `${namespace}::${dotted}` : dotted];
    if (candidates.some((candidate) => records.has(candidate))) return undefined;
    return candidates.find((candidate) => enums.has(candidate));
  };
  const visit = (schema: DpSchemaField | undefined, namespace: string): void => {
    if (!schema) return;
    if (schema.recordType !== undefined) {
      const found = resolve(schema.recordType, namespace);
      if (found !== undefined) {
        const node = schema as { wireType: DpWireType; recordType?: string; enumType?: string };
        delete node.recordType;
        node.enumType = found;
        node.wireType = DpWireType.Int32;
      }
    }
    visit(schema.elementType, namespace);
    visit(schema.keyType, namespace);
    visit(schema.valueType, namespace);
  };
  for (const record of ast.records) {
    const namespace = record.name.includes('::') ? record.name.slice(0, record.name.lastIndexOf('::')) : '';
    for (const field of record.fields) visit(field.schema, namespace);
  }
}

// The same schema re-expressed in another IDL syntax, as source text.
export function convertIdl(file: string, syntax: 'proto' | 'thrift'): string {
  if (!fs.existsSync(file)) throw new GeneratorError(`idl file not found: ${file}`);
  const ast = parseSource(fs.readFileSync(file, 'utf8'), path.basename(file));
  DeukPackASTResolver.resolveExtends(ast);
  DeukPackASTResolver.resolveTypeNames(ast);
  return syntax === 'proto' ? generateProtoSchemaFromAst(ast) : generateThriftSchemaFromAst(ast);
}

export function loadSchema(file: string, options: LoadSchemaOptions = {}): CanonicalObjectSchema {
  if (!fs.existsSync(file)) throw new GeneratorError(`idl file not found: ${file}`);
  return finishSchema(loadWithIncludes(file, options), path.basename(file), options);
}

interface LanguageBackends {
  objects(templateRoot: string, renderer: StrictTemplateRenderer, options: GenerateOptions): IdlBackend;
  serializer(templateRoot: string, renderer: StrictTemplateRenderer, options: GenerateOptions): SerializerBackend;
}

const BACKENDS: Readonly<Record<GeneratorLanguage, LanguageBackends>> = {
  typescript: {
    objects: (root, renderer) => new TypescriptIdlBackend(createTypescriptManifest(root), renderer),
    serializer: (root, renderer) => new TypescriptSerializerBackend(root, renderer),
  },
  javascript: {
    objects: (root, renderer) => new JavascriptIdlBackend(createJavascriptManifest(root), renderer),
    serializer: (root, renderer) => new JavascriptSerializerBackend(root, renderer),
  },
  python: {
    objects: (root, renderer) => new PythonIdlBackend(createPythonManifest(root), renderer),
    serializer: (root, renderer, options) => new PythonSerializerBackend(root, renderer, options.pythonBind),
  },
  cpp: {
    objects: (root, renderer, options) => new CppIdlBackend(createCppManifest(root), renderer, cppAllocatorOf(options)),
    serializer: (root, renderer, options) => new CppSerializerBackend(root, renderer, cppAllocatorOf(options)),
  },
  csharp: {
    objects: (root, renderer, options) => new CsharpIdlBackend(createCsharpManifest(root), renderer, options.database === 'sql'),
    serializer: (root, renderer) => new CsharpSerializerBackend(root, renderer),
  },
  go: { objects: () => goObjects, serializer: (root) => goSerializer(root) },
  rust: {
    objects: (root, renderer) => new RustIdlBackend(root, renderer),
    serializer: (root, renderer) => new RustSerializerBackend(root, renderer),
  },
};

export function isCppAllocatorMode(value: string): value is CppAllocatorMode {
  return (CPP_ALLOCATOR_MODES as readonly string[]).includes(value);
}

function cppAllocatorOf(options: GenerateOptions): CppAllocatorMode {
  const mode = options.cppAllocator ?? 'std';
  if (!isCppAllocatorMode(mode)) {
    throw new GeneratorError(`unknown cpp allocator "${String(mode)}"; use ${CPP_ALLOCATOR_MODES.join(' or ')}`);
  }
  return mode;
}

export function isGeneratorLanguage(value: string): value is GeneratorLanguage {
  return (GENERATOR_LANGUAGES as readonly string[]).includes(value);
}

export function generate(
  schema: CanonicalObjectSchema,
  language: GeneratorLanguage,
  options: GenerateOptions,
): OutputFile[] {
  if (options.tableReaders && (language !== 'csharp' || options.database !== 'sql'))
    throw new GeneratorError('Table readers require C# and --database sql');
  const backends = BACKENDS[language];
  bindTypeNameScope(schema);
  const renderer = new StrictTemplateRenderer();
  if (language === 'python' && options.pythonNativeObjects) {
    if (options.pythonBind !== undefined) throw new GeneratorError('python native objects do not go with bound models');
    if (!options.serializer) throw new GeneratorError('python native objects need the serializer');
    return generatePythonNativeObjects(schema, options.templateRoot);
  }
  const bound = language === 'python' && options.pythonBind !== undefined;
  if (bound && !options.serializer) throw new GeneratorError('python models bound to the caller need the serializer');
  const files: OutputFile[] = bound
    ? []
    : [...backends.objects(options.templateRoot, renderer, options).generate({ language, outputRoot: '', schema })];
  if (language === 'python' && !bound) files.push(...pythonCells(schema, options.templateRoot, renderer));
  if (options.serializer) {
    files.push(...backends.serializer(options.templateRoot, renderer, options).generate(schema));
  }
  if (options.database !== undefined) {
    if (!options.serializer && schema.records.some(r => r.fields.some(f =>
        f.attributes.neutral.some(t => /^storage:/i.test(t)))))
      throw new GeneratorError('Packed SQL columns require codecs. Remove --no-serializer.');
    if (!DATABASE_LANGUAGES.includes(language)) {
      throw new GeneratorError(`${language}: no ${options.database} rows; they are generated for ${DATABASE_LANGUAGES.join(', ')}`);
    }
    if (options.database === 'sql') {
      if (options.sqliteLibrary !== undefined) throw new GeneratorError('sqliteLibrary requires --database sqlite');
      files.push(...generateCsharpSql(schema, options.templateRoot, renderer, options.strictSqlProjection));
      if (options.tableReaders) files.push(generateCsharpTableReaders(schema,
        options.tableReaders === true ? undefined : options.tableReaders));
    } else {
      files.push(...generateCsharpSqlite(schema, options.templateRoot, renderer, options.sqliteLibrary));
    }
  }
  if (bound && options.pythonBind!.native) files.push(...pythonNative(schema, options.pythonBind!, options, renderer));
  const kept = options.gateArtifacts ? files : files.filter((file) => !GATE_ARTIFACTS.includes(file.artifact));

  const seen = new Set<string>();
  for (const file of kept) {
    if (seen.has(file.path)) throw new GeneratorError(`${language}: two artifacts claim output path ${file.path}`);
    seen.add(file.path);
  }
  return kept;
}

// python.native: the Rust codec of the same schema in native/src, the bridge over the bound models, and dp_native.py.
function pythonNative(
  schema: CanonicalObjectSchema,
  bind: PythonBind,
  options: GenerateOptions,
  renderer: StrictTemplateRenderer,
): OutputFile[] {
  const rust = generate(schema, 'rust', { templateRoot: options.templateRoot, serializer: true, gateArtifacts: false });
  const { bridge } = projectPythonNative(schema, bind, rust.filter((file) => file.path.endsWith('.model.rs')));
  const manifest = { language: 'python', templateDir: path.join(options.templateRoot, 'python') };
  const render = (templateFile: string, data: object = {}): string => renderer.render(manifest, { templateFile }, data);
  const choices = new Set(bind.scalarChoice);
  const data = {
    modules: bind.models,
    records: schema.records.filter((record) => !choices.has(record.name)).map((record) => ({
      name: record.name,
      fields: record.fields.map((field) => field.schemaName),
    })),
    enums: schema.enums.map((one) => ({ name: one.name, pairs: one.values.map((value) => ({ name: value.name, wire: value.integer.decimal })) })),
  };
  return [
    ...rust.map((file) => ({ artifact: 'python-native', path: `native/src/${file.path}`, content: file.content })),
    { artifact: 'python-native', path: 'native/Cargo.toml', content: render('native/Cargo.toml.hbs') },
    { artifact: 'python-native', path: 'native/pyproject.toml', content: render('native/pyproject.toml.hbs') },
    { artifact: 'python-native', path: 'native/src/lib.rs', content: render('native/lib.rs.hbs') },
    { artifact: 'python-native', path: 'native/src/bridge_rt.rs', content: render('native/bridge_rt.rs.hbs') },
    { artifact: 'python-native', path: 'native/src/bridge.rs', content: bridge },
    { artifact: 'python-native', path: 'dp_native.py', content: render('native/dp_native.py.hbs', data) },
  ];
}

// The files the last run wrote into an output directory: a file it wrote that this run does not write is removed,
// so a layout change (or a removed declaration) leaves no stale definition behind. Nothing else is touched.
const GENERATED_LIST = '.deukpack-generated';

export function writeOutput(outDir: string, language: GeneratorLanguage, files: readonly OutputFile[]): void {
  fs.mkdirSync(outDir, { recursive: true });
  const listFile = path.join(outDir, GENERATED_LIST);
  const now = new Set(files.map((file) => file.path.replace(/\\/g, '/')));
  if (fs.existsSync(listFile)) {
    for (const before of fs.readFileSync(listFile, 'utf8').split('\n').filter(Boolean)) {
      if (now.has(before)) continue;
      const stale = path.resolve(outDir, before);
      if (!stale.startsWith(path.resolve(outDir) + path.sep)) continue;
      fs.rmSync(stale, { force: true });
    }
  }
  fs.writeFileSync(listFile, `${[...now].sort().join('\n')}\n`, 'utf8');
  for (const file of files) {
    const target = path.join(outDir, file.path);
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.writeFileSync(target, file.content, 'utf8');
  }
  // Python output is one importable package: generated modules import each other relatively.
  if (language === 'python') {
    const init = path.join(outDir, '__init__.py');
    if (!fs.existsSync(init)) fs.writeFileSync(init, '', 'utf8');
  }
}
