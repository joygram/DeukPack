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
  avoidReserved,
  fqnShortName,
  PYTHON_RESERVED,
  toPascalCase,
  toScreamingSnakeCase,
  toSnakeCase,
} from '../../lang/NamingConvention';
import { scopedModuleName, scopedTypeName } from '../../lang/TypeNameScope';

// Names the generated code imports or calls (typing, pydantic, enum): a schema type of the same name is qualified.
const PY_BUILTINS: ReadonlySet<string> = new Set(['Optional', 'List', 'Dict', 'Set', 'Any', 'Field', 'BaseModel', 'Enum', 'IntEnum', 'Exception']);
const pyType = (name: string): string => scopedTypeName(name, PY_BUILTINS);
// A dot in a Python import is a package: the namespace joins with a double underscore (mo_item_meta__data).
const pyModule = (name: string): string => scopedModuleName(name, '__', PY_BUILTINS);
// An enum member keeps its leading underscores: thrift enums declare both _NONE and NONE.
const pyMember = (schemaName: string): string => {
  const leading = /^_*/.exec(schemaName)![0];
  return leading + toScreamingSnakeCase(schemaName.slice(leading.length));
};
import type {
  PythonEnumContext,
  PythonFieldContext,
  PythonGuardContext,
  PythonImport,
  PythonRecordContext,
  PythonSchemaKind,
  PythonTypeContext,
  PythonValueContext,
} from './PythonContext';

const LANGUAGE_KEY = 'python';
const LANGUAGE_ALIASES: readonly string[] = ['python', 'py'];

export class PythonProjectionError extends Error {
  constructor(message: string) {
    super(`[python] ${message}`);
    this.name = 'PythonProjectionError';
  }
}

const SCALAR_TYPES: Readonly<Record<string, { kind: PythonSchemaKind; annotation: string }>> = {
  bool: { kind: 'bool', annotation: 'bool' },
  byte: { kind: 'integer', annotation: 'int' },
  sbyte: { kind: 'integer', annotation: 'int' },
  int16: { kind: 'integer', annotation: 'int' },
  uint16: { kind: 'integer', annotation: 'int' },
  int32: { kind: 'integer', annotation: 'int' },
  uint32: { kind: 'integer', annotation: 'int' },
  int64: { kind: 'bigint', annotation: 'int' },
  uint64: { kind: 'bigint', annotation: 'int' },
  float: { kind: 'float', annotation: 'float' },
  double: { kind: 'float', annotation: 'float' },
  string: { kind: 'string', annotation: 'str' },
  binary: { kind: 'binary', annotation: 'bytes' },
};

// Width-bounded integer aliases the pydantic record template declares.
const MODEL_SCALARS: Readonly<Record<string, string>> = {
  byte: 'DpU8',
  sbyte: 'DpI8',
  int16: 'DpI16',
  uint16: 'DpU16',
  int32: 'DpI32',
  uint32: 'DpU32',
  int64: 'DpI64',
  uint64: 'DpU64',
};

const LOGICAL_TYPES: Readonly<Record<string, { kind: PythonSchemaKind; annotation: string }>> = {
  datetime: { kind: 'string', annotation: 'str' },
  timestamp: { kind: 'bigint', annotation: 'int' },
  date: { kind: 'string', annotation: 'str' },
  time: { kind: 'string', annotation: 'str' },
  decimal: { kind: 'string', annotation: 'str' },
  numeric: { kind: 'string', annotation: 'str' },
};

