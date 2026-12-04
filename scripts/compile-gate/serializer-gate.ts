import * as fs from 'fs';
import * as path from 'path';
import { spawnSync } from 'child_process';
import { parse as parseCsv } from 'csv-parse/sync';
import protobuf from 'protobufjs';
import type { CanonicalObjectSchema, CanonicalValue } from '../../src/idl-codegen/contracts/CanonicalObjectSchema';
import {
  convertIdl,
  CPP_ALLOCATOR_MODES,
  generate,
  isCppAllocatorMode,
  isGeneratorLanguage,
  loadSchema,
  loadSchemaFromSource,
  type CppAllocatorMode,
} from '../../src/idl-codegen/Generator';
import { fuzzSchema } from './schema-fuzz';
import {
  planSchema,
  formatsFor,
  SERIALIZER_FORMATS,
  type SerNode,
  type SerRecord,
  type SerializerFormat,
} from '../../src/idl-codegen/serializer/SerializerPlan';
import { hostPlatform, loadLanguageSpec, SERIALIZER_LANGUAGES, type GeneratedSource } from './serializer-languages';

const thrift = require('thrift');
const Int64 = require('node-int64');
const { auditForbiddenTokens } = require('./forbidden-tokens');

const ROOT = path.join(__dirname, '..', '..');
const TEMPLATE_ROOT = path.join(ROOT, 'templates');
const FIXTURES = path.join(ROOT, 'test', 'fixtures', 'idl');
const STREAM_COUNT = 3;
export const CASES = ['filled', 'sparse'] as const;
type CaseName = (typeof CASES)[number];

const WIRE: Readonly<Record<string, number>> = {
  Bool: 2, Byte: 3, SByte: 4, Int16: 5, UInt16: 6, Int32: 7, UInt32: 8, Int64: 9, UInt64: 10,
  Float: 11, Double: 12, String: 13, Binary: 14, Struct: 15, List: 16, Set: 17, Map: 18,
};

const TTYPE: Readonly<Record<string, number>> = {
  Bool: 2, Byte: 3, SByte: 3, Int16: 6, UInt16: 6, Int32: 8, UInt32: 8, Int64: 10, UInt64: 10,
  Float: 4, Double: 4, String: 11, Binary: 11, Struct: 12, Map: 13, Set: 14, List: 15,
};

type Value =
  | boolean
  | number
  | bigint
  | string
  | Uint8Array
  | RecordValue
  | Value[]
  | MapValue;

export interface RecordValue {
  readonly record: string;
  readonly fields: Map<string, Value>;
}

interface MapValue {
  readonly entries: [Value, Value][];
}

export const errors: string[] = [];
let checks = 0;

export function checkCount(): number {
  return checks;
}

export function report(where: string, detail: string): void {
  errors.push(`${where}: ${detail}`);
}

// ── expected values ─────────────────────────────────────────────────────

const TEXTS = ['he said "hi", 한글✓\nline2 😀', 'plain', '', ' padded ,;\t', 'a\\b/c'];

function sampleScalar(op: string, salt: number, sparse: boolean): Value {
  const pick = <T>(values: T[]): T => values[salt % values.length]!;
  switch (op) {
    case 'bool':
      return sparse ? false : salt % 2 === 0;
    case 'i8':
      return sparse ? 0 : pick([-128, 127, -1, 5]);
    case 'u8':
      return sparse ? 0 : pick([255, 128, 1, 77]);
    case 'i16':
      return sparse ? 0 : pick([-32768, 32767, -2, 300]);
    case 'u16':
      return sparse ? 0 : pick([65535, 32768, 2, 40000]);
    case 'i32':
      return sparse ? 0 : pick([-2147483648, 2147483647, -3, 70000, 15, -16]);
    case 'u32':
      return sparse ? 0 : pick([4294967295, 2147483648, 3, 3000000000]);
    case 'i64':
      return sparse ? 0n : pick([-9223372036854775808n, 9223372036854775807n, -4n, 9007199254740993n]);
    case 'u64':
      return sparse ? 0n : pick([18446744073709551615n, 9223372036854775808n, 4n, 9007199254740993n]);
    case 'f32':
      return sparse ? 0 : pick([Math.fround(0.1), 1.5, -2.25, Math.fround(3.4e38)]);
    case 'f64':
      return sparse ? 0 : pick([0.1, -1.5, 1e-300, 1.7976931348623157e308, 123456789.125]);
    case 'string':
      return sparse ? '' : pick(TEXTS);
    case 'binary':
      return sparse ? new Uint8Array(0) : pick([Uint8Array.from([0, 255, 1, 2, 3]), Uint8Array.from([9]), new Uint8Array(0)]);
    default:
      throw new Error(`no sample for op ${op}`);
  }
}

function distinctKeys(node: SerNode, count: number, salt: number): Value[] {
  const keys: Value[] = [];
  const seen = new Set<string>();
  for (let i = 0; keys.length < count && i < 64; i += 1) {
    const key = sample(node, salt + i, false, 0);
    const text = keyText(key);
    if (seen.has(text)) continue;
    seen.add(text);
    keys.push(key);
  }
  return keys;
}

function keyText(value: Value): string {
  if (value instanceof Uint8Array) return Buffer.from(value).toString('base64');
  return String(value);
}

let recordsByName = new Map<string, SerRecord>();
let enumValuesByName = new Map<string, number[]>();

function enumValues(typeName: string): number[] {
  const leaf = typeName.split('.').pop()!.split('::').pop()!;
  const found = enumValuesByName.get(typeName.replace(/::/g, '.')) ?? enumValuesByName.get(leaf);
  if (!found || found.length === 0) throw new Error(`no enum values for ${typeName}`);
  return found;
}

// each member's text in the json format, by wire value
let enumTextsByName = new Map<string, Map<number, string>>();

function enumTexts(typeName: string): Map<number, string> {
  const leaf = typeName.split('.').pop()!.split('::').pop()!;
  const found = enumTextsByName.get(typeName.replace(/::/g, '.')) ?? enumTextsByName.get(leaf);
  if (!found) throw new Error(`no enum texts for ${typeName}`);
  return found;
}

// Plans are named by qualified name (ns.Record); a type reference may spell it ns::Record or name the leaf.
function recordOf(typeName: string): SerRecord {
  const leaf = typeName.split('.').pop()!.split('::').pop()!;
  const found = recordsByName.get(typeName.replace(/::/g, '.')) ?? recordsByName.get(leaf);
  if (!found) throw new Error(`no record plan for ${typeName}`);
  return found;
}

function sample(node: SerNode, salt: number, sparse: boolean, depth: number): Value {
  switch (node.kind) {
    case 'scalar':
      return sampleScalar(node.op, salt, sparse);
    case 'enum': {
      const values = enumValues(node.typeName);
      return sparse ? values[0]! : values[salt % values.length]!;
    }
    case 'record':
      return sampleRecord(recordOf(node.typeName), salt, sparse, depth + 1);
    case 'list': {
      if (sparse || depth > 2) return [];
      const count = salt % 4 === 1 ? 20 : 3;
      return Array.from({ length: count }, (_, i) => sample(node.element, salt + i, false, depth + 1));
    }
    case 'set':
      return sparse ? [] : distinctKeys(node.element, 3, salt);
    case 'map':
      if (sparse) return { entries: [] };
      return {
        entries: distinctKeys(node.key, 3, salt).map((key, i): [Value, Value] => [
          key,
          sample(node.value, salt + i, false, depth + 1),
        ]),
      };
  }
}

// Declared defaults, by record then field. A default the definition declares is the object's starting value in
// every language, so an optional field with one is never absent; a field the definition gives none stays absent.
let declaredDefaults = new Map<string, Map<string, { node: SerNode; value: CanonicalValue; optional: boolean }>>();

function declaredDefault(record: SerRecord, schemaName: string, optionalOnly: boolean): Value | undefined {
  const entry = declaredDefaults.get(record.name)?.get(schemaName);
  if (!entry || (optionalOnly && !entry.optional)) return undefined;
  return canonicalToValue(entry.node, entry.value);
}

const optionalDefaults = {
  get: (recordName: string) => ({
    get: (schemaName: string): Value | undefined => {
      const record = recordsByName.get(recordName);
      return record ? declaredDefault(record, schemaName, true) : undefined;
    },
  }),
};

function canonicalToValue(node: SerNode, value: CanonicalValue): Value | undefined {
  switch (value.kind) {
    case 'bool':
      return value.value;
    case 'integer':
      if (node.kind === 'scalar' && (node.op === 'i64' || node.op === 'u64')) return BigInt(value.decimal);
      return Number(value.decimal);
    case 'float':
      return node.kind === 'scalar' && node.op === 'f32' ? Math.fround(Number(value.decimal)) : Number(value.decimal);
    case 'string':
      return value.value;
    case 'binary':
      return Uint8Array.from(Buffer.from(value.base64, 'base64'));
    case 'enum': {
      const values = enumMembersByName.get(value.typeName.replace(/::/g, '.'));
      return values?.get(value.member);
    }
    // A record value names some fields; the rest start at their own declared default, or zero without one.
    case 'record': {
      if (node.kind !== 'record') return undefined;
      const record = recordOf(node.typeName);
      const given = new Map(value.fields.map((field) => [field.schemaName, field.value] as const));
      const fields = new Map<string, Value>();
      for (const field of record.fields) {
        const named = given.get(field.schemaName);
        const item = named !== undefined
          ? canonicalToValue(field.node, named)
          : declaredDefault(record, field.schemaName, false);
        if (item !== undefined) fields.set(field.schemaName, item);
        else if (field.cardinality !== 'optional') fields.set(field.schemaName, sample(field.node, 0, true, 0));
      }
      return { record: record.name, fields };
    }
    // A collection has no presence: an optional empty one is not written (SERIALIZER_CONTRACT presence).
    default:
      return undefined;
  }
}

let enumMembersByName = new Map<string, Map<string, number>>();

