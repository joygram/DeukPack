/**
 * DeukPack public type re-exports + generation options.
 *
 * Ticket 741: SSOT(DpFormat, DpWireType, schema)를 protocols/core/DeukProtocolCore에서 직접 import.
 * 옛 DpFormatRuntime/DeukPackType/DeukPackWireType 폐기.
 */

export type * from './DeukPackASTTypes';
export { TokenType, DeukPackException } from './DeukPackASTTypes';

import type { DpFormat } from '../core-types/DeukProtocolCore';
import type { DeukPackAST, DeukPackRecord } from './DeukPackASTTypes';

export type Endianness = 'LE' | 'BE';

export interface SerializationOptions {
  /** SSOT DpFormat. 모든 protocol은 DpFormat enum으로 식별. */
  protocol: DpFormat;
  endianness: Endianness;
  optimizeForSize: boolean;
  includeDefaultValues: boolean;
  validateTypes: boolean;
  /** Enable pretty-printing for JSON/YAML serialization. */
  pretty?: boolean;
}

export interface ParseFileWithIncludesOptions {
  /** include 검색 경로 (지정 시 defineRoot 무시). */
  includePaths?: string[];
  /** IDL 루트 디렉터리명. */
  defineRoot?: string;
  /** 한 파일에 여러 `namespace` 선언 허용 여부. */
  allowMultiNamespace?: boolean;
  /** 득팩 빌트인 코어 IDL 자동 인젝션 생략 여부. */
  skipCoreIdl?: boolean;
  /** Override path for DeukPack built-in core IDL directory. */
  coreIdlDir?: string;
}

export interface ContainerMapping {
  listDeclaration?: string;
  listInstantiation?: string;
  setDeclaration?: string;
  setInstantiation?: string;
  mapDeclaration?: string;
  mapInstantiation?: string;
}

/**
 * Codegen 옵션. SSOT 정합: DpFormat enum 사용.
 */
export interface GenerationOptions {
  outputDir: string;
  generateTypes: boolean;
  generateSerializers: boolean;
  generateDeserializers: boolean;
  generateValidators: boolean;
  generateTests: boolean;
  indentSize: number;
  useTabs: boolean;

  /** 언어별 통합 설정 맵. */
  lang?: Record<string, {
    namespace?: string;
    outputSubdir?: string;
    options?: Record<string, unknown>;
  }>;

  allowMultiNamespace?: boolean;
  wireProfiles?: string[];
  generators?: string[];
  defineRoot?: string;
}

export interface PerformanceMetrics {
  parseTime: number;
  generateTime: number;
  packTime: number;
  unpackTime: number;
  memoryUsage: number;
  fileCount: number;
  lineCount: number;
}

export interface RecordGenerateArgs {
  record: DeukPackRecord;
  ast: DeukPackAST;
  currentNamespace?: string;
  emitOpts?: Record<string, unknown>;
}
