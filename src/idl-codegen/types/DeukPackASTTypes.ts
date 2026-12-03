/**
 * DeukPack AST Type Definitions — SSOT-driven.
 *
 * Ticket 740 정정: 옛 DeukPackType union 폐기. AST가 DpSchemaField/DpRecordSchema (SSOT)를 직접 보유.
 * AST builder는 typeBuilder를 통해 SSOT lookup으로 schema를 생성.
 * IDL token alias 처리는 lexer + typeBuilder 안에 격리되어 AST 외부로 새지 않는다.
 */

import type {
  DpSchemaField,
  DpRecordSchema,
} from '../core-types/DeukProtocolCore';

export type DeukPackPresence = 'required' | 'optional' | 'implicit';

export interface DeukPackField {
  id: number;
  name: string;
  /** SSOT schema descriptor. wireType/elementType/keyType/valueType/recordType/enumType/defaultValue 모두 본 슬롯에 포함. */
  schema: DpSchemaField;
  required: boolean;
  /** 소스 IDL이 선언한 presence. 미지정이면 required 여부로 도출된다. */
  presence?: DeukPackPresence;
  /** xpb: 반복 스칼라를 원소마다 tag로 기록 (proto2 기본, `[packed = false]`) */
  unpacked?: boolean;
  docComment?: string;
  languageAttributes?: Record<string, string[]>;
  deukBracketAttributes?: string[];
  annotations?: { [key: string]: string };
}

export type DeukPackRecordDeclarationKind = 'record' | 'entity' | 'message' | 'table';

export interface DeukPackRecord {
  namespace?: string;
  sourceFile?: string;
  name: string;
  fields: DeukPackField[];
  /** SSOT record schema. builder가 makeDpRecordSchema로 생성하여 박는다. */
  dpSchema: DpRecordSchema;
  docComment?: string;
  languageAttributes?: Record<string, string[]>;
  deukBracketAttributes?: string[];
  annotations?: { [key: string]: string };
  keyFieldNames?: string[];
  extends?: string;
  declarationKind?: DeukPackRecordDeclarationKind;
}

export interface DeukPackEnum {
  namespace?: string;
  sourceFile?: string;
  name: string;
  values: { [key: string]: number | bigint };
  forwardRefPlaceholder?: boolean;
  docComment?: string;
  languageAttributes?: Record<string, string[]>;
  valueComments?: { [key: string]: string };
  /** member -> its text (`Member = 1 "text"`): the json format's form of the member */
  valueTexts?: { [key: string]: string };
  annotations?: { [key: string]: string };
}

export interface DeukPackService {
  name: string;
  methods: DeukPackMethod[];
  docComment?: string;
  annotations?: { [key: string]: string };
  sourceFile?: string;
}

export interface DeukPackMethod {
  name: string;
  /** Method return type as schema descriptor (SSOT). */
  returnSchema: DpSchemaField;
  parameters: DeukPackField[];
  oneway: boolean;
  docComment?: string;
  annotations?: { [key: string]: string };
}

export interface DeukPackNamespace {
  language: string;
  name: string;
  sourceFile?: string;
  annotations?: { [key: string]: string };
}

export interface DeukPackTypedef {
  name: string;
  /** Typedef target type as schema descriptor. */
  schema: DpSchemaField;
  docComment?: string;
  annotations?: { [key: string]: string };
  sourceFile?: string;
}

export interface DeukPackConstant {
  name: string;
  /** Constant value type as schema descriptor. */
  schema: DpSchemaField;
  value: unknown;
  docComment?: string;
  annotations?: { [key: string]: string };
  sourceFile?: string;
}

export interface DeukPackError {
  message: string;
  line: number;
  column: number;
  file?: string;
  severity: 'error' | 'warning' | 'info';
}

export interface DeukPackToken {
  type: TokenType;
  value: string;
  position: number;
  line: number;
  column: number;
}

