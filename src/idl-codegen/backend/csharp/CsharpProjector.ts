import type {
  CanonicalAttributes,
  CanonicalEnum,
  CanonicalField,
  CanonicalObjectSchema,
  CanonicalRecord,
  CanonicalType,
  CanonicalValue,
} from '../../contracts/CanonicalObjectSchema';
import { docContext } from '../../contracts/CanonicalObjectSchema';
import { fqnShortName, toPascalCase, toSnakeCase } from '../../lang/NamingConvention';
import type {
  CsharpEnumContext,
  CsharpFieldContext,
  CsharpGuardContext,
  CsharpRecordContext,
  CsharpSchemaKind,
  CsharpKindFlags,
  CsharpTypeContext,
  CsharpValueContext,
} from './CsharpContext';

function kindFlags(kind: CsharpSchemaKind): CsharpKindFlags {
  return {
    isBool: kind === 'bool',
    isInteger: kind === 'integer',
    isBigint: kind === 'bigint',
    isFloat: kind === 'float',
    isString: kind === 'string',
    isBinary: kind === 'binary',
    isEnum: kind === 'enum',
    isRecord: kind === 'record',
    isList: kind === 'list',
    isSet: kind === 'set',
    isMap: kind === 'map',
    isSequence: kind === 'list' || kind === 'set',
  };
}

// A record or enum named by its namespace too (global::Ns.Name): two namespaces may declare the same name.
function csharpTypeName(typeName: string): string {
  const segments = typeName.split(/::|\./).filter((part) => part.length > 0);
  const leaf = toPascalCase(fqnShortName(typeName));
  if (segments.length < 2) return leaf;
  return `global::${segments.slice(0, -1).map((part) => toPascalCase(part)).join('.')}.${leaf}`;
}
// An enum member keeps its leading underscores: thrift enums declare both _NONE and NONE (or None).
function csharpMemberName(schemaName: string): string {
  const leading = /^_*/.exec(schemaName)![0];
  return leading + toPascalCase(schemaName.slice(leading.length));
}

const LANGUAGE_KEY = 'csharp';
const LANGUAGE_ALIASES: readonly string[] = ['csharp', 'c#', 'cs'];

export class CsharpProjectionError extends Error {
  constructor(message: string) {
    super(`[csharp] ${message}`);
    this.name = 'CsharpProjectionError';
  }
}

const SCALAR_TYPES: Readonly<Record<string, { kind: CsharpSchemaKind; declared: string }>> = {
  bool: { kind: 'bool', declared: 'bool' },
  byte: { kind: 'integer', declared: 'byte' },
  sbyte: { kind: 'integer', declared: 'sbyte' },
  int16: { kind: 'integer', declared: 'short' },
  uint16: { kind: 'integer', declared: 'ushort' },
  int32: { kind: 'integer', declared: 'int' },
  uint32: { kind: 'integer', declared: 'uint' },
  int64: { kind: 'bigint', declared: 'long' },
  uint64: { kind: 'bigint', declared: 'ulong' },
  float: { kind: 'float', declared: 'float' },
  double: { kind: 'float', declared: 'double' },
  string: { kind: 'string', declared: 'string' },
  binary: { kind: 'binary', declared: 'byte[]' },
};

const LOGICAL_TYPES: Readonly<Record<string, { kind: CsharpSchemaKind; declared: string }>> = {
  datetime: { kind: 'string', declared: 'string' },
  timestamp: { kind: 'bigint', declared: 'long' },
  date: { kind: 'string', declared: 'string' },
  time: { kind: 'string', declared: 'string' },
  decimal: { kind: 'string', declared: 'string' },
  numeric: { kind: 'string', declared: 'string' },
};