function projectType(type: CanonicalType, where: string): PythonTypeContext {
  switch (type.kind) {
    case 'scalar': {
      const mapped = SCALAR_TYPES[type.scalar];
      if (!mapped) {
        throw new PythonProjectionError(`${where}: unmapped scalar ${type.scalar}`);
      }
      return {
        schemaKind: mapped.kind,
        annotation: mapped.annotation,
        modelType: MODEL_SCALARS[type.scalar] ?? mapped.annotation,
      };
    }
    case 'logical': {
      const mapped = LOGICAL_TYPES[type.logical];
      if (!mapped) {
        throw new PythonProjectionError(`${where}: unmapped logical ${type.logical}`);
      }
      return {
        schemaKind: mapped.kind,
        annotation: mapped.annotation,
        modelType: type.logical === 'timestamp' ? 'DpI64' : mapped.annotation,
      };
    }
    case 'enum': {
      const name = pyType(type.typeName);
      return { schemaKind: 'enum', annotation: 'int', modelType: 'DpI32', enumType: name };
    }
    case 'record': {
      const name = pyType(type.typeName);
      return { schemaKind: 'record', annotation: name, modelType: name, recordType: name };
    }
    case 'list': {
      const element = projectType(type.element, where);
      return {
        schemaKind: 'list',
        annotation: `list[${element.annotation}]`,
        modelType: `list[${element.modelType}]`,
        element,
      };
    }
    case 'set': {
      const element = projectType(type.element, where);
      return {
        schemaKind: 'set',
        annotation: `set[${element.annotation}]`,
        modelType: `set[${element.modelType}]`,
        element,
      };
    }
    case 'map': {
      const key = projectType(type.key, where);
      const value = projectType(type.value, where);
      return {
        schemaKind: 'map',
        annotation: `dict[${key.annotation}, ${value.annotation}]`,
        modelType: `dict[${key.modelType}, ${value.modelType}]`,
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

function projectDefaultValue(value: CanonicalValue, where: string): PythonValueContext {
  switch (value.kind) {
    case 'bool':
      return { ...NO_VALUE_KIND, isBool: true, boolValue: value.value };
    case 'integer':
      return { ...NO_VALUE_KIND, isInteger: true, decimal: value.decimal };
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
        enumType: pyType(value.typeName),
        memberName: pyMember(value.member),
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
        recordType: pyType(value.typeName),
        literal: valueLiteral(value),
      };
  }
}

// A default value as one Python expression (a record value names only the fields it sets).
function valueLiteral(value: CanonicalValue): string {
  switch (value.kind) {
    case 'bool':
      return value.value ? 'True' : 'False';
    case 'integer':
    case 'float':
      return value.decimal;
    case 'string':
      return JSON.stringify(value.value);
    case 'binary':
      return `base64.b64decode(${JSON.stringify(value.base64)})`;
    case 'enum':
      return `${pyType(value.typeName)}.${pyMember(value.member)}`;
    case 'list':
      return `[${value.values.map(valueLiteral).join(', ')}]`;
    case 'set':
      return value.values.length === 0 ? 'set()' : `{${value.values.map(valueLiteral).join(', ')}}`;
    case 'map':
      return `{${value.entries.map((entry) => `${valueLiteral(entry.key)}: ${valueLiteral(entry.value)}`).join(', ')}}`;
    case 'record': {
      const members = value.fields
        .map((field) => `${avoidReserved(toSnakeCase(field.schemaName), PYTHON_RESERVED)}=${valueLiteral(field.value)}`)
        .join(', ');
      return `${pyType(value.typeName)}(${members})`;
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
        throw new PythonProjectionError(
          `${where}: malformed attribute ${value} for prefix ${language}`,
        );
      }
      collected.push(value);
    }
  }

  return Object.freeze(collected);
}

const GUARD_NAMES: Readonly<Record<PythonSchemaKind, string>> = {
  bool: '_expect_bool',
  integer: '_expect_int',
  bigint: '_expect_int',
  float: '_expect_float',
  string: '_expect_str',
  binary: '_expect_bytes',
  enum: '_expect_enum',
  record: '_expect_record',
  list: '_expect_list',
  set: '_expect_set',
  map: '_expect_dict',
};

const FACTORY_KINDS: readonly PythonSchemaKind[] = ['list', 'set', 'map'];

// The field's type descriptor as one expression over the shared dp_t builders (dp_shared).
function descriptorOf(type: PythonTypeContext): string {
  switch (type.schemaKind) {
    case 'record':
      return `dp_t.record("${type.recordType}")`;
    case 'enum':
      return `dp_t.enum("${type.enumType}")`;
    case 'list':
      return `dp_t.list(${descriptorOf(type.element!)})`;
    case 'set':
      return `dp_t.set(${descriptorOf(type.element!)})`;
    case 'map':
      return `dp_t.map(${descriptorOf(type.key!)}, ${descriptorOf(type.value!)})`;
    default:
      return `dp_t.of("${type.schemaKind}")`;
  }
}

function projectField(field: CanonicalField, recordName: string): PythonFieldContext {
  const where = `record ${recordName} field ${field.schemaName}`;
  const type = projectType(field.type, where);
  const hasDefault = field.default.kind === 'value';
  const defaultValue = hasDefault
    ? projectDefaultValue(
        (field.default as Extract<CanonicalField['default'], { kind: 'value' }>).value,
        where,
      )
    : undefined;

  return Object.freeze({
    id: field.id,
    schemaName: field.schemaName,
    memberName: avoidReserved(toSnakeCase(field.schemaName), PYTHON_RESERVED),
    descriptorExpr: descriptorOf(type),
    schemaKind: type.schemaKind,
    annotation: type.annotation,
    modelType: type.modelType,
    cardinality: field.cardinality,
    isOptional: field.cardinality === 'optional',
    hasDefault,
    defaultValue,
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
    usesFactory: FACTORY_KINDS.includes(type.schemaKind),
    guardName: GUARD_NAMES[type.schemaKind],
    recordType: type.recordType,
    enumType: type.enumType,
    element: type.element,
    key: type.key,
    value: type.value,
    attributes: projectLanguageAttributes(field.attributes, where),
  });
}

function collectGuards(fields: readonly PythonFieldContext[]): readonly PythonGuardContext[] {
  const byName = new Map<string, PythonGuardContext>();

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

function collectImports(record: CanonicalRecord): readonly PythonImport[] {
  const referenced = new Set<string>();
  const enums = new Set<string>();
  const modules = new Map<string, string>();

  const walk = (type: CanonicalType): void => {
    switch (type.kind) {
      case 'enum':
        enums.add(pyType(type.typeName));
        referenced.add(pyType(type.typeName));
        modules.set(pyType(type.typeName), pyModule(type.typeName));
        return;
      case 'record':
        referenced.add(pyType(type.typeName));
        modules.set(pyType(type.typeName), pyModule(type.typeName));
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

  // A default value names records and enums too.
  const walkValue = (value: CanonicalValue): void => {
    switch (value.kind) {
      case 'enum':
        enums.add(pyType(value.typeName));
        referenced.add(pyType(value.typeName));
        modules.set(pyType(value.typeName), pyModule(value.typeName));
        return;
      case 'record':
        referenced.add(pyType(value.typeName));
        modules.set(pyType(value.typeName), pyModule(value.typeName));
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

  const selfName = pyType(record.qualifiedName);
  return Object.freeze(
    [...referenced]
      .filter((name) => name !== selfName)
      .sort()
      .map((name) =>
        Object.freeze({
          module: `.${modules.get(name)!}`,
          // the enum itself too: a declared default names one of its members
          // `_FIRST`: a member without a declared default starts at the definition's first member
          names: Object.freeze(enums.has(name) ? [name, `${name}_FIRST`, `${name}_dump_name`] : [name]),
        }),
      ),
  );
}

export function projectPythonRecord(record: CanonicalRecord): PythonRecordContext {
  const fields = Object.freeze(record.fields.map((field) => projectField(field, record.name)));

  return Object.freeze({
    recordName: pyType(record.qualifiedName),
    qualifiedName: record.qualifiedName,
    declarationKind: record.declarationKind,
    outputModule: pyModule(record.qualifiedName),
    sourceModule: record.sourceModule,
    imports: collectImports(record),
    fields,
    guards: collectGuards(fields),
    keyFieldNames: Object.freeze(record.keyFieldNames.map((name) => toSnakeCase(name))),
    attributes: projectLanguageAttributes(record.attributes, `record ${record.name}`),
  });
}

export function projectPythonEnum(source: CanonicalEnum): PythonEnumContext {
  if (source.values.length === 0) {
    throw new PythonProjectionError(`enum ${source.name}: no members declared`);
  }

  return Object.freeze({
    enumName: pyType(source.qualifiedName),
    qualifiedName: source.qualifiedName,
    outputModule: pyModule(source.qualifiedName),
    sourceModule: source.sourceModule,
    members: Object.freeze(
      source.values.map((value) =>
        Object.freeze({
          memberName: pyMember(value.name),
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
    throw new PythonProjectionError(`${where}: unresolved enum ${enumType}`);
  }
  return found;
}

function sampleValueFor(
  type: PythonTypeContext,
  members: EnumMemberLookup,
  where: string,
): PythonValueContext {
  switch (type.schemaKind) {
    case 'bool':
      return { ...NO_VALUE_KIND, isBool: true, boolValue: true };
    case 'integer':
    case 'bigint':
      return { ...NO_VALUE_KIND, isInteger: true, decimal: type.schemaKind === 'bigint' ? '12' : '11' };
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

function mismatchValueFor(kind: PythonSchemaKind): PythonValueContext {
  return kind === 'string'
    ? { ...NO_VALUE_KIND, isBool: true, boolValue: true }
    : { ...NO_VALUE_KIND, isString: true, quoted: JSON.stringify('wrong-kind') };
}

export function projectPythonObservation(
  schema: CanonicalObjectSchema,
): import('./PythonContext').PythonObservationContext {
  const members: EnumMemberLookup = new Map(
    schema.enums.map((entry) => {
      const projected = projectPythonEnum(entry);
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
    const projected = projectPythonRecord(record);
    const where = `observation record ${projected.recordName}`;
    return Object.freeze({
      recordName: projected.recordName,
      fieldCount: projected.fields.length,
      fields: Object.freeze(
        projected.fields.map((field) => {
          const type: PythonTypeContext = {
            schemaKind: field.schemaKind,
            annotation: field.annotation,
            modelType: field.modelType,
            recordType: field.recordType,
            enumType: field.enumType,
            element: field.element,
            key: field.key,
            value: field.value,
          };
          return Object.freeze({
            ...field,
            isImplicit: field.cardinality === 'implicit',
            sample: sampleValueFor(type, members, where),
            mismatch: mismatchValueFor(field.schemaKind),
          });
        }),
      ),
    });
  });

  const enums = schema.enums.map((entry) => {
    const projected = projectPythonEnum(entry);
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

  const imports: PythonImport[] = [
    ...schema.records.map((record) =>
      Object.freeze({
        module: `.${pyModule(record.qualifiedName)}`,
        names: Object.freeze([pyType(record.qualifiedName)]),
      }),
    ),
    ...schema.enums.map((entry) => {
      const name = pyType(entry.qualifiedName);
      return Object.freeze({
        module: `.${pyModule(entry.qualifiedName)}`,
        names: Object.freeze([
          name,
          `${name}_from_wire`,
          `${name}_to_schema_name`,
          `${name}_from_schema_name`,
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

export const PYTHON_LANGUAGE_KEY = LANGUAGE_KEY;
