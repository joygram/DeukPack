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
import { fqnShortName, toCamelCase, toPascalCase, toSnakeCase } from '../../lang/NamingConvention';
import { scopedMemberName, scopedModuleName, scopedTypeName } from '../../lang/TypeNameScope';

// Globals the generated code calls: a schema type of the same name is qualified instead of shadowing them.
const JS_BUILTINS: ReadonlySet<string> = new Set([
  'String', 'Number', 'Boolean', 'Object', 'Array', 'Map', 'Set', 'Error', 'Symbol', 'BigInt', 'Date', 'Promise', 'JSON', 'Math', 'Uint8Array', 'Buffer',
]);
const jsType = (name: string): string => scopedTypeName(name, JS_BUILTINS);
const jsModule = (name: string): string => scopedModuleName(name, '.', JS_BUILTINS);
import type {
  JavascriptEnumContext,
  JavascriptFieldContext,
  JavascriptGuardContext,
  JavascriptImport,
  JavascriptRecordContext,
  JavascriptSchemaKind,
  JavascriptTypeContext,
  JavascriptValueContext,
} from './JavascriptContext';

const LANGUAGE_KEY = 'javascript';
const LANGUAGE_ALIASES: readonly string[] = ['javascript', 'js'];

export class JavascriptProjectionError extends Error {
  constructor(message: string) {
    super(`[javascript] ${message}`);
    this.name = 'JavascriptProjectionError';
  }
}

const SCALAR_TYPES: Readonly<Record<string, { kind: JavascriptSchemaKind; jsdoc: string }>> = {
  bool: { kind: 'bool', jsdoc: 'boolean' },
  byte: { kind: 'integer', jsdoc: 'number' },
  sbyte: { kind: 'integer', jsdoc: 'number' },
  int16: { kind: 'integer', jsdoc: 'number' },
  uint16: { kind: 'integer', jsdoc: 'number' },
  int32: { kind: 'integer', jsdoc: 'number' },
  uint32: { kind: 'integer', jsdoc: 'number' },
  int64: { kind: 'bigint', jsdoc: 'bigint' },
  uint64: { kind: 'bigint', jsdoc: 'bigint' },
  float: { kind: 'float', jsdoc: 'number' },
  double: { kind: 'float', jsdoc: 'number' },
  string: { kind: 'string', jsdoc: 'string' },
  binary: { kind: 'binary', jsdoc: 'Uint8Array' },
};

const LOGICAL_TYPES: Readonly<Record<string, { kind: JavascriptSchemaKind; jsdoc: string }>> = {
  datetime: { kind: 'string', jsdoc: 'string' },
  timestamp: { kind: 'bigint', jsdoc: 'bigint' },
  date: { kind: 'string', jsdoc: 'string' },
  time: { kind: 'string', jsdoc: 'string' },
  decimal: { kind: 'string', jsdoc: 'string' },
  numeric: { kind: 'string', jsdoc: 'string' },
};

function projectType(type: CanonicalType, where: string): JavascriptTypeContext {
  switch (type.kind) {
    case 'scalar': {
      const mapped = SCALAR_TYPES[type.scalar];
      if (!mapped) {
        throw new JavascriptProjectionError(`${where}: unmapped scalar ${type.scalar}`);
      }
      return { schemaKind: mapped.kind, jsdocType: mapped.jsdoc };
    }
    case 'logical': {
      const mapped = LOGICAL_TYPES[type.logical];
      if (!mapped) {
        throw new JavascriptProjectionError(`${where}: unmapped logical ${type.logical}`);
      }
      return { schemaKind: mapped.kind, jsdocType: mapped.jsdoc };
    }
    case 'enum': {
      const name = jsType(type.typeName);
      return { schemaKind: 'enum', jsdocType: 'number', enumType: name };
    }
    case 'record': {
      const name = jsType(type.typeName);
      return { schemaKind: 'record', jsdocType: name, recordType: name };
    }
    case 'list': {
      const element = projectType(type.element, where);
      return { schemaKind: 'list', jsdocType: `Array<${element.jsdocType}>`, element };
    }
    case 'set': {
      const element = projectType(type.element, where);
      return { schemaKind: 'set', jsdocType: `Set<${element.jsdocType}>`, element };
    }
    case 'map': {
      const key = projectType(type.key, where);
      const value = projectType(type.value, where);
      return {
        schemaKind: 'map',
        jsdocType: `Map<${key.jsdocType}, ${value.jsdocType}>`,
        key,
        value,
      };
    }
  }
}