function bindDefaults(schema: CanonicalObjectSchema, plans: readonly SerRecord[]): void {
  enumMembersByName = new Map(
    schema.enums.map((entry) => [
      entry.qualifiedName.replace(/::/g, '.'),
      new Map(entry.values.map((value) => [value.name, Number(value.integer.decimal)])),
    ]),
  );
  declaredDefaults = new Map();
  schema.records.forEach((record, index) => {
    const plan = plans[index]!;
    const defaults = new Map<string, { node: SerNode; value: CanonicalValue; optional: boolean }>();
    for (const field of record.fields) {
      if (field.default.kind !== 'value') continue;
      const node = plan.fields.find((entry) => entry.id === field.id)!.node;
      defaults.set(field.schemaName, { node, value: field.default.value, optional: field.cardinality === 'optional' });
    }
    declaredDefaults.set(plan.name, defaults);
  });
}

export function sampleRecord(record: SerRecord, salt: number, sparse: boolean, depth: number): RecordValue {
  const fields = new Map<string, Value>();
  for (const field of record.fields) {
    if (field.cardinality === 'optional' && (sparse || depth > 2)) {
      const declared = optionalDefaults.get(record.name)?.get(field.schemaName);
      if (declared !== undefined) fields.set(field.schemaName, declared);
      continue;
    }
    fields.set(field.schemaName, sample(field.node, salt + field.id, sparse, depth));
  }
  return { record: record.name, fields };
}

// ── data cases ──────────────────────────────────────────────────────────
// --data <file.json>: { "<record>": [ { "<field>": "<text>" | {…} | […] }, … ] } — records read from real data
// (e.g. the Excel metadata), each becoming a case of its own. Scalars arrive as text in the schema's type.

function dataScalar(op: string, text: string, where: string): Value {
  const s = text.trim();
  switch (op) {
    case 'bool':
      return s === '1' || s.toLowerCase() === 'true';
    case 'i64':
    case 'u64':
      return BigInt(s);
    case 'f32':
      return Math.fround(Number(s));
    case 'string':
      return text;
    case 'binary':
      return Uint8Array.from(Buffer.from(text, 'base64'));
    default: {
      const n = Number(s);
      if (!Number.isFinite(n)) throw new Error(`${where}: "${text}" is not a number`);
      return n;
    }
  }
}

function dataValue(node: SerNode, raw: unknown, where: string): Value {
  switch (node.kind) {
    case 'scalar':
      return dataScalar(node.op, String(raw), where);
    case 'enum': {
      // A wire value the enum does not declare is invalid data: every codec rejects it (fail-first).
      const value = dataScalar('i32', String(raw), where) as number;
      if (!enumValues(node.typeName).includes(value)) throw new DataError(`${where}: ${value} is not declared in ${node.typeName}`);
      return value;
    }
    case 'record':
      return dataRecord(recordOf(node.typeName), raw as Record<string, unknown>, where);
    case 'list':
    case 'set':
      return (raw as unknown[]).map((item, i) => dataValue(node.element, item, `${where}[${i}]`));
    case 'map':
      return { entries: [] };
  }
}

// Fields the data leaves out: optional ones stay absent, required ones take their empty value.
export function dataRecord(record: SerRecord, raw: Record<string, unknown>, where: string): RecordValue {
  const fields = new Map<string, Value>();
  for (const field of record.fields) {
    const value = raw[field.schemaName];
    if (value === undefined) {
      const declared = optionalDefaults.get(record.name)?.get(field.schemaName);
      if (declared !== undefined) fields.set(field.schemaName, declared);
      else if (field.cardinality !== 'optional') fields.set(field.schemaName, sample(field.node, 0, true, 0));
      continue;
    }
    fields.set(field.schemaName, dataValue(field.node, value, `${where}.${field.schemaName}`));
  }
  return { record: record.name, fields };
}

class DataError extends Error {}

const dataFiles: string[] = [];
// Records of the data that the schema rejects (not a codec failure): reported, not run.
const dataRejected: string[] = [];

// The bench reads the same data files.
export function useDataFiles(files: readonly string[]): void {
  dataFiles.splice(0, dataFiles.length, ...files);
}

export function dataCases(plan: SerRecord): RecordValue[] {
  const out: RecordValue[] = [];
  for (const file of dataFiles) {
    const all = JSON.parse(fs.readFileSync(file, 'utf8')) as Record<string, Record<string, unknown>[]>;
    const rows = all[plan.name] ?? all[plan.name.replace(/::/g, '.')] ?? [];
    rows.forEach((row, i) => {
      try {
        out.push(dataRecord(plan, row, `${path.basename(file)}:${plan.name}[${i}]`));
      } catch (error) {
        if (!(error instanceof DataError)) throw error;
        dataRejected.push(error.message);
      }
    });
  }
  return out;
}

// ── comparison ──────────────────────────────────────────────────────────

function canonText(node: SerNode, value: Value): string {
  switch (node.kind) {
    case 'scalar':
      if (node.op === 'binary') return Buffer.from(value as Uint8Array).toString('base64');
      if (node.op === 'f32' || node.op === 'f64') return Object.is(value, -0) ? '-0' : String(value);
      if (node.op === 'string') return JSON.stringify(value);
      return String(value);
    case 'enum':
      return String(value);
    case 'record': {
      const record = recordOf(node.typeName);
      const actual = value as RecordValue;
      const parts = record.fields
        .filter((field) => actual.fields.has(field.schemaName))
        // a collection carries no presence: absent and empty are the same observation, in a held record too
        .filter((field) => !(noPresence(field) && isEmptyValue(actual.fields.get(field.schemaName))))
        // nor does an implicit scalar or enum that holds its default
        .filter((field) => !holdsDefault(record, field, actual.fields.get(field.schemaName)))
        .map((field) => `${field.schemaName}=${canonText(field.node, actual.fields.get(field.schemaName)!)}`);
      return `{${parts.join(';')}}`;
    }
    case 'list':
      return `[${(value as Value[]).map((item) => canonText(node.element, item)).join(',')}]`;
    case 'set':
      return `<${(value as Value[]).map((item) => canonText(node.element, item)).sort().join(',')}>`;
    case 'map':
      return `(${(value as MapValue).entries
        .map(([key, item]) => `${canonText(node.key, key)}:${canonText(node.value, item)}`)
        .sort()
        .join(',')})`;
  }
}

// A field whose empty value and absence are the same observation: a collection; a string or binary that is not
// optional and has no declared default for an absent one to come back as.
function noPresence(field: SerRecord['fields'][number]): boolean {
  if (field.node.kind === 'list' || field.node.kind === 'set' || field.node.kind === 'map') return true;
  const text = field.node.kind === 'scalar' && (field.node.op === 'string' || field.node.op === 'binary');
  return text && field.cardinality !== 'optional' && !(field.cardinality === 'implicit' && field.declaredDefault);
}

// The value an absent field reads back as, for a field a DeukPack codec does not send while it holds its default:
// an implicit scalar or enum. The declared default, or the zero value without one. Undefined for any other field.
function codecDefault(record: SerRecord, field: SerRecord['fields'][number]): Value | undefined {
  if (field.cardinality !== 'implicit' || (field.node.kind !== 'scalar' && field.node.kind !== 'enum')) return undefined;
  return declaredDefault(record, field.schemaName, false) ?? sample(field.node, 0, true, 0);
}

// whether the field holds its codec default (a float by its bits: -0 is not 0)
function holdsDefault(record: SerRecord, field: SerRecord['fields'][number], value: Value | undefined): boolean {
  const base = codecDefault(record, field);
  return base !== undefined && value !== undefined && canonText(field.node, value) === canonText(field.node, base);
}

function isEmptyValue(value: Value | undefined): boolean {
  if (typeof value === 'string') return value.length === 0;
  if (value instanceof Uint8Array) return value.length === 0;
  return isEmptyCollection(value);
}

function isEmptyCollection(value: Value | undefined): boolean {
  if (value === undefined) return true;
  if (Array.isArray(value)) return value.length === 0;
  return typeof value === 'object' && !(value instanceof Uint8Array) && 'entries' in value && value.entries.length === 0;
}

export function compare(record: SerRecord, expected: RecordValue, actual: RecordValue, where: string): void {
  for (const field of record.fields) {
    checks += 1;
    // a field a codec leaves off while it holds its default: absent and that default are the same observation
    const base = codecDefault(record, field);
    const a = expected.fields.get(field.schemaName) ?? base;
    const b = actual.fields.get(field.schemaName) ?? base;
    // A collection carries no presence: absent and empty are the same observation.
    if (field.node.kind === 'list' || field.node.kind === 'set' || field.node.kind === 'map') {
      const size = (value: Value | undefined): number =>
        value === undefined ? 0 : field.node.kind === 'map' ? (value as MapValue).entries.length : (value as Value[]).length;
      if (size(a) === 0 && size(b) === 0) continue;
    } else if (noPresence(field) && isEmptyValue(a) && isEmptyValue(b)) {
      // an empty string or binary without presence: absent and empty are the same observation
      continue;
    }
    if (a === undefined || b === undefined) {
      if (a !== b) report(`${where}.${field.schemaName}`, `presence expected=${a !== undefined} actual=${b !== undefined}`);
      continue;
    }
    const left = canonText(field.node, a);
    const right = canonText(field.node, b);
    if (left !== right) report(`${where}.${field.schemaName}`, `expected ${left.slice(0, 160)} got ${right.slice(0, 160)}`);
  }
}

// ── dpjson oracle (JSON.parse / JSON.stringify) ─────────────────────────

// `plain`: the json format (specs/json.md): an enum is its member text, a 64-bit integer a number.
// `sparse`: json-sparse, a field that holds its codec default is left off.
type JsonMode = 'dpjson' | 'json' | 'json-sparse';

const rawJson = (JSON as unknown as { rawJSON(text: string): unknown }).rawJSON;

function jsonKey(_mode: JsonMode, schemaName: string): string {
  return schemaName;
}

