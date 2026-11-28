/** Language-neutral identifier tokenization and path sanitization. */

export type IdentifierCase =
  | 'snake'
  | 'screaming_snake'
  | 'camel'
  | 'pascal'
  | 'flat'
  | 'identity';

// ── namespace FQN 분해: 단일 owner (Ticket 1091) ──────────────────────────────────────
// FQN(`a::b::Name`)에서 namespace 세그먼트를 뽑아내는 로직이 7개 파일에 각자 복붙돼
// namespace 변경 시 일부만 반영되는 손수정 사고를 유발했다. 이 2개 함수로 전부 수렴한다.

/** FQN(`a::b::Name`)의 마지막 세그먼트(타입/상수 short name)만 반환. 빈 세그먼트(trailing '::' 등)는 무시. */
export function fqnShortName(fqn: string): string {
  const parts = fqn.split('::').filter(Boolean);
  const last = parts[parts.length - 1] ?? fqn;
  return last.includes('.') ? last.split('.').pop()! : last;
}

/** FQN 또는 namespace(`a::b`)를 세그먼트 배열로 분해. namespace 세그먼트만 필요할 때(타입명 제외) 사용. */
export function fqnNamespaceSegments(namespaceOrFqn: string): string[] {
  return namespaceOrFqn.replace(/::/g, '.').split('.').filter(Boolean);
}

// ── 토큰화: 입력이 camelCase/PascalCase/snake_case/혼재 무엇이든 단어 단위로 분해 ──────────
// 케이스 변환은 "단어 경계 식별 → 목표 케이싱으로 재조립"이어야 입력 형태에 무관하게 안전하다.
// (옛 renderer의 `replace(/([A-Z])/...)`는 이미 snake인 입력에 오작동 가능 — 토큰화로 교정.)
export function tokenizeIdentifier(name: string): string[] {
  return name
    // snake/kebab 구분자를 경계로
    .replace(/[_-]+/g, ' ')
    // camelCase/PascalCase 경계에 공백 (소문자→대문자, 연속대문자→대문자+소문자)
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .replace(/([A-Z]+)([A-Z][a-z])/g, '$1 $2')
    .trim()
    .split(/\s+/)
    .filter((w) => w.length > 0)
    .map((w) => w.toLowerCase());
}

// ── 브랜드 토큰 사전 — 단어 경계로 쪼개면 안 되는 고유명사(제품명) 표기 고정 ──────────
// tokenizeIdentifier가 만드는 소문자 토큰(예: 'deukpack')을 키로, pascal/camel에서 대문자화할
// 표기(예: 'DeukPack')를 값으로 둔다. 사전 미등록 토큰은 기존 규칙(첫 글자만 대문자)대로 처리.
const BRAND_TOKENS: Readonly<Record<string, string>> = {
  deukpack: 'DeukPack',
};

// ── 저수준 케이스 변환 (토큰 기반) ────────────────────────────────────────────────
export function toSnakeCase(name: string): string {
  return tokenizeIdentifier(name).join('_');
}
export function toScreamingSnakeCase(name: string): string {
  return tokenizeIdentifier(name).map((w) => w.toUpperCase()).join('_');
}
export function toFlatCase(name: string): string {
  return tokenizeIdentifier(name).join('');
}
export function toCamelCase(name: string): string {
  const w = tokenizeIdentifier(name);
  return w
    .map((s, i) => (i === 0 ? s : BRAND_TOKENS[s] ?? s.charAt(0).toUpperCase() + s.slice(1)))
    .join('');
}
export function toPascalCase(name: string): string {
  return tokenizeIdentifier(name)
    .map((s) => BRAND_TOKENS[s] ?? s.charAt(0).toUpperCase() + s.slice(1))
    .join('');
}

/**
 * 단일 경로 세그먼트(파일명·디렉토리명) OS-safe 변환 — 공통 정화기.
 * 이미 조립 완료된 세그먼트(확장자 포함 파일명 등)에 적용하는 마지막 방어선이므로
 * FQN 분해(fqnShortName)를 적용하지 않는다 — 적용하면 파일명의 '.'(확장자 구분자)를
 * FQN 세그먼트 구분자로 오인해 basename이 소실된다(예: 'rgb.rs' → 'rs').
 * 허용 문자는 [A-Za-z0-9._-] 뿐. 그 외 illegal 문자(공백, /, \\, :, *, ?, :: 잔재 등)는 '.'로 치환한다.
 */