const NO_VALUE_KIND = {
  isBool: false,
  isInteger: false,
  isBigint: false,
  isFloat: false,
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
  kind: JavascriptSchemaKind,
): JavascriptValueContext {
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
        enumType: jsType(value.typeName),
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
        recordType: jsType(value.typeName),
        literal: valueLiteral(value, { kind: 'record', typeName: value.typeName }, where),
      };
  }
}

// A default value as one JavaScript expression (a record value names only the fields it sets).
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
      return `${jsType(value.typeName)}.${scopedMemberName(value.member)}`;
    case 'list':
    case 'set': {
      const element = type.kind === 'list' || type.kind === 'set' ? type.element : type;
      const items = value.values.map((entry) => valueLiteral(entry, element, where)).join(', ');
      return value.kind === 'list' ? `[${items}]` : `new Set([${items}])`;
    }
    case 'map': {
      if (type.kind !== 'map') throw new JavascriptProjectionError(`${where}: map value for a ${type.kind} field`);
      const entries = value.entries
        .map((entry) => `[${valueLiteral(entry.key, type.key, where)}, ${valueLiteral(entry.value, type.value, where)}]`)
        .join(', ');
      return `new Map([${entries}])`;
    }
    case 'record': {
      const members = value.fields
        .map((field) => `${toCamelCase(field.schemaName)}: ${valueLiteral(field.value, field.type, `${where}.${field.schemaName}`)}`)
        .join(', ');
      return `Object.assign(new ${jsType(value.typeName)}(), { ${members} })`;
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
        throw new JavascriptProjectionError(
          `${where}: malformed attribute ${value} for prefix ${language}`,
        );
      }
      collected.push(value);
    }
  }

  return Object.freeze(collected);
}