export function toJson(node: SerNode, value: Value, mode: JsonMode = 'dpjson'): unknown {
  const plain = mode !== 'dpjson';
  switch (node.kind) {
    case 'scalar':
      if (node.op === 'i64' || node.op === 'u64') return plain ? rawJson(String(value)) : String(value);
      if (node.op === 'binary') return Buffer.from(value as Uint8Array).toString('base64');
      return value;
    case 'enum':
      return plain ? enumTexts(node.typeName).get(value as number)! : value;
    case 'record': {
      const record = recordOf(node.typeName);
      const actual = value as RecordValue;
      const out: Record<string, unknown> = { '~unknown': { nested: [1, 'two', { three: null }], text: 'a"}]' } };
      for (const field of [...record.fields].reverse()) {
        if (!actual.fields.has(field.schemaName)) continue;
        if (mode === 'json-sparse' && holdsDefault(record, field, actual.fields.get(field.schemaName))) continue;
        out[jsonKey(mode, field.schemaName)] = toJson(field.node, actual.fields.get(field.schemaName)!, mode);
      }
      return out;
    }
    case 'list':
    case 'set':
      return (value as Value[]).map((item) => toJson(node.element, item, mode));
    case 'map': {
      const out: Record<string, unknown> = {};
      for (const [key, item] of (value as MapValue).entries) {
        const text = plain && node.key.kind === 'enum' ? enumTexts(node.key.typeName).get(key as number)! : keyText(key);
        out[text] = toJson(node.value, item, mode);
      }
      return out;
    }
  }
}

function scalarFromText(op: string, text: string): Value {
  switch (op) {
    case 'bool':
      return text === 'true';
    case 'i64':
    case 'u64':
      return BigInt(text);
    case 'string':
      return text;
    case 'binary':
      return Uint8Array.from(Buffer.from(text, 'base64'));
    case 'f32':
    case 'f64':
      return Number(text);
    default:
      return Number(text);
  }
}

// the wire value of an enum the json format wrote: its member text
function enumFromText(typeName: string, text: unknown, where: string): number {
  for (const [wire, member] of enumTexts(typeName)) if (member === text) return wire;
  report(where, `json enum text expected, got ${JSON.stringify(text)}`);
  return 0;
}

function fromJson(node: SerNode, json: unknown, where: string, mode: JsonMode = 'dpjson'): Value {
  const plain = mode !== 'dpjson';
  switch (node.kind) {
    case 'scalar': {
      if (node.op === 'i64' || node.op === 'u64') {
        if (plain && typeof json === 'string') report(where, 'json number expected, got string');
        return BigInt(json as string | number | bigint);
      }
      if (node.op === 'binary') return Uint8Array.from(Buffer.from(json as string, 'base64'));
      if (node.op === 'bool' && typeof json !== 'boolean') report(where, `json bool expected, got ${typeof json}`);
      if (node.op === 'string' && typeof json !== 'string') report(where, `json string expected, got ${typeof json}`);
      if ((node.op === 'f32' || node.op === 'f64') && typeof json !== 'number') return Number(json);
      return json as Value;
    }
    case 'enum':
      return plain ? enumFromText(node.typeName, json, where) : (json as number);
    case 'record': {
      const record = recordOf(node.typeName);
      const object = json as Record<string, unknown>;
      const fields = new Map<string, Value>();
      for (const field of record.fields) {
        const held = object[jsonKey(mode, field.schemaName)];
        if (held === undefined || held === null) continue;
        fields.set(field.schemaName, fromJson(field.node, held, `${where}.${field.schemaName}`, mode));
      }
      return { record: record.name, fields };
    }
    case 'list':
    case 'set':
      return (json as unknown[]).map((item, i) => fromJson(node.element, item, `${where}[${i}]`, mode));
    case 'map': {
      const keyOf = (key: string): Value => {
        if (node.key.kind !== 'enum') return scalarFromText((node.key as { op: string }).op, key);
        return plain ? enumFromText(node.key.typeName, key, where) : Number(key);
      };
      return {
        entries: Object.entries(json as Record<string, unknown>).map(([key, item]): [Value, Value] => [
          keyOf(key),
          fromJson(node.value, item, `${where}[${key}]`, mode),
        ]),
      };
    }
  }
}

// an integer a number cannot hold exactly is kept by its text (the json format writes a 64-bit integer as a number)
function parseExact(line: string): unknown {
  const parse = JSON.parse as (text: string, reviver: (key: string, value: unknown, context: { source?: string }) => unknown) => unknown;
  return parse(line, (_key, value, context) => (
    typeof value === 'number' && !Number.isSafeInteger(value) && context.source !== undefined && /^-?\d+$/.test(context.source)
      ? BigInt(context.source)
      : value
  ));
}

export function parseJsonLines(record: SerRecord, bytes: Buffer, where: string, mode: JsonMode = 'dpjson'): RecordValue[] {
  const text = bytes.toString('utf8');
  const out: RecordValue[] = [];
  for (const line of text.split('\n')) {
    if (line.trim().length === 0) continue;
    let json: unknown;
    try {
      json = mode === 'dpjson' ? JSON.parse(line) : parseExact(line);
    } catch (error) {
      report(where, `JSON.parse rejected the output: ${String(error)}`);
      continue;
    }
    out.push(fromJson({ kind: 'record', typeName: record.name, wire: 'Struct' }, json, where, mode) as RecordValue);
  }
  return out;
}

// ── dppack oracle (independent encoder / decoder written from the spec) ─

// The oracle plants a field the schema does not know, to make readers skip it. Byte-for-byte comparison of
// what a language wrote needs the oracle's bytes without that field.
let plantUnknown = true;

// The planted field's id: 900, or the next id the record does not declare (project_i records declare 900).
function unknownFieldId(record: SerRecord): number {
  let id = 900;
  while (record.fields.some((field) => field.id === id)) id += 1;
  return id;
}

class Bytes {
  readonly out: number[] = [];
  byte(v: number): void { this.out.push(v & 255); }
  varint(v: number): void { let r = v >>> 0; while (r >= 128) { this.byte((r & 127) | 128); r >>>= 7; } this.byte(r); }
  fixed(buf: Buffer): void { for (const b of buf) this.out.push(b); }
}

function leBuffer(op: string, value: Value): Buffer {
  const b = Buffer.alloc(8);
  switch (op) {
    case 'bool': return Buffer.from([value ? 1 : 0]);
    case 'i8': case 'u8': return Buffer.from([(value as number) & 255]);
    case 'i16': b.writeInt16LE(value as number); return b.subarray(0, 2);
    case 'u16': b.writeUInt16LE(value as number); return b.subarray(0, 2);
    case 'i32': b.writeInt32LE(value as number); return b.subarray(0, 4);
    case 'u32': b.writeUInt32LE(value as number); return b.subarray(0, 4);
    case 'i64': b.writeBigInt64LE(value as bigint); return b;
    case 'u64': b.writeBigUInt64LE(value as bigint); return b;
    case 'f32': b.writeFloatLE(value as number); return b.subarray(0, 4);
    case 'f64': b.writeDoubleLE(value as number); return b;
    default: throw new Error(`no fixed width for ${op}`);
  }
}

function packValue(w: Bytes, node: SerNode, value: Value): void {
  switch (node.kind) {
    case 'scalar':
      if (node.op === 'string' || node.op === 'binary') {
        const data = node.op === 'string' ? Buffer.from(value as string, 'utf8') : Buffer.from(value as Uint8Array);
        w.varint(data.length);
        w.fixed(data);
      } else {
        w.fixed(leBuffer(node.op, value));
      }
      return;
    case 'enum':
      w.fixed(leBuffer('i32', value));
      return;
    case 'record':
      packRecord(w, recordOf(node.typeName), value as RecordValue, false);
      return;
    case 'list':
    case 'set':
      w.byte(WIRE[node.element.wire]!);
      w.varint((value as Value[]).length);
      for (const item of value as Value[]) packValue(w, node.element, item);
      return;
    case 'map':
      w.byte(WIRE[node.key.wire]!);
      w.byte(WIRE[node.value.wire]!);
      w.varint((value as MapValue).entries.length);
      for (const [key, item] of (value as MapValue).entries) {
        packValue(w, node.key, key);
        packValue(w, node.value, item);
      }
  }
}

function packRecord(w: Bytes, record: SerRecord, value: RecordValue, top: boolean): void {
  if (top) { w.byte(0x44); w.byte(0x50); w.byte(0x03); w.byte(2); }
  for (const field of record.fields) {
    if (!value.fields.has(field.schemaName)) continue;
    // dppack leaves an empty collection off the wire whatever the field's cardinality, and an empty string or
    // binary that is not optional and has no declared default
    if (noPresence(field) && isEmptyValue(value.fields.get(field.schemaName))) continue;
    // nor an implicit scalar or enum that holds its default: the reading codec fills it in
    if (holdsDefault(record, field, value.fields.get(field.schemaName))) continue;
    w.byte(WIRE[field.node.wire]!);
    w.varint(field.id);
    packValue(w, field.node, value.fields.get(field.schemaName)!);
  }
  if (top && plantUnknown) {
    // unknown field: list<struct{1:i32, 2:string}> with two elements
    w.byte(WIRE.List!); w.varint(unknownFieldId(record)); w.byte(WIRE.Struct!); w.varint(2);
    for (let i = 0; i < 2; i += 1) {
      w.byte(WIRE.Int32!); w.varint(1); w.fixed(leBuffer('i32', 7 + i));
      w.byte(WIRE.String!); w.varint(2); w.varint(3); w.fixed(Buffer.from('abc'));
      w.byte(0);
    }
  }
  w.byte(0);
}

class Cursor {
  pos = 0;
  constructor(readonly data: Buffer) {}
  byte(): number { if (this.pos >= this.data.length) throw new Error('oracle: unexpected end'); return this.data[this.pos++]!; }
  varint(): number { let r = 0; let s = 0; for (;;) { const b = this.byte(); r += (b & 127) * 2 ** s; if (b < 128) return r; s += 7; } }
  take(n: number): Buffer { if (this.pos + n > this.data.length) throw new Error('oracle: overrun'); const p = this.data.subarray(this.pos, this.pos + n); this.pos += n; return p; }
}