function projectType(type: CanonicalType, where: string): CsharpTypeContext {
  switch (type.kind) {
    case 'scalar': {
      const mapped = SCALAR_TYPES[type.scalar];
      if (!mapped) {
        throw new CsharpProjectionError(`${where}: unmapped scalar ${type.scalar}`);
      }
      return { ...kindFlags(mapped.kind), schemaKind: mapped.kind, declaredType: mapped.declared };
    }
    case 'logical': {
      const mapped = LOGICAL_TYPES[type.logical];
      if (!mapped) {
        throw new CsharpProjectionError(`${where}: unmapped logical ${type.logical}`);
      }
      return { ...kindFlags(mapped.kind), schemaKind: mapped.kind, declaredType: mapped.declared };
    }
    case 'enum': {
      const name = csharpTypeName(type.typeName);
      return { ...kindFlags('enum'), schemaKind: 'enum', declaredType: name, enumType: name };
    }
    case 'record': {
      const name = csharpTypeName(type.typeName);
      return {
        ...kindFlags('record'),
        schemaKind: 'record',
        declaredType: name,
        recordType: name,
      };
    }
    case 'list': {
      const element = projectType(type.element, where);
      return {
        ...kindFlags('list'),
        schemaKind: 'list',
        declaredType: `List<${element.declaredType}>`,
        element,
      };
    }
    case 'set': {
      const element = projectType(type.element, where);
      return {
        ...kindFlags('set'),
        schemaKind: 'set',
        declaredType: `HashSet<${element.declaredType}>`,
        element,
      };
    }
    case 'map': {
      const key = projectType(type.key, where);
      const value = projectType(type.value, where);
      return {
        ...kindFlags('map'),
        schemaKind: 'map',
        declaredType: `Dictionary<${key.declaredType}, ${value.declaredType}>`,
        key,
        value,
      };
    }
  }
}

const NO_VALUE_KIND = {
  isBool: false,
  isInteger: false,
  isFloat: false,
  isString: false,
  isBinary: false,
  isEnum: false,
  isList: false,
  isSet: false,
  isMap: false,
} as const;

function projectDefaultValue(value: CanonicalValue, where: string): CsharpValueContext {
  switch (value.kind) {
    case 'bool':
      return { ...NO_VALUE_KIND, isBool: true, boolValue: value.value };
    case 'integer':
      return { ...NO_VALUE_KIND, isInteger: true, decimal: value.decimal };
    case 'float':
      return {
        ...NO_VALUE_KIND,
        isFloat: true,
        decimal: value.decimal.includes('.') ? value.decimal : `${value.decimal}.0`,
      };
    case 'string':
      return { ...NO_VALUE_KIND, isString: true, quoted: JSON.stringify(value.value) };
    case 'binary':
      return { ...NO_VALUE_KIND, isBinary: true, quoted: JSON.stringify(value.base64) };
    case 'enum':
      return {
        ...NO_VALUE_KIND,
        isEnum: true,
        enumType: csharpTypeName(value.typeName),
        memberName: csharpMemberName(value.member),
      };
    case 'list':
    case 'set':
      return {
        ...NO_VALUE_KIND,
        isList: value.kind === 'list',
        isSet: value.kind === 'set',
        values: Object.freeze(value.values.map((entry) => projectDefaultValue(entry, where))),
      };
    case 'map':
      return {
        ...NO_VALUE_KIND,
        isMap: true,
        entries: Object.freeze(
          value.entries.map((entry) => ({
            key: projectDefaultValue(entry.key, where),
            value: projectDefaultValue(entry.value, where),
          })),
        ),
      };
    case 'record':
      return {
        ...NO_VALUE_KIND,
        isRecord: true,
        recordType: csharpTypeName(value.typeName),
        literal: valueLiteral(value, { kind: 'record', typeName: value.typeName }),
      };
  }
}

