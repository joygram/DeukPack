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
  CPP_RESERVED,
  fqnShortName,
  toPascalCase,
  toScreamingSnakeCase,
  toSnakeCase,
} from '../../lang/NamingConvention';
import { scopedMemberName, scopedModuleName, scopedModuleOfType, scopedTypeName } from '../../lang/TypeNameScope';

const cppType = (name: string): string => scopedTypeName(name);
const cppModule = (name: string): string => scopedModuleName(name);
// A reference names the type with its namespace (::ns::Name): same-named types of two namespaces stay apart.
const cppRef = (name: string): string => {
  const parts = name.replace(/::/g, '.').split('.').filter((part) => part.length > 0);
  if (parts.length < 2) return cppType(name);
  return `::${parts.slice(0, -1).map((part) => toSnakeCase(part)).join('::')}::${cppType(name)}`;
};
// The header of a referenced type (::ns::Name): its module, found from the scoped name.
const headerOfRef = (ref: string): string => `${scopedModuleOfType(ref.split('::').pop()!)}.hpp`;
// A forward declaration sits in the referenced type's own namespace.
const forwardOf = (ref: string): { readonly namespaceName: string; readonly name: string } => {
  const parts = ref.replace(/^::/, '').split('::');
  return Object.freeze({ namespaceName: parts.slice(0, -1).join('::'), name: parts[parts.length - 1]! });
};
import type {
  CppAllocatorMode,
  CppEnumContext,
  CppKindFlags,
  CppValueContext,
  CppFieldContext,
  CppInclude,
  CppRecordContext,
  CppSchemaKind,
  CppTypeContext,
} from './CppContext';

function kindFlags(kind: CppSchemaKind): CppKindFlags {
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
    isNumeric: kind === 'integer' || kind === 'bigint' || kind === 'float',
  };
}

const LANGUAGE_KEY = 'cpp';
const LANGUAGE_ALIASES: readonly string[] = ['cpp', 'c++', 'cxx'];

export class CppProjectionError extends Error {
  constructor(message: string) {
    super(`[cpp] ${message}`);
    this.name = 'CppProjectionError';
  }
}

type MappedType = { kind: CppSchemaKind; declared: string; header?: string };

const PMR_DECLARED: Readonly<Record<string, string>> = {
  'std::string': 'std::pmr::string',
  'std::vector<std::uint8_t>': 'std::pmr::vector<std::uint8_t>',
};

function declaredFor(mapped: MappedType, allocator: CppAllocatorMode): string {
  return allocator === 'pmr' ? (PMR_DECLARED[mapped.declared] ?? mapped.declared) : mapped.declared;
}

function containerNamespace(allocator: CppAllocatorMode): string {
  return allocator === 'pmr' ? 'std::pmr' : 'std';
}

const SCALAR_TYPES: Readonly<Record<string, MappedType>> = {
  bool: { kind: 'bool', declared: 'bool' },
  byte: { kind: 'integer', declared: 'std::uint8_t', header: 'cstdint' },
  sbyte: { kind: 'integer', declared: 'std::int8_t', header: 'cstdint' },
  int16: { kind: 'integer', declared: 'std::int16_t', header: 'cstdint' },
  uint16: { kind: 'integer', declared: 'std::uint16_t', header: 'cstdint' },
  int32: { kind: 'integer', declared: 'std::int32_t', header: 'cstdint' },
  uint32: { kind: 'integer', declared: 'std::uint32_t', header: 'cstdint' },
  int64: { kind: 'bigint', declared: 'std::int64_t', header: 'cstdint' },
  uint64: { kind: 'bigint', declared: 'std::uint64_t', header: 'cstdint' },
  float: { kind: 'float', declared: 'float' },
  double: { kind: 'float', declared: 'double' },
  string: { kind: 'string', declared: 'std::string', header: 'string' },
  binary: { kind: 'binary', declared: 'std::vector<std::uint8_t>', header: 'vector' },
};