function unpackValue(c: Cursor, node: SerNode): Value {
  switch (node.kind) {
    case 'scalar':
      switch (node.op) {
        case 'bool': return c.byte() === 1;
        case 'i8': return c.take(1).readInt8();
        case 'u8': return c.byte();
        case 'i16': return c.take(2).readInt16LE();
        case 'u16': return c.take(2).readUInt16LE();
        case 'i32': return c.take(4).readInt32LE();
        case 'u32': return c.take(4).readUInt32LE();
        case 'i64': return c.take(8).readBigInt64LE();
        case 'u64': return c.take(8).readBigUInt64LE();
        case 'f32': return c.take(4).readFloatLE();
        case 'f64': return c.take(8).readDoubleLE();
        case 'string': return c.take(c.varint()).toString('utf8');
        case 'binary': return Uint8Array.from(c.take(c.varint()));
      }
      throw new Error('unreachable');
    case 'enum':
      return c.take(4).readInt32LE();
    case 'record':
      return unpackRecord(c, recordOf(node.typeName), false);
    case 'list':
    case 'set': {
      const element = c.byte();
      if (element !== WIRE[node.element.wire]) throw new Error(`oracle: dppack element type ${element} != ${WIRE[node.element.wire]}`);
      const count = c.varint();
      return Array.from({ length: count }, () => unpackValue(c, node.element));
    }
    case 'map': {
      const key = c.byte();
      const value = c.byte();
      if (key !== WIRE[node.key.wire] || value !== WIRE[node.value.wire]) throw new Error('oracle: dppack map types differ from schema');
      const count = c.varint();
      const entries: [Value, Value][] = [];
      for (let i = 0; i < count; i += 1) entries.push([unpackValue(c, node.key), unpackValue(c, node.value)]);
      return { entries };
    }
  }
}

function unpackRecord(c: Cursor, record: SerRecord, top: boolean): RecordValue {
  if (top) {
    const magic = [c.byte(), c.byte(), c.byte(), c.byte()];
    if (magic.join(',') !== '68,80,3,2') throw new Error(`oracle: dppack envelope ${magic.join(',')}`);
  }
  const fields = new Map<string, Value>();
  for (;;) {
    const type = c.byte();
    if (type === 0) break;
    const id = c.varint();
    const field = record.fields.find((entry) => entry.id === id);
    if (!field) throw new Error(`oracle: dppack field id ${id} is not in ${record.name}`);
    if (type !== WIRE[field.node.wire]) throw new Error(`oracle: dppack field ${id} type ${type} != ${WIRE[field.node.wire]}`);
    fields.set(field.schemaName, unpackValue(c, field.node));
  }
  return { record: record.name, fields };
}

// ── thrift oracle (Apache Thrift nodejs library) ────────────────────────

type ThriftProtocolCtor = new (transport: unknown) => any;

function toInt64(value: bigint): unknown {
  const buffer = Buffer.alloc(8);
  buffer.writeBigUInt64BE(BigInt.asUintN(64, value));
  return new Int64(buffer);
}

function thriftWriteValue(p: any, node: SerNode, value: Value): void {
  switch (node.kind) {
    case 'scalar':
      switch (node.op) {
        case 'bool': p.writeBool(value as boolean); return;
        case 'i8': p.writeByte(value as number); return;
        case 'u8': p.writeByte(((value as number) << 24) >> 24); return;
        case 'i16': p.writeI16(value as number); return;
        case 'u16': p.writeI16(((value as number) << 16) >> 16); return;
        case 'i32': p.writeI32(value as number); return;
        case 'u32': p.writeI32((value as number) | 0); return;
        case 'i64': case 'u64': p.writeI64(toInt64(value as bigint)); return;
        case 'f32': case 'f64': p.writeDouble(value as number); return;
        case 'string': p.writeString(value as string); return;
        case 'binary': p.writeBinary(Buffer.from(value as Uint8Array)); return;
      }
      return;
    case 'enum':
      p.writeI32(value as number);
      return;
    case 'record':
      thriftWriteRecord(p, recordOf(node.typeName), value as RecordValue, false);
      return;
    case 'list':
    case 'set': {
      const items = value as Value[];
      if (node.kind === 'list') p.writeListBegin(TTYPE[node.element.wire], items.length);
      else p.writeSetBegin(TTYPE[node.element.wire], items.length);
      for (const item of items) thriftWriteValue(p, node.element, item);
      if (node.kind === 'list') p.writeListEnd(); else p.writeSetEnd();
      return;
    }
    case 'map': {
      const entries = (value as MapValue).entries;
      p.writeMapBegin(TTYPE[node.key.wire], TTYPE[node.value.wire], entries.length);
      for (const [key, item] of entries) {
        thriftWriteValue(p, node.key, key);
        thriftWriteValue(p, node.value, item);
      }
      p.writeMapEnd();
    }
  }
}

function thriftWriteRecord(p: any, record: SerRecord, value: RecordValue, top: boolean): void {
  p.writeStructBegin(record.name);
  for (const field of record.fields) {
    if (!value.fields.has(field.schemaName)) continue;
    p.writeFieldBegin(field.schemaName, TTYPE[field.node.wire], field.id);
    thriftWriteValue(p, field.node, value.fields.get(field.schemaName)!);
    p.writeFieldEnd();
  }
  if (top && plantUnknown) {
    p.writeFieldBegin('unknown', 15, unknownFieldId(record));
    p.writeListBegin(12, 2);
    for (let i = 0; i < 2; i += 1) {
      p.writeStructBegin('Unknown');
      p.writeFieldBegin('a', 8, 1); p.writeI32(7 + i); p.writeFieldEnd();
      p.writeFieldBegin('flag', 2, 2); p.writeBool(i === 0); p.writeFieldEnd();
      p.writeFieldBegin('b', 11, 3); p.writeString('abc'); p.writeFieldEnd();
      p.writeFieldStop();
      p.writeStructEnd();
    }
    p.writeListEnd();
    p.writeFieldEnd();
  }
  p.writeFieldStop();
  p.writeStructEnd();
}

function thriftEncode(Protocol: ThriftProtocolCtor, record: SerRecord, value: RecordValue): Buffer {
  let captured: Buffer = Buffer.alloc(0);
  const transport = new thrift.TBufferedTransport(undefined, (message: Buffer) => { captured = Buffer.from(message); });
  const protocol = new Protocol(transport);
  thriftWriteRecord(protocol, record, value, true);
  transport.flush();
  return captured;
}

function fromInt64(value: any, unsigned: boolean): bigint {
  const buffer: Buffer = value.buffer;
  const offset: number = value.offset ?? 0;
  return unsigned ? buffer.readBigUInt64BE(offset) : buffer.readBigInt64BE(offset);
}

function inRange(value: number, bits: number, where: string): number {
  const limit = 2 ** (bits - 1);
  if (!Number.isInteger(value) || value < -limit || value >= limit) {
    report(where, `thrift i${bits} column carries ${value}, outside the signed ${bits}-bit range`);
  }
  return value;
}

function thriftReadValue(p: any, node: SerNode, where: string): Value {
  switch (node.kind) {
    case 'scalar':
      switch (node.op) {
        case 'bool':
          // thrift nodejs TCompactProtocol.readBool reads `.value` off a plain number for a bool that is not a
          // struct field, so every collection element decodes as false. Read that byte through readByte instead.
          if (p.boolValue_ && p.boolValue_.hasBoolValue !== true) return p.readByte() === 1;
          return p.readBool() === true;
        case 'i8': return inRange(p.readByte(), 8, where);
        case 'u8': return inRange(p.readByte(), 8, where) & 255;
        case 'i16': return inRange(p.readI16(), 16, where);
        case 'u16': return inRange(p.readI16(), 16, where) & 0xffff;
        case 'i32': return inRange(p.readI32(), 32, where);
        case 'u32': return inRange(p.readI32(), 32, where) >>> 0;
        case 'i64': return fromInt64(p.readI64(), false);
        case 'u64': return fromInt64(p.readI64(), true);
        case 'f32': return Math.fround(p.readDouble());
        case 'f64': return p.readDouble();
        case 'string': return p.readString();
        case 'binary': return Uint8Array.from(p.readBinary());
      }
      throw new Error('unreachable');
    case 'enum':
      return p.readI32();
    case 'record':
      return thriftReadRecord(p, recordOf(node.typeName), where);
    case 'list':
    case 'set': {
      const head = node.kind === 'list' ? p.readListBegin() : p.readSetBegin();
      if (head.size > 0 && head.etype !== TTYPE[node.element.wire]) {
        report(where, `thrift element type ${head.etype} != ${TTYPE[node.element.wire]}`);
      }
      const items: Value[] = [];
      for (let i = 0; i < head.size; i += 1) items.push(thriftReadValue(p, node.element, `${where}[${i}]`));
      if (node.kind === 'list') p.readListEnd(); else p.readSetEnd();
      return items;
    }
    case 'map': {
      const head = p.readMapBegin();
      if (head.size > 0 && (head.ktype !== TTYPE[node.key.wire] || head.vtype !== TTYPE[node.value.wire])) {
        report(where, `thrift map types ${head.ktype}/${head.vtype} differ from schema`);
      }
      const entries: [Value, Value][] = [];
      for (let i = 0; i < head.size; i += 1) {
        entries.push([thriftReadValue(p, node.key, where), thriftReadValue(p, node.value, where)]);
      }
      p.readMapEnd();
      return { entries };
    }
  }
}

function thriftReadRecord(p: any, record: SerRecord, where: string): RecordValue {
  const fields = new Map<string, Value>();
  p.readStructBegin();
  for (;;) {
    const head = p.readFieldBegin();
    if (head.ftype === 0) break;
    const field = record.fields.find((entry) => entry.id === head.fid);
    if (!field) {
      report(where, `thrift field id ${head.fid} is not in ${record.name}`);
      p.skip(head.ftype);
    } else {
      if (head.ftype !== TTYPE[field.node.wire]) {
        report(`${where}.${field.schemaName}`, `thrift type ${head.ftype} != ${TTYPE[field.node.wire]}`);
      }
      fields.set(field.schemaName, thriftReadValue(p, field.node, `${where}.${field.schemaName}`));
    }
    p.readFieldEnd();
  }
  p.readStructEnd();
  return { record: record.name, fields };
}