// A default value as one C# expression (a record value names only the fields it sets).
function valueLiteral(value: CanonicalValue, type: CanonicalType): string {
  switch (value.kind) {
    case 'bool':
      return value.value ? 'true' : 'false';
    case 'integer':
      return value.decimal;
    case 'float': {
      const decimal = value.decimal.includes('.') || /e/i.test(value.decimal) ? value.decimal : `${value.decimal}.0`;
      return type.kind === 'scalar' && type.scalar === 'float' ? `${decimal}f` : decimal;
    }
    case 'string':
      return JSON.stringify(value.value);
    case 'binary':
      return `Convert.FromBase64String(${JSON.stringify(value.base64)})`;
    case 'enum':
      return `${csharpTypeName(value.typeName)}.${csharpMemberName(value.member)}`;
    case 'list':
    case 'set': {
      const element = type.kind === 'list' || type.kind === 'set' ? type.element : type;
      return `new() { ${value.values.map((entry) => valueLiteral(entry, element)).join(', ')} }`;
    }
    case 'map': {
      if (type.kind !== 'map') throw new CsharpProjectionError(`map value for a ${type.kind} field`);
      return `new() { ${value.entries.map((entry) => `{ ${valueLiteral(entry.key, type.key)}, ${valueLiteral(entry.value, type.value)} }`).join(', ')} }`;
    }
    case 'record': {
      const members = value.fields
        .map((field) => `${toPascalCase(field.schemaName)} = ${valueLiteral(field.value, field.type)}`)
        .join(', ');
      return `new ${csharpTypeName(value.typeName)} { ${members} }`;
    }
  }
}

function projectLanguageAttributes(
  attributes: CanonicalAttributes,
  where: string,
): readonly string[] {
  const collected: string[] = [];

  for (const [language, values] of Object.entries(attributes.byLanguage)) {
    if (!LANGUAGE_ALIASES.includes(language.toLowerCase())) {
      continue;
    }
    for (const value of values) {
      if (!value.startsWith('[') || !value.endsWith(']')) {
        throw new CsharpProjectionError(
          `${where}: malformed attribute ${value} for prefix ${language}`,
        );
      }
      collected.push(value);
    }
  }

  return Object.freeze(collected);
}

function guardNameFor(type: CsharpTypeContext): string {
  return `Expect${toPascalCase(
    type.declaredType
      .replace(/\[\]/g, ' Array')
      .replace(/[^A-Za-z0-9]+/g, ' ')
      .trim()
      .replace(/\s+/g, '_'),
  )}`;
}

function isCollectionKind(kind: CsharpSchemaKind): boolean {
  return kind === 'list' || kind === 'set' || kind === 'map';
}

function rejectNestedCollection(type: CsharpTypeContext, where: string): void {
  const inner = [type.element, type.key, type.value].filter(Boolean) as CsharpTypeContext[];
  for (const child of inner) {
    if (!isCollectionKind(child.schemaKind)) {
      continue;
    }
    // A collection may hold another collection as element or value; a collection-typed map key has no
    // value equality in .NET.
    if (child === type.key) {
      throw new CsharpProjectionError(
        `${where}: nested collection ${child.schemaKind} inside ${type.schemaKind} is not projectable`,
      );
    }
  }
}

// Check the emitted identifier so snake_case and camelCase cannot hide object.GetType().
const RESERVED_FIELD_MEMBERS = new Set(['GetType']);

export function validateCsharpName(schemaName: string, recordName: string, member = toPascalCase(schemaName)): void {
  if (RESERVED_FIELD_MEMBERS.has(member)) {
    throw new CsharpProjectionError(
      `${recordName}.${schemaName}: reserved C# member object.${member}(). Rename the field or column.`,
    );
  }
}

// A member may not carry its class's name (CS0542): `message arena_state { ArenaState arena_state }` gives the
// member a trailing underscore, as protoc's C# output does.
function csharpFieldMember(schemaName: string, recordName: string): string {
  const member = toPascalCase(schemaName);
  validateCsharpName(schemaName, recordName, member);
  const owner = toPascalCase(recordName.split(/::|\./).pop()!);
  return member === owner ? `${member}_` : member;
}

