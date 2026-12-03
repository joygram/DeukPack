import type {
  DeukPackAST,
  DeukPackRecord,
  DeukPackField,
  DeukPackEnum,
} from '../types/DeukPackASTTypes';
import type {
  CanonicalAttributes,
  CanonicalDeclarationKind,
  CanonicalEnum,
  CanonicalField,
  CanonicalObjectSchema,
  CanonicalRecord,
} from './CanonicalObjectSchema';
import { translateFieldDefault, translateFieldType, type RecordFieldLookup } from './translateAstSchema';
import { fqnNamespaceSegments, fqnShortName, toSnakeCase } from '../lang/NamingConvention';

// The generation unit is the namespace (SERIALIZER_CONTRACT "생성 단위"): MyGame.Dto → my_game_dto.
// The IDL file name plays no part, so the module is an identifier in every language.
function sourceModuleOf(namespace: readonly string[], where: string): string {
  const parts = namespace.flatMap((part) => part.split(/::|\./)).filter((part) => part.length > 0);
  if (parts.length === 0) throw new CanonicalProjectionError(`${where}: no namespace to name its module`);
  return parts.map((part) => toSnakeCase(part) || part).join('_').replace(/[^A-Za-z0-9_]/g, '_');
}

const DECLARATION_KINDS: readonly CanonicalDeclarationKind[] = [
  'record',
  'entity',
  'message',
  'table',
];

export class CanonicalProjectionError extends Error {
  constructor(message: string) {
    super(`[canonical] ${message}`);
    this.name = 'CanonicalProjectionError';
  }
}

function projectAttributes(
  languageAttributes: Record<string, string[]> | undefined,
  neutral: string[] | undefined,
  where: string,
): CanonicalAttributes {
  const byLanguage: Record<string, readonly string[]> = {};

  for (const [language, values] of Object.entries(languageAttributes ?? {})) {
    if (!language) {
      throw new CanonicalProjectionError(`${where}: empty language attribute prefix`);
    }
    byLanguage[language] = Object.freeze([...values]);
  }

  return Object.freeze({
    byLanguage: Object.freeze(byLanguage),
    neutral: Object.freeze([...(neutral ?? [])]),
  });
}

function projectDeclarationKind(
  record: DeukPackRecord,
): CanonicalDeclarationKind {
  const declared = record.declarationKind;
  if (declared === undefined) {
    return 'record';
  }
  if (!DECLARATION_KINDS.includes(declared)) {
    throw new CanonicalProjectionError(
      `record ${record.name}: unknown declaration kind ${String(declared)}`,
    );
  }
  return declared;
}

// A table's key names fields of its row record (`table<data> = { key: "tuid" }`), not of the table itself.
function keyedFields(record: DeukPackRecord, records: RecordFieldLookup): readonly { readonly name: string }[] {
  if (record.declarationKind !== 'table') return record.fields;
  const rowType = record.fields.find((field) => field.name === 'infos')?.schema?.valueType?.recordType;
  const rowFields = rowType !== undefined ? records.fields(rowType) : undefined;
  if (!rowFields) {
    throw new CanonicalProjectionError(`record ${record.name}: row record ${String(rowType)} is not declared`);
  }
  return rowFields;
}

function projectKeyFieldNames(record: DeukPackRecord, records: RecordFieldLookup): readonly string[] {
  const declared = record.keyFieldNames ?? [];
  const fieldNames = new Set(keyedFields(record, records).map((field) => field.name));

  for (const keyName of declared) {
    if (!fieldNames.has(keyName)) {
      throw new CanonicalProjectionError(
        `record ${record.name}: key field ${keyName} is not declared in the record`,
      );
    }
  }

  return Object.freeze([...declared]);
}

function projectCardinality(field: DeukPackField): CanonicalField['cardinality'] {
  if (field.presence !== undefined) {
    return field.presence;
  }
  return field.required ? 'required' : 'optional';
}

function projectField(field: DeukPackField, recordName: string, records: RecordFieldLookup): CanonicalField {
  const where = `record ${recordName} field ${field.name}`;
  if (!field.schema) {
    throw new CanonicalProjectionError(`${where}: no schema slot`);
  }

  const type = translateFieldType(field.schema, where);

  return Object.freeze({
    id: field.id,
    schemaName: field.name,
    cardinality: projectCardinality(field),
    ...(field.unpacked ? { unpacked: true } : {}),
    type,
    default: translateFieldDefault(field.schema, type, where, records),
    attributes: projectAttributes(
      field.languageAttributes,
      field.deukBracketAttributes,
      where,
    ),
  });
}

function projectNamespace(
  declared: string | undefined,
  qualifiedName: string,
  where: string,
): readonly string[] {
  if (declared) {
    return Object.freeze(fqnNamespaceSegments(declared));
  }

  const segments = fqnNamespaceSegments(qualifiedName);
  if (segments.length < 2) {
    throw new CanonicalProjectionError(`${where}: declaration has no namespace`);
  }
  return Object.freeze(segments.slice(0, -1));
}