function thriftDecodeAll(Protocol: ThriftProtocolCtor, record: SerRecord, data: Buffer, where: string): RecordValue[] {
  const transport = new thrift.TFramedTransport(data);
  const protocol = new Protocol(transport);
  const out: RecordValue[] = [];
  while (transport.readPos < data.length) out.push(thriftReadRecord(protocol, record, where));
  return out;
}

// ── dpcsv oracle (csv-parse) ────────────────────────────────────────────

function csvCell(node: SerNode, value: Value | undefined): string {
  if (value === undefined) return '';
  if (node.kind === 'enum') return String(value);
  if (node.kind !== 'scalar') throw new Error('csv oracle: non-flat field');
  if (node.op === 'string') return `"${(value as string).replace(/"/g, '""')}"`;
  if (node.op === 'binary') return (value as Uint8Array).length === 0 ? '""' : Buffer.from(value as Uint8Array).toString('base64');
  if (node.op === 'f32' || node.op === 'f64') return Object.is(value, -0) ? '-0' : String(value);
  return String(value);
}

function csvEncode(record: SerRecord, value: RecordValue): Buffer {
  const fields = [...record.fields].reverse();
  const header = [...fields.map((field) => field.schemaName), 'unknown column'];
  const row = [...fields.map((field) => csvCell(field.node, value.fields.get(field.schemaName))), '"x,""y"""'];
  return Buffer.from(`${header.join(',')}\n${row.join(',')}\n`, 'utf8');
}

// csv-parse returns cell text only, so `""` (an empty value) and an empty cell (absent) look alike.
// This reads nothing but whether each cell opened with a quote.
function csvQuotedFlags(text: string): boolean[][] {
  const rows: boolean[][] = [];
  let row: boolean[] = [];
  let inQuotes = false;
  let quoted = false;
  let cellStart = true;
  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i]!;
    if (inQuotes) {
      if (ch === '"' && text[i + 1] === '"') i += 1;
      else if (ch === '"') inQuotes = false;
      continue;
    }
    if (ch === '"' && cellStart) {
      inQuotes = true;
      quoted = true;
      cellStart = false;
    } else if (ch === ',') {
      row.push(quoted);
      quoted = false;
      cellStart = true;
    } else if (ch === '\n') {
      row.push(quoted);
      rows.push(row);
      row = [];
      quoted = false;
      cellStart = true;
    } else if (ch !== '\r') {
      cellStart = false;
    }
  }
  return rows;
}

function csvDecodeAll(record: SerRecord, data: Buffer, where: string): RecordValue[] {
  const text = data.toString('utf8');
  if (!text.includes('\r\n')) report(where, 'csv rows are not terminated by CRLF');
  let rows: string[][];
  try {
    rows = parseCsv(text, { relax_column_count: false }) as string[][];
  } catch (error) {
    report(where, `csv-parse rejected the output: ${String(error)}`);
    return [];
  }
  const header = rows[0] ?? [];
  const expectedHeader = record.fields.map((field) => field.schemaName);
  if (header.join('|') !== expectedHeader.join('|')) {
    report(where, `csv header ${header.join(',')} != ${expectedHeader.join(',')}`);
    return [];
  }
  const quotedFlags = csvQuotedFlags(text);
  return rows.slice(1).map((row, rowIndex) => {
    const fields = new Map<string, Value>();
    record.fields.forEach((field, column) => {
      const cell = row[column] ?? '';
      if (cell === '' && field.cardinality === 'optional' && quotedFlags[rowIndex + 1]?.[column] !== true) return;
      const value = field.node.kind === 'enum'
        ? Number(cell)
        : scalarFromText((field.node as { op: string }).op, cell);
      fields.set(field.schemaName, value);
    });
    return { record: record.name, fields };
  });
}

// ── xpb oracle (protobufjs) ─────────────────────────────────────────────

const PROTO_SCALARS: Readonly<Record<string, string>> = {
  bool: 'bool', i8: 'int32', u8: 'uint32', i16: 'int32', u16: 'uint32', i32: 'int32', u32: 'uint32',
  i64: 'int64', u64: 'uint64', f32: 'float', f64: 'double', string: 'string', binary: 'bytes',
};

function leafOf(typeName: string): string {
  return typeName.split('.').pop()!.split('::').pop()!;
}

// Proto names carry the namespace (ns.X → ns_X): same-named types of two namespaces share the one gate package.
let pbEnumNames = new Map<string, string>();

function pbName(qualified: string): string {
  return qualified.replace(/::|\./g, '_');
}

function pbEnumOf(typeName: string): string {
  const found = pbEnumNames.get(typeName.replace(/::/g, '.')) ?? pbEnumNames.get(leafOf(typeName));
  if (!found) throw new Error(`xpb oracle: no enum ${typeName}`);
  return found;
}

function protoTypeOf(node: SerNode): string {
  if (node.kind === 'scalar') return PROTO_SCALARS[node.op]!;
  if (node.kind === 'enum') return pbEnumOf(node.typeName);
  if (node.kind === 'record') return pbName(recordOf(node.typeName).name);
  throw new Error('xpb oracle: a collection has no proto element type');
}

let pbRoot: protobuf.Root | undefined;
let pbText = '';

// The proto3 definition of the bound schema's proto-expressible records (package gate; a record a.B is message
// a_B): what protoc compiles for the official-library benchmarks.
export function protoText(): string {
  return pbText;
}

// The proto definition the oracle reads is written here from the schema, independently of the generator.
function bindProto(schema: CanonicalObjectSchema, plans: readonly SerRecord[]): void {
  const lines = ['syntax = "proto3";', 'package gate;', ''];
  pbEnumNames = new Map();
  for (const entry of schema.enums) {
    const name = pbName(entry.qualifiedName);
    pbEnumNames.set(entry.qualifiedName.replace(/::/g, '.'), name);
    if (!pbEnumNames.has(entry.name)) pbEnumNames.set(entry.name, name);
  }
  const used = new Set<string>();
  const capable = plans.filter((plan) => plan.proto);
  for (const plan of capable) {
    for (const field of plan.fields) {
      const nodes = field.node.kind === 'map' ? [field.node.key, field.node.value]
        : field.node.kind === 'list' || field.node.kind === 'set' ? [field.node.element] : [field.node];
      for (const node of nodes) if (node.kind === 'enum') used.add(pbEnumOf(node.typeName));
    }
  }
  for (const entry of schema.enums) {
    const name = pbName(entry.qualifiedName);
    if (!used.has(name)) continue;
    const members = [...entry.values].sort((a, b) => (a.integer.decimal === '0' ? -1 : b.integer.decimal === '0' ? 1 : 0));
    // thrift allows two members on one value; proto3 only with allow_alias
    const aliased = new Set(members.map((value) => value.integer.decimal)).size < members.length;
    lines.push(
      `enum ${name} {`,
      ...(aliased ? ['  option allow_alias = true;'] : []),
      ...members.map((value) => `  ${name}_${value.name} = ${value.integer.decimal};`),
      '}',
      '',
    );
  }
  for (const plan of capable) {
    lines.push(`message ${pbName(plan.name)} {`);
    for (const field of plan.fields) {
      const node = field.node;
      if (node.kind === 'list' || node.kind === 'set') {
        const scalarElement = node.element.kind === 'enum'
          || (node.element.kind === 'scalar' && node.element.op !== 'string' && node.element.op !== 'binary');
        const packing = field.unpacked && scalarElement ? ' [packed = false]' : '';
        lines.push(`  repeated ${protoTypeOf(node.element)} ${field.schemaName} = ${field.id}${packing};`);
      } else if (node.kind === 'map') {
        lines.push(`  map<${protoTypeOf(node.key)}, ${protoTypeOf(node.value)}> ${field.schemaName} = ${field.id};`);
      } else {
        const optional = field.cardinality === 'optional' && node.kind !== 'record' ? 'optional ' : '';
        lines.push(`  ${optional}${protoTypeOf(node)} ${field.schemaName} = ${field.id};`);
      }
    }
    lines.push('}', '');
  }
  pbText = capable.length > 0 ? `${lines.join('\n')}\n` : '';
  pbRoot = capable.length > 0 ? protobuf.parse(lines.join('\n'), { keepCase: true }).root : undefined;
  pbRoot?.resolveAll();
}

function toPb(node: SerNode, value: Value): unknown {
  switch (node.kind) {
    case 'scalar':
      if (node.op === 'i64' || node.op === 'u64') return String(value);
      if (node.op === 'binary') return Buffer.from(value as Uint8Array);
      return value;
    case 'enum':
      return value;
    case 'record': {
      const record = recordOf(node.typeName);
      const out: Record<string, unknown> = {};
      for (const field of record.fields) {
        const item = (value as RecordValue).fields.get(field.schemaName);
        if (item === undefined) continue;
        // A proto3 sender drops zero values of fields without presence. protobufjs would write them, so they
        // are left out here: the reader has to restore the zero, not a declared default.
        // A field with a declared default is always on the wire, zero included: absent there means the default.
        if (
          field.cardinality !== 'optional' &&
          !field.declaredDefault &&
          (field.node.kind === 'scalar' || field.node.kind === 'enum')
        ) {
          const zero = zeroValue(field.node);
          if (zero !== undefined && canonText(field.node, item) === canonText(field.node, zero)) continue;
        }
        out[field.schemaName] = toPb(field.node, item);
      }
      return out;
    }
    case 'list':
    case 'set':
      return (value as Value[]).map((item) => toPb(node.element, item));
    case 'map': {
      const out: Record<string, unknown> = {};
      for (const [key, item] of (value as MapValue).entries) out[keyText(key)] = toPb(node.value, item);
      return out;
    }
  }
}

