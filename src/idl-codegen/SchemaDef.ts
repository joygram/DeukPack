/**
 * SchemaDef — AST → renderer 입력 정규화.
 *
 * Ticket 741 phase2 Step 2: codegen 단일 schema owner.
 *
 * **이 모듈은 codegen에서 SSOT schema(`record.dpSchema` / `field.schema` /
 * `fieldsById/ByName/Order` / `DpSchemaField.elementType/keyType/valueType`)를
 * 순회하는 유일한 지점이다.** renderer는 여기서 만들어진 평면 모델
 * (RecordDef/EnumDef + SSOT DpSchemaField)만 소비한다. SSOT 자료구조가 바뀌면 정정 지점은 이 파일 1곳.
 */

import type { DeukPackAST, DeukPackPresence } from './types/DeukPackASTTypes';
import type { DpSchemaField } from './core-types/DeukProtocolCore';
import { fqnNamespaceSegments, sanitizeOutputPath } from './lang/NamingConvention';

// FieldView 폐기 (Ticket 741 #I): SSOT DpSchemaField와 중복(element/key/value 키명만 다른 두 번째
// owner)이었음. renderer는 DpSchemaField(SSOT)를 직접 소비한다. 재export로 명시.
export type { DpSchemaField } from './core-types/DeukProtocolCore';

/**
 * renderer가 보는 record 모델 — fqn/namespace 분리(derived)만 더하고, 필드는 SSOT 그대로.
 * fields는 DpSchemaField[](= dpSchema.fieldOrder). 재나열/복제 없음.
 */
export interface RecordDef {
  fqn: string;
  namespace?: string;
  name: string;
  fields: readonly DpSchemaField[];
}

/** renderer가 보는 평면 enum 모델. */
export interface EnumDef {
  fqn: string;
  namespace?: string;
  name: string;
  values: { name: string; value: number | bigint }[];
}

function fqnOf(namespace: string | undefined, name: string): string {
  return namespace && namespace.trim() !== '' ? `${namespace}.${name}` : name;
}

/**
 * AST name 필드는 FQN(`ns::ns2::ShortName`) 또는 short name일 수 있다.
 * namespace 필드가 없을 때 name에서 분리하여 반환한다.
 */
function splitFqn(namespace: string | undefined, name: string): { ns: string | undefined; shortName: string } {
  if (namespace !== undefined) {
    // namespace 이미 있으면: name이 short name or FQN — 마지막 "::"이후만 취함
    const idx = name.lastIndexOf('::');
    return { ns: namespace, shortName: idx >= 0 ? name.slice(idx + 2) : name };
  }
  // namespace 없음: name에서 추출
  const idx = name.lastIndexOf('::');
  if (idx >= 0) {
    return { ns: name.slice(0, idx), shortName: name.slice(idx + 2) };
  }
  return { ns: undefined, shortName: name };
}

/** AST의 모든 record를 RecordDef 배열로 정규화한다. 필드는 SSOT(dpSchema.fieldOrder) 직접 사용. */
export function buildRecordDefs(ast: DeukPackAST): RecordDef[] {
  return ast.records.map((record) => {
    const { ns, shortName } = splitFqn(record.namespace, record.name);
    const view: RecordDef = {
      fqn: ns ? `${ns}::${shortName}` : shortName,
      name: shortName,
      fields: record.dpSchema.fieldOrder,
    };
    if (ns !== undefined) view.namespace = ns;
    return view;
  });
}

export type PresenceLookup = (recordFqn: string, fieldId: number) => DeukPackPresence | undefined;

