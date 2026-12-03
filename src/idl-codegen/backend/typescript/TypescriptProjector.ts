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
import {
  fqnShortName,
  toCamelCase,
  toPascalCase,
  toSnakeCase,
} from '../../lang/NamingConvention';
import { scopedMemberName, scopedModuleName, scopedTypeName } from '../../lang/TypeNameScope';

// Globals the generated code calls: a schema type of the same name is qualified instead of shadowing them.
const TS_BUILTINS: ReadonlySet<string> = new Set([
  'String', 'Number', 'Boolean', 'Object', 'Array', 'Map', 'Set', 'Error', 'Symbol', 'BigInt', 'Date', 'Promise', 'JSON', 'Math', 'Uint8Array', 'Buffer',
]);
const tsType = (name: string): string => scopedTypeName(name, TS_BUILTINS);
const tsModule = (name: string): string => scopedModuleName(name, '.', TS_BUILTINS);
import type {
  TypescriptEnumContext,
  TypescriptFieldContext,
  TypescriptGuardContext,
  TypescriptImport,
  TypescriptRecordContext,
  TypescriptSchemaKind,
  TypescriptTypeContext,
  TypescriptValueContext,
} from './TypescriptContext';

const LANGUAGE_KEY = 'typescript';
const LANGUAGE_ALIASES: readonly string[] = ['typescript', 'ts'];

export class TypescriptProjectionError extends Error {
  constructor(message: string) {
    super(`[typescript] ${message}`);
    this.name = 'TypescriptProjectionError';
  }
}

const SCALAR_TYPES: Readonly<Record<string, { kind: TypescriptSchemaKind; declared: string }>> = {
  bool: { kind: 'bool', declared: 'boolean' },
  byte: { kind: 'integer', declared: 'number' },
  sbyte: { kind: 'integer', declared: 'number' },
  int16: { kind: 'integer', declared: 'number' },
  uint16: { kind: 'integer', declared: 'number' },
  int32: { kind: 'integer', declared: 'number' },
  uint32: { kind: 'integer', declared: 'number' },
  int64: { kind: 'bigint', declared: 'bigint' },
  uint64: { kind: 'bigint', declared: 'bigint' },
  float: { kind: 'float', declared: 'number' },
  double: { kind: 'float', declared: 'number' },
  string: { kind: 'string', declared: 'string' },
  binary: { kind: 'binary', declared: 'Uint8Array' },
};

const LOGICAL_TYPES: Readonly<Record<string, { kind: TypescriptSchemaKind; declared: string }>> = {
  datetime: { kind: 'string', declared: 'string' },
  timestamp: { kind: 'bigint', declared: 'bigint' },
  date: { kind: 'string', declared: 'string' },
  time: { kind: 'string', declared: 'string' },
  decimal: { kind: 'string', declared: 'string' },
  numeric: { kind: 'string', declared: 'string' },
};

