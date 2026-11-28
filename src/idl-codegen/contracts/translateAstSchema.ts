import {
  DpWireType,
  DP_CORE_TYPE_DICTIONARY,
  type DpSchemaField,
} from '../core-types/DeukProtocolCore';
import type {
  CanonicalDefault,
  CanonicalLogicalKind,
  CanonicalScalarKind,
  CanonicalType,
  CanonicalValue,
} from './CanonicalObjectSchema';

export class AstTranslationError extends Error {
  constructor(message: string) {
    super(`[ast-translation] ${message}`);
    this.name = 'AstTranslationError';
  }
}

const SCALAR_BY_WIRE_TYPE: ReadonlyMap<DpWireType, CanonicalScalarKind> = new Map(
  DP_CORE_TYPE_DICTIONARY.filter(
    (entry) => entry.token !== 'record' && entry.token !== 'enum'
      && entry.token !== 'list' && entry.token !== 'set' && entry.token !== 'map',
  ).map((entry) => [entry.wireType, entry.token as CanonicalScalarKind]),
);

const LOGICAL_KINDS: ReadonlySet<string> = new Set<CanonicalLogicalKind>([
  'datetime',
  'timestamp',
  'date',
  'time',
  'decimal',
  'numeric',
]);

export function translateFieldType(slot: DpSchemaField, where: string): CanonicalType {
  if (slot.enumType !== undefined) {
    return Object.freeze({ kind: 'enum', typeName: slot.enumType });
  }

  if (slot.recordType !== undefined) {
    return Object.freeze({ kind: 'record', typeName: slot.recordType });
  }

  if (slot.wireType === DpWireType.Struct) {
    throw new AstTranslationError(`${where}: struct slot carries no record type name`);
  }

  if (slot.wireType === DpWireType.List || slot.wireType === DpWireType.Set) {
    if (slot.elementType === undefined) {
      throw new AstTranslationError(`${where}: collection slot carries no element type`);
    }
    return Object.freeze({
      kind: slot.wireType === DpWireType.List ? 'list' : 'set',
      element: translateFieldType(slot.elementType, `${where} element`),
    });
  }

  if (slot.wireType === DpWireType.Map) {
    if (slot.keyType === undefined || slot.valueType === undefined) {
      throw new AstTranslationError(`${where}: map slot carries no key or value type`);
    }
    return Object.freeze({
      kind: 'map',
      key: translateFieldType(slot.keyType, `${where} key`),
      value: translateFieldType(slot.valueType, `${where} value`),
    });
  }

  if (slot.logicalType !== undefined) {
    if (!LOGICAL_KINDS.has(slot.logicalType)) {
      throw new AstTranslationError(`${where}: unknown logical type ${slot.logicalType}`);
    }
    return Object.freeze({ kind: 'logical', logical: slot.logicalType });
  }

  const scalar = SCALAR_BY_WIRE_TYPE.get(slot.wireType);
  if (scalar === undefined) {
    throw new AstTranslationError(`${where}: wire type ${slot.wireType} has no canonical scalar`);
  }
  return Object.freeze({ kind: 'scalar', scalar });
}

const FLOATING_SCALARS: ReadonlySet<CanonicalScalarKind> = new Set<CanonicalScalarKind>([
  'float',
  'double',
]);

// What a default may name besides literals: the fields a record declares (for a record value), and an enum
// member put in an integer slot (`id_e.req_db_process`).
export interface RecordFieldLookup {
  fields(typeName: string): readonly { readonly name: string; readonly schema: DpSchemaField }[] | undefined;
  enumMember(reference: string): number | bigint | undefined;
}

const NO_LOOKUP: RecordFieldLookup = { fields: () => undefined, enumMember: () => undefined };