/** record fqn + field id → 소스가 선언한 presence. wire schema에는 없고 AST에만 있다. */
export function buildPresenceLookup(ast: DeukPackAST): PresenceLookup {
  const table = new Map<string, DeukPackPresence>();
  for (const record of ast.records) {
    const { ns, shortName } = splitFqn(record.namespace, record.name);
    const fqn = ns ? `${ns}::${shortName}` : shortName;
    for (const field of record.fields) {
      const presence = field.presence ?? (field.required ? 'required' : 'implicit');
      table.set(`${fqn}#${field.id}`, presence);
    }
  }
  return (recordFqn, fieldId) => table.get(`${recordFqn}#${fieldId}`);
}

/**
 * 출력 파일 경로 생성의 **단일 owner**.
 *
 * FQN namespace(`a::b::C`)를 OS-safe 디렉토리 경로로 변환한다. 모든 renderer는
 * 자체 nsToFilePath/namespaceToPath를 보유하지 않고 이 함수만 호출한다.
 * 언어별로 달라지는 것은 인자(segmentCase / fileCase / ext)뿐 — 패턴은 동일.
 *
 * FQN 세그먼트 분해 자체는 NamingConvention.fqnNamespaceSegments(단일 owner, Ticket 1091)에
 * 위임한다 — 이로써 `::` 파싱은 코드 전체에서 그 1곳으로, 파일명/디렉토리 조립은 이 함수로 수렴한다.
 *
 * @param namespace FQN namespace (없으면 루트)
 * @param name      record/enum short name
 * @param ext       확장자 (점 제외: 'java', 'h', 'ts', 'py', 'rs', 'ex' ...)
 * @param opts.segmentCase namespace 세그먼트 변환 (언어 컨벤션, 기본 identity)
 * @param opts.fileCase    파일명(name) 변환 (언어 컨벤션, 기본 identity)
 */
export function toOutputPath(
  namespace: string | undefined,
  name: string,
  ext: string,
  opts: { segmentCase?: (s: string) => string; fileCase?: (s: string) => string } = {},
): string {
  const seg = opts.segmentCase ?? ((s) => s);
  const file = opts.fileCase ?? ((s) => s);
  // 1) basename fail-fast — 빈 name/빈 케이싱 결과를 조용히 '.ext'로 흘려보내면
  //    basename 소실 파일(확장자만 남은 'h'/'ts' 등)이 빌드를 통과한다([DR-10]/[DR-12] 위반).
  //    파일명 owner인 이 함수가 빈 basename을 그 자리에서 throw로 드러낸다.
  if (name.trim() === '') {
    throw new Error(`toOutputPath: record/enum name이 비었다(ext='${ext}'). 빈 basename은 파일명 소실을 유발한다.`);
  }
  const base = file(name);
  if (base.trim() === '') {
    throw new Error(`toOutputPath: fileCase('${name}') 결과가 빈 문자열이다(ext='${ext}'). 케이싱 함수가 basename을 소실시켰다.`);
  }
  // 2) 경로 조립: namespace 세그먼트 + 파일명. 케이싱(segmentCase/fileCase) 적용.
  const fileName = `${base}.${ext}`;
  const rawParts = (!namespace || namespace.trim() === '')
    ? [fileName]
    : [...fqnNamespaceSegments(namespace).map(seg), fileName];
  // 3) 조립 완료 후 마지막에 공통 정화기로 각 세그먼트를 OS-safe 변환하고 리턴.
  //    파일명 owner인 이 함수가 단일 방어선 — `::`·illegal 문자가 경로로 누출되지 않게 한다.
  return sanitizeOutputPath(rawParts.join('/'));
}

/** AST의 모든 enum을 평면 EnumDef 배열로 정규화한다. */
export function buildEnumDefs(ast: DeukPackAST): EnumDef[] {
  return ast.enums.map((e) => {
    const { ns, shortName } = splitFqn(e.namespace, e.name);
    const view: EnumDef = {
      fqn: ns ? `${ns}::${shortName}` : shortName,
      name: shortName,
      values: Object.entries(e.values).map(([k, v]) => ({ name: k, value: v })),
    };
    if (ns !== undefined) view.namespace = ns;
    return view;
  });
}
