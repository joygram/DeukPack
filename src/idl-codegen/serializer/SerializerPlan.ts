import type {
  CanonicalObjectSchema,
  CanonicalRecord,
  CanonicalType,
} from '../contracts/CanonicalObjectSchema';

export type SerOp =
  | 'bool'
  | 'i8'
  | 'u8'
  | 'i16'
  | 'u16'
  | 'i32'
  | 'u32'
  | 'i64'
  | 'u64'
  | 'f32'
  | 'f64'
  | 'string'
  | 'binary';

export type SerWire =
  | 'Bool'
  | 'Byte'
  | 'SByte'
  | 'Int16'
  | 'UInt16'
  | 'Int32'
  | 'UInt32'
  | 'Int64'
  | 'UInt64'
  | 'Float'
  | 'Double'
  | 'String'
  | 'Binary'
  | 'Struct'
  | 'List'
  | 'Set'
  | 'Map';

export type SerNode =
  | { readonly kind: 'scalar'; readonly op: SerOp; readonly wire: SerWire }
  | { readonly kind: 'enum'; readonly typeName: string; readonly wire: 'Int32' }
  | { readonly kind: 'record'; readonly typeName: string; readonly wire: 'Struct' }
  | { readonly kind: 'list'; readonly element: SerNode; readonly wire: 'List' }
  | { readonly kind: 'set'; readonly element: SerNode; readonly wire: 'Set' }
  | { readonly kind: 'map'; readonly key: SerNode; readonly value: SerNode; readonly wire: 'Map' };

export interface SerField {
  readonly id: number;
  readonly schemaName: string;
  readonly cardinality: 'required' | 'optional' | 'implicit';
  readonly node: SerNode;
  // The definition declares a default. On xpb (no defaults on the wire) an absent field then keeps that
  // default, and the writer always puts it on the wire; a field without one follows plain proto3 (absent = zero).
  readonly declaredDefault: boolean;
  // xpb: a repeated scalar whose elements each carry their own tag (proto2's default, `[packed = false]`)
  readonly unpacked: boolean;
}

export interface SerRecord {
  readonly name: string;
  readonly fields: readonly SerField[];
  readonly flat: boolean;
  // Expressible in proto3: no collection directly inside a collection, every enum's first member is 0,
  // and every record it reaches is itself expressible.
  readonly proto: boolean;
  // Expressible in Thrift (xtbinary, xtcompact): every field id fits the i16 range, in this record and in every
  // record it reaches. A proto extension envelope (`extend FunMessage`, ids up to 536870911) does not.
  readonly thrift: boolean;
}

export const THRIFT_MAX_FIELD_ID = 32767;

export class SerializerPlanError extends Error {
  constructor(message: string) {
    super(`[serializer-plan] ${message}`);
    this.name = 'SerializerPlanError';
  }
}

const SCALAR_OPS: Readonly<Record<string, { op: SerOp; wire: SerWire }>> = {
  bool: { op: 'bool', wire: 'Bool' },
  byte: { op: 'u8', wire: 'Byte' },
  sbyte: { op: 'i8', wire: 'SByte' },
  int16: { op: 'i16', wire: 'Int16' },
  uint16: { op: 'u16', wire: 'UInt16' },
  int32: { op: 'i32', wire: 'Int32' },
  uint32: { op: 'u32', wire: 'UInt32' },
  int64: { op: 'i64', wire: 'Int64' },
  uint64: { op: 'u64', wire: 'UInt64' },
  float: { op: 'f32', wire: 'Float' },
  double: { op: 'f64', wire: 'Double' },
  string: { op: 'string', wire: 'String' },
  binary: { op: 'binary', wire: 'Binary' },
};

const LOGICAL_OPS: Readonly<Record<string, { op: SerOp; wire: SerWire }>> = {
  datetime: { op: 'string', wire: 'String' },
  timestamp: { op: 'i64', wire: 'Int64' },
  date: { op: 'string', wire: 'String' },
  time: { op: 'string', wire: 'String' },
  decimal: { op: 'string', wire: 'String' },
  numeric: { op: 'string', wire: 'String' },
};

export function planType(type: CanonicalType, where: string): SerNode {
  switch (type.kind) {
    case 'scalar': {
      const mapped = SCALAR_OPS[type.scalar];
      if (!mapped) throw new SerializerPlanError(`${where}: unmapped scalar ${type.scalar}`);
      return { kind: 'scalar', ...mapped };
    }
    case 'logical': {
      const mapped = LOGICAL_OPS[type.logical];
      if (!mapped) throw new SerializerPlanError(`${where}: unmapped logical ${type.logical}`);
      return { kind: 'scalar', ...mapped };
    }
    case 'enum':
      return { kind: 'enum', typeName: type.typeName, wire: 'Int32' };
    case 'record':
      return { kind: 'record', typeName: type.typeName, wire: 'Struct' };
    case 'list':
      return { kind: 'list', element: planType(type.element, `${where}[]`), wire: 'List' };
    case 'set':
      return { kind: 'set', element: planType(type.element, `${where}{}`), wire: 'Set' };
    case 'map': {
      const key = planType(type.key, `${where}<key>`);
      if (key.kind !== 'scalar' && key.kind !== 'enum') {
        throw new SerializerPlanError(`${where}: map key must be a scalar or enum, got ${key.kind}`);
      }
      if (key.kind === 'scalar' && (key.op === 'f32' || key.op === 'f64' || key.op === 'binary')) {
        throw new SerializerPlanError(`${where}: map key type ${key.op} is not supported`);
      }
      return { kind: 'map', key, value: planType(type.value, `${where}<value>`), wire: 'Map' };
    }
    default:
      throw new SerializerPlanError(`${where}: unmapped canonical kind`);
  }
}