function translateValue(
  declared: unknown,
  type: CanonicalType,
  where: string,
  records: RecordFieldLookup,
): CanonicalValue {
  switch (type.kind) {
    case 'enum': {
      if (typeof declared !== 'string') {
        throw new AstTranslationError(`${where}: enum default is not a member reference`);
      }
      const separator = declared.lastIndexOf('.');
      if (separator <= 0 || separator === declared.length - 1) {
        throw new AstTranslationError(`${where}: enum default ${declared} names no member`);
      }
      // The enum is the field's own type, already resolved (ns::x_e); the text before the member may name it short.
      return Object.freeze({
        kind: 'enum',
        typeName: type.typeName,
        member: declared.slice(separator + 1),
      });
    }
    case 'record': {
      if (declared === null || typeof declared !== 'object' || Array.isArray(declared)) {
        throw new AstTranslationError(`${where}: record default is not a field set`);
      }
      const fields = records.fields(type.typeName);
      if (!fields) throw new AstTranslationError(`${where}: record ${type.typeName} is not declared`);
      return Object.freeze({
        kind: 'record',
        typeName: type.typeName,
        fields: Object.freeze(
          Object.entries(declared as Record<string, unknown>).map(([name, value]) => {
            const field = fields.find((candidate) => candidate.name === name);
            if (!field) throw new AstTranslationError(`${where}: record ${type.typeName} has no field ${name}`);
            const fieldWhere = `${where}.${name}`;
            const fieldType = translateFieldType(field.schema, fieldWhere);
            return Object.freeze({
              schemaName: name,
              type: fieldType,
              value: translateValue(value, fieldType, fieldWhere, records),
            });
          }),
        ),
      });
    }
    case 'logical': {
      if (typeof declared !== 'string') {
        throw new AstTranslationError(`${where}: logical default is not a literal string`);
      }
      return Object.freeze({ kind: 'string', value: declared });
    }
    case 'list':
    case 'set': {
      // `= {}` on a list or set is written for "empty" in thrift sources.
      if (declared !== null && typeof declared === 'object' && !Array.isArray(declared) && Object.keys(declared).length === 0) {
        return Object.freeze({ kind: type.kind, values: Object.freeze([]) });
      }
      if (!Array.isArray(declared)) {
        throw new AstTranslationError(`${where}: collection default is not a sequence`);
      }
      return Object.freeze({
        kind: type.kind,
        values: Object.freeze(
          declared.map((entry, index) =>
            translateValue(entry, type.element, `${where}[${index}]`, records),
          ),
        ),
      });
    }
    case 'map': {
      if (declared === null || typeof declared !== 'object' || Array.isArray(declared)) {
        throw new AstTranslationError(`${where}: map default is not an entry set`);
      }
      return Object.freeze({
        kind: 'map',
        entries: Object.freeze(
          Object.entries(declared as Record<string, unknown>).map(([key, value]) =>
            Object.freeze({
              key: translateValue(key, type.key, `${where} key ${key}`, records),
              value: translateValue(value, type.value, `${where} value ${key}`, records),
            }),
          ),
        ),
      });
    }
    case 'scalar':
      return translateScalarValue(declared, type.scalar, where, records);
  }
}

function translateScalarValue(
  declared: unknown,
  scalar: CanonicalScalarKind,
  where: string,
  records: RecordFieldLookup,
): CanonicalValue {
  if (typeof declared === 'string' && scalar !== 'string' && scalar !== 'binary' && scalar !== 'bool') {
    const member = records.enumMember(declared);
    if (member !== undefined) declared = member;
  }
  if (scalar === 'bool') {
    if (typeof declared !== 'boolean') {
      throw new AstTranslationError(`${where}: bool default is not a boolean literal`);
    }
    return Object.freeze({ kind: 'bool', value: declared });
  }

  if (scalar === 'string') {
    if (typeof declared !== 'string') {
      throw new AstTranslationError(`${where}: string default is not a string literal`);
    }
    return Object.freeze({ kind: 'string', value: declared });
  }

  if (scalar === 'binary') {
    if (typeof declared !== 'string') {
      throw new AstTranslationError(`${where}: binary default is not a base64 literal`);
    }
    return Object.freeze({ kind: 'binary', base64: declared });
  }

  if (typeof declared !== 'number' && typeof declared !== 'bigint') {
    throw new AstTranslationError(`${where}: numeric default is not a numeric literal`);
  }

  if (FLOATING_SCALARS.has(scalar)) {
    return Object.freeze({ kind: 'float', decimal: String(declared) });
  }

  if (typeof declared === 'number' && !Number.isInteger(declared)) {
    throw new AstTranslationError(`${where}: integer default carries a fractional literal`);
  }

  return Object.freeze({ kind: 'integer', decimal: String(declared) });
}

export function translateFieldDefault(
  slot: DpSchemaField,
  type: CanonicalType,
  where: string,
  records: RecordFieldLookup = NO_LOOKUP,
): CanonicalDefault {
  if (slot.defaultValue === undefined) {
    return Object.freeze({ kind: 'absent' });
  }
  return Object.freeze({
    kind: 'value',
    value: translateValue(slot.defaultValue, type, where, records),
  });
}
