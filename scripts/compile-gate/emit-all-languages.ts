import * as fs from 'fs';
import * as path from 'path';
import { DeukLexer } from '../../src/idl-codegen/lexer/DeukLexer';
import { DeukPackASTBuilder } from '../../src/idl-codegen/ast/DeukPackASTBuilder';
import { DeukPackASTResolver } from '../../src/idl-codegen/ast/DeukPackASTResolver';
import { ThriftParser } from '../../src/idl-codegen/core/ThriftParser';
import { ProtoLexer } from '../../src/idl-codegen/proto/ProtoLexer';
import { ProtoASTBuilder } from '../../src/idl-codegen/ast/ProtoASTBuilder';
import { DeukPackAST } from '../../src/idl-codegen/types/DeukPackASTTypes';
import { projectCanonicalSchema } from '../../src/idl-codegen/contracts/projectCanonicalSchema';
import type { CanonicalType } from '../../src/idl-codegen/contracts/CanonicalObjectSchema';
import { StrictTemplateRenderer } from '../../src/idl-codegen/backend/StrictTemplateRenderer';
import { IdlBackendRegistry } from '../../src/idl-codegen/backend/IdlBackendRegistry';
import {
  createTypescriptManifest,
  TypescriptIdlBackend,
} from '../../src/idl-codegen/backend/typescript/TypescriptIdlBackend';
import {
  createJavascriptManifest,
  JavascriptIdlBackend,
} from '../../src/idl-codegen/backend/javascript/JavascriptIdlBackend';
import {
  createPythonManifest,
  PythonIdlBackend,
} from '../../src/idl-codegen/backend/python/PythonIdlBackend';
import {
  createCsharpManifest,
  CsharpIdlBackend,
} from '../../src/idl-codegen/backend/csharp/CsharpIdlBackend';
import {
  createCppManifest,
  CppIdlBackend,
} from '../../src/idl-codegen/backend/cpp/CppIdlBackend';

const ROOT = path.join(__dirname, '..', '..');
const TEMPLATE_ROOT = path.join(ROOT, 'templates');

function parseBySyntax(source: string, fileName: string, ext: string): DeukPackAST {
  if (ext === '.deuk') {
    return new DeukPackASTBuilder().build(new DeukLexer().tokenize(source), fileName, { deuk: true });
  }
  if (ext === '.thrift') {
    return new ThriftParser().parse(source, fileName);
  }
  if (ext === '.proto') {
    return new ProtoASTBuilder().build(new ProtoLexer().tokenize(source), fileName);
  }
  throw new Error(`[emit-all] unsupported idl syntax: ${ext}`);
}

const sourcePath = process.argv[2];
const stageDir = process.argv[3];

if (!sourcePath || !stageDir) {
  throw new Error('[emit-all] usage: emit-all-languages <source.deuk|.thrift|.proto> <stageDir>');
}

const source = fs.readFileSync(sourcePath, 'utf8');
const fileName = path.basename(sourcePath);
const ast = parseBySyntax(source, fileName, path.extname(sourcePath).toLowerCase());

DeukPackASTResolver.resolveExtends(ast);
DeukPackASTResolver.resolveTypeNames(ast);

const errors = DeukPackASTResolver.validateSchema(ast);
if (errors.length > 0) {
  throw new Error(`[emit-all] schema invalid: ${errors.map((e) => String(e.message ?? e)).join('; ')}`);
}

const schema = projectCanonicalSchema(ast);
const renderer = new StrictTemplateRenderer();
const registry = new IdlBackendRegistry();

registry.register(new TypescriptIdlBackend(createTypescriptManifest(TEMPLATE_ROOT), renderer));
registry.register(new JavascriptIdlBackend(createJavascriptManifest(TEMPLATE_ROOT), renderer));
registry.register(new PythonIdlBackend(createPythonManifest(TEMPLATE_ROOT), renderer));
registry.register(new CsharpIdlBackend(createCsharpManifest(TEMPLATE_ROOT), renderer));
// DEUKPACK_CPP_ALLOCATOR=pmr compiles and observes the std::pmr object output instead of the default one.
const cppAllocator = process.env.DEUKPACK_CPP_ALLOCATOR || 'std';
if (cppAllocator !== 'std' && cppAllocator !== 'pmr') {
  throw new Error(`[emit-all] DEUKPACK_CPP_ALLOCATOR="${cppAllocator}" is not std or pmr`);
}
registry.register(new CppIdlBackend(createCppManifest(TEMPLATE_ROOT), renderer, cppAllocator));

function observationKind(type: CanonicalType): string {
  switch (type.kind) {
    case 'scalar':
      if (type.scalar === 'bool') return 'bool';
      if (type.scalar === 'string') return 'string';
      if (type.scalar === 'binary') return 'binary';
      if (type.scalar === 'float' || type.scalar === 'double') return 'float';
      if (type.scalar === 'int64' || type.scalar === 'uint64') return 'bigint';
      return 'integer';
    case 'logical':
      return type.logical === 'timestamp' ? 'bigint' : 'string';
    case 'enum':
      return 'enum';
    case 'record':
      return 'record';
    default:
      return type.kind;
  }
}

const expectedRecords = schema.records.length;
const expectedEnums = schema.enums.length;
const languages: Record<string, { files: string[]; records: number; enums: number }> = {};

for (const language of registry.registeredLanguages()) {
  const backend = registry.require(language);
  const outputRoot = path.join(stageDir, language);

  const generated = backend.generate({ language, outputRoot, schema });

  const records = generated.filter((f) => f.artifact === 'deukpack-record').length;
  const enums = generated.filter((f) => f.artifact === 'deukpack-enum').length;

  // A language lays its declarations out its own way (a file per record, or one file per IDL source file):
  // what is checked is that every canonical record and enum is declared in what was emitted.
  const declares = (name: string): boolean => {
    const word = new RegExp(`\\b${name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`);
    return generated.some((file) => word.test(file.content));
  };
  if (records === 0 && expectedRecords > 0) {
    throw new Error(`[emit-all] ${language}: emitted no record file for ${expectedRecords} canonical records`);
  }
  const missing = [...schema.records, ...schema.enums].map((one) => one.name).filter((name) => !declares(name));
  if (missing.length > 0) {
    throw new Error(`[emit-all] ${language}: no declaration emitted for ${missing.join(', ')}`);
  }

  for (const file of generated) {
    if (file.content.trim().length === 0) {
      throw new Error(`[emit-all] ${language}/${file.path}: rendered empty content`);
    }
    if (/\{\{|\}\}/.test(file.content)) {
      throw new Error(`[emit-all] ${language}/${file.path}: unrendered handlebars token remains`);
    }
    const target =
      file.artifact === 'deukpack-observe'
        ? path.join(stageDir, `${language}-observe`, file.path)
        : path.join(outputRoot, file.path);
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.writeFileSync(target, file.content, 'utf8');
  }

  languages[language] = {
    files: generated.map((f) => f.path).sort(),
    records,
    enums,
  };
}

const cardinalities = new Set<string>();
const schemaKinds = new Set<string>();
for (const record of schema.records) {
  for (const field of record.fields) {
    cardinalities.add(field.cardinality);
    schemaKinds.add(observationKind(field.type));
  }
}

process.stdout.write(JSON.stringify({
  expectedRecords,
  expectedEnums,
  languages,
  cardinalities: [...cardinalities].sort(),
  schemaKinds: [...schemaKinds].sort(),
}));
