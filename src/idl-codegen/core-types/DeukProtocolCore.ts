type NumericEnum = Record<string, number>;

function valueNames<TEnum extends NumericEnum>(source: TEnum): Record<number, keyof TEnum & string> {
  return Object.entries(source).reduce<Record<number, keyof TEnum & string>>((acc, [name, value]) => {
    if (acc[value] === undefined) acc[value] = name as keyof TEnum & string;
    return acc;
  }, {});
}

function parseEnumValue<TEnum extends NumericEnum>(source: TEnum, name: string): TEnum[keyof TEnum] | undefined {
  return source[name] as TEnum[keyof TEnum] | undefined;
}

function assertBijection<TEnum extends NumericEnum>(source: TEnum, label: string): void {
  const values = Object.values(source);
  if (values.length !== new Set(values).size) {
    throw new Error(`[DeukPack] SSOT violation: ${label} contains duplicate integer values (alias forbidden).`);
  }
}

export const DpFormat = {
  _None: 0,
  XTBinary: 1,
  DpPack: 2,
  XTCompact: 3,
  XPb: 4,
  XTJson: 5,
  DpJson: 6,
  DpYaml: 7,
  DpZero: 8,
  DpCsv: 9,
} as const;
export type DpFormat = (typeof DpFormat)[keyof typeof DpFormat];

export const DpWireType = {
  Stop: 0,
  Void: 1,
  Bool: 2,
  Byte: 3,
  SByte: 4,
  Int16: 5,
  UInt16: 6,
  Int32: 7,
  UInt32: 8,
  Int64: 9,
  UInt64: 10,
  Float: 11,
  Double: 12,
  String: 13,
  Binary: 14,
  Struct: 15,
  List: 16,
  Set: 17,
  Map: 18,
} as const;
export type DpWireType = (typeof DpWireType)[keyof typeof DpWireType];

export const DpMessageType = {
  Call: 1,
  Reply: 2,
  Exception: 3,
  Oneway: 4,
} as const;
export type DpMessageType = (typeof DpMessageType)[keyof typeof DpMessageType];

export const DpSchemaType = {
  Bool: 0,
  Byte: 1,
  SByte: 2,
  Int16: 3,
  UInt16: 4,
  Int32: 5,
  UInt32: 6,
  Int64: 7,
  UInt64: 8,
  Float: 9,
  Double: 10,
  String: 11,
  Binary: 12,
  Struct: 13,
  Enum: 14,
  List: 15,
  Set: 16,
  Map: 17,
} as const;
export type DpSchemaType = (typeof DpSchemaType)[keyof typeof DpSchemaType];

export const DpDefinitionKind = {
  Struct: 0,
  Enum: 1,
  Typedef: 2,
  Constant: 3,
} as const;
export type DpDefinitionKind = (typeof DpDefinitionKind)[keyof typeof DpDefinitionKind];

// Bijection 강제 — alias 도입 차단
assertBijection(DpFormat, 'DpFormat');
assertBijection(DpWireType, 'DpWireType');
assertBijection(DpMessageType, 'DpMessageType');
assertBijection(DpSchemaType, 'DpSchemaType');
assertBijection(DpDefinitionKind, 'DpDefinitionKind');

export const DpNameMap = Object.freeze({
  Format: DpFormat,
  WireType: DpWireType,
  MessageType: DpMessageType,
  SchemaType: DpSchemaType,
  DefinitionKind: DpDefinitionKind,
});

export const DpValueName = Object.freeze({
  Format: valueNames(DpFormat),
  WireType: valueNames(DpWireType),
  MessageType: valueNames(DpMessageType),
  SchemaType: valueNames(DpSchemaType),
  DefinitionKind: valueNames(DpDefinitionKind),
});

export function parseDpFormat(str: string): DpFormat | undefined {
  return parseEnumValue(DpNameMap.Format, str);
}

export function parseDpWireType(str: string): DpWireType | undefined {
  return parseEnumValue(DpNameMap.WireType, str);
}

export function parseDpMessageType(str: string): DpMessageType | undefined {
  return parseEnumValue(DpNameMap.MessageType, str);
}

export function parseDpSchemaType(str: string): DpSchemaType | undefined {
  return parseEnumValue(DpNameMap.SchemaType, str);
}

export function parseDpDefinitionKind(str: string): DpDefinitionKind | undefined {
  return parseEnumValue(DpNameMap.DefinitionKind, str);
}

export type DpFormatFamily = 'deuk' | 'thrift' | 'protobuf';

const DP_FORMAT_DEFINITIONS = [
  { format: DpFormat._None, family: 'deuk' },
  { format: DpFormat.XTBinary, family: 'thrift' },
  { format: DpFormat.DpPack, family: 'deuk' },
  { format: DpFormat.XTCompact, family: 'thrift' },
  { format: DpFormat.XPb, family: 'protobuf' },
  { format: DpFormat.XTJson, family: 'thrift' },
  { format: DpFormat.DpJson, family: 'deuk' },
  { format: DpFormat.DpYaml, family: 'deuk' },
  { format: DpFormat.DpZero, family: 'deuk' },
  { format: DpFormat.DpCsv, family: 'deuk' },
] as const;