export function sanitizeFileName(name: string): string {
  return name.replace(/[^A-Za-z0-9._-]/g, '.');
}

/**
 * 조립 완료된 출력 경로의 최종 정화기 — 경로 조립이 끝난 뒤 리턴 직전에 호출한다.
 * 경로 구분자는 '/' 와 '\\'(Windows) 둘 다 인식해 세그먼트를 분리하고, 각 세그먼트를
 * OS-safe로 정화한 뒤 논리 구분자 '/' 로 합친다. 디스크 쓰기 단계의 Node `path.join/
 * resolve` 가 이 논리 경로를 실행 플랫폼의 구분자(POSIX '/' · Windows '\\')로 정규화하므로,
 * 여기서는 플랫폼 중립의 '/' 로 통일해 두면 언어·플랫폼 특성이 그 단계에서 반영된다.
 * `::`가 파일명/경로로 누출되면 git worktree·체크아웃이 깨지므로 여기서 원천 차단.
 */
export function sanitizeOutputPath(path: string): string {
  return path.split(/::|[/\\]/).map(sanitizeFileName).join('/');
}

// ── 대상 언어 예약어 회피 — 필드 이름이 언어 키워드나 생성 코드의 이름과 겹치면 뒤에 '_' ──
// wire 이름(schemaName)은 그대로 → 포맷 바이트, JSON 키 불변.
export const PYTHON_RESERVED: ReadonlySet<string> = new Set([
  'and', 'as', 'assert', 'async', 'await', 'break', 'class', 'continue', 'def', 'del', 'elif', 'else', 'except',
  'finally', 'for', 'from', 'global', 'if', 'import', 'in', 'is', 'lambda', 'nonlocal', 'not', 'or', 'pass',
  'raise', 'return', 'try', 'while', 'with', 'yield',
]);
export const CPP_RESERVED: ReadonlySet<string> = new Set([
  'alignas', 'alignof', 'and', 'and_eq', 'asm', 'auto', 'bitand', 'bitor', 'bool', 'break', 'case', 'catch',
  'char', 'char8_t', 'char16_t', 'char32_t', 'class', 'compl', 'concept', 'const', 'consteval', 'constexpr',
  'constinit', 'const_cast', 'continue', 'co_await', 'co_return', 'co_yield', 'decltype', 'default', 'delete',
  'do', 'double', 'dynamic_cast', 'else', 'enum', 'explicit', 'export', 'extern', 'false', 'float', 'for',
  'friend', 'goto', 'if', 'inline', 'int', 'long', 'mutable', 'namespace', 'new', 'noexcept', 'not', 'not_eq',
  'nullptr', 'operator', 'or', 'or_eq', 'private', 'protected', 'public', 'register', 'reinterpret_cast',
  'requires', 'return', 'short', 'signed', 'sizeof', 'static', 'static_assert', 'static_cast', 'struct',
  'switch', 'template', 'this', 'thread_local', 'throw', 'true', 'try', 'typedef', 'typeid', 'typename',
  'union', 'unsigned', 'using', 'virtual', 'void', 'volatile', 'wchar_t', 'while', 'xor', 'xor_eq',
  // 생성 코드의 매개변수 이름 (멤버가 가리면 안 됨)
  'seen',
]);

export function avoidReserved(name: string, reserved: ReadonlySet<string>): string {
  return reserved.has(name) ? `${name}_` : name;
}

/** IdentifierCase(데이터 값) → 변환 함수 디스패치. identity는 입력 보존. */
export function applyConvention(name: string, kind: IdentifierCase): string {
  switch (kind) {
    case 'snake': return toSnakeCase(name);
    case 'screaming_snake': return toScreamingSnakeCase(name);
    case 'camel': return toCamelCase(name);
    case 'flat': return toFlatCase(name);
    case 'pascal': return toPascalCase(name);
    case 'identity': return name;
  }
}