// The field's type descriptor as one expression over the shared DpT builders (dp_shared).
function descriptorOf(type: CsharpTypeContext): string {
  switch (type.schemaKind) {
    case 'record':
      return `DpT.Record("${type.recordType}")`;
    case 'enum':
      return `DpT.Enum("${type.enumType}")`;
    case 'list':
      return `DpT.List(${descriptorOf(type.element!)})`;
    case 'set':
      return `DpT.Set(${descriptorOf(type.element!)})`;
    case 'map':
      return `DpT.Map(${descriptorOf(type.key!)}, ${descriptorOf(type.value!)})`;
    default:
      return `DpT.Of("${type.schemaKind}")`;
  }
}

// An independent copy of a value as one expression over the shared DpCopy helpers; `undefined` = the value itself.
function copyOf(type: CsharpTypeContext, expr: string, depth: number): string | undefined {
  const each = (inner: CsharpTypeContext): string => {
    const item = `e${depth}`;
    const copied = copyOf(inner, item, depth + 1);
    return copied === undefined ? '' : `, ${item} => ${copied}`;
  };
  switch (type.schemaKind) {
    case 'record':
      return `${expr}?.DpClone()!`;
    case 'binary':
      return `DpCopy.Bytes(${expr})!`;
    case 'list':
      return `DpCopy.List(${expr}${each(type.element!)})!`;
    case 'set':
      return `DpCopy.Set(${expr}${each(type.element!)})!`;
    case 'map':
      return `DpCopy.Map(${expr}${each(type.value!)})!`;
    default:
      return undefined;
  }
}

function cloneOf(type: CsharpTypeContext, member: string, depth: number): string {
  return copyOf(type, member, depth) ?? member;
}

function projectField(field: CanonicalField, recordName: string): CsharpFieldContext {
  const where = `record ${recordName} field ${field.schemaName}`;
  const memberName = csharpFieldMember(field.schemaName, recordName);
  const type = projectType(field.type, where);
  rejectNestedCollection(type, where);
  const hasDefault = field.default.kind === 'value';
  const defaultValue = hasDefault
    ? projectDefaultValue(
        (field.default as Extract<CanonicalField['default'], { kind: 'value' }>).value,
        where,
      )
    : undefined;

  return Object.freeze({
    ...kindFlags(type.schemaKind),
    id: field.id,
    schemaName: field.schemaName,
    memberName,
    schemaKind: type.schemaKind,
    declaredType: type.declaredType,
    cardinality: field.cardinality,
    isOptional: field.cardinality === 'optional',
    hasDefault,
    defaultValue,
    guardName: guardNameFor(type),
    descriptorExpr: descriptorOf(type),
    cloneExpr: cloneOf(type, memberName, 0),
    recordType: type.recordType,
    enumType: type.enumType,
    element: type.element,
    key: type.key,
    value: type.value,
    attributes: projectLanguageAttributes(field.attributes, where),
  });
}

function collectGuards(fields: readonly CsharpFieldContext[]): readonly CsharpGuardContext[] {
  const byName = new Map<string, CsharpGuardContext>();

  for (const field of fields) {
    if (byName.has(field.guardName)) {
      continue;
    }
    byName.set(
      field.guardName,
      Object.freeze({
        guardName: field.guardName,
        schemaKind: field.schemaKind,
        expectedLabel: field.schemaKind,
        declaredType: field.declaredType,
      }),
    );
  }

  return Object.freeze(
    [...byName.values()].sort((left, right) => (left.guardName < right.guardName ? -1 : 1)),
  );
}

export function namespaceOf(namespace: readonly string[], where: string): string {
  if (namespace.length === 0) {
    throw new CsharpProjectionError(`${where}: namespace is empty`);
  }
  return namespace.map((part) => toPascalCase(part)).join('.');
}