function buildQualifiedName(name: string, namespace: readonly string[]): string {
  return [...namespace, fqnShortName(name)].join('.');
}

function projectEnumValues(source: DeukPackEnum): CanonicalEnum['values'] {
  const declared = Object.entries(source.values);
  if (declared.length === 0) {
    throw new CanonicalProjectionError(`enum ${source.name}: no members declared`);
  }

  const values = declared.map(([name, integer]) =>
    Object.freeze({
      name: fqnShortName(name),
      integer: Object.freeze({ kind: 'integer' as const, decimal: String(integer) }),
      // no text written: the json text is the member name in the json convention (snake_case), as each
      // language gets the member in its own convention
      text: source.valueTexts?.[name] ?? (toSnakeCase(fqnShortName(name)) || fqnShortName(name)),
    }),
  );
  const texts = new Set<string>();
  for (const value of values) {
    if (texts.has(value.text)) throw new CanonicalProjectionError(`enum ${source.name}: two members with the text ${JSON.stringify(value.text)}`);
    texts.add(value.text);
  }
  return Object.freeze(values);
}

export function projectRecord(
  record: DeukPackRecord,
  records: RecordFieldLookup = { fields: () => undefined, enumMember: () => undefined },
): CanonicalRecord {
  const namespace = projectNamespace(record.namespace, record.name, `record ${record.name}`);

  return Object.freeze({
    kind: 'record',
    declarationKind: projectDeclarationKind(record),
    name: fqnShortName(record.name),
    qualifiedName: buildQualifiedName(record.name, namespace),
    namespace,
    fields: Object.freeze(
      record.fields.map((field) => projectField(field, record.name, records)),
    ),
    keyFieldNames: projectKeyFieldNames(record, records),
    attributes: projectAttributes(
      record.languageAttributes,
      record.deukBracketAttributes,
      `record ${record.name}`,
    ),
    sourceModule: sourceModuleOf(namespace, `record ${record.name}`),
  });
}

export function projectEnum(source: DeukPackEnum): CanonicalEnum {
  const namespace = projectNamespace(source.namespace, source.name, `enum ${source.name}`);

  return Object.freeze({
    kind: 'enum',
    name: fqnShortName(source.name),
    qualifiedName: buildQualifiedName(source.name, namespace),
    namespace,
    values: projectEnumValues(source),
    attributes: projectAttributes(
      source.languageAttributes,
      undefined,
      `enum ${source.name}`,
    ),
    sourceModule: sourceModuleOf(namespace, `enum ${source.name}`),
  });
}

export function projectCanonicalSchema(ast: DeukPackAST): CanonicalObjectSchema {
  const byName = new Map(ast.records.map((record) => [record.name, record] as const));
  const enumByName = new Map(ast.enums.map((source) => [source.name, source] as const));
  const has = (source: DeukPackEnum | undefined, member: string): boolean =>
    source !== undefined && Object.prototype.hasOwnProperty.call(source.values, member);
  // `Enum.member` in a default: the enum of the referencing record's own namespace first, then the one enum of
  // that short name anywhere declaring the member; two such enums are ambiguous.
  const lookupFor = (record: DeukPackRecord): RecordFieldLookup => {
    const namespace = record.namespace ?? (record.name.includes('::') ? record.name.slice(0, record.name.lastIndexOf('::')) : '');
    return {
      fields: (typeName) => byName.get(typeName)?.fields,
      enumMember: (reference) => {
        const dot = reference.lastIndexOf('.');
        if (dot <= 0) return undefined;
        const enumName = reference.slice(0, dot).replace(/\./g, '::');
        const member = reference.slice(dot + 1);
        const local = enumByName.get(namespace ? `${namespace}::${enumName}` : enumName);
        if (has(local, member)) return local!.values[member];
        if (enumName.includes('::')) {
          // Qualified (`msg_id.id_e`): that enum only.
          const named = enumByName.get(enumName);
          return has(named, member) ? named!.values[member] : undefined;
        }
        const found = ast.enums.filter(
          (candidate) => (candidate.name === enumName || fqnShortName(candidate.name) === fqnShortName(enumName))
            && has(candidate, member),
        );
        if (found.length > 1) {
          throw new CanonicalProjectionError(`${record.name}: ${reference} — ${found.length} enums named ${enumName} declare ${member}`);
        }
        return found[0]?.values[member];
      },
    };
  };
  const records = ast.records.map((record) => projectRecord(record, lookupFor(record)));
  const enums = ast.enums.map(projectEnum);
  // two namespaces, one module name (a.b_c and a_b.c) → their files would overwrite each other
  const owner = new Map<string, string>();
  for (const one of [...records, ...enums]) {
    const namespace = one.namespace.join('.');
    const taken = owner.get(one.sourceModule);
    if (taken !== undefined && taken !== namespace) {
      throw new CanonicalProjectionError(`namespaces ${taken} and ${namespace} both generate module ${one.sourceModule}; rename one`);
    }
    owner.set(one.sourceModule, namespace);
  }
  return Object.freeze({ records: Object.freeze(records), enums: Object.freeze(enums) });
}