function projectType(type: CanonicalType, where: string): TypescriptTypeContext {
  switch (type.kind) {
    case 'scalar': {
      const mapped = SCALAR_TYPES[type.scalar];
      if (!mapped) {
        throw new TypescriptProjectionError(`${where}: unmapped scalar ${type.scalar}`);
      }
      return { schemaKind: mapped.kind, declaredType: mapped.declared };
    }
    case 'logical': {
      const mapped = LOGICAL_TYPES[type.logical];
      if (!mapped) {
        throw new TypescriptProjectionError(`${where}: unmapped logical ${type.logical}`);
      }
      return { schemaKind: mapped.kind, declaredType: mapped.declared };
    }
    case 'enum': {
      const name = tsType(type.typeName);
      return { schemaKind: 'enum', declaredType: name, enumType: name };
    }
    case 'record': {
      const name = tsType(type.typeName);
      return { schemaKind: 'record', declaredType: name, recordType: name };
    }
    case 'list': {
      const element = projectType(type.element, where);
      return {
        schemaKind: 'list',
        declaredType: `${element.declaredType}[]`,
        element,
      };
    }
    case 'set': {
      const element = projectType(type.element, where);
      return {
        schemaKind: 'set',
        declaredType: `Set<${element.declaredType}>`,
        element,
      };
    }
    case 'map': {
      const key = projectType(type.key, where);
      const value = projectType(type.value, where);
      return {
        schemaKind: 'map',
        declaredType: `Map<${key.declaredType}, ${value.declaredType}>`,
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
  isBigint: false,
  isString: false,
  isBinary: false,
  isEnum: false,
  isList: false,
  isSet: false,
  isMap: false,
} as const;

function projectDefaultValue(
  value: CanonicalValue,
  where: string,
  kind: TypescriptSchemaKind,
): TypescriptValueContext {
  switch (value.kind) {
    case 'bool':
      return { ...NO_VALUE_KIND, isBool: true, boolValue: value.value };
    case 'integer':
      return kind === 'bigint'
        ? { ...NO_VALUE_KIND, isBigint: true, decimal: value.decimal }
        : { ...NO_VALUE_KIND, isInteger: true, decimal: value.decimal };
    case 'float':
      return { ...NO_VALUE_KIND, isFloat: true, decimal: value.decimal };
    case 'string':
      return { ...NO_VALUE_KIND, isString: true, quoted: JSON.stringify(value.value) };
    case 'binary':
      return { ...NO_VALUE_KIND, isBinary: true, quoted: JSON.stringify(value.base64) };
    case 'enum':
      return {
        ...NO_VALUE_KIND,
        isEnum: true,
        enumType: tsType(value.typeName),
        memberName: scopedMemberName(value.member),
      };
    case 'list':
    case 'set':
      return {
        ...NO_VALUE_KIND,
        isList: value.kind === 'list',
        isSet: value.kind === 'set',
        values: Object.freeze(
          value.values.map((entry) => projectDefaultValue(entry, where, kind)),
        ),
      };
    case 'map':
      return {
        ...NO_VALUE_KIND,
        isMap: true,
        entries: Object.freeze(
          value.entries.map((entry) => ({
            key: projectDefaultValue(entry.key, where, kind),
            value: projectDefaultValue(entry.value, where, kind),
          })),
        ),
      };
    case 'record':
      return {
        ...NO_VALUE_KIND,
        isRecord: true,
        recordType: tsType(value.typeName),
        literal: valueLiteral(value, { kind: 'record', typeName: value.typeName }, where),
      };
  }
}

// A default value as one TypeScript expression (a record value names only the fields it sets).
function valueLiteral(value: CanonicalValue, type: CanonicalType, where: string): string {
  switch (value.kind) {
    case 'bool':
      return value.value ? 'true' : 'false';
    case 'integer':
      return projectType(type, where).schemaKind === 'bigint' ? `${value.decimal}n` : value.decimal;
    case 'float':
      return value.decimal;
    case 'string':
      return JSON.stringify(value.value);
    case 'binary':
      return `Uint8Array.from(atob(${JSON.stringify(value.base64)}), (c) => c.charCodeAt(0))`;
    case 'enum':
      return `${tsType(value.typeName)}.${scopedMemberName(value.member)}`;
    case 'list':
    case 'set': {
      const element = type.kind === 'list' || type.kind === 'set' ? type.element : type;
      const items = value.values.map((entry) => valueLiteral(entry, element, where)).join(', ');
      return value.kind === 'list' ? `[${items}]` : `new Set([${items}])`;
    }
    case 'map': {
      if (type.kind !== 'map') throw new TypescriptProjectionError(`${where}: map value for a ${type.kind} field`);
      const entries = value.entries
        .map((entry) => `[${valueLiteral(entry.key, type.key, where)}, ${valueLiteral(entry.value, type.value, where)}]`)
        .join(', ');
      return `new Map([${entries}])`;
    }
    case 'record': {
      const members = value.fields
        .map((field) => `${toCamelCase(field.schemaName)}: ${valueLiteral(field.value, field.type, `${where}.${field.schemaName}`)}`)
        .join(', ');
      return `Object.assign(new ${tsType(value.typeName)}(), { ${members} })`;
    }
  }
}

function projectLanguageAttributes(
  attributes: CanonicalAttributes,
  where: string,
): readonly string[] {
  const collected: string[] = [];

  for (const [language, values] of Object.entries(attributes.byLanguage)) {
    const normalized = language.toLowerCase();
    if (!LANGUAGE_ALIASES.includes(normalized)) {
      continue;
    }
    for (const value of values) {
      if (!value.startsWith('[') || !value.endsWith(']')) {
        throw new TypescriptProjectionError(
          `${where}: malformed attribute ${value} for prefix ${language}`,
        );
      }
      collected.push(value);
    }
  }

  return Object.freeze(collected);
}

const GUARD_NAMES: Readonly<Record<TypescriptSchemaKind, string>> = {
  bool: 'expectBool',
  integer: 'expectInteger',
  bigint: 'expectBigint',
  float: 'expectFloat',
  string: 'expectString',
  binary: 'expectBinary',
  enum: 'expectEnum',
  record: 'expectRecord',
  list: 'expectList',
  set: 'expectSet',
  map: 'expectMap',
};

function projectField(
  field: CanonicalField,
  recordName: string,
): TypescriptFieldContext {
  const where = `record ${recordName} field ${field.schemaName}`;
  const type = projectType(field.type, where);

  return Object.freeze({
    id: field.id,
    schemaName: field.schemaName,
    memberName: toCamelCase(field.schemaName),
    schemaKind: type.schemaKind,
    declaredType: type.declaredType,
    cardinality: field.cardinality,
    hasDefault: field.default.kind === 'value',
    defaultValue:
      field.default.kind === 'value'
        ? projectDefaultValue(field.default.value, where, type.schemaKind)
        : undefined,
    isList: type.schemaKind === 'list',
    isSet: type.schemaKind === 'set',
    isMap: type.schemaKind === 'map',
    isCollection:
      type.schemaKind === 'list' || type.schemaKind === 'set' || type.schemaKind === 'map',
    element: type.element,
    key: type.key,
    value: type.value,
    recordType: type.recordType,
    enumType: type.enumType,
    attributes: projectLanguageAttributes(field.attributes, where),
    guardName: GUARD_NAMES[type.schemaKind],
    descriptorExpr: descriptorOf(type),
  });
}

// The field's type descriptor as one expression over the shared dpT builders (dp_shared).
function descriptorOf(type: TypescriptTypeContext): string {
  switch (type.schemaKind) {
    case 'record':
      return `dpT.record('${type.recordType}')`;
    case 'enum':
      return `dpT.enum('${type.enumType}')`;
    case 'list':
      return `dpT.list(${descriptorOf(type.element!)})`;
    case 'set':
      return `dpT.set(${descriptorOf(type.element!)})`;
    case 'map':
      return `dpT.map(${descriptorOf(type.key!)}, ${descriptorOf(type.value!)})`;
    default:
      return `dpT.of('${type.schemaKind}')`;
  }
}

function collectGuards(
  fields: readonly TypescriptFieldContext[],
): readonly TypescriptGuardContext[] {
  const byName = new Map<string, TypescriptGuardContext>();

  for (const field of fields) {
    if (byName.has(field.guardName)) {
      continue;
    }
    const kind = field.schemaKind;
    byName.set(
      field.guardName,
      Object.freeze({
        guardName: field.guardName,
        schemaKind: kind,
        expectedLabel: kind,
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
      }),
    );
  }

  return Object.freeze(
    [...byName.values()].sort((left, right) =>
      left.guardName < right.guardName ? -1 : 1,
    ),
  );
}

function collectImports(record: CanonicalRecord): readonly TypescriptImport[] {
  const referenced = new Set<string>();
  const enums = new Set<string>();
  const modules = new Map<string, string>();

  const walk = (type: CanonicalType): void => {
    switch (type.kind) {
      case 'enum':
        enums.add(tsType(type.typeName));
        referenced.add(tsType(type.typeName));
        modules.set(tsType(type.typeName), tsModule(type.typeName));
        return;
      case 'record':
        referenced.add(tsType(type.typeName));
        modules.set(tsType(type.typeName), tsModule(type.typeName));
        return;
      case 'list':
      case 'set':
        walk(type.element);
        return;
      case 'map':
        walk(type.key);
        walk(type.value);
        return;
      default:
        return;
    }
  };

  // A default value names records and enums too (Object.assign(new X(), { kind: Y.Z })).
  const walkValue = (value: CanonicalValue): void => {
    switch (value.kind) {
      case 'enum':
        enums.add(tsType(value.typeName));
        referenced.add(tsType(value.typeName));
        modules.set(tsType(value.typeName), tsModule(value.typeName));
        return;
      case 'record':
        referenced.add(tsType(value.typeName));
        modules.set(tsType(value.typeName), tsModule(value.typeName));
        value.fields.forEach((field) => walkValue(field.value));
        return;
      case 'list':
      case 'set':
        value.values.forEach(walkValue);
        return;
      case 'map':
        value.entries.forEach((entry) => { walkValue(entry.key); walkValue(entry.value); });
        return;
      default:
        return;
    }
  };

  for (const field of record.fields) {
    walk(field.type);
    if (field.default.kind === 'value') walkValue(field.default.value);
  }

  const selfName = tsType(record.qualifiedName);
  return Object.freeze(
    [...referenced]
      .filter((name) => name !== selfName)
      .sort()
      .map((name) =>
        Object.freeze({
          module: `./${modules.get(name)!}`,
          typeOnly: false,
          names: Object.freeze(enums.has(name) ? [name, `${name}DumpName`] : [name]),
        }),
      ),
  );
}

export function projectTypescriptRecord(
  record: CanonicalRecord,
): TypescriptRecordContext {
  const fields = Object.freeze(
    record.fields.map((field) => projectField(field, record.name)),
  );

  return Object.freeze({
    recordName: tsType(record.qualifiedName),
    qualifiedName: record.qualifiedName,
    declarationKind: record.declarationKind,
    outputModule: tsModule(record.qualifiedName),
    sourceModule: record.sourceModule,
    imports: collectImports(record),
    fields,
    guards: collectGuards(fields),
    keyFieldNames: Object.freeze(
      record.keyFieldNames.map((name) => toCamelCase(name)),
    ),
    attributes: projectLanguageAttributes(
      record.attributes,
      `record ${record.name}`,
    ),
  });
}

export function projectTypescriptEnum(source: CanonicalEnum): TypescriptEnumContext {
  if (source.values.length === 0) {
    throw new TypescriptProjectionError(`enum ${source.name}: no members declared`);
  }

  return Object.freeze({
    enumName: tsType(source.qualifiedName),
    qualifiedName: source.qualifiedName,
    outputModule: tsModule(source.qualifiedName),
    sourceModule: source.sourceModule,
    members: Object.freeze(
      source.values.map((value) =>
        Object.freeze({
          memberName: scopedMemberName(value.name),
          schemaName: value.name,
          wireValue: value.integer.decimal,
          ...docContext(value.doc),
          jsonText: JSON.stringify(value.text),
        }),
      ),
    ),
    attributes: projectLanguageAttributes(
      source.attributes,
      `enum ${source.name}`,
    ),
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
    throw new TypescriptProjectionError(`${where}: unresolved enum ${enumType}`);
  }
  return found;
}

function sampleValueFor(
  type: TypescriptTypeContext,
  members: EnumMemberLookup,
  where: string,
): TypescriptValueContext {
  switch (type.schemaKind) {
    case 'bool':
      return { ...NO_VALUE_KIND, isBool: true, boolValue: true };
    case 'integer':
      return { ...NO_VALUE_KIND, isInteger: true, decimal: '11' };
    case 'bigint':
      return { ...NO_VALUE_KIND, isBigint: true, decimal: '12' };
    case 'float':
      return { ...NO_VALUE_KIND, isFloat: true, decimal: '1.5' };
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

function mismatchValueFor(kind: TypescriptSchemaKind): TypescriptValueContext {
  return kind === 'string'
    ? { ...NO_VALUE_KIND, isBool: true, boolValue: true }
    : { ...NO_VALUE_KIND, isString: true, quoted: JSON.stringify('wrong-kind') };
}

export function projectTypescriptObservation(
  schema: CanonicalObjectSchema,
): import('./TypescriptContext').TypescriptObservationContext {
  const members: EnumMemberLookup = new Map(
    schema.enums.map((entry) => {
      const projected = projectTypescriptEnum(entry);
      const maxWire = Math.max(
        ...projected.members.map((member) => Number(member.wireValue)),
      );
      return [
        projected.enumName,
        { memberName: projected.members[0]!.memberName, maxWire },
      ];
    }),
  );

  const records = schema.records.map((record) => {
    const projected = projectTypescriptRecord(record);
    const where = `observation record ${projected.recordName}`;
    return Object.freeze({
      recordName: projected.recordName,
      fieldCount: projected.fields.length,
      fields: Object.freeze(
        projected.fields.map((field) => {
          const type: TypescriptTypeContext = {
            schemaKind: field.schemaKind,
            declaredType: field.declaredType,
            ...(field.recordType !== undefined ? { recordType: field.recordType } : {}),
            ...(field.enumType !== undefined ? { enumType: field.enumType } : {}),
            ...(field.element !== undefined ? { element: field.element } : {}),
            ...(field.key !== undefined ? { key: field.key } : {}),
            ...(field.value !== undefined ? { value: field.value } : {}),
          };
          return Object.freeze({
            ...field,
            isBool: field.schemaKind === 'bool',
            isInteger: field.schemaKind === 'integer',
            isBigint: field.schemaKind === 'bigint',
            isFloat: field.schemaKind === 'float',
            isString: field.schemaKind === 'string',
            isBinary: field.schemaKind === 'binary',
            isEnum: field.schemaKind === 'enum',
            isRecord: field.schemaKind === 'record',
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
    const projected = projectTypescriptEnum(entry);
    const info = firstEnumMember(projected.enumName, members, 'observation enums');
    return Object.freeze({
      enumName: projected.enumName,
      firstMemberName: projected.members[0]!.memberName,
      firstSchemaName: projected.members[0]!.schemaName,
      firstWireValue: projected.members[0]!.wireValue,
      unknownWireValue: String(info.maxWire + 1),
      unknownSchemaName: '__dp_unknown__',
    });
  });

  const imports: TypescriptImport[] = [
    ...schema.records.map((record) => {
      const name = tsType(record.qualifiedName);
      return Object.freeze({
        module: `./${tsModule(record.qualifiedName)}`,
        typeOnly: false,
        names: Object.freeze([name]),
      });
    }),
    ...schema.enums.map((entry) => {
      const name = tsType(entry.qualifiedName);
      return Object.freeze({
        module: `./${tsModule(entry.qualifiedName)}`,
        typeOnly: false,
        names: Object.freeze([
          name,
          `${name}FromWire`,
          `${name}ToSchemaName`,
          `${name}FromSchemaName`,
        ]),
      });
    }),
  ];

  return Object.freeze({
    imports: Object.freeze(imports),
    records: Object.freeze(records),
    enums: Object.freeze(enums),
  });
}

export const TYPESCRIPT_LANGUAGE_KEY = LANGUAGE_KEY;