const GUARD_NAMES: Readonly<Record<JavascriptSchemaKind, string>> = {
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

// The field's type descriptor as one expression over the shared dpT builders (dp_shared).
function descriptorOf(type: JavascriptTypeContext): string {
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

function projectField(field: CanonicalField, recordName: string): JavascriptFieldContext {
  const where = `record ${recordName} field ${field.schemaName}`;
  const type = projectType(field.type, where);

  return Object.freeze({
    id: field.id,
    schemaName: field.schemaName,
    memberName: toCamelCase(field.schemaName),
    schemaKind: type.schemaKind,
    jsdocType: type.jsdocType,
    cardinality: field.cardinality,
    isOptional: field.cardinality === 'optional',
    hasDefault: field.default.kind === 'value',
    defaultValue:
      field.default.kind === 'value'
        ? projectDefaultValue(field.default.value, where, type.schemaKind)
        : undefined,
    isBool: type.schemaKind === 'bool',
    isInteger: type.schemaKind === 'integer',
    isBigint: type.schemaKind === 'bigint',
    isFloat: type.schemaKind === 'float',
    isString: type.schemaKind === 'string',
    isBinary: type.schemaKind === 'binary',
    isEnum: type.schemaKind === 'enum',
    isRecord: type.schemaKind === 'record',
    isList: type.schemaKind === 'list',
    isSet: type.schemaKind === 'set',
    isMap: type.schemaKind === 'map',
    guardName: GUARD_NAMES[type.schemaKind],
    descriptorExpr: descriptorOf(type),
    recordType: type.recordType,
    enumType: type.enumType,
    element: type.element,
    key: type.key,
    value: type.value,
    attributes: projectLanguageAttributes(field.attributes, where),
  });
}

function collectGuards(
  fields: readonly JavascriptFieldContext[],
): readonly JavascriptGuardContext[] {
  const byName = new Map<string, JavascriptGuardContext>();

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
    [...byName.values()].sort((left, right) => (left.guardName < right.guardName ? -1 : 1)),
  );
}

function collectImports(record: CanonicalRecord): readonly JavascriptImport[] {
  const referenced = new Set<string>();
  const modules = new Map<string, string>();
  const enums = new Set<string>();

  const walk = (type: CanonicalType): void => {
    switch (type.kind) {
      case 'enum':
        enums.add(jsType(type.typeName));
        referenced.add(jsType(type.typeName));
        modules.set(jsType(type.typeName), jsModule(type.typeName));
        return;
      case 'record':
        referenced.add(jsType(type.typeName));
        modules.set(jsType(type.typeName), jsModule(type.typeName));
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
        enums.add(jsType(value.typeName));
        referenced.add(jsType(value.typeName));
        modules.set(jsType(value.typeName), jsModule(value.typeName));
        return;
      case 'record':
        referenced.add(jsType(value.typeName));
        modules.set(jsType(value.typeName), jsModule(value.typeName));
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

  const selfName = jsType(record.qualifiedName);
  return Object.freeze(
    [...referenced]
      .filter((name) => name !== selfName)
      .sort()
      .map((name) =>
        Object.freeze({
          module: `./${modules.get(name)!}.js`,
          // the enum itself too: a declared default names one of its members (category = ItemCategoryE.None)
          // `First`: a member without a declared default starts at the definition's first member
          names: Object.freeze(enums.has(name) ? [name, `${name}First`, `${name}DumpName`] : [name]),
        }),
      ),
  );
}

export function projectJavascriptRecord(record: CanonicalRecord): JavascriptRecordContext {
  const fields = Object.freeze(record.fields.map((field) => projectField(field, record.name)));

  return Object.freeze({
    recordName: jsType(record.qualifiedName),
    qualifiedName: record.qualifiedName,
    declarationKind: record.declarationKind,
    outputModule: jsModule(record.qualifiedName),
    sourceModule: record.sourceModule,
    imports: collectImports(record),
    fields,
    guards: collectGuards(fields),
    keyFieldNames: Object.freeze(record.keyFieldNames.map((name) => toCamelCase(name))),
    attributes: projectLanguageAttributes(record.attributes, `record ${record.name}`),
  });
}

export function projectJavascriptEnum(source: CanonicalEnum): JavascriptEnumContext {
  if (source.values.length === 0) {
    throw new JavascriptProjectionError(`enum ${source.name}: no members declared`);
  }

  return Object.freeze({
    enumName: jsType(source.qualifiedName),
    qualifiedName: source.qualifiedName,
    outputModule: jsModule(source.qualifiedName),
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
    throw new JavascriptProjectionError(`${where}: unresolved enum ${enumType}`);
  }
  return found;
}

function sampleValueFor(
  type: JavascriptTypeContext,
  members: EnumMemberLookup,
  where: string,
): JavascriptValueContext {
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

function mismatchValueFor(kind: JavascriptSchemaKind): JavascriptValueContext {
  return kind === 'string'
    ? { ...NO_VALUE_KIND, isBool: true, boolValue: true }
    : { ...NO_VALUE_KIND, isString: true, quoted: JSON.stringify('wrong-kind') };
}

export function projectJavascriptObservation(
  schema: CanonicalObjectSchema,
): import('./JavascriptContext').JavascriptObservationContext {
  const members: EnumMemberLookup = new Map(
    schema.enums.map((entry) => {
      const projected = projectJavascriptEnum(entry);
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
    const projected = projectJavascriptRecord(record);
    const where = `observation record ${projected.recordName}`;
    return Object.freeze({
      recordName: projected.recordName,
      fieldCount: projected.fields.length,
      fields: Object.freeze(
        projected.fields.map((field) => {
          const type: JavascriptTypeContext = {
            schemaKind: field.schemaKind,
            jsdocType: field.jsdocType,
            recordType: field.recordType,
            enumType: field.enumType,
            element: field.element,
            key: field.key,
            value: field.value,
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
    const projected = projectJavascriptEnum(entry);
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

  const imports: JavascriptImport[] = [
    ...schema.records.map((record) =>
      Object.freeze({
        module: `./${toSnakeCase(record.name)}.js`,
        names: Object.freeze([toPascalCase(record.name)]),
      }),
    ),
    ...schema.enums.map((entry) => {
      const name = jsType(entry.qualifiedName);
      return Object.freeze({
        module: `./${jsModule(entry.qualifiedName)}.js`,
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

export const JAVASCRIPT_LANGUAGE_KEY = LANGUAGE_KEY;