function zeroValue(node: SerNode): Value | undefined {
  if (node.kind === 'enum') return 0;
  if (node.kind === 'list' || node.kind === 'set') return [];
  if (node.kind === 'map') return { entries: [] };
  if (node.kind !== 'scalar') return undefined;
  if (node.op === 'bool') return false;
  if (node.op === 'i64' || node.op === 'u64') return 0n;
  if (node.op === 'string') return '';
  if (node.op === 'binary') return new Uint8Array(0);
  return 0;
}

// protobufjs keys a 64-bit map entry by an 8-character hash of the value's two 32-bit halves, not by its text.
function pbMapKey(op: string, key: string): Value {
  if ((op === 'i64' || op === 'u64') && key.length === 8 && !/^-?\d+$/.test(key)) {
    const bits = protobuf.util.LongBits.fromHash(key);
    const raw = (BigInt(bits.hi >>> 0) << 32n) | BigInt(bits.lo >>> 0);
    return op === 'i64' ? BigInt.asIntN(64, raw) : raw;
  }
  return scalarFromText(op, key);
}

function fromPb(node: SerNode, pb: unknown): Value {
  switch (node.kind) {
    case 'scalar':
      if (node.op === 'i64' || node.op === 'u64') return BigInt(String(pb));
      if (node.op === 'binary') return Uint8Array.from(pb as Uint8Array);
      return pb as Value;
    case 'enum':
      return pb as number;
    case 'record': {
      const record = recordOf(node.typeName);
      const object = pb as Record<string, unknown>;
      const fields = new Map<string, Value>();
      for (const field of record.fields) {
        const own = Object.prototype.hasOwnProperty.call(object, field.schemaName) && object[field.schemaName] != null;
        if (own) {
          fields.set(field.schemaName, fromPb(field.node, object[field.schemaName]));
        } else if (field.cardinality !== 'optional') {
          // proto3 drops zero values from the wire: absent means zero for a field without presence.
          // A scalar or enum with a declared default holds that default instead. A collection has no presence:
          // absent is the empty one, default or not.
          const scalarLike = field.node.kind === 'scalar' || field.node.kind === 'enum';
          const kept = field.declaredDefault && scalarLike ? declaredDefault(record, field.schemaName, false) : undefined;
          const zero = kept ?? zeroValue(field.node);
          if (zero !== undefined) fields.set(field.schemaName, zero);
        }
      }
      return { record: record.name, fields };
    }
    case 'list':
    case 'set':
      return (pb as unknown[]).map((item) => fromPb(node.element, item));
    case 'map':
      return {
        entries: Object.entries(pb as Record<string, unknown>).map(([key, item]): [Value, Value] => [
          node.key.kind === 'enum' ? Number(key) : pbMapKey((node.key as { op: string }).op, key),
          fromPb(node.value, item),
        ]),
      };
  }
}

function pbType(record: SerRecord): protobuf.Type {
  if (!pbRoot) throw new Error('xpb oracle: no proto-expressible record bound');
  return pbRoot.lookupType(`gate.${pbName(record.name)}`);
}

// The protobufjs type of a record and a sampled value as its message: what the official-library benchmark times.
export function protobufjsMessage(record: SerRecord, value: RecordValue): { type: protobuf.Type; message: protobuf.Message } {
  const type = pbType(record);
  const message = type.fromObject(toPb({ kind: 'record', typeName: record.name, wire: 'Struct' }, value) as Record<string, unknown>);
  return { type, message };
}

// An unknown field the reader must skip: id 9000 LEN "abc", then id 9001 varint 150.
const PB_UNKNOWN_TAIL = Buffer.from([0xc2, 0xb2, 0x04, 3, 0x61, 0x62, 0x63, 0xc8, 0xb2, 0x04, 0x96, 0x01]);

function pbEncode(record: SerRecord, value: RecordValue): Buffer {
  const type = pbType(record);
  const message = type.fromObject(toPb({ kind: 'record', typeName: record.name, wire: 'Struct' }, value) as Record<string, unknown>);
  return Buffer.concat([Buffer.from(type.encode(message).finish()), PB_UNKNOWN_TAIL]);
}

function pbDecode(record: SerRecord, data: Buffer): RecordValue {
  const type = pbType(record);
  const object = type.toObject(type.decode(data), { longs: String, enums: Number, bytes: Buffer, defaults: false });
  return fromPb({ kind: 'record', typeName: record.name, wire: 'Struct' }, object) as RecordValue;
}

// Formats whose encoding of a record is fully determined by the spec once element order is fixed.
export const BYTE_EXACT_FORMATS: readonly string[] = ['dppack', 'xtbinary', 'xtcompact'];

// A set or a map has no order on the wire, so two correct writers may differ byte for byte.
export function hasUnorderedField(record: SerRecord, visiting: Set<string> = new Set()): boolean {
  if (visiting.has(record.name)) return false;
  visiting.add(record.name);
  const unordered = (node: SerNode): boolean => {
    if (node.kind === 'set' || node.kind === 'map') return true;
    if (node.kind === 'list') return unordered(node.element);
    if (node.kind === 'record') return hasUnorderedField(recordOf(node.typeName), visiting);
    return false;
  };
  return record.fields.some((field) => unordered(field.node));
}

export function exactBytes(format: SerializerFormat, record: SerRecord, value: RecordValue): Buffer {
  plantUnknown = false;
  try {
    return oracleEncode(format, record, value);
  } finally {
    plantUnknown = true;
  }
}

// ── format dispatch ─────────────────────────────────────────────────────

// Equivalent Protobuf input for the numeric-list fixture. Use an unpacked
// first element, an unrelated field, the remaining packed run, and an empty run.
function splitInt32List(bytes: Buffer, fieldId: number): Buffer {
  const reader = protobuf.Reader.create(bytes);
  const result: Uint8Array[] = [];
  while (reader.pos < reader.len) {
    const start = reader.pos;
    const tag = reader.uint32();
    if (tag === fieldId * 8 + 2) {
      const payload = protobuf.Reader.create(reader.bytes());
      const writer = protobuf.Writer.create();
      if (payload.len) writer.uint32(fieldId * 8).int32(payload.int32());
      writer.uint32(100 * 8).uint32(0);
      writer.uint32(tag).bytes(payload.buf.subarray(payload.pos));
      result.push(writer.finish());
    } else {
      reader.skipType(tag & 7);
      result.push(bytes.subarray(start, reader.pos));
    }
  }
  result.push(protobuf.Writer.create().uint32(fieldId * 8 + 2).bytes(new Uint8Array()).finish());
  return Buffer.concat(result);
}

export function oracleEncode(format: SerializerFormat, record: SerRecord, value: RecordValue): Buffer {
  switch (format) {
    case 'dppack': {
      const w = new Bytes();
      packRecord(w, record, value, true);
      return Buffer.from(w.out);
    }
    case 'xtbinary':
      return thriftEncode(thrift.TBinaryProtocol, record, value);
    case 'xtcompact':
      return thriftEncode(thrift.TCompactProtocol, record, value);
    case 'dpjson':
      return Buffer.from(
        JSON.stringify(toJson({ kind: 'record', typeName: record.name, wire: 'Struct' }, value), null, 2),
        'utf8',
      );
    case 'json':
    case 'json-sparse':
      return Buffer.from(
        JSON.stringify(toJson({ kind: 'record', typeName: record.name, wire: 'Struct' }, value, format), null, 2),
        'utf8',
      );
    case 'dpcsv':
      return csvEncode(record, value);
    case 'xpb':
      return pbEncode(record, value);
  }
}

export function oracleDecodeAll(format: SerializerFormat, record: SerRecord, data: Buffer, where: string): RecordValue[] {
  switch (format) {
    case 'dppack': {
      const cursor = new Cursor(data);
      const out: RecordValue[] = [];
      while (cursor.pos < data.length) out.push(unpackRecord(cursor, record, true));
      return out;
    }
    case 'xtbinary':
      return thriftDecodeAll(thrift.TBinaryProtocol, record, data, where);
    case 'xtcompact':
      return thriftDecodeAll(thrift.TCompactProtocol, record, data, where);
    case 'dpjson':
      return parseJsonLines(record, data, where);
    case 'json':
    case 'json-sparse':
      return parseJsonLines(record, data, where, format);
    case 'dpcsv':
      return csvDecodeAll(record, data, where);
    case 'xpb':
      return [pbDecode(record, data)];
  }
}

function fieldHeader(format: 'dppack' | 'xtbinary' | 'xtcompact', id: number, wire: string): number[] {
  if (format === 'dppack') {
    const w = new Bytes();
    w.byte(WIRE[wire]!);
    w.varint(id);
    return w.out;
  }
  if (format === 'xtbinary') return [TTYPE[wire]!, (id >> 8) & 255, id & 255];
  const compact: Record<string, number> = { Bool: 1, String: 8 };
  const type = compact[wire]!;
  if (id <= 15) return [(id << 4) | type];
  const w = new Bytes();
  w.byte(type);
  w.varint(((id << 1) ^ (id >> 31)) >>> 0);
  return w.out;
}

const DPPACK_MAGIC = [0x44, 0x50, 0x03, 2];