export const DpFormatFamilyByValue: Readonly<Record<DpFormat, DpFormatFamily>> = Object.freeze(
  DP_FORMAT_DEFINITIONS.reduce<Record<DpFormat, DpFormatFamily>>((acc, entry) => {
    acc[entry.format] = entry.family;
    return acc;
  }, {} as Record<DpFormat, DpFormatFamily>)
);

// IDL token → (wireType, schemaType) — alias 0건, IDL spelling 단일
type CoreTypeDictionaryEntry = {
  readonly name: string;
  readonly token: string;
  readonly wireType: DpWireType;
  readonly schemaType: DpSchemaType;
};

export const DP_CORE_TYPE_DICTIONARY = [
  { name: 'Bool',    token: 'bool',    wireType: DpWireType.Bool,    schemaType: DpSchemaType.Bool },
  { name: 'Byte',    token: 'byte',    wireType: DpWireType.Byte,    schemaType: DpSchemaType.Byte },
  { name: 'SByte',   token: 'sbyte',   wireType: DpWireType.SByte,   schemaType: DpSchemaType.SByte },
  { name: 'Int16',   token: 'int16',   wireType: DpWireType.Int16,   schemaType: DpSchemaType.Int16 },
  { name: 'UInt16',  token: 'uint16',  wireType: DpWireType.UInt16,  schemaType: DpSchemaType.UInt16 },
  { name: 'Int32',   token: 'int32',   wireType: DpWireType.Int32,   schemaType: DpSchemaType.Int32 },
  { name: 'UInt32',  token: 'uint32',  wireType: DpWireType.UInt32,  schemaType: DpSchemaType.UInt32 },
  { name: 'Int64',   token: 'int64',   wireType: DpWireType.Int64,   schemaType: DpSchemaType.Int64 },
  { name: 'UInt64',  token: 'uint64',  wireType: DpWireType.UInt64,  schemaType: DpSchemaType.UInt64 },
  { name: 'Float',   token: 'float',   wireType: DpWireType.Float,   schemaType: DpSchemaType.Float },
  { name: 'Double',  token: 'double',  wireType: DpWireType.Double,  schemaType: DpSchemaType.Double },
  { name: 'String',  token: 'string',  wireType: DpWireType.String,  schemaType: DpSchemaType.String },
  { name: 'Binary',  token: 'binary',  wireType: DpWireType.Binary,  schemaType: DpSchemaType.Binary },
  { name: 'Record',  token: 'record',  wireType: DpWireType.Struct,  schemaType: DpSchemaType.Struct },
  { name: 'Enum',    token: 'enum',    wireType: DpWireType.Int32,   schemaType: DpSchemaType.Enum },
  { name: 'List',    token: 'list',    wireType: DpWireType.List,    schemaType: DpSchemaType.List },
  { name: 'Set',     token: 'set',     wireType: DpWireType.Set,     schemaType: DpSchemaType.Set },
  { name: 'Map',     token: 'map',     wireType: DpWireType.Map,     schemaType: DpSchemaType.Map },
] as const satisfies readonly CoreTypeDictionaryEntry[];

// Token bijection 검증 — IDL token 중복 alias 차단
{
  const tokens = DP_CORE_TYPE_DICTIONARY.map((e) => e.token);
  if (tokens.length !== new Set(tokens).size) {
    throw new Error('[DeukPack] SSOT violation: DP_CORE_TYPE_DICTIONARY contains duplicate tokens (IDL alias forbidden).');
  }
  const names = DP_CORE_TYPE_DICTIONARY.map((e) => e.name);
  if (names.length !== new Set(names).size) {
    throw new Error('[DeukPack] SSOT violation: DP_CORE_TYPE_DICTIONARY contains duplicate names.');
  }
}

function dictionaryEnumByName<TKey extends 'wireType' | 'schemaType'>(key: TKey): Record<string, CoreTypeDictionaryEntry[TKey]> {
  return DP_CORE_TYPE_DICTIONARY.reduce<Record<string, CoreTypeDictionaryEntry[TKey]>>((acc, entry) => {
    acc[entry.name] = entry[key];
    return acc;
  }, {});
}

function dictionaryByToken<TKey extends 'wireType' | 'schemaType'>(key: TKey): Record<string, CoreTypeDictionaryEntry[TKey]> {
  return DP_CORE_TYPE_DICTIONARY.reduce<Record<string, CoreTypeDictionaryEntry[TKey]>>((acc, entry) => {
    acc[entry.token] = entry[key];
    return acc;
  }, {});
}

export const DpWireDataType = Object.freeze(dictionaryEnumByName('wireType'));
export type DpWireDataType = (typeof DpWireDataType)[keyof typeof DpWireDataType];
export const DpWireTypeByDataType = Object.freeze(dictionaryByToken('wireType')) as Readonly<
  Record<(typeof DP_CORE_TYPE_DICTIONARY)[number]['token'], DpWireType>