export function planRecord(record: CanonicalRecord): SerRecord {
  const fields = record.fields.map((field) => ({
    id: field.id,
    schemaName: field.schemaName,
    cardinality: field.cardinality,
    node: planType(field.type, `${record.name}.${field.schemaName}`),
    declaredDefault: field.default.kind === 'value',
    unpacked: field.unpacked === true,
  }));
  return {
    // Qualified: two namespaces may each declare a record of the same name (project_i: every table's `data`).
    name: record.qualifiedName.replace(/::/g, '.'),
    fields,
    flat: fields.every((field) => field.node.kind === 'scalar' || field.node.kind === 'enum'),
    proto: false,
    thrift: fields.every((field) => field.id <= THRIFT_MAX_FIELD_ID),
  };
}

function leafName(typeName: string): string {
  return typeName.split('.').pop()!.split('::').pop()!;
}

// An enum's default = the first member its definition declares: its wire value, by the enum's type name.
export function enumFirstWire(schema: CanonicalObjectSchema): (typeName: string) => string {
  const first = new Map<string, string>();
  for (const entry of schema.enums) {
    const wire = entry.values[0]!.integer.decimal;
    for (const name of [entry.name, entry.qualifiedName, entry.qualifiedName.replace(/::/g, '.')]) first.set(name, wire);
  }
  return (typeName) => {
    const wire = first.get(typeName) ?? first.get(typeName.replace(/::/g, '.')) ?? first.get(leafName(typeName));
    if (wire === undefined) throw new SerializerPlanError(`enum ${typeName}: no definition`);
    return wire;
  };
}

export function planSchema(schema: CanonicalObjectSchema): readonly SerRecord[] {
  const plans = schema.records.map(planRecord);
  const byName = new Map(plans.map((plan) => [plan.name, plan]));
  // proto3: an absent enum reads as 0, which must be the first member
  const zeroEnums = new Set(
    schema.enums
      .filter((entry) => entry.values[0]?.integer.decimal === '0')
      .flatMap((entry) => [entry.name, entry.qualifiedName]),
  );
  const isCollection = (node: SerNode): boolean => node.kind === 'list' || node.kind === 'set' || node.kind === 'map';

  const verdict = new Map<string, boolean>();
  const expressible = (plan: SerRecord, visiting: Set<string>): boolean => {
    const known = verdict.get(plan.name);
    if (known !== undefined) return known;
    if (visiting.has(plan.name)) return true;
    visiting.add(plan.name);
    const leaf = (node: SerNode): boolean => {
      if (node.kind === 'enum') return zeroEnums.has(node.typeName) || zeroEnums.has(leafName(node.typeName));
      if (node.kind === 'record') {
        const target = byName.get(node.typeName.replace(/::/g, '.')) ?? byName.get(leafName(node.typeName));
        return target !== undefined && expressible(target, visiting);
      }
      return node.kind === 'scalar';
    };
    const ok = plan.fields.every((field) => {
      const node = field.node;
      if (node.kind === 'list' || node.kind === 'set') return !isCollection(node.element) && leaf(node.element);
      // proto3 map keys are integral or string scalars: an enum key is not expressible
      if (node.kind === 'map') return !isCollection(node.value) && node.key.kind === 'scalar' && leaf(node.value);
      return leaf(node);
    });
    visiting.delete(plan.name);
    verdict.set(plan.name, ok);
    return ok;
  };

  // Thrift: the record's own ids fit i16, and so do those of every record it reaches.
  const thriftVerdict = new Map<string, boolean>();
  const thriftOk = (plan: SerRecord, visiting: Set<string>): boolean => {
    const known = thriftVerdict.get(plan.name);
    if (known !== undefined) return known;
    if (visiting.has(plan.name)) return true;
    visiting.add(plan.name);
    const reaches = (node: SerNode): boolean => {
      if (node.kind === 'record') {
        const target = byName.get(node.typeName.replace(/::/g, '.')) ?? byName.get(leafName(node.typeName));
        return target === undefined || thriftOk(target, visiting);
      }
      if (node.kind === 'list' || node.kind === 'set') return reaches(node.element);
      if (node.kind === 'map') return reaches(node.key) && reaches(node.value);
      return true;
    };
    const ok = plan.thrift && plan.fields.every((field) => reaches(field.node));
    visiting.delete(plan.name);
    thriftVerdict.set(plan.name, ok);
    return ok;
  };

  return plans.map((plan) => ({ ...plan, proto: expressible(plan, new Set()), thrift: thriftOk(plan, new Set()) }));
}

export const SERIALIZER_FORMATS = ['dppack', 'xtbinary', 'xtcompact', 'dpjson', 'dpcsv', 'xpb'] as const;

// json, json-sparse (specs/json.md): the formats another JSON library reads and writes, in the languages below
export const JSON_FORMATS = ['json', 'json-sparse'] as const;
const JSON_LANGUAGES: ReadonlySet<string> = new Set(['rust', 'typescript', 'javascript']);

export function formatsFor(language: string): readonly SerializerFormat[] {
  if (language === 'go') return ['dppack'];
  return JSON_LANGUAGES.has(language) ? [...SERIALIZER_FORMATS, ...JSON_FORMATS] : SERIALIZER_FORMATS;
}

export type SerializerFormat = (typeof SERIALIZER_FORMATS)[number] | (typeof JSON_FORMATS)[number];

export interface SerializerGeneratedFile {
  readonly artifact: 'ser-runtime' | 'ser-file' | 'ser-codec' | 'ser-gate-host' | 'ser-bench-host';
  readonly path: string;
  readonly content: string;
}

export interface SerializerBackend {
  readonly language: string;
  generate(schema: CanonicalObjectSchema): readonly SerializerGeneratedFile[];
}