// Every case is built from the record's own fields, so a schema change moves the cases with it.
export function malformedCases(record: SerRecord, filled: RecordValue): { name: string; data: Buffer }[] {
  const cases: { name: string; data: Buffer }[] = [];
  const add = (label: string, format: string, data: number[] | Buffer | string): void => {
    cases.push({ name: `${record.name}.${label}.${format}`, data: Buffer.from(data as never) });
  };
  const first = record.fields[0];
  if (!first) return cases;
  const isScalar = (op: string) => (field: SerRecord['fields'][number]): boolean =>
    field.node.kind === 'scalar' && field.node.op === op;
  const text = record.fields.find(isScalar('string')) ?? record.fields.find(isScalar('binary'));
  const numeric = record.fields.find(
    (field) => field.node.kind === 'scalar' && /^[iu](8|16|32)$/.test(field.node.op),
  );

  for (const format of ['dppack', 'xtbinary', 'xtcompact'] as const) {
    const good = oracleEncode(format, record, filled);
    add('truncated', format, good.subarray(0, good.length - 3));
    add('empty', format, Buffer.alloc(0));

    // the first field announced with a wire type its schema type never maps to
    const wrong = first.node.wire === 'Bool' ? 'String' : 'Bool';
    const payload = wrong === 'Bool' ? (format === 'xtcompact' ? [] : [1]) : format === 'xtbinary' ? [0, 0, 0, 0] : [0];
    const prefix = format === 'dppack' ? DPPACK_MAGIC : [];
    add('wrong-type', format, [...prefix, ...fieldHeader(format, first.id, wrong), ...payload, 0]);

    if (text) {
      const head = [...prefix, ...fieldHeader(format, text.id, 'String')];
      // a length far beyond both the limit and the input
      add('huge-length', format, format === 'xtbinary' ? [...head, 0x7f, 0xff, 0xff, 0xff] : [...head, 0xff, 0xff, 0xff, 0xff, 0x0f]);
    }
  }
  const stringField = record.fields.find(isScalar('string'));
  if (stringField) {
    const compact = fieldHeader('xtcompact', stringField.id, 'String');
    add('invalid-utf8', 'xtcompact', [...compact, 2, 0xc0, 0x80, 0]);
    if (record.proto) {
      const badString = protobuf.Writer.create().uint32(stringField.id * 8 + 2).bytes(Uint8Array.of(0xc0, 0x80));
      add('invalid-utf8', 'xpb', Buffer.from(badString.finish()));
    }
  }
  add('bad-magic', 'dppack', [0x44, 0x51, 0x03, 2, 0]);

  if (record.proto) {
    const good = oracleEncode('xpb', record, filled);
    add('truncated', 'xpb', good.subarray(0, good.length - 8));
    add('len-overrun', 'xpb', [0xc2, 0xb2, 0x04, 100, 65]);
    add('group-wire', 'xpb', [0xc3, 0xb2, 0x04]);
    const wrong = first.node.wire === 'Double' ? 0 : 1;
    add('wrong-wire', 'xpb', [first.id * 8 + wrong, 1, 2, 3, 4, 5, 6, 7, 8].slice(0, first.id < 16 ? 9 : 0));
  }

  const key = JSON.stringify(first.schemaName);
  add('unterminated', 'dpjson', `{${key}: `);
  add('wrong-kind', 'dpjson', `{${key}: ${first.node.kind === 'scalar' || first.node.kind === 'enum' ? '[1,2]' : '5'}}`);
  if (numeric) {
    add('bad-number', 'dpjson', `{${JSON.stringify(numeric.schemaName)}: 12x}`);
    add('out-of-range', 'dpjson', `{${JSON.stringify(numeric.schemaName)}: 99999999999}`);
  }
  if (record.flat) {
    const header = record.fields.map((field) => field.schemaName).join(',');
    if (record.fields.length > 1) add('ragged-row', 'dpcsv', `${header}\r\nx\r\n`);
    if (numeric) {
      const row = record.fields.map((field) => (field === numeric ? 'abc' : '')).join(',');
      add('bad-number', 'dpcsv', `${header}\r\n${row}\r\n`);
    }
  }
  return cases;
}

// ── driver ──────────────────────────────────────────────────────────────

// Points the sampling and oracle functions at one schema and returns its record plans.
export function bindSchema(schema: CanonicalObjectSchema): readonly SerRecord[] {
  const plans = planSchema(schema);
  recordsByName = new Map(plans.map((plan) => [plan.name, plan]));
  enumValuesByName = new Map(
    schema.enums.flatMap((entry) => {
      const values = entry.values.map((value) => Number(value.integer.decimal));
      return [[entry.name, values], [entry.qualifiedName.replace(/::/g, '.'), values]] as [string, number[]][];
    }),
  );
  enumTextsByName = new Map(
    schema.enums.flatMap((entry) => {
      const texts = new Map(entry.values.map((value) => [Number(value.integer.decimal), value.text]));
      return [[entry.name, texts], [entry.qualifiedName.replace(/::/g, '.'), texts]] as [string, Map<number, string>][];
    }),
  );
  bindDefaults(schema, plans);
  bindProto(schema, plans);
  return plans;
}

// Whether the format can carry the record: dpcsv flat records only, xpb what proto3 can express, xtbinary and
// xtcompact what Thrift can (field ids within i16). A host skips a format the gate wrote no oracle file for.
export function carries(plan: SerRecord, format: string): boolean {
  if (format === 'dpcsv') return plan.flat;
  if (format === 'xpb') return plan.proto;
  if (format === 'xtbinary' || format === 'xtcompact') return plan.thrift;
  return true;
}

export interface SchemaInput {
  readonly label: string;
  load(): CanonicalObjectSchema;
}

// --include-tree <dir>: thrift includes are also looked up in <dir> and every directory below it.
const includeTrees: string[] = [];

export function fileInput(file: string): SchemaInput {
  return { label: path.basename(file).replace(/\./g, '-'), load: () => loadSchema(file, { includeTrees }) };
}

// --bundle: every --idl file is loaded as one schema (a thrift file that includes them all), so each language
// generates and compiles once instead of once per file.
export function bundleInput(files: readonly string[]): SchemaInput {
  return {
    label: `bundle-${files.length}`,
    load: () => {
      const dir = path.join(ROOT, 'test-output', 'generated', 'serializer-gate');
      fs.mkdirSync(dir, { recursive: true });
      const file = path.join(dir, `bundle-${files.length}.thrift`);
      const lines = files.map((item) => `include "${path.resolve(item).replace(/\\/g, '/')}"`);
      fs.writeFileSync(file, `${lines.join('\n')}\n`);
      return loadSchema(file, { includeTrees });
    },
  };
}

export function fuzzInput(seed: number, protoExpressible = false): SchemaInput {
  return {
    label: `fuzz-${protoExpressible ? 'proto-' : ''}${seed}`,
    load: () => loadSchemaFromSource(fuzzSchema(seed, protoExpressible), `fuzz${seed}.deuk`),
  };
}

// The gate's verdict covers every schema below: a hand-written fixture, the same catalog re-expressed in
// proto and thrift syntax, and generated ones. Passing `--idl <file>` or `--fuzz <seed>` replaces the list.
export const CATALOG = path.join(FIXTURES, 'catalog.deuk');

export function convertedInput(file: string, syntax: 'proto' | 'thrift'): SchemaInput {
  const stem = path.basename(file, path.extname(file));
  return {
    label: `${stem}-as-${syntax}`,
    load: () => loadSchemaFromSource(convertIdl(file, syntax), `${stem}.${syntax}`),
  };
}

export const DEFAULT_INPUTS: readonly SchemaInput[] = [
  fileInput(path.join(FIXTURES, 'serializer.deuk')),
  // messages, their header and MsgId, enum members in several spellings
  fileInput(path.join(FIXTURES, 'net.deuk')),
  // the proto and thrift parser paths, fed from one schema instead of hand-kept copies
  convertedInput(CATALOG, 'proto'),
  convertedInput(CATALOG, 'thrift'),
  fuzzInput(7),
  fuzzInput(1031),
  // shapes proto3 can declare, so the xpb format is exercised beyond the catalog
  fuzzInput(3, true),
  fuzzInput(11, true),
];

// DEUKPACK_CPP_ALLOCATOR=pmr runs the cpp backend in its arena mode: std::pmr records, read by the host over
// a std::pmr::monotonic_buffer_resource. Unset (or std) is the default output. Other languages ignore it.
export function cppAllocatorFromEnv(): CppAllocatorMode {
  const value = process.env.DEUKPACK_CPP_ALLOCATOR ?? 'std';
  if (value === '') return 'std';
  if (!isCppAllocatorMode(value)) throw new Error(`DEUKPACK_CPP_ALLOCATOR="${value}" is not one of ${CPP_ALLOCATOR_MODES.join(', ')}`);
  return value;
}

// The stage directory name of a language: the cpp pmr mode builds beside the std mode, not over it.
export function stageNameOf(language: string): string {
  return language === 'cpp' && cppAllocatorFromEnv() !== 'std' ? `${language}-${cppAllocatorFromEnv()}` : language;
}

