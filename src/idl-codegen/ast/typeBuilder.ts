/**
 * typeBuilder — IDL token + AST context → DpSchemaField 매핑의 단일 owner.
 *
 * 본 모듈이 IDL 파싱 결과를 SSOT(DpSchemaField)로 변환하는 유일한 owner.
 * SSOT 외부 type union/추론 0건. AST builder는 본 모듈에 위임만.
 *
 * 책임:
 *   - lexer가 출력한 TokenType + identifier 이름을 받음
 *   - SSOT(DpWireType, DP_CORE_TYPE_DICTIONARY) lookup으로 wireType 결정
 *   - list/set/map 같은 복합 타입은 재귀 build
 *   - enum/record reference는 type-resolution context(`KnownTypeContext`)로 식별
 *   - 출력: DpSchemaField
 *
 * IDL alias 처리는 lexer가 이미 정식 TokenType으로 흡수했으므로 본 모듈은 정식 token만 받는다.
 */
import { TokenType } from '../types/DeukPackASTTypes';
import type { DeukPackField } from '../types/DeukPackASTTypes';
import {
  DpWireType,
  type DpSchemaField,
  type DpLogicalType,
} from '../core-types/DeukProtocolCore';

/**
 * 식별자 타입(enum/record)을 알기 위해 builder가 본 context를 typeBuilder에 전달.
 * 본 context는 AST가 부분적으로 빌드 중인 상태에서 enum/record 이름 등록을 가지고 있다.
 */
export interface KnownTypeContext {
  /** 등록된 enum의 FQN set. e.g. 'dp_data::AlertPriority'. */
  enums: ReadonlySet<string>;
  /** 등록된 record의 FQN set. */
  records: ReadonlySet<string>;
  /** 현재 파일의 namespace (식별자 단순 이름 → FQN 변환용). */
  currentNamespace?: string;
}

/**
 * Primitive TokenType → DpWireType lookup table. SSOT 정합.
 */
const PRIMITIVE_TOKEN_TO_WIRE: ReadonlyMap<TokenType, DpWireType> = new Map([
  [TokenType.BOOL, DpWireType.Bool],
  [TokenType.BYTE, DpWireType.Byte],
  [TokenType.SBYTE, DpWireType.SByte],
  [TokenType.I16, DpWireType.Int16],
  [TokenType.U16, DpWireType.UInt16],
  [TokenType.I32, DpWireType.Int32],
  [TokenType.U32, DpWireType.UInt32],
  [TokenType.I64, DpWireType.Int64],
  [TokenType.U64, DpWireType.UInt64],
  [TokenType.FLOAT, DpWireType.Float],
  [TokenType.DOUBLE, DpWireType.Double],
  [TokenType.STRING, DpWireType.String],
  [TokenType.BINARY, DpWireType.Binary],
  // TABLELINK는 i64 wire에 매핑 (SSOT에는 별도 wireType 없음)
  [TokenType.TABLELINK, DpWireType.Int64],
]);

/**
 * logical 타입 토큰 → (backing wireType, logicalType) lookup. (Ticket 741 SCOPE 정정 #2)
 * SSOT는 지원 타입 전체를 기술하고, wireType은 backing 표현, logicalType이 정체성.
 * backing 선택은 "크기에 맞는 수치/문자열" + 업계 트렌드(고정밀 decimal은 string) 원칙:
 *   - datetime/date/time → String (텍스트 시간 표현)
 *   - timestamp → Int64 (unix ms)
 *   - decimal → String (고정밀 보존. double IEEE754는 0.1도 부정확 → 업계 표준은
 *     string/정수 backing. logicalType='decimal'이 정체성 보유, runtime이 BigDecimal 복원)
 *   - numeric → Double (일반 실수치)
 */
const LOGICAL_TOKEN_TO_SCHEMA: ReadonlyMap<TokenType, { wireType: DpWireType; logicalType: DpLogicalType }> = new Map([
  [TokenType.DATETIME, { wireType: DpWireType.String, logicalType: 'datetime' }],
  [TokenType.TIMESTAMP, { wireType: DpWireType.Int64, logicalType: 'timestamp' }],
  [TokenType.DATE, { wireType: DpWireType.String, logicalType: 'date' }],
  [TokenType.TIME, { wireType: DpWireType.String, logicalType: 'time' }],
  [TokenType.DECIMAL, { wireType: DpWireType.String, logicalType: 'decimal' }],
  [TokenType.NUMERIC, { wireType: DpWireType.Double, logicalType: 'numeric' }],
]);

/**
 * 단일 필드의 DpSchemaField 생성.
 *
 * @param id IDL field id
 * @param name field 이름 (snake_case)
 * @param typeSpec parser가 전달한 type 의도 (token 또는 nested type 객체)
 * @param ctx enum/record 등록 컨텍스트
 * @param defaultValue IDL의 default literal
 */
export function buildFieldSchema(
  id: number,
  name: string,
  typeSpec: TypeSpec,
  ctx: KnownTypeContext,
  defaultValue?: unknown,
): DpSchemaField {
  const base = buildTypeSchema(typeSpec, ctx);
  const schema: DpSchemaField = {
    id,
    name,
    wireType: base.wireType,
    ...(base.logicalType !== undefined ? { logicalType: base.logicalType } : {}),
    ...(base.elementType !== undefined ? { elementType: base.elementType } : {}),
    ...(base.keyType !== undefined ? { keyType: base.keyType } : {}),
    ...(base.valueType !== undefined ? { valueType: base.valueType } : {}),
    ...(base.recordType !== undefined ? { recordType: base.recordType } : {}),
    ...(base.enumType !== undefined ? { enumType: base.enumType } : {}),
    ...(defaultValue !== undefined ? { defaultValue } : {}),
  };
  return schema;
}