const LOGICAL_TYPES: Readonly<Record<string, MappedType>> = {
  datetime: { kind: 'string', declared: 'std::string', header: 'string' },
  timestamp: { kind: 'bigint', declared: 'std::int64_t', header: 'cstdint' },
  date: { kind: 'string', declared: 'std::string', header: 'string' },
  time: { kind: 'string', declared: 'std::string', header: 'string' },
  decimal: { kind: 'string', declared: 'std::string', header: 'string' },
  numeric: { kind: 'string', declared: 'std::string', header: 'string' },
};

function projectType(
  type: CanonicalType,
  where: string,
  headers: Set<string>,
  records: Set<string>,
  allocator: CppAllocatorMode,
): CppTypeContext {
  const ns = containerNamespace(allocator);
  switch (type.kind) {
    case 'scalar': {
      const mapped = SCALAR_TYPES[type.scalar];
      if (!mapped) {
        throw new CppProjectionError(`${where}: unmapped scalar ${type.scalar}`);
      }
      if (mapped.header) {
        headers.add(mapped.header);
      }
      return { ...kindFlags(mapped.kind), schemaKind: mapped.kind, declaredType: declaredFor(mapped, allocator) };
    }
    case 'logical': {
      const mapped = LOGICAL_TYPES[type.logical];
      if (!mapped) {
        throw new CppProjectionError(`${where}: unmapped logical ${type.logical}`);
      }
      if (mapped.header) {
        headers.add(mapped.header);
      }
      return { ...kindFlags(mapped.kind), schemaKind: mapped.kind, declaredType: declaredFor(mapped, allocator) };
    }
    case 'enum': {
      const name = cppRef(type.typeName);
      records.add(name);
      return { ...kindFlags('enum'), schemaKind: 'enum', declaredType: name, enumType: name };
    }
    case 'record': {
      const name = cppRef(type.typeName);
      records.add(name);
      return { ...kindFlags('record'), schemaKind: 'record', declaredType: name, recordType: name };
    }
    case 'list': {
      headers.add('vector');
      const element = projectType(type.element, where, headers, records, allocator);
      return {
        ...kindFlags('list'),
        schemaKind: 'list',
        declaredType: `${ns}::vector<${element.declaredType}>`,
        element,
      };
    }
    case 'set': {
      headers.add('set');
      const element = projectType(type.element, where, headers, records, allocator);
      return {
        ...kindFlags('set'),
        schemaKind: 'set',
        declaredType: `${ns}::set<${element.declaredType}>`,
        element,
      };
    }
    case 'map': {
      headers.add('map');
      const key = projectType(type.key, where, headers, records, allocator);
      const value = projectType(type.value, where, headers, records, allocator);
      return {
        ...kindFlags('map'),
        schemaKind: 'map',
        declaredType: `${ns}::map<${key.declaredType}, ${value.declaredType}>`,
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
  isEnum: false,
  isList: false,
  isSet: false,
  isMap: false,
} as const;

function projectDefaultValue(value: CanonicalValue, where: string): CppValueContext {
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
      throw new CppProjectionError(`${where}: binary default is not expressible as a literal`);
    case 'enum':
      return {
        ...NO_VALUE_KIND,
        isEnum: true,
        enumType: cppRef(value.typeName),
        memberName: scopedMemberName(value.member),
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
    case 'record': {
      // A record value is built by an immediately invoked lambda: default-construct, then set the named fields.
      const recordType = cppRef(value.typeName);
      const sets = value.fields
        .map((field) => `dp_value.${avoidReserved(toSnakeCase(field.schemaName), CPP_RESERVED)} = ${valueLiteral(projectDefaultValue(field.value, `${where}.${field.schemaName}`))}; `)
        .join('');
      return {
        ...NO_VALUE_KIND,
        isRecord: true,
        recordType,
        literal: `[] { ${recordType} dp_value; ${sets}return dp_value; }()`,
      };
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
        throw new CppProjectionError(
          `${where}: malformed attribute ${value} for prefix ${language}`,
        );
      }
      collected.push(value);
    }
  }

  return Object.freeze(collected);
}

function guardMacroOf(namespace: readonly string[], name: string): string {
  return `DP_${[...namespace, name].map((part) => toScreamingSnakeCase(part)).join('_')}_HPP`;
}

function namespaceOf(namespace: readonly string[], where: string): string {
  if (namespace.length === 0) {
    throw new CppProjectionError(`${where}: namespace is empty`);
  }
  return namespace.map((part) => toSnakeCase(part)).join('::');
}

// A declared default as the C++ expression that initializes the member.
function valueLiteral(value: CppValueContext): string {
  if (value.isBool) return value.boolValue ? 'true' : 'false';
  if (value.isInteger || value.isFloat) return value.decimal!;
  if (value.isString) return value.quoted!;
  if (value.isEnum) return `${value.enumType}::${value.memberName}`;
  if (value.isRecord) return value.literal!;
  if (value.isList || value.isSet) return `{ ${value.values!.map(valueLiteral).join(', ')} }`;
  if (value.isMap) {
    return `{ ${value.entries!.map((entry) => `{ ${valueLiteral(entry.key)}, ${valueLiteral(entry.value)} }`).join(', ')} }`;
  }
  throw new CppProjectionError('default value has no literal form');
}

function initializerList(entries: readonly string[]): string[] {
  return entries.map((entry, index) => `        ${index === 0 ? ':' : ' '} ${entry}${index + 1 < entries.length ? ',' : ''}`);
}

// What makes a pmr record allocator-aware: the allocator_type alias, a default constructor, the constructor
// that takes the allocator, the allocator-extended copy and move constructors, the assignments and
// get_allocator. Every member that can allocate is constructed with the record's allocator, so a record
// built over a memory resource keeps all of its storage, at every nested level, in that resource.
function allocatorMembersOf(recordName: string, fields: readonly CppFieldContext[]): string {
  const alias = '    using allocator_type = std::pmr::polymorphic_allocator<std::byte>;';
  const aware = fields.filter((field) => field.allocatorBound || field.allocatorOptional);
  if (aware.length === 0) {
    // Nothing in this record allocates. It still takes an allocator, so a container or an enclosing record
    // can construct every record type the same way.
    return [
      alias,
      '',
      `    ${recordName}() = default;`,
      `    explicit ${recordName}(const allocator_type&) noexcept {}`,
      `    ${recordName}(const ${recordName}&) = default;`,
      `    ${recordName}(${recordName}&&) = default;`,
      `    ${recordName}(const ${recordName}& other, const allocator_type&) : ${recordName}(other) {}`,
      `    ${recordName}(${recordName}&& other, const allocator_type&) : ${recordName}(std::move(other)) {}`,
      `    ${recordName}& operator=(const ${recordName}&) = default;`,
      `    ${recordName}& operator=(${recordName}&&) = default;`,
      '',
      '    allocator_type get_allocator() const noexcept { return allocator_type(); }',
    ].join('\n');
  }

  // A member that holds the allocator itself answers get_allocator; a record without one keeps it in a slot.
  const holder = fields.find((field) => field.allocatorBound && !field.isRecord);
  const slot = holder ? [] : ['dp_allocator_{allocator}'];
  const slotCopy = holder ? [] : ['dp_allocator_{allocator}'];

  const construct = [
    ...slot,
    ...fields
      .filter((field) => field.constructorInitialized)
      .map((field) => {
        const name = field.memberName;
        if (field.allocatorOptional) return `${name}(std::in_place, ${valueLiteral(field.defaultValue!)}, allocator)`;
        return field.hasDefault ? `${name}(${valueLiteral(field.defaultValue!)}, allocator)` : `${name}(allocator)`;
      }),
  ];
  const copy = [
    ...slotCopy,
    ...fields.map((field) => {
      const name = field.memberName;
      if (field.allocatorBound) return `${name}(other.${name}, allocator)`;
      if (field.allocatorOptional) return `${name}(DpOptionalOver<${field.valueType}>(other.${name}, allocator))`;
      return `${name}(other.${name})`;
    }),
  ];
  const move = [
    ...slotCopy,
    ...fields.map((field) => {
      const name = field.memberName;
      if (field.allocatorBound) return `${name}(std::move(other.${name}), allocator)`;
      if (field.allocatorOptional) return `${name}(DpOptionalOver<${field.valueType}>(std::move(other.${name}), allocator))`;
      return `${name}(std::move(other.${name}))`;
    }),
  ];
  const assign = (source: (name: string) => string): string[] =>
    fields.map((field) =>
      field.allocatorOptional
        ? `            DpAssignOptional(${field.memberName}, ${source(field.memberName)}, get_allocator());`
        : `            ${field.memberName} = ${source(field.memberName)};`,
    );

  return [
    alias,
    '',
    `    ${recordName}() : ${recordName}(allocator_type()) {}`,
    '',
    `    explicit ${recordName}(const allocator_type& allocator)`,
    ...initializerList(construct),
    '    {}',
    '',
    '    // A plain copy allocates from the default resource, as a copied std::pmr container does.',
    `    ${recordName}(const ${recordName}& other) : ${recordName}(other, allocator_type()) {}`,
    '',
    `    ${recordName}(${recordName}&&) = default;`,
    '',
    `    ${recordName}(const ${recordName}& other, const allocator_type& allocator)`,
    ...initializerList(copy),
    '    {}',
    '',
    `    ${recordName}(${recordName}&& other, const allocator_type& allocator)`,
    ...initializerList(move),
    '    {}',
    '',
    '    // Assignment keeps the allocator the record was constructed with; only the values move over.',
    `    ${recordName}& operator=(const ${recordName}& other) {`,
    '        if (this != &other) {',
    ...assign((name) => `other.${name}`),
    '        }',
    '        return *this;',
    '    }',
    '',
    `    ${recordName}& operator=(${recordName}&& other) {`,
    '        if (this != &other) {',
    ...assign((name) => `std::move(other.${name})`),
    '        }',
    '        return *this;',
    '    }',
    '',
    holder
      ? `    allocator_type get_allocator() const noexcept { return allocator_type(${holder.memberName}.get_allocator()); }`
      : '    allocator_type get_allocator() const noexcept { return dp_allocator_.value; }',
    ...(holder ? [] : ['', '    DpAllocatorSlot dp_allocator_;']),
  ].join('\n');
}

interface HeldType {
  readonly schemaKind: string;
  readonly recordType?: string | undefined;
  readonly element?: HeldType | undefined;
  readonly key?: HeldType | undefined;
  readonly value?: HeldType | undefined;
}

// Records a record holds by value (directly, in an optional or as a map key or value) versus only as a
// list or set element.
function recordsHeld(fields: readonly HeldType[]): { held: Set<string>; sequenced: Set<string> } {
  const held = new Set<string>();
  const sequenced = new Set<string>();
  const walk = (type: HeldType | undefined, inSequence: boolean): void => {
    if (!type) return;
    if (type.schemaKind === 'record' && type.recordType) (inSequence ? sequenced : held).add(type.recordType);
    if (type.schemaKind === 'list' || type.schemaKind === 'set') walk(type.element, true);
    if (type.schemaKind === 'map') {
      walk(type.key, inSequence);
      walk(type.value, inSequence);
    }
  };
  for (const field of fields) walk(field, false);
  return { held, sequenced };
}

export function projectCppRecord(
  record: CanonicalRecord,
  allocator: CppAllocatorMode = 'std',
): CppRecordContext {
  const pmr = allocator === 'pmr';
  const headers = new Set<string>([
    ...(pmr ? ['cstddef', 'memory_resource'] : []),
    'cstdint',
    'stdexcept',
    'string',
    'type_traits',
    'utility',
    'vector',
  ]);
  const referenced = new Set<string>();
  const where = `record ${record.name}`;

  const fields: CppFieldContext[] = record.fields.map((field: CanonicalField) => {
    const fieldWhere = `${where} field ${field.schemaName}`;
    const type = projectType(field.type, fieldWhere, headers, referenced, allocator);
    const hasDefault = field.default.kind === 'value';
    const defaultValue = hasDefault
      ? projectDefaultValue(
          (field.default as Extract<CanonicalField['default'], { kind: 'value' }>).value,
          fieldWhere,
        )
      : undefined;

    // A collection carries no presence: empty is its absent state, so it is never wrapped in std::optional.
    const isOptional =
      field.cardinality === 'optional' && !['list', 'set', 'map'].includes(field.type.kind);
    if (isOptional) {
      headers.add('optional');
    }
    const allocatorAware =
      pmr && ['string', 'binary', 'list', 'set', 'map', 'record'].includes(type.schemaKind);
    const allocatorBound = allocatorAware && !isOptional;
    const allocatorOptional = allocatorAware && isOptional;

    return Object.freeze({
      ...kindFlags(type.schemaKind),
      id: field.id,
      schemaName: field.schemaName,
      memberName: avoidReserved(toSnakeCase(field.schemaName), CPP_RESERVED),
      schemaKind: type.schemaKind,
      declaredType: isOptional ? `std::optional<${type.declaredType}>` : type.declaredType,
      valueType: type.declaredType,
      cardinality: field.cardinality,
      isOptional,
      hasDefault,
      defaultValue,
      recordType: type.recordType,
      enumType: type.enumType,
      element: type.element,
      key: type.key,
      value: type.value,
      attributes: projectLanguageAttributes(field.attributes, fieldWhere),
      allocatorBound,
      allocatorOptional,
      constructorInitialized: allocatorBound || (allocatorOptional && hasDefault),
    });
  });

  const selfName = cppType(record.qualifiedName);
  const selfRef = cppRef(record.qualifiedName);
  // A record reached only as a list or set element may be incomplete here (std::vector allows it), so it is
  // forward-declared and its header included after this class: records that refer to each other in a cycle
  // that passes through a sequence then compile in either include order.
  const { held, sequenced } = recordsHeld(fields);
  // A declared default builds its records in place (std::vector{ [] { X v; … }() }): those must be complete here.
  const inDefaults = (value: CanonicalValue): void => {
    if (value.kind === 'record') { held.add(cppRef(value.typeName)); value.fields.forEach((field) => inDefaults(field.value)); }
    else if (value.kind === 'list' || value.kind === 'set') value.values.forEach(inDefaults);
    else if (value.kind === 'map') value.entries.forEach((entry) => { inDefaults(entry.key); inDefaults(entry.value); });
  };
  for (const field of record.fields) if (field.default.kind === 'value') inDefaults(field.default.value);
  const late = [...sequenced].filter((name) => !held.has(name) && name !== selfRef).sort();
  const includes: CppInclude[] = [
    ...[...headers].sort().map((header) => ({ header, isSystem: true })),
    ...[...referenced]
      .filter((name) => name !== selfRef && !late.includes(name))
      .sort()
      .map((name) => ({ header: headerOfRef(name), isSystem: false })),
  ];

  return Object.freeze({
    recordName: selfName,
    qualifiedName: record.qualifiedName,
    declarationKind: record.declarationKind,
    namespaceName: namespaceOf(record.namespace, where),
    guardMacro: guardMacroOf(record.namespace, record.name),
    outputModule: cppModule(record.qualifiedName),
    includes: Object.freeze(includes),
    forwardDeclarations: Object.freeze(late.map(forwardOf)),
    lateIncludes: Object.freeze(late.map(headerOfRef)),
    fields: Object.freeze(fields),
    keyFieldNames: Object.freeze(record.keyFieldNames.map((name) => toSnakeCase(name))),
    attributes: projectLanguageAttributes(record.attributes, where),
    pmr,
    allocatorMembers: pmr ? allocatorMembersOf(selfName, fields) : '',
  });
}

export function projectCppEnum(source: CanonicalEnum): CppEnumContext {
  if (source.values.length === 0) {
    throw new CppProjectionError(`enum ${source.name}: no members declared`);
  }

  return Object.freeze({
    enumName: cppType(source.qualifiedName),
    qualifiedName: source.qualifiedName,
    namespaceName: namespaceOf(source.namespace, `enum ${source.name}`),
    guardMacro: guardMacroOf(source.namespace, source.name),
    outputModule: cppModule(source.qualifiedName),
    underlyingType: 'std::int32_t',
    members: Object.freeze(
      source.values.map((value) =>
        Object.freeze({
          memberName: scopedMemberName(value.name),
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
    throw new CppProjectionError(`${where}: unresolved enum ${enumType}`);
  }
  return found;
}

function sampleValueFor(
  type: CppTypeContext,
  members: EnumMemberLookup,
  where: string,
): CppValueContext {
  switch (type.schemaKind) {
    case 'bool':
      return { ...NO_VALUE_KIND, isBool: true, boolValue: true };
    case 'integer':
      return { ...NO_VALUE_KIND, isInteger: true, decimal: '11' };
    case 'bigint':
      return { ...NO_VALUE_KIND, isInteger: true, decimal: '12' };
    case 'float':
      return { ...NO_VALUE_KIND, isFloat: true, decimal: '1.5' };
    case 'string':
      return { ...NO_VALUE_KIND, isString: true, quoted: JSON.stringify('obs') };
    case 'binary':
      return { ...NO_VALUE_KIND, isList: true, values: Object.freeze([]) };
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

export function projectCppObservation(
  schema: CanonicalObjectSchema,
  allocator: CppAllocatorMode = 'std',
): import('./CppContext').CppObservationContext {
  // Keyed by the short name and by ::ns::Name, the form field types carry.
  const members: EnumMemberLookup = new Map(
    schema.enums.flatMap((entry) => {
      const projected = projectCppEnum(entry);
      const maxWire = Math.max(
        ...projected.members.map((member) => Number(member.wireValue)),
      );
      const info = { memberName: projected.members[0]!.memberName, maxWire };
      return [
        [projected.enumName, info],
        [`::${projected.namespaceName}::${projected.enumName}`, info],
      ] as [string, { memberName: string; maxWire: number }][];
    }),
  );

  const recordContexts = schema.records.map((record) => projectCppRecord(record, allocator));
  const namespaceName =
    recordContexts[0]?.namespaceName ??
    (schema.enums.length > 0 ? projectCppEnum(schema.enums[0]!).namespaceName : 'deukpack');

  const records = recordContexts.map((projected) => {
    const where = `observation record ${projected.recordName}`;
    return Object.freeze({
      recordName: projected.recordName,
      qualifiedType: `::${projected.namespaceName}::${projected.recordName}`,
      fieldCount: projected.fields.length,
      fields: Object.freeze(
        projected.fields.map((field) => {
          const type: CppTypeContext = {
            ...field,
            schemaKind: field.schemaKind,
            declaredType: field.valueType,
          };
          return Object.freeze({
            ...field,
            isImplicit: field.cardinality === 'implicit',
            sample: sampleValueFor(type, members, where),
          });
        }),
      ),
    });
  });

  const enums = schema.enums.map((entry) => {
    const projected = projectCppEnum(entry);
    const info = firstEnumMember(projected.enumName, members, 'observation enums');
    return Object.freeze({
      enumName: projected.enumName,
      qualifiedEnum: `::${projected.namespaceName}::${projected.enumName}`,
      firstMemberName: projected.members[0]!.memberName,
      firstSchemaName: projected.members[0]!.schemaName,
      firstWireValue: projected.members[0]!.wireValue,
      unknownWireValue: String(info.maxWire + 1),
      unknownSchemaName: '__dp_unknown__',
    });
  });

  const includes: CppInclude[] = [
    { header: 'cstdint', isSystem: true },
    { header: 'iostream', isSystem: true },
    { header: 'string', isSystem: true },
    { header: 'vector', isSystem: true },
    ...schema.records
      .map((record) => cppModule(record.qualifiedName))
      .sort()
      .map((name) => ({ header: `${name}.hpp`, isSystem: false })),
    ...schema.enums
      .map((entry) => cppModule(entry.qualifiedName))
      .sort()
      .map((name) => ({ header: `${name}.hpp`, isSystem: false })),
  ];

  return Object.freeze({
    pmr: allocator === 'pmr',
    namespaceName,
    includes: Object.freeze(includes),
    records: Object.freeze(records),
    enums: Object.freeze(enums),
  });
}

export const CPP_LANGUAGE_KEY = LANGUAGE_KEY;