// One file per declaration, named with its namespace (ns.name.cs) so same-named types of two namespaces do not collide.
function outputModuleOf(namespace: readonly string[], name: string): string {
  return [...namespace.map((part) => toSnakeCase(part)), toSnakeCase(name)].join('.');
}

// A result may contain both "name" and "name_column". Keep the public value names stable.
export function projectCsharpSqlRecord(record: CanonicalRecord) {
  const projected = projectCsharpRecord(record);
  const used = new Set([projected.recordName, ...projected.fields.map(field => field.memberName)]);
  const fields = projected.fields.map(field => {
    let columnMember = field.memberName + 'Column';
    while (used.has(columnMember)) columnMember += '_';
    used.add(columnMember);
    return {
      ...field, columnMember,
      isRequired: field.cardinality === 'required',
      columnType: field.declaredType + (field.isOptional && !field.hasDefault ? '?' : ''),
    };
  });
  return { ...projected, fields };
}

export function projectCsharpRecord(record: CanonicalRecord): CsharpRecordContext {
  const fields = Object.freeze(record.fields.map((field) => projectField(field, record.name)));

  return Object.freeze({
    recordName: toPascalCase(record.name),
    qualifiedName: record.qualifiedName,
    declarationKind: record.declarationKind,
    namespaceName: namespaceOf(record.namespace, `record ${record.name}`),
    outputModule: outputModuleOf(record.namespace, record.name),
    fields,
    guards: collectGuards(fields),
    keyFieldNames: Object.freeze(record.keyFieldNames.map((name) => toPascalCase(name))),
    attributes: projectLanguageAttributes(record.attributes, `record ${record.name}`),
  });
}

export function projectCsharpEnum(source: CanonicalEnum): CsharpEnumContext {
  if (source.values.length === 0) {
    throw new CsharpProjectionError(`enum ${source.name}: no members declared`);
  }

  return Object.freeze({
    enumName: toPascalCase(source.name),
    qualifiedName: source.qualifiedName,
    namespaceName: namespaceOf(source.namespace, `enum ${source.name}`),
    outputModule: outputModuleOf(source.namespace, source.name),
    members: Object.freeze(
      source.values.map((value) =>
        Object.freeze({
          memberName: csharpMemberName(value.name),
          schemaName: value.name,
          wireValue: value.integer.decimal,
          ...docContext(value.doc),
        }),
      ),
    ),
    attributes: projectLanguageAttributes(source.attributes, `enum ${source.name}`),
  });
}

type EnumMemberLookup = ReadonlyMap<
  string,
  { readonly memberName: string; readonly maxWire: number }
>;

function firstEnumMember(
  enumType: string,
  members: EnumMemberLookup,
  where: string,
): { readonly memberName: string; readonly maxWire: number } {
  const found = members.get(enumType);
  if (!found) {
    throw new CsharpProjectionError(`${where}: unresolved enum ${enumType}`);
  }
  return found;
}

function sampleValueFor(
  type: CsharpTypeContext,
  members: EnumMemberLookup,
  where: string,
): CsharpValueContext {
  switch (type.schemaKind) {
    case 'bool':
      return { ...NO_VALUE_KIND, isBool: true, boolValue: true };
    case 'integer':
      return { ...NO_VALUE_KIND, isInteger: true, decimal: '11', castType: type.declaredType };
    case 'bigint':
      return { ...NO_VALUE_KIND, isBigint: true, decimal: '12', castType: type.declaredType };
    case 'float':
      return { ...NO_VALUE_KIND, isFloat: true, decimal: '1.5', castType: type.declaredType };
    case 'string':
      return { ...NO_VALUE_KIND, isString: true, quoted: JSON.stringify('obs') };
    case 'binary':
      return { ...NO_VALUE_KIND, isBinary: true, quoted: JSON.stringify('b2Jz') };
    case 'enum': {
      const enumType = type.enumType!;
      return {
        ...NO_VALUE_KIND,
        isEnum: true,
        enumType,
        memberName: firstEnumMember(enumType, members, where).memberName,
      };
    }
    case 'record':
      return { ...NO_VALUE_KIND, isRecord: true, recordType: type.recordType };
    case 'list':
    case 'set':
      return {
        ...NO_VALUE_KIND,
        isList: type.schemaKind === 'list',
        isSet: type.schemaKind === 'set',
        values: Object.freeze([sampleValueFor(type.element!, members, where)]),
      };
    case 'map':
      return {
        ...NO_VALUE_KIND,
        isMap: true,
        entries: Object.freeze([
          {
            key: sampleValueFor(type.key!, members, where),
            value: sampleValueFor(type.value!, members, where),
          },
        ]),
      };
  }
}