/**
 * Nested/complex type → "schema-shaped" object (without id/name for inner elements).
 * 호출자는 본 결과를 elementType/keyType/valueType 슬롯에 박는다.
 */
export function buildTypeSchema(typeSpec: TypeSpec, ctx: KnownTypeContext): InnerSchema {
  switch (typeSpec.kind) {
    case 'primitive': {
      const logical = LOGICAL_TOKEN_TO_SCHEMA.get(typeSpec.token);
      if (logical !== undefined) {
        return { wireType: logical.wireType, logicalType: logical.logicalType };
      }
      const wt = PRIMITIVE_TOKEN_TO_WIRE.get(typeSpec.token);
      if (wt === undefined) throw new Error(`[typeBuilder] no SSOT wireType for token: ${typeSpec.token}`);
      return { wireType: wt };
    }
    case 'identifier': {
      // enum or record reference — context에서 식별
      const fqn = resolveIdentifierFqn(typeSpec.name, ctx);
      if (ctx.enums.has(fqn)) {
        return { wireType: DpWireType.Int32, enumType: fqn };
      }
      if (ctx.records.has(fqn)) {
        return { wireType: DpWireType.Struct, recordType: fqn };
      }
      // Declared in another file (an include) or a typedef: kept by its written name and settled once every
      // file is merged. A name nothing declares fails there (Generator.assertTypesResolved).
      return { wireType: DpWireType.Struct, recordType: typeSpec.name };
    }
    case 'list': {
      const elem = innerSchemaToFieldSchema(buildTypeSchema(typeSpec.element, ctx));
      return { wireType: DpWireType.List, elementType: elem };
    }
    case 'set': {
      const elem = innerSchemaToFieldSchema(buildTypeSchema(typeSpec.element, ctx));
      return { wireType: DpWireType.Set, elementType: elem };
    }
    case 'map': {
      const k = innerSchemaToFieldSchema(buildTypeSchema(typeSpec.key, ctx));
      const v = innerSchemaToFieldSchema(buildTypeSchema(typeSpec.value, ctx));
      return { wireType: DpWireType.Map, keyType: k, valueType: v };
    }
  }
}

/**
 * inner schema(id/name 없음)를 DpSchemaField로 만든다(id=0, name="").
 * dispatch가 element를 처리할 때 id/name이 없으면 충분.
 */
function innerSchemaToFieldSchema(s: InnerSchema): DpSchemaField {
  return {
    id: 0,
    name: '',
    wireType: s.wireType,
    ...(s.logicalType !== undefined ? { logicalType: s.logicalType } : {}),
    ...(s.elementType !== undefined ? { elementType: s.elementType } : {}),
    ...(s.keyType !== undefined ? { keyType: s.keyType } : {}),
    ...(s.valueType !== undefined ? { valueType: s.valueType } : {}),
    ...(s.recordType !== undefined ? { recordType: s.recordType } : {}),
    ...(s.enumType !== undefined ? { enumType: s.enumType } : {}),
  };
}

function resolveIdentifierFqn(name: string, ctx: KnownTypeContext): string {
  // 이미 FQN 형태(`ns::Name`)면 그대로
  if (name.includes('::')) return name;
  // namespace + name 결합
  if (ctx.currentNamespace) {
    const fq = `${ctx.currentNamespace}::${name}`;
    if (ctx.enums.has(fq) || ctx.records.has(fq)) return fq;
  }
  // bare name도 그대로 시도
  return name;
}

/**
 * parser가 typeBuilder에 전달하는 type 의도.
 * AST DeukPackType의 후속 형태이지만 SSOT-aligned + token-based.
 */
export type TypeSpec =
  | { kind: 'primitive'; token: TokenType }
  | { kind: 'identifier'; name: string }
  | { kind: 'list'; element: TypeSpec }
  | { kind: 'set'; element: TypeSpec }
  | { kind: 'map'; key: TypeSpec; value: TypeSpec };

/** id/name이 없는 inner schema 표현. dispatch는 id/name을 안 봄. */
export interface InnerSchema {
  wireType: DpWireType;
  logicalType?: DpLogicalType;
  elementType?: DpSchemaField;
  keyType?: DpSchemaField;
  valueType?: DpSchemaField;
  recordType?: string;
  enumType?: string;
}

/**
 * 필드의 SSOT schema를 순회하여 참조하는 enum/record FQN을 모두 수집한다.
 * element/key/value를 재귀로 따라가 collection 원소 참조까지 포함한다.
 *
 * schema 자료구조(DpSchemaField) 직접 순회는 이 ast-owner 모듈 안에서만 일어난다.
 * downstream(core 등)은 `field.schema`를 직접 보지 않고 본 함수만 호출한다 (CONTRACT#1).
 */
export function collectReferencedTypeNames(field: DeukPackField): string[] {
  const walk = (schema: DpSchemaField | undefined): string[] => {
    if (!schema) return [];
    const names: string[] = [];
    if (typeof schema.enumType === 'string') names.push(schema.enumType);
    if (typeof schema.recordType === 'string') names.push(schema.recordType);
    names.push(...walk(schema.elementType));
    names.push(...walk(schema.keyType));
    names.push(...walk(schema.valueType));
    return names;
  };
  return walk(field.schema);
}
