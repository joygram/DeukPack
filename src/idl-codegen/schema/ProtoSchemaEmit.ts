/**
 * DeukPack AST → Protocol Buffers v3 schema text.
 *
 * Ticket 741 phase2: codegen이 모든 출력 종류의 단일 owner (CONTRACT#3 (e) .proto file).
 * 이 renderer는 raw schema를 직접 순회하지 않고 SchemaDef가 정규화한
 * RecordDef/EnumDef(평면 모델)만 소비한다. SSOT(DpSchemaField) 변경 시 정정 지점은
 * SchemaDef 1곳이며, 본 renderer는 wireType → proto type 매핑만 책임진다.
 *
 * 의도적으로 작다: isomorphic wire proof가 쓰는 schema surface만 지원하고
 * lossy 변환은 주석으로 표기한다.
 */

import { DpWireType } from '../core-types/DeukProtocolCore';
import { buildRecordDefs, buildEnumDefs, buildPresenceLookup } from '../SchemaDef';
import type { PresenceLookup } from '../SchemaDef';
import type { DeukPackAST } from '../types/DeukPackASTTypes';
import type { RecordDef, EnumDef, DpSchemaField } from '../SchemaDef';
import { fqnShortName as shortName } from '../lang/NamingConvention';

function sanitizePackage(ns: string): string {
  return ns.replace(/[^a-zA-Z0-9_]/g, '_').replace(/^_|_$/g, '') || 'bench';
}

function declaredNamespace(ast: DeukPackAST, fallback: string): string {
  const declared = ast.namespaces?.[0]?.name;
  return declared && declared.length > 0 ? declared : fallback;
}

/**
 * scalar wireType → proto3 scalar type. (backing wire 전용. logical 타입은 logicalToProto 경유)
 */
function scalarWireToProto(wire: DpWireType): { protoType: string; comment?: string } {
  switch (wire) {
    case DpWireType.Bool:
      return { protoType: 'bool' };
    case DpWireType.SByte:
    case DpWireType.Int16:
    case DpWireType.Int32:
      return { protoType: 'int32' };
    case DpWireType.Byte:
    case DpWireType.UInt16:
    case DpWireType.UInt32:
      return { protoType: 'uint32' };
    case DpWireType.Int64:
      return { protoType: 'int64' };
    case DpWireType.UInt64:
      return { protoType: 'uint64' };
    case DpWireType.Float:
      return { protoType: 'float' };
    case DpWireType.Double:
      return { protoType: 'double' };
    case DpWireType.String:
      return { protoType: 'string' };
    case DpWireType.Binary:
      return { protoType: 'bytes' };
    default:
      return { protoType: 'string', comment: ' unknown' };
  }
}

/** map key는 scalar만 허용. 비-scalar는 string으로 단순화. */
function mapKeyToProto(key: DpSchemaField | undefined): string {
  if (!key) return 'string';
  if (key.recordType !== undefined || key.enumType !== undefined) return 'string';
  return scalarWireToProto(key.wireType).protoType;
}

/**
 * logical 타입 → proto 표현. SSOT logicalType이 정체성을 담고, proto에는 전용 타입이 없어
 * backing wire에 대응하는 scalar로 변환하되 logical 정체성을 주석으로 남긴다(lossy 표기).
 * timestamp는 int64(unix ms), 나머지 텍스트형은 string.
 */
function logicalToProto(logical: string): { protoType: string; comment: string } {
  switch (logical) {
    case 'timestamp':
      return { protoType: 'int64', comment: ` deuk ${logical}` };
    case 'numeric':
      return { protoType: 'double', comment: ` deuk ${logical}` };
    default:
      // datetime/date/time/decimal → string backing (decimal은 정밀도 보존)
      return { protoType: 'string', comment: ` deuk ${logical}` };
  }
}

function fieldToProto(field: DpSchemaField): { protoType: string; comment?: string } {
  if (field.logicalType !== undefined) return logicalToProto(field.logicalType);
  if (field.enumType !== undefined) return { protoType: shortName(field.enumType) };
  if (field.recordType !== undefined) return { protoType: shortName(field.recordType) };

  switch (field.wireType) {
    case DpWireType.List:
    case DpWireType.Set: {
      const inner = field.elementType
        ? fieldToProto(field.elementType)
        : { protoType: 'string', comment: ' unknown element' };
      return {
        protoType: `repeated ${inner.protoType}`,
        ...(inner.comment !== undefined ? { comment: inner.comment } : {}),
      };
    }
    case DpWireType.Map: {
      const keyType = mapKeyToProto(field.keyType);
      const value = field.valueType
        ? fieldToProto(field.valueType)
        : { protoType: 'string', comment: ' unknown value' };
      return {
        protoType: `map<${keyType}, ${value.protoType}>`,
        ...(value.comment !== undefined ? { comment: ` map value simplified: ${value.comment}` } : {}),
      };
    }
    default:
      return scalarWireToProto(field.wireType);
  }
}

function emitEnum(e: EnumDef): string[] {
  const out: string[] = [];
  out.push(`enum ${e.name} {`);
  const sorted = [...e.values].sort((a, b) => Number(a.value) - Number(b.value));
  for (const v of sorted) {
    out.push(`  ${v.name} = ${String(v.value)};`);
  }
  out.push('}');
  return out;
}

function emitMessage(r: RecordDef, presenceOf: PresenceLookup): string[] {
  const out: string[] = [];
  out.push(`message ${r.name} {`);
  for (const f of r.fields) {
    const { protoType, comment } = fieldToProto(f);
    const tail = comment ? ` //${comment}` : '';
    const optional = presenceOf(r.fqn, f.id) === 'optional' && !protoType.startsWith('repeated ')
      && !protoType.startsWith('map<') ? 'optional ' : '';
    out.push(`  ${optional}${protoType} ${f.name} = ${f.id};${tail}`);
  }
  out.push('}');
  return out;
}

export function generateProtoSchemaFromAst(ast: DeukPackAST): string {
  const pkg = sanitizePackage(declaredNamespace(ast, 'xpb_data'));
  const records = buildRecordDefs(ast);
  const enums = buildEnumDefs(ast);
  const presenceOf = buildPresenceLookup(ast);

  const lines: string[] = [
    'syntax = "proto3";',
    '',
    `package ${pkg};`,
    `option csharp_namespace = "${pkg}";`,
    '',
  ];

  for (const e of enums) {
    lines.push(...emitEnum(e), '');
  }
  for (const r of records) {
    lines.push(...emitMessage(r, presenceOf), '');
  }

  return lines.join('\n').replace(/\n+$/, '\n');
}
