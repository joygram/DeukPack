/**
 * DeukPack AST → Apache Thrift IDL text.
 *
 * Ticket 741 phase2: codegen이 모든 출력 종류의 단일 owner. 이 renderer는 raw schema를
 * 직접 순회하지 않고 SchemaDef가 정규화한 RecordDef/EnumDef(평면 모델)만 소비한다.
 * SSOT(DpSchemaField) 변경 시 정정 지점은 SchemaDef 1곳이며, 본 renderer는
 * wireType → thrift type 매핑만 책임진다.
 *
 * 의도적으로 작고 isomorphic wire proof tooling이 쓴다. lossy 변환은 inline 주석으로 표기.
 */

import { DpWireType } from '../core-types/DeukProtocolCore';
import { buildRecordDefs, buildEnumDefs, buildPresenceLookup } from '../SchemaDef';
import type { PresenceLookup } from '../SchemaDef';
import type { DeukPackAST } from '../types/DeukPackASTTypes';
import type { RecordDef, EnumDef, DpSchemaField } from '../SchemaDef';
import { fqnShortName as shortName } from '../lang/NamingConvention';

/**
 * scalar wireType → thrift type. (backing wire 전용. logical 타입은 logicalToThrift 경유)
 */
function scalarWireToThrift(wire: DpWireType): { thriftType: string; comment?: string } {
  switch (wire) {
    case DpWireType.Bool:
      return { thriftType: 'bool' };
    case DpWireType.Byte:
    case DpWireType.SByte:
      return { thriftType: 'byte' };
    case DpWireType.Int16:
    case DpWireType.UInt16:
      return { thriftType: 'i16' };
    case DpWireType.Int32:
    case DpWireType.UInt32:
      return { thriftType: 'i32' };
    case DpWireType.Int64:
    case DpWireType.UInt64:
      return { thriftType: 'i64' };
    case DpWireType.Float:
    case DpWireType.Double:
      return { thriftType: 'double' };
    case DpWireType.String:
      return { thriftType: 'string' };
    case DpWireType.Binary:
      return { thriftType: 'binary' };
    default:
      return { thriftType: 'string' };
  }
}

/**
 * logical 타입 → thrift 표현. thrift에 전용 타입이 없어 backing wire에 대응하는 scalar로
 * 변환하되 logical 정체성을 inline 주석으로 남긴다(lossy 표기). timestamp는 i64, 나머지는 string.
 */
function logicalToThrift(logical: string): { thriftType: string; comment: string } {
  switch (logical) {
    case 'timestamp':
      return { thriftType: 'i64', comment: ` /* deuk ${logical} */` };
    case 'numeric':
      return { thriftType: 'double', comment: ` /* deuk ${logical} */` };
    default:
      // datetime/date/time/decimal → string backing (decimal은 정밀도 보존)
      return { thriftType: 'string', comment: ` /* deuk ${logical} */` };
  }
}

function fieldToThrift(field: DpSchemaField): { thriftType: string; comment?: string } {
  if (field.logicalType !== undefined) return logicalToThrift(field.logicalType);
  if (field.enumType !== undefined) return { thriftType: shortName(field.enumType) };
  if (field.recordType !== undefined) return { thriftType: shortName(field.recordType) };

  switch (field.wireType) {
    case DpWireType.List: {
      const inner = field.elementType
        ? fieldToThrift(field.elementType)
        : { thriftType: 'string' };
      return {
        thriftType: `list<${inner.thriftType}>`,
        ...(inner.comment !== undefined ? { comment: inner.comment } : {}),
      };
    }
    case DpWireType.Set: {
      const inner = field.elementType
        ? fieldToThrift(field.elementType)
        : { thriftType: 'string' };
      return {
        thriftType: `set<${inner.thriftType}>`,
        ...(inner.comment !== undefined ? { comment: inner.comment } : {}),
      };
    }
    case DpWireType.Map: {
      const kt = field.keyType ? fieldToThrift(field.keyType) : { thriftType: 'string' };
      const vt = field.valueType ? fieldToThrift(field.valueType) : { thriftType: 'string' };
      return { thriftType: `map<${kt.thriftType},${vt.thriftType}>`, comment: ' /* simplified */' };
    }
    default:
      return scalarWireToThrift(field.wireType);
  }
}

function emitEnum(e: EnumDef): string[] {
  const out: string[] = [];
  out.push(`enum ${e.name} {`);
  const sorted = [...e.values].sort((a, b) => Number(a.value) - Number(b.value));
  for (const v of sorted) {
    out.push(`  ${v.name} = ${String(v.value)},`);
  }
  out.push('}');
  return out;
}

function emitStruct(r: RecordDef, presenceOf: PresenceLookup): string[] {
  const out: string[] = [];
  out.push(`struct ${r.name} {`);
  for (const f of r.fields) {
    const { thriftType, comment } = fieldToThrift(f);
    const presence = presenceOf(r.fqn, f.id);
    const qualifier = presence === 'required' || presence === 'optional' ? `${presence} ` : '';
    out.push(`  ${f.id}: ${qualifier}${thriftType} ${f.name};${comment ?? ''}`);
  }
  out.push('}');
  return out;
}

function declaredNamespace(ast: DeukPackAST, fallback: string): string {
  const declared = ast.namespaces?.[0]?.name;
  const usable = declared && declared.length > 0 ? declared : fallback;
  return usable.replace(/::/g, '.');
}

export function generateThriftSchemaFromAst(ast: DeukPackAST): string {
  const ns = declaredNamespace(ast, 'xt_data');
  const records = buildRecordDefs(ast);
  const enums = buildEnumDefs(ast);
  const presenceOf = buildPresenceLookup(ast);
  const lines: string[] = [`namespace * ${ns}`, ''];

  for (const e of enums) {
    lines.push(...emitEnum(e), '');
  }
  for (const r of records) {
    lines.push(...emitStruct(r, presenceOf), '');
  }

  return lines.join('\n').replace(/\n+$/, '\n');
}