function main(): void {
  const language = process.argv[2];
  if (!language || !isGeneratorLanguage(language)) {
    throw new Error(`usage: serializer-gate <${SERIALIZER_LANGUAGES.join('|')}> [--idl <file>]... [--fuzz <seed>]...`);
  }
  const spec = loadLanguageSpec(language);

  const chosen: SchemaInput[] = [];
  const idlFiles: string[] = [];
  const bundle = process.argv.includes('--bundle');
  if (bundle) process.argv.splice(process.argv.indexOf('--bundle'), 1);
  for (let i = 3; i < process.argv.length; i += 2) {
    const value = process.argv[i + 1];
    if (!value) throw new Error(`${process.argv[i]} needs a value`);
    if (process.argv[i] === '--idl') {
      idlFiles.push(path.resolve(value));
      if (!bundle) chosen.push(fileInput(path.resolve(value)));
    }
    else if (process.argv[i] === '--include-tree') includeTrees.push(path.resolve(value));
    else if (process.argv[i] === '--data') dataFiles.push(path.resolve(value));
    else if (process.argv[i] === '--fuzz') chosen.push(fuzzInput(Number(value)));
    else if (process.argv[i] === '--fuzz-proto') chosen.push(fuzzInput(Number(value), true));
    else throw new Error(`unknown option ${process.argv[i]}`);
  }
  if (bundle && idlFiles.length > 0) chosen.push(bundleInput(idlFiles));
  const inputs = chosen.length > 0 ? chosen : DEFAULT_INPUTS;

  const platforms = spec.platforms ? spec.platforms(ROOT) : [hostPlatform()];
  if (platforms.length === 0) throw new Error(`${language}: no platform reachable`);
  const formats = formatsFor(language);
  const observed: Record<string, boolean> = {};
  for (const format of formats) observed[format] = true;
  let recordCount = 0;
  let byteChecks = 0;
  let malformedCount = 0;
  let dataCount = 0;

  for (const input of inputs) {
  const stage = path.join(ROOT, 'test-output', 'generated', 'serializer-gate', stageNameOf(language), input.label);
  // a file a just-ended host or an indexer still holds is released within moments (Windows: EBUSY)
  fs.rmSync(stage, { recursive: true, force: true, maxRetries: 20, retryDelay: 250 });
  fs.mkdirSync(path.join(stage, 'oracle', 'malformed'), { recursive: true });

  const schema = input.load();
  const plans = bindSchema(schema);
  if (plans.length === 0) throw new Error(`${input.label}: schema declares no record`);
  recordCount += plans.length;

  const sources: GeneratedSource[] = generate(schema, language, {
    templateRoot: TEMPLATE_ROOT,
    serializer: true,
    gateArtifacts: true,
    cppAllocator: cppAllocatorFromEnv(),
  });
  auditForbiddenTokens(
    language,
    sources.filter((file) => file.artifact === 'ser-codec').map((file) => ({ label: file.path, content: file.content })),
    report,
  );

  const expected = new Map<string, RecordValue>();
  const casesByPlan = new Map<string, string[]>();
  for (const plan of plans) {
    const values = new Map<string, RecordValue>();
    for (const caseName of CASES) values.set(caseName, sampleRecord(plan, plan.name.length, caseName === 'sparse', 0));
    dataCases(plan).forEach((value, i) => values.set(`data${i}`, value));
    dataCount += values.size - CASES.length;
    casesByPlan.set(plan.name, [...values.keys()]);
    for (const [caseName, value] of values) {
      expected.set(`${plan.name}.${caseName}`, value);
      fs.writeFileSync(path.join(stage, 'oracle', `${plan.name}.${caseName}.seed`), oracleEncode('dppack', plan, value));
      for (const format of formats) {
        if (!carries(plan, format)) continue;
        const bytes = oracleEncode(format, plan, value);
        // A repeated int32 can have several packed segments, including an empty
        // segment after other fields. Earlier elements must survive that segment.
        const splitList = format === 'xpb' && plan.name === 'collectiontest.Numbers' &&
          plan.fields.some(field => field.id === 5 && field.schemaName === 'i32s' && field.node.kind === 'list');
        fs.writeFileSync(path.join(stage, 'oracle', `${plan.name}.${caseName}.${format}`),
          splitList ? splitInt32List(bytes, 5) : bytes);
      }
    }
  }
  const malformed = plans
    .flatMap((plan) =>
      malformedCases(plan, expected.get(`${plan.name}.filled`)!).filter((item) =>
        carries(plan, item.name.slice(item.name.lastIndexOf('.') + 1)),
      ),
    )
    .filter((item) => item.data.length > 0 || !item.name.endsWith('.xpb'))
    .filter((item) => (formats as readonly string[]).includes(item.name.slice(item.name.lastIndexOf('.') + 1)));
  for (const item of malformed) fs.writeFileSync(path.join(stage, 'oracle', 'malformed', item.name), item.data);
  malformedCount += malformed.length;

  for (const platform of platforms) {
    fs.rmSync(path.join(stage, 'out'), { recursive: true, force: true, maxRetries: 20, retryDelay: 250 });
    const run = spec.buildAndRun(stage, sources, ROOT, platform);
    if (run.status !== 0) {
      throw new Error(`${language}@${platform.name} host exited ${run.status}:\n${run.stdout}\n${run.stderr}`);
    }

    const verdicts = new Map<string, string>();
    // what the host found when it compared, in memory and field by field, a record it read from foreign bytes
    const reads = new Map<string, string>();
    const streams = new Map<string, string>();
    // the host's comparison of two records the gate made different on purpose
    const controls = new Map<string, string>();
    let done = false;
    for (const raw of run.stdout.split('\n')) {
      const line = raw.trimEnd();
      if (line.length === 0) continue;
      const [channel, ...rest] = line.split('\t');
      if (channel === 'malformed') verdicts.set(rest[0]!, rest[1] ?? 'missing');
      else if (channel === 'read') reads.set(rest[0]!, rest[1] ?? 'missing');
      else if (channel === 'stream') streams.set(rest[0]!, `${rest[1] ?? '?'} ${rest[2] ?? 'missing'}`);
      else if (channel === 'control') controls.set(rest[0]!, rest[1] ?? 'missing');
      else if (channel === 'done') done = true;
      else report(`${language}@${platform.name}-host`, `unrecognized line: ${line}`);
    }
    if (!done) report(`${language}@${platform.name}-host`, 'host did not report completion');

    for (const plan of plans) {
      for (const caseName of casesByPlan.get(plan.name)!) {
        const want = expected.get(`${plan.name}.${caseName}`)!;
        for (const format of formats) {
          if (!carries(plan, format)) continue;
          const stem = `${plan.name}.${caseName}.${format}`;
          const where = `${input.label}/${platform.name}/${stem}`;
          const before = errors.length;
          const read = (suffix: string): Buffer => {
            const file = path.join(stage, 'out', `${stem}${suffix}`);
            if (!fs.existsSync(file)) {
              report(where, `host did not write ${stem}${suffix}`);
              return Buffer.alloc(0);
            }
            return fs.readFileSync(file);
          };
          try {
            // Byte level: what the language wrote must be the very bytes the reference encoder writes
            // (Apache Thrift for xtbinary / xtcompact, the spec-derived encoder for dppack).
            if (BYTE_EXACT_FORMATS.includes(format) && !hasUnorderedField(plan)) {
              const written = read('');
              const reference = exactBytes(format, plan, want);
              byteChecks += 1;
              if (!written.equals(reference)) {
                let at = 0;
                while (at < written.length && at < reference.length && written[at] === reference[at]) at += 1;
                report(`${where}/bytes`, `differs from the reference encoding at byte ${at} (wrote ${written.length}B, reference ${reference.length}B)`);
              }
            }

            const ours = oracleDecodeAll(format, plan, read(''), `${where}/ours->oracle`);
            if (ours.length !== 1) report(`${where}/ours->oracle`, `decoded ${ours.length} record(s), expected 1`);
            else compare(plan, want, ours[0]!, `${where}/ours->oracle`);

            checks += plan.fields.length;
            const readVerdict = reads.get(stem) ?? 'missing';
            if (readVerdict !== 'ok') report(`${where}/oracle->ours`, `in-memory field comparison differs at ${readVerdict}`);

            // xpb carries one record per input: no stream of records to check
            if (format === 'xpb') {
              if (errors.length > before) observed[format] = false;
              continue;
            }

            const stream = oracleDecodeAll(format, plan, read('.stream'), `${where}/stream`);
            if (stream.length !== STREAM_COUNT) report(`${where}/stream`, `file holds ${stream.length} record(s), expected ${STREAM_COUNT}`);
            stream.forEach((item, i) => compare(plan, want, item, `${where}/stream[${i}]`));

            checks += plan.fields.length * STREAM_COUNT;
            const streamVerdict = streams.get(stem) ?? 'missing';
            if (streamVerdict !== `${STREAM_COUNT} ok`) {
              report(`${where}/stream-read`, `expected ${STREAM_COUNT} equal records, host reported "${streamVerdict}"`);
            }
          } catch (error) {
            report(where, `oracle could not decode: ${String((error as Error).message ?? error)}`);
          }
          if (errors.length > before) observed[format] = false;
        }
      }
    }

    // A comparison that can only say "equal" proves nothing: wherever the two seeded cases differ, the host's
    // in-memory comparison must have named a differing field.
    for (const plan of plans) {
      const filled = expected.get(`${plan.name}.filled`)!;
      const sparse = expected.get(`${plan.name}.sparse`)!;
      const differs = plan.fields.some((field) => {
        const a = filled.fields.get(field.schemaName);
        const b = sparse.fields.get(field.schemaName);
        if (a === undefined || b === undefined) return a !== b && !(isEmptyCollection(a) && isEmptyCollection(b));
        return canonText(field.node, a) !== canonText(field.node, b);
      });
      const control = controls.get(plan.name) ?? 'missing';
      checks += 1;
      if (control === 'missing') report(`${input.label}/${platform.name}/control/${plan.name}`, 'host reported no control comparison');
      else if (differs && control === 'ok') report(`${input.label}/${platform.name}/control/${plan.name}`, 'comparison called two different records equal');
      else if (!differs && control !== 'ok') report(`${input.label}/${platform.name}/control/${plan.name}`, `comparison called two equal records different at ${control}`);
    }

    for (const item of malformed) {
      checks += 1;
      const verdict = verdicts.get(item.name) ?? 'missing';
      if (verdict !== 'protocol-error') {
        report(`${input.label}/${platform.name}/malformed/${item.name}`, `expected protocol-error, got ${verdict}`);
        observed[item.name.slice(item.name.lastIndexOf('.') + 1)] = false;
      }
    }
    console.log(`[serializer] ${language} ${input.label} on ${platform.name}: ${plans.length} records built, ran, checked against the oracles`);
  }

  }

  for (const format of formats) {
    console.log(`[serializer] ${language} ${format} ${observed[format] ? 'ok' : 'FAIL'}`);
  }
  if (dataRejected.length > 0) {
    console.log(`[serializer] ${language} data: ${dataRejected.length} record(s) the schema rejects, not run:`);
    for (const line of dataRejected.slice(0, 20)) console.log(`[serializer]   ${line}`);
  }
  if (errors.length > 0) {
    for (const line of errors.slice(0, 60)) console.error(`[serializer] ${language} FAIL ${line}`);
    console.error(`[serializer] ${language}: ${errors.length} mismatch(es) across ${checks} checks`);
    process.exit(1);
  }
  console.log(
    `[serializer] ${language} ok on ${platforms.map((p) => p.name).join(' + ')} — ${inputs.length} schemas (${inputs.map((entry) => entry.label).join(', ')}), ${recordCount} records x {filled,sparse} + ${dataCount} data records x {ours->oracle, oracle->ours, file stream write, file stream read} + ${byteChecks} byte-identical encodings + ${malformedCount} malformed fail-first (${checks} field checks)`,
  );
}

if (require.main === module) {
  try {
    main();
  } catch (error) {
    console.error(`[serializer] FAIL ${String((error as Error)?.stack ?? error)}`);
    process.exit(1);
  }
}