export enum TokenType {
  NAMESPACE = 'NAMESPACE',
  RECORD = 'RECORD',
  ENTITY = 'ENTITY',
  MESSAGE = 'MESSAGE',
  ENUM = 'ENUM',
  SERVICE = 'SERVICE',
  TYPEDEF = 'TYPEDEF',
  CONST = 'CONST',
  INCLUDE = 'INCLUDE',
  USING = 'USING',
  EXCEPTION = 'EXCEPTION',
  UNION = 'UNION',
  BOOL = 'BOOL',
  BYTE = 'BYTE',
  SBYTE = 'SBYTE',
  I16 = 'I16',
  U16 = 'U16',
  I32 = 'I32',
  U32 = 'U32',
  I64 = 'I64',
  U64 = 'U64',
  FLOAT = 'FLOAT',
  DOUBLE = 'DOUBLE',
  STRING = 'STRING',
  BINARY = 'BINARY',
  // logical 타입 토큰 (Ticket 741 SCOPE 정정 #2). backing wire는 typeBuilder가 결정.
  DATETIME = 'DATETIME',
  TIMESTAMP = 'TIMESTAMP',
  DATE = 'DATE',
  TIME = 'TIME',
  DECIMAL = 'DECIMAL',
  NUMERIC = 'NUMERIC',
  LIST = 'LIST',
  ARRAY = 'ARRAY',
  SET = 'SET',
  MAP = 'MAP',
  TABLELINK = 'TABLELINK',
  TABLE = 'TABLE',
  REQUIRED = 'REQUIRED',
  OPTIONAL = 'OPTIONAL',
  IDENTIFIER = 'IDENTIFIER',
  STRING_LITERAL = 'STRING_LITERAL',
  NUMBER = 'NUMBER',
  BOOLEAN = 'BOOLEAN',
  EQUALS = 'EQUALS',
  COLON = 'COLON',
  SEMICOLON = 'SEMICOLON',
  COMMA = 'COMMA',
  DOT = 'DOT',
  ASTERISK = 'ASTERISK',
  LEFT_BRACE = 'LEFT_BRACE',
  RIGHT_BRACE = 'RIGHT_BRACE',
  LEFT_BRACKET = 'LEFT_BRACKET',
  RIGHT_BRACKET = 'RIGHT_BRACKET',
  LEFT_PAREN = 'LEFT_PAREN',
  RIGHT_PAREN = 'RIGHT_PAREN',
  LINE_COMMENT = 'LINE_COMMENT',
  BLOCK_COMMENT = 'BLOCK_COMMENT',
  AT = 'AT',
  EOF = 'EOF',
  NEWLINE = 'NEWLINE',
  WHITESPACE = 'WHITESPACE'
}

export class DeukPackException extends Error {
  constructor(message: string, public line?: number, public column?: number, public file?: string) {
    super(message);
    this.name = 'DeukPackException';
  }
}

export interface DeukPackFullFieldSchema {
  id: number;
  name: string;
  type: string;
  typeName: string;
  elementType?: string | number;
  keyType?: string | number;
  valueType?: string | number;
  required: boolean;
  defaultValue: any;
  docComment?: string;
  annotations?: { [key: string]: string };
}

export interface DeukPackFullRecordSchema {
  name: string;
  type: 'record';
  fields: DeukPackFullFieldSchema[] | { [id: string]: DeukPackFullFieldSchema };
  docComment?: string;
  annotations?: { [key: string]: string };
  sourceFile?: string;
  declarationKind?: DeukPackRecordDeclarationKind;
}

export interface DeukPackFullEnumSchema {
  name: string;
  type: 'enum';
  values: { [key: string]: number | bigint };
  valueComments?: { [key: string]: string };
  docComment?: string;
  annotations?: { [key: string]: string };
  sourceFile?: string;
}

export interface DeukPackFullSchema {
  records: DeukPackFullRecordSchema[];
  enums: DeukPackFullEnumSchema[];
  namespaces?: DeukPackNamespace[];
  typedefs?: DeukPackTypedef[];
  constants?: DeukPackConstant[];
  services?: DeukPackService[];
  generatedAt?: string;
}

export interface DeukPackAST {
  namespaces: DeukPackNamespace[];
  records: DeukPackRecord[];
  enums: DeukPackEnum[];
  services: DeukPackService[];
  typedefs: DeukPackTypedef[];
  constants: DeukPackConstant[];
  includes: string[];
  fileIncludes?: { [sourceFile: string]: string[] };
  usings?: string[];
  fileUsings?: { [sourceFile: string]: string[] };
  filesProcessed?: number;
  annotations?: { [key: string]: string };
  fileNamespaceMap?: { [filePath: string]: string };
  // proto `extend Target { ... }`: fields joined to Target once every file is loaded
  protoExtensions?: { target: string; namespace: string; fields: DeukPackField[] }[];
  // `messageHeader ns.Header`: the header record of every message declared in `namespace`
  messageHeaders?: { namespace: string; type: string; sourceFile: string }[];
  coreFiles?: string[];
  mainFile?: string;
  _extendsResolved?: boolean;
}