function mismatchValueFor(kind: CsharpSchemaKind): CsharpValueContext {
  return kind === 'string'
    ? { ...NO_VALUE_KIND, isBool: true, boolValue: true }
    : { ...NO_VALUE_KIND, isString: true, quoted: JSON.stringify('wrong-kind') };
}

export function projectCsharpObservation(
  schema: CanonicalObjectSchema,
): import('./CsharpContext').CsharpObservationContext {
  // Keyed by the short name and by global::Ns.Name, the form field types now carry.
  const members: EnumMemberLookup = new Map(
    schema.enums.flatMap((entry) => {
      const projected = projectCsharpEnum(entry);
      const maxWire = Math.max(
        ...projected.members.map((member) => Number(member.wireValue)),
      );
      const info = { memberName: projected.members[0]!.memberName, maxWire };
      return [
        [projected.enumName, info],
        [`global::${projected.namespaceName}.${projected.enumName}`, info],
      ] as [string, { memberName: string; maxWire: number }][];
    }),
  );

  const recordContexts = schema.records.map((record) => projectCsharpRecord(record));
  const namespaceName =
    recordContexts[0]?.namespaceName ??
    (schema.enums.length > 0 ? projectCsharpEnum(schema.enums[0]!).namespaceName : 'DeukPack');

  const records = recordContexts.map((projected) => {
    const where = `observation record ${projected.recordName}`;
    return Object.freeze({
      recordName: projected.recordName,
      // global::Ns.Record and a method name unique across namespaces: two namespaces may declare one name.
      qualifiedType: `global::${projected.namespaceName}.${projected.recordName}`,
      observeName: `${projected.namespaceName.replace(/\./g, '')}${projected.recordName}`,
      fieldCount: projected.fields.length,
      fields: Object.freeze(
        projected.fields.map((field) => {
          const type: CsharpTypeContext = {
            ...field,
            schemaKind: field.schemaKind,
            declaredType: field.declaredType,
          };
          return Object.freeze({
            ...field,
            isOptional: field.cardinality === 'optional',
            isImplicit: field.cardinality === 'implicit',
            sample: sampleValueFor(type, members, where),
            mismatch: mismatchValueFor(field.schemaKind),
          });
        }),
      ),
    });
  });

  const enums = schema.enums.map((entry) => {
    const projected = projectCsharpEnum(entry);
    const qualifiedEnum = `global::${projected.namespaceName}.${projected.enumName}`;
    const info = firstEnumMember(qualifiedEnum, members, 'observation enums');
    return Object.freeze({
      enumName: projected.enumName,
      qualifiedEnum,
      observeName: `${projected.namespaceName.replace(/\./g, '')}${projected.enumName}`,
      firstMemberName: projected.members[0]!.memberName,
      firstSchemaName: projected.members[0]!.schemaName,
      firstWireValue: projected.members[0]!.wireValue,
      unknownWireValue: String(info.maxWire + 1),
      unknownSchemaName: '__dp_unknown__',
    });
  });

  return Object.freeze({
    namespaceName,
    records: Object.freeze(records),
    enums: Object.freeze(enums),
  });
}

export const CSHARP_LANGUAGE_KEY = LANGUAGE_KEY;
