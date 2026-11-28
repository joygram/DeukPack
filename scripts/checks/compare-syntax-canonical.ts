import * as fs from 'fs';
import * as path from 'path';
import { DeukLexer } from '../../src/idl-codegen/lexer/DeukLexer';
import { DeukPackASTBuilder } from '../../src/idl-codegen/ast/DeukPackASTBuilder';
import { DeukPackASTResolver } from '../../src/idl-codegen/ast/DeukPackASTResolver';
import { ThriftParser } from '../../src/idl-codegen/core/ThriftParser';
import { ProtoLexer } from '../../src/idl-codegen/proto/ProtoLexer';
import { ProtoASTBuilder } from '../../src/idl-codegen/ast/ProtoASTBuilder';
import { DeukPackASTUtils } from '../../src/idl-codegen/utils/DeukPackASTUtils';
import { projectCanonicalSchema } from '../../src/idl-codegen/contracts/projectCanonicalSchema';
import { generateProtoSchemaFromAst } from '../../src/idl-codegen/schema/ProtoSchemaEmit';
import { generateThriftSchemaFromAst } from '../../src/idl-codegen/schema/ThriftSchemaEmit';
import type { DeukPackAST } from '../../src/idl-codegen/types/DeukPackASTTypes';

const ROOT = path.join(__dirname, '..', '..');
const FIXTURES = path.join(ROOT, 'test', 'fixtures', 'idl');

function read(name: string): string {
  const file = path.join(FIXTURES, name);
  if (!fs.existsSync(file)) throw new Error(`fixture not found: ${file}`);
  return fs.readFileSync(file, 'utf8');
}

function parse(name: string): DeukPackAST {
  const source = read(name);
  const ext = path.extname(name).toLowerCase();
  if (ext === '.deuk') {
    return new DeukPackASTBuilder().build(new DeukLexer().tokenize(source), name, { deuk: true });
  }
  if (ext === '.thrift') {
    return new ThriftParser().parse(source, name);
  }
  if (ext === '.proto') {
    return new ProtoASTBuilder().build(new ProtoLexer().tokenize(source), name);
  }
  throw new Error(`unsupported idl syntax: ${ext}`);
}

function resolve(ast: DeukPackAST) {
  DeukPackASTResolver.resolveExtends(ast);
  DeukPackASTResolver.resolveTypeNames(ast);
  const errors = DeukPackASTResolver.validateSchema(ast);
  if (errors.length > 0) {
    throw new Error(errors.map((e) => String((e as { message?: unknown }).message ?? e)).join('; '));
  }
  return projectCanonicalSchema(ast);
}

const SOURCES = ['tri.deuk', 'tri.thrift', 'tri.proto'];

const merged = DeukPackASTUtils.mergeAndDeduplicate(SOURCES.map(parse));
const schema = resolve(merged);

console.log(`[tri] ${SOURCES.length} sources merged: ${SOURCES.join(', ')}`);
console.log(
  `[tri] one object set: ${schema.records.length} record + ${schema.enums.length} enum`,
);

const canonicalName = (name: string): string => name.replace(/::/g, '.');

const declared = new Set([
  ...schema.records.map((r) => canonicalName(r.qualifiedName)),
  ...schema.enums.map((e) => canonicalName(e.qualifiedName)),
]);

const enumNames = new Set(schema.enums.map((e) => canonicalName(e.qualifiedName)));

let dangling = 0;
let misclassified = 0;

function inspect(owner: string, fieldName: string, type: unknown): void {
  if (type === null || typeof type !== 'object') return;
  const shape = type as { kind?: string; typeName?: string; element?: unknown; key?: unknown; value?: unknown };

  if (shape.kind === 'record' || shape.kind === 'enum') {
    const name = canonicalName(shape.typeName ?? '');
    if (!declared.has(name)) {
      console.error(`[tri] ${owner}.${fieldName} references '${name}', which no source declares`);
      dangling += 1;
    } else if (shape.kind === 'record' && enumNames.has(name)) {
      console.error(`[tri] ${owner}.${fieldName} treats enum '${name}' as a record`);
      misclassified += 1;
    } else if (shape.kind === 'enum' && !enumNames.has(name)) {
      console.error(`[tri] ${owner}.${fieldName} treats record '${name}' as an enum`);
      misclassified += 1;
    }
  }

  for (const nested of [shape.element, shape.key, shape.value]) {
    if (nested !== undefined) inspect(owner, fieldName, nested);
  }
}

for (const record of schema.records) {
  for (const field of record.fields) {
    inspect(record.name, field.schemaName, field.type);
  }
}

if (dangling > 0 || misclassified > 0) {
  console.error(
    `[tri] cross-syntax references did not resolve: ${dangling} dangling, ${misclassified} misclassified`,
  );
  process.exit(1);
}

console.log('[tri] every cross-syntax type reference resolves to the declaration that owns it');

const declaredNamespace = merged.namespaces[0]?.name ?? '';
const emittedProto = generateProtoSchemaFromAst(merged);
const emittedThrift = generateThriftSchemaFromAst(merged);

for (const [label, body, pattern] of [
  ['proto', emittedProto, new RegExp(`^package ${declaredNamespace};`, 'm')],
  ['thrift', emittedThrift, new RegExp(`^namespace \\* ${declaredNamespace}`, 'm')],
] as const) {
  if (!pattern.test(body)) {
    console.error(`[tri] ${label} emit dropped the declared namespace '${declaredNamespace}'`);
    process.exit(1);
  }
}

function flatten(projected: ReturnType<typeof projectCanonicalSchema>): Record<string, string> {
  const out: Record<string, string> = {};
  for (const record of projected.records) {
    for (const field of record.fields) {
      out[`${record.qualifiedName}.${field.schemaName}`] = JSON.stringify(field);
    }
  }
  return out;
}

const before = flatten(schema);
const roundTrip = flatten(
  resolve(new ProtoASTBuilder().build(new ProtoLexer().tokenize(emittedProto), 'tri.roundtrip.proto')),
);

let drifted = 0;
for (const key of [...new Set([...Object.keys(before), ...Object.keys(roundTrip)])].sort()) {
  if (before[key] === roundTrip[key]) continue;
  drifted += 1;
  console.error(`[tri] round trip differs at ${key}`);
  console.error(`[tri]   merged: ${before[key] ?? 'MISSING'}`);
  console.error(`[tri]   reread: ${roundTrip[key] ?? 'MISSING'}`);
}

if (drifted > 0) {
  console.error('[tri] emitting the merged set to proto and reading it back loses schema meaning');
  process.exit(1);
}

console.log(`[tri] merged set survives a proto round trip: ${Object.keys(before).length} fields`);
process.exit(0);