>;

export const DpSchemaDataType = Object.freeze(dictionaryEnumByName('schemaType'));
export type DpSchemaDataType = (typeof DpSchemaDataType)[keyof typeof DpSchemaDataType];
export const DpSchemaTypeByDataType = Object.freeze(dictionaryByToken('schemaType')) as Readonly<
  Record<(typeof DP_CORE_TYPE_DICTIONARY)[number]['token'], DpSchemaType>
>;

export function parseDpWireDataType(str: string): DpWireDataType | undefined {
  return parseEnumValue(DpWireDataType, str);
}

export function parseDpSchemaDataType(str: string): DpSchemaDataType | undefined {
  return parseEnumValue(DpSchemaDataType, str);
}

// 프로토콜별 wire code 매핑(Pack/Compact/Proto/Thrift)은 각 프로토콜 소유 모듈로 격리됐다.
// 스키마 공용 레이어(이 파일)는 어떤 프로토콜의 코드값도 모른다.
// 참조: src/shared/protocols/{pack,compact,proto,thrift-binary,thrift-json}/*.ts
// 근거: docs/protocol/WIRE_TYPE_MAPPING_SSOT_DESIGN.md
// ── Magic Header (wire format version 3 — bijection 적용으로 인한 break)
export const DP_MAGIC_BYTES: ReadonlyArray<number> = [0x44, 0x50, 0x03] as const; // "DP\x03"

// ── Schema Descriptor SSOT (cross-language 통일 진실 소스)
/**
 * 지원하는 logical 타입 식별자. wireType은 backing 표현일 뿐이고, logicalType이
 * 도메인 정체성을 담는다. SSOT가 지원 타입 전체를 기술하고 각 프로토콜이 변환 대응한다.
 * (Ticket 741 SCOPE 정정 #2)
 *   - datetime/date/time/decimal/numeric → backing wire String
 *   - timestamp → backing wire Int64 (unix ms)
 */
export type DpLogicalType =
  | 'datetime'
  | 'timestamp'
  | 'date'
  | 'time'
  | 'decimal'
  | 'numeric';

export interface DpSchemaField {
  readonly id: number;
  readonly name: string;
  readonly wireType: DpWireType;
  /** backing wireType 위에 얹힌 logical 타입 정체성(있을 때만). 프로토콜이 변환 대응. */
  readonly logicalType?: DpLogicalType;
  readonly elementType?: DpSchemaField;
  readonly keyType?: DpSchemaField;
  readonly valueType?: DpSchemaField;
  /** STRUCT 필드 전용: 자식 레코드 생성자. 직접 new. */
  readonly recordCtor?: new () => DpRecord;
  /** idl-codegen 전용: 타입 FQN 문자열. 런타임 read/write에서는 사용하지 않음. */
  readonly recordType?: string;
  /** idl-codegen 전용: enum FQN 문자열. 런타임 read/write에서는 사용하지 않음. */
  readonly enumType?: string;
  readonly defaultValue?: unknown;
  // 계약 §5.2 SSOT: 스키마 field는 순수 타입 기술만 보유하고 로직(클로저/람다/Func)을 담지 않는다.
  // 필드 값 접근은 record의 id-keyed dpGet/dpSet(무클로저 정적 분기)이 담당한다. get/set 클로저 제거.
}

export interface DpRecordSchema {
  readonly recordName: string;
  readonly fieldsById: ReadonlyMap<number, DpSchemaField>;
  readonly fieldsByName: ReadonlyMap<string, DpSchemaField>;
  readonly fieldOrder: readonly DpSchemaField[];
}

export interface DpRecord {
  dpSchema: DpRecordSchema;
  /** 계약 §5.2 레이어2: 코어 코덱 전용 id-keyed accessor(무클로저 정적 분기). field.id로 멤버 값 읽기.
   *  사용자 비노출 seam — 앱 코드는 레이어1 멤버 접근(record.member)을 쓴다. */
  dpGet(id: number): unknown;
  /** 계약 §5.2 레이어2: field.id로 멤버 값 쓰기. TS record는 가변이라 in-place 대입(불변 언어만 새 record 반환). */
  dpSet(id: number, value: unknown): void;
  [key: string]: unknown;
}

export function makeDpRecordSchema(recordName: string, fields: readonly DpSchemaField[]): DpRecordSchema {
  const byId = new Map<number, DpSchemaField>();
  const byName = new Map<string, DpSchemaField>();
  for (const f of fields) {
    if (byId.has(f.id)) throw new Error(`[DeukPack] duplicate field id ${f.id} in record ${recordName}`);
    if (byName.has(f.name)) throw new Error(`[DeukPack] duplicate field name ${f.name} in record ${recordName}`);
    byId.set(f.id, f);
    byName.set(f.name, f);
  }
  return {
    recordName,
    fieldsById: byId,
    fieldsByName: byName,
    fieldOrder: fields,
  };
}
