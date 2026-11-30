/**
 * DeukPack AST Builder
 * Builds Abstract Syntax Tree from tokens
 */

import { parseDeukNumericLiteral } from '../core/parseDeukNumericLiteral';
import { DeukPackAST, DeukPackRecord, DeukPackEnum, DeukPackService, DeukPackMethod, DeukPackField, DeukPackNamespace, DeukPackPresence, DeukPackToken, TokenType, DeukPackException } from '../types/DeukPackASTTypes';
import { type DpSchemaField, type DpRecordSchema, DpWireType, makeDpRecordSchema } from '../core-types/DeukProtocolCore';
import { buildFieldSchema, buildTypeSchema, type TypeSpec, type KnownTypeContext } from './typeBuilder';

export interface DeukPackASTBuilderOptions {
  /** When true, parse .deuk field syntax: id> [Attr]… type name [= default] and single-identifier namespace */
  deuk?: boolean;
  /** When true (default), allow more than one namespace in a single file. */
  allowMultiNamespace?: boolean;
  /** Namespace of declarations before (or without) a namespace line: a file is its own namespace, named by its stem. */
  defaultNamespace?: string;
}

export class DeukPackASTBuilder {
  private tokens: DeukPackToken[] = [];
  private position: number = 0;
  private currentFile: string = '';
  /** Collected doc comments for the next declaration (struct/enum/field etc.) */
  private leadingCommentBuffer: string = '';
  private deukMode: boolean = false;
  private allowMultiNamespace: boolean = true;

  /** 누적된 enum FQN set. typeBuilder의 KnownTypeContext에 전달. */
  private readonly knownEnums = new Set<string>();
  /** 누적된 record FQN set. */
  private readonly knownRecords = new Set<string>();

  private typeContext(): KnownTypeContext {
    const ctx: KnownTypeContext = {
      enums: this.knownEnums,
      records: this.knownRecords,
    };
    if (this.currentNamespace) ctx.currentNamespace = this.currentNamespace;
    return ctx;
  }

  /**
   * Record의 dpSchema(DpRecordSchema)를 fields의 schema 슬롯들로부터 생성.
   */
  private buildRecordDpSchema(fqn: string, fields: DeukPackField[]): DpRecordSchema {
    return makeDpRecordSchema(fqn, fields.map((f) => f.schema));
  }

  /**
   * Synthetic MsgInfo field — message/protocol record에 자동 삽입되는 첫 필드.
   * MsgInfo type은 record reference이므로 schema도 record 형태.
   */
  private syntheticMsgInfoField(msgIdStr: string): DeukPackField {
    const fqn = this.currentNamespace ? `${this.currentNamespace}::MsgInfo` : 'MsgInfo';
    const schema: DpSchemaField = {
      id: DeukPackASTBuilder.MSGINFO_FIELD_ID,
      name: 'msgInfo',
      wireType: DpWireType.Struct,
      recordType: fqn,
    };
    return {
      id: DeukPackASTBuilder.MSGINFO_FIELD_ID,
      name: 'msgInfo',
      schema,
      required: false,
      annotations: { msgId: msgIdStr },
    };
  }

  /** Lowercase names after `[` that are neutral IDL tags (not C# passthrough). See DEUKPACK_IDL_DECLARATION_ATTRIBUTES_DESIGN.md */
  private static readonly NEUTRAL_DEUK_BRACKET_NAMES = new Set([
    'table',
    'key',
    'unique',
    'index',
    'fk',
    'schema',
    'deprecated',
    'doc',
    'sensitive',
    'redact',
    'storage'
  ]);

  /**
   * 공식 IDL 스펙에 포함하지 않는 `[]` 이름: 토큰만 소비하고 AST(중립 태그·C# 어트리뷰트)에는 넣지 않음.
   * 레거시/실수 흡수용. 선언 종류(record/entity/message)별 허용 태그 해석은 파서와 별도(코드젠·정책).
   */
  private static readonly NON_OFFICIAL_BRACKET_SKIP_FIRST = new Set(['column', 'maxlength']);

  /**
   * Collect consecutive LINE_COMMENT/BLOCK_COMMENT tokens and return combined text (trimmed). Consumes tokens.
   */
  private collectLeadingComments(): string {
    const parts: string[] = [];
    while (this.check(TokenType.LINE_COMMENT) || this.check(TokenType.BLOCK_COMMENT)) {
      const t = this.advance();
      const text = (t.value || '').trim();
      if (text) parts.push(text);
    }
    return parts.join('\n').trim();
  }

  /**
   * Split leading comment into docComment and C# attribute lines.
   * Lines that look like [AttrName] or [AttrName("arg")] are treated as csharpAttributes (DeukPack extension).
   */
  private parseDocCommentAndLanguageAttributes(comment: string): { docComment?: string; languageAttributes?: Record<string, string[]> } {
    if (!comment || !comment.trim()) return {};
    const attrLineRe = /^\[(.+)\]$/;
    const docLines: string[] = [];
    const languageAttributes: Record<string, string[]> = {};

    for (const line of comment.split(/\r?\n/)) {
      const trimmed = line.trim();
      if (!trimmed) continue;
      
      const match = trimmed.match(attrLineRe);
      if (match && match[1]) {
        const content = match[1];
        let lang = 'csharp'; // Legacy default
        let val = content;
        
        if (content.includes(':')) {
          const colonIdx = content.indexOf(':');
          const possibleLang = content.substring(0, colonIdx).trim();
          // Verify if it looks like a language prefix (no spaces, short)
          if (possibleLang.length > 0 && !possibleLang.includes(' ')) {
             lang = possibleLang.toLowerCase();
             if (lang === 'c#' || lang === 'cs') lang = 'csharp';
             val = content.substring(colonIdx + 1).trim();
          }
        }
        
        if (!languageAttributes[lang]) languageAttributes[lang] = [];
        languageAttributes[lang]!.push(`[${val}]`);
      } else {
        docLines.push(line);
      }
    }
    const out: { docComment?: string; languageAttributes?: Record<string, string[]> } = {};
    if (docLines.length) out.docComment = docLines.join('\n').trim();
    if (Object.keys(languageAttributes).length) out.languageAttributes = languageAttributes;
    return out;
  }

  /**
   * Parse IDL annotations: ( key = "value", key2 = "value2" ) or ( key ). Consumes tokens.
   */
  private tryParseAnnotations(): { [key: string]: string } | undefined {
    const isParen = this.check(TokenType.LEFT_PAREN);
    const isBracket = this.check(TokenType.LEFT_BRACKET);
    if (!isParen && !isBracket) return undefined;
    
    const endType = isParen ? TokenType.RIGHT_PAREN : TokenType.RIGHT_BRACKET;
    this.advance();
    
    const ann: { [key: string]: string } = {};
    while (!this.check(endType) && !this.isAtEnd()) {
      const keyTok = this.peek();
      const key = (keyTok.type === TokenType.IDENTIFIER || keyTok.type === TokenType.TABLE ||
        keyTok.type === TokenType.RECORD || keyTok.type === TokenType.ENTITY ||
        keyTok.type === TokenType.REQUIRED || keyTok.type === TokenType.OPTIONAL)
        ? this.advance().value
        : this.expect(TokenType.IDENTIFIER).value;
      let val = 'true';
      if (this.check(TokenType.EQUALS)) {
        this.advance();
        if (this.check(TokenType.STRING_LITERAL)) {
          val = this.advance().value;
        } else if (this.check(TokenType.IDENTIFIER)) {
          val = this.advance().value;
        } else if (this.check(TokenType.NUMBER)) {
          val = this.advance().value;
        }
      }
      ann[key] = val;
      if (this.check(TokenType.COMMA)) this.advance();
    }
    if (this.check(endType)) this.advance();
    return Object.keys(ann).length ? ann : undefined;
  }

  private currentNamespace: string = '';

  /**
   * Build AST from tokens
   */
  build(tokens: DeukPackToken[], fileName: string, options?: DeukPackASTBuilderOptions): DeukPackAST {
    this.tokens = tokens;
    this.position = 0;
    this.currentFile = fileName;
    this.currentNamespace = options?.defaultNamespace ?? '';
    this.leadingCommentBuffer = '';
    this.deukMode = options?.deuk ?? false;
    this.allowMultiNamespace = options?.allowMultiNamespace ?? true;

    const ast: DeukPackAST = {
      namespaces: [],
      records: [],
      enums: [],
      services: [],
      typedefs: [],
      constants: [],
      includes: [],
      usings: [],
      annotations: {}
    };

    this.prescanDeclaredNames();

    while (!this.isAtEnd()) {
      const token = this.peek();

      switch (token.type) {
        case TokenType.NAMESPACE: {
          if (!this.allowMultiNamespace && ast.namespaces.length > 0) {
            throw new DeukPackException(`Multiple namespaces found in ${this.currentFile}. Use --allow-multi-namespace to permit this.`, this.peek()?.line, this.peek()?.column, this.currentFile);
          }
          this.leadingCommentBuffer = '';
          const namespace = this.parseNamespace();
          namespace.sourceFile = this.currentFile;
          ast.namespaces.push(namespace);
          this.currentNamespace = namespace.name;
          break;
        }
        case TokenType.RECORD: {
          const doc = this.leadingCommentBuffer;
          this.leadingCommentBuffer = '';
          const struct = this.parseStruct(doc, 'record');
          struct.sourceFile = this.currentFile;
          ast.records.push(struct);
          break;
        }
        case TokenType.ENTITY: {
          const doc = this.leadingCommentBuffer;
          this.leadingCommentBuffer = '';
          const struct = this.parseStruct(doc, 'entity');
          struct.sourceFile = this.currentFile;
          ast.records.push(struct);
          break;
        }
        case TokenType.IDENTIFIER:
          if (token.value === 'message') {
            const doc = this.leadingCommentBuffer;
            this.leadingCommentBuffer = '';
            const next = this.tokens[this.position + 1];
            const struct =
              next?.type === TokenType.LEFT_BRACKET
                ? this.parseMessage(doc)
                : this.parseProtocolXT(doc);
            struct.sourceFile = this.currentFile;
            ast.records.push(struct);
          } else {
            this.leadingCommentBuffer = '';
            this.advance();
          }
          break;
        case TokenType.ENUM: {
          const doc = this.leadingCommentBuffer;
          this.leadingCommentBuffer = '';
          const enumDef = this.parseEnum(doc);
          enumDef.sourceFile = this.currentFile;
          ast.enums.push(enumDef);
          break;
        }
        case TokenType.SERVICE: {
          const doc = this.leadingCommentBuffer;
          this.leadingCommentBuffer = '';
          const service = this.parseService(doc);
          service.sourceFile = this.currentFile;
          ast.services.push(service);
          break;
        }
        case TokenType.INCLUDE:
          this.leadingCommentBuffer = '';
          ast.includes.push(this.parseInclude());
          break;
        case TokenType.USING:
          this.leadingCommentBuffer = '';
          if (!ast.usings) ast.usings = [];
          ast.usings.push(this.parseUsing());
          break;
        case TokenType.TYPEDEF: {
          const doc = this.leadingCommentBuffer;
          this.leadingCommentBuffer = '';
          const typedef = this.parseTypedef(doc);
          typedef.sourceFile = this.currentFile;
          ast.typedefs.push(typedef);
          break;
        }
        case TokenType.CONST: {
          const doc = this.leadingCommentBuffer;
          this.leadingCommentBuffer = '';
          const constant = this.parseConst(doc);
          constant.sourceFile = this.currentFile;
          ast.constants.push(constant);
          break;
        }
        case TokenType.TABLE: {
          this.leadingCommentBuffer = '';
          const tableStruct = this.parseTableDefinition();
          tableStruct.sourceFile = this.currentFile;
          ast.records.push(tableStruct);
          break;
        }
        case TokenType.LINE_COMMENT:
        case TokenType.BLOCK_COMMENT:
          this.leadingCommentBuffer = this.collectLeadingComments();
          break;
        default:
          this.leadingCommentBuffer = '';
          this.advance();
          break;
      }
    }

    return ast;
  }

  /**
   * Registers every struct, record, entity and enum name of the file before any field is parsed, so a field
   * may name a type declared further down (mutual recursion, as proto and thrift allow).
   */
  private prescanDeclaredNames(): void {
    const start = this.position;
    let namespace = this.currentNamespace;
    while (!this.isAtEnd()) {
      const token = this.peek();
      if (token.type === TokenType.NAMESPACE) {
        const at = this.position;
        try {
          namespace = this.parseNamespace().name;
          continue;
        } catch {
          this.position = at;
        }
      } else if (token.type === TokenType.RECORD || token.type === TokenType.ENTITY || token.type === TokenType.ENUM) {
        const next = this.tokens[this.position + 1];
        if (next?.type === TokenType.IDENTIFIER) {
          const fqn = namespace ? `${namespace}::${next.value}` : next.value;
          (token.type === TokenType.ENUM ? this.knownEnums : this.knownRecords).add(fqn);
        }
      }
      this.advance();
    }
    this.position = start;
  }

  /**
   * Parse namespace declaration
   */
  private parseNamespace(): DeukPackNamespace {
    this.advance(); // consume 'namespace'

    let language = '*';
    if (this.deukMode) {
      // Deuk mode: namespace A::B::C
    } else {
      // Traditional mode: namespace * A.B.C or namespace csharp A.B.C
      if (this.check(TokenType.ASTERISK)) {
        this.advance(); // consume '*'
      } else {
        language = this.expect(TokenType.IDENTIFIER).value;
      }
    }

    let name = ((this.check(TokenType.TABLE)) ? this.advance().value : this.expect(TokenType.IDENTIFIER).value);
    while (this.check(TokenType.DOT) || this.check(TokenType.COLON)) {
      if (this.check(TokenType.DOT)) {
        this.advance();
      } else {
        this.advance();
        this.expect(TokenType.COLON);
      }
      name += '::' + ((this.check(TokenType.TABLE)) ? this.advance().value : this.expect(TokenType.IDENTIFIER).value);
    }
    const annotations = this.tryParseAnnotations();
    const result: DeukPackNamespace = { language, name };
    if (annotations) result.annotations = annotations;
    return result;
  }

  /**
   * Parse struct declaration
   */
  private parseStruct(docComment?: string, declarationKind: 'record' | 'entity' = 'record'): DeukPackRecord {
    this.advance(); // consume 'struct' | 'record' | 'entity'

    const rawName = this.expect(TokenType.IDENTIFIER).value;
    const name = this.currentNamespace ? `${this.currentNamespace}::${rawName}` : rawName;
    this.knownRecords.add(name);

    // extends BaseStruct
    let extendsName: string | undefined;
    if (this.check(TokenType.IDENTIFIER) && this.peek().value === 'extends') {
      this.advance(); // consume 'extends'
      extendsName = this.expect(TokenType.IDENTIFIER).value;
      while (this.check(TokenType.DOT) || this.check(TokenType.COLON)) {
        if (this.check(TokenType.DOT)) {
          this.advance();
        } else {
          this.advance();
          this.expect(TokenType.COLON);
        }
        extendsName += '::' + this.expect(TokenType.IDENTIFIER).value;
      }
    }

    const structBracketLangs: Record<string, string[]> = {};
    const structBracketNeutral: string[] = [];
    while (this.check(TokenType.LEFT_BRACKET) && this.peek().value === '[') {
      const pair = this.parseOneDeukInlineBracketPair();
      this.mergeLanguageAttributes(structBracketLangs, pair.languageAttributes);
      structBracketNeutral.push(...pair.neutral);
    }

    const annotations = this.tryParseAnnotations();

    while (this.check(TokenType.LINE_COMMENT) || this.check(TokenType.BLOCK_COMMENT)) {
      this.advance();
    }

    this.expect(TokenType.LEFT_BRACE);

    const fields: DeukPackField[] = [];
    while (!this.check(TokenType.RIGHT_BRACE)) {
      if (this.check(TokenType.LINE_COMMENT) || this.check(TokenType.BLOCK_COMMENT)) {
        this.advance();
        continue;
      }

      const field = this.parseField();
      if (field) {
        fields.push(field);
      }
    }

    this.expect(TokenType.RIGHT_BRACE);

    const dpSchema = this.buildRecordDpSchema(name, fields);
    this.knownRecords.add(name);
    const result: DeukPackRecord = { name, fields, dpSchema, declarationKind };
    if (extendsName) result.extends = extendsName;
    if (structBracketNeutral.length) result.deukBracketAttributes = structBracketNeutral;
    if (docComment) {
      const parsed = this.parseDocCommentAndLanguageAttributes(docComment);
      if (parsed.docComment) result.docComment = parsed.docComment;
      if (Object.keys(structBracketLangs).length || parsed.languageAttributes) {
        result.languageAttributes = { ...structBracketLangs };
        this.mergeLanguageAttributes(result.languageAttributes, parsed.languageAttributes);
      }
    } else if (Object.keys(structBracketLangs).length) {
      result.languageAttributes = { ...structBracketLangs };
    }

    if (annotations) result.annotations = annotations;
    if (annotations && annotations['key']) {
      const raw = String(annotations['key']).replace(/^["']|["']$/g, '').trim();
      if (raw) {
        result.keyFieldNames = raw.split(',').map((s: string) => s.trim()).filter(Boolean);
      }
    }
    return result;
  }

  /** 예약 필드 ID: message<> 자동 주입 msgInfo (IDL에는 적지 않음, 코드젠에서만 사용). DEUKPACK_MESSAGE_INFO_KEYWORD §5. */
  private static readonly MSGINFO_FIELD_ID = 31000;

  /**
   * Parse message<id> name { fields } — 득팩 프로토콜 메시지.
   * IDL에는 사용자 필드만 적고, 파서가 예약 ID(31000)로 msgInfo 필드를 자동 주입.
   */
  private parseMessage(docComment?: string): DeukPackRecord {
    this.advance(); // consume 'message'
    this.expect(TokenType.LEFT_BRACKET);
    const msgIdStr = this.expect(TokenType.NUMBER).value;
    this.expect(TokenType.RIGHT_BRACKET);
    const rawName = this.expect(TokenType.IDENTIFIER).value;
    const name = this.currentNamespace ? `${this.currentNamespace}::${rawName}` : rawName;
    const msgBracketLangs: Record<string, string[]> = {};
    const msgBracketNeutral: string[] = [];
    while (this.deukMode && this.check(TokenType.LEFT_BRACKET) && this.peek().value === '[') {
      const pair = this.parseOneDeukInlineBracketPair();
      this.mergeLanguageAttributes(msgBracketLangs, pair.languageAttributes);
      msgBracketNeutral.push(...pair.neutral);
    }
    const annotations = this.tryParseAnnotations();

    while (this.check(TokenType.LINE_COMMENT) || this.check(TokenType.BLOCK_COMMENT)) {
      this.advance();
    }

    this.expect(TokenType.LEFT_BRACE);

    const userFields: DeukPackField[] = [];
    while (!this.check(TokenType.RIGHT_BRACE)) {
      if (this.check(TokenType.LINE_COMMENT) || this.check(TokenType.BLOCK_COMMENT)) {
        this.advance();
        continue;
      }
      const field = this.parseField();
      if (field) userFields.push(field);
    }

    this.expect(TokenType.RIGHT_BRACE);

    const syntheticMsgInfo = this.syntheticMsgInfoField(msgIdStr);
    const fields = [syntheticMsgInfo, ...userFields];

    const dpSchema = this.buildRecordDpSchema(name, fields);
    this.knownRecords.add(name);
    const result: DeukPackRecord = { name, fields, dpSchema, declarationKind: 'message' };
    if (msgBracketNeutral.length) result.deukBracketAttributes = msgBracketNeutral;
    if (docComment) {
      const parsed = this.parseDocCommentAndLanguageAttributes(docComment);
      if (parsed.docComment) result.docComment = parsed.docComment;
      if (Object.keys(msgBracketLangs).length || parsed.languageAttributes) {
        result.languageAttributes = { ...msgBracketLangs };
        this.mergeLanguageAttributes(result.languageAttributes, parsed.languageAttributes);
      }
    } else if (Object.keys(msgBracketLangs).length) {
      result.languageAttributes = { ...msgBracketLangs };
    }
    if (annotations) result.annotations = annotations;
    result.annotations = result.annotations ?? {};
    result.annotations['msgId'] = msgIdStr;
    return result;
  }

  /**
   * 외부 IDL(.thrift/.proto) 호환 전환 경로: message name { ... } (괄호 numeric ID 없음).
   * Thrift 및 Protobuf 파일의 message 정의를 내부 DeukPackAST로 변환한다.
   * MsgInfo 기본값·DefaultMessageId는 코드젠이 query_msg_id 등에서 보완하거나 0으로 둔다.
   */
  private parseProtocolXT(docComment?: string): DeukPackRecord {
    this.advance(); // consume 'message'
    const msgIdStr = '0';
    const rawName = this.expect(TokenType.IDENTIFIER).value;
    const name = this.currentNamespace ? `${this.currentNamespace}::${rawName}` : rawName;
    const legBracketLangs: Record<string, string[]> = {};
    const legBracketNeutral: string[] = [];
    while (this.deukMode && this.check(TokenType.LEFT_BRACKET) && this.peek().value === '[') {
      const pair = this.parseOneDeukInlineBracketPair();
      this.mergeLanguageAttributes(legBracketLangs, pair.languageAttributes);
      legBracketNeutral.push(...pair.neutral);
    }
    const annotations = this.tryParseAnnotations();

    while (this.check(TokenType.LINE_COMMENT) || this.check(TokenType.BLOCK_COMMENT)) {
      this.advance();
    }

    this.expect(TokenType.LEFT_BRACE);

    const userFields: DeukPackField[] = [];
    while (!this.check(TokenType.RIGHT_BRACE)) {
      if (this.check(TokenType.LINE_COMMENT) || this.check(TokenType.BLOCK_COMMENT)) {
        this.advance();
        continue;
      }
      const field = this.parseField();
      if (field) userFields.push(field);
    }

    this.expect(TokenType.RIGHT_BRACE);

    const syntheticMsgInfo = this.syntheticMsgInfoField(msgIdStr);
    const fields = [syntheticMsgInfo, ...userFields];

    const dpSchema = this.buildRecordDpSchema(name, fields);
    this.knownRecords.add(name);
    const result: DeukPackRecord = { name, fields, dpSchema, declarationKind: 'message' };
    if (legBracketNeutral.length) result.deukBracketAttributes = legBracketNeutral;
    if (docComment) {
      const parsed = this.parseDocCommentAndLanguageAttributes(docComment);
      if (parsed.docComment) result.docComment = parsed.docComment;
      if (Object.keys(legBracketLangs).length || parsed.languageAttributes) {
        result.languageAttributes = { ...legBracketLangs };
        this.mergeLanguageAttributes(result.languageAttributes, parsed.languageAttributes);
      }
    } else if (Object.keys(legBracketLangs).length) {
      result.languageAttributes = { ...legBracketLangs };
    }
    if (annotations) result.annotations = annotations;
    result.annotations = result.annotations ?? {};
    result.annotations['msgId'] = msgIdStr;
    return result;
  }

  /**
   * Parse table<rowType> = { version: "...", key?: "..." } — 득팩 테이블 정의.
   * Produces a synthetic struct named "table" with header + infos for existing codegen (IDeukMetaContainer).
   */
  private parseTableDefinition(): DeukPackRecord {
    this.advance(); // consume 'table'
    this.expect(TokenType.LEFT_BRACKET);
    const rowTypeName = this.expect(TokenType.IDENTIFIER).value;
    this.expect(TokenType.RIGHT_BRACKET);
    this.expect(TokenType.EQUALS);
    this.expect(TokenType.LEFT_BRACE);

    const annotations: { [key: string]: string } = {};
    let keyFieldNames: string[] | undefined;

    while (!this.check(TokenType.RIGHT_BRACE)) {
      const key = this.expect(TokenType.IDENTIFIER).value;
      this.expect(TokenType.COLON);
      if (this.check(TokenType.STRING_LITERAL)) {
        const val = this.advance().value;
        const unquoted = val.replace(/^["']|["']$/g, '').trim();
        if (key === 'version') annotations['version'] = unquoted;
        else if (key === 'key') keyFieldNames = [unquoted];
      } else if (this.check(TokenType.LEFT_BRACKET)) {
        this.advance();
        const list: string[] = [];
        while (!this.check(TokenType.RIGHT_BRACKET)) {
          const t = this.expect(TokenType.IDENTIFIER);
          list.push(t.value);
          if (this.check(TokenType.COMMA)) this.advance();
        }
        this.expect(TokenType.RIGHT_BRACKET);
        if (key === 'key') keyFieldNames = list;
      }
      if (this.check(TokenType.COMMA)) this.advance();
    }
    this.expect(TokenType.RIGHT_BRACE);

    // 테이블 헤더 타입명: 프로젝트 IDL에 해당 이름의 record/typedef 필요. 레거시 호환용 기본명.
    const headerFqn = this.currentNamespace ? `${this.currentNamespace}::MetaHeader` : 'MetaHeader';
    const rowFqn = this.currentNamespace ? `${this.currentNamespace}::${rowTypeName}` : rowTypeName;

    const headerSchema: DpSchemaField = {
      id: 1, name: 'header', wireType: DpWireType.Struct, recordType: headerFqn,
    };
    const infosSchema: DpSchemaField = {
      id: 2, name: 'infos', wireType: DpWireType.Map,
      keyType: { id: 0, name: '', wireType: DpWireType.Int64 },
      valueType: { id: 0, name: '', wireType: DpWireType.Struct, recordType: rowFqn },
    };

    const headerField: DeukPackField = { id: 1, name: 'header', schema: headerSchema, required: false };
    const infosField: DeukPackField = { id: 2, name: 'infos', schema: infosSchema, required: false };
    const fields = [headerField, infosField];
    const tableName = 'container';
    const tableFqn = this.currentNamespace ? `${this.currentNamespace}::${tableName}` : tableName;
    const dpSchema = this.buildRecordDpSchema(tableFqn, fields);
    this.knownRecords.add(tableFqn);

    const tableStruct: DeukPackRecord = {
      name: tableFqn,
      declarationKind: 'table',
      fields,
      dpSchema,
    };
    if (Object.keys(annotations).length) tableStruct.annotations = annotations;
    if (keyFieldNames?.length) tableStruct.keyFieldNames = keyFieldNames;
    return tableStruct;
  }

  /**
   * Parse field declaration. Deuk: id> [Attr]… type name [= default]. Legacy .thrift: id: [required|optional] type name [= default]
   */
  // .deuk: a reserved word is not a field name. The schema is the one place a model is named for every language
  // and format, so the name is changed there rather than escaped.
  private expectDeukFieldName(): string {
    const token = this.peek();
    if (token.type !== TokenType.IDENTIFIER && /^[A-Za-z_]\w*$/.test(token.value)) {
      throw new Error(
        `Reserved word "${token.value}" cannot be a field name at line ${token.line}, column ${token.column}: rename the field`,
      );
    }
    return this.expect(TokenType.IDENTIFIER).value;
  }

  // Legacy .thrift: a field name sits after its type, so a word the lexer keeps as a keyword (`set`, `i8`) is
  // still a name here (schemas written for Thrift, whose reserved words are its own).
  private expectFieldName(): string {
    const token = this.peek();
    if (token.type !== TokenType.IDENTIFIER && /^[A-Za-z_]\w*$/.test(token.value)) {
      this.advance();
      return token.value;
    }
    return this.expect(TokenType.IDENTIFIER).value;
  }

  private parseField(): DeukPackField | null {
    const rawComment = this.collectLeadingComments();

    if (this.check(TokenType.RIGHT_BRACE)) {
      return null;
    }

    const id = parseInt(this.expect(TokenType.NUMBER).value);

    if (this.deukMode) {
      this.expect(TokenType.RIGHT_BRACKET); // '>'
      const inlineLangs: Record<string, string[]> = {};
      const inlineNeutral: string[] = [];
      while (this.check(TokenType.LEFT_BRACKET) && this.peek().value === '[') {
        const pair = this.parseOneDeukInlineBracketPair();
        this.mergeLanguageAttributes(inlineLangs, pair.languageAttributes);
        inlineNeutral.push(...pair.neutral);
      }
      let presence: DeukPackPresence = 'implicit';
      if (this.check(TokenType.REQUIRED)) {
        presence = 'required';
        this.advance();
      } else if (this.check(TokenType.OPTIONAL)) {
        presence = 'optional';
        this.advance();
      }
      const typeSpec = this.parseType();
      const name = this.expectDeukFieldName();
      let defaultValue: unknown = undefined;
      if (this.check(TokenType.EQUALS)) {
        this.advance();
        defaultValue = this.parseDefaultValue();
      }
      if (this.check(TokenType.COMMA)) this.advance();
      if (this.check(TokenType.SEMICOLON)) this.advance();
      const schema = buildFieldSchema(id, name, typeSpec, this.typeContext(), defaultValue);
      const result: DeukPackField = {
        id, name, schema, required: presence === 'required', presence,
      };
      if (rawComment) {
        const parsed = this.parseDocCommentAndLanguageAttributes(rawComment);
        if (parsed.docComment) result.docComment = parsed.docComment;
        if (Object.keys(inlineLangs).length || parsed.languageAttributes) {
          result.languageAttributes = { ...inlineLangs };
          this.mergeLanguageAttributes(result.languageAttributes, parsed.languageAttributes);
        }
      } else if (Object.keys(inlineLangs).length) {
        result.languageAttributes = { ...inlineLangs };
      }
      if (inlineNeutral.length) result.deukBracketAttributes = inlineNeutral;
      return result;
    }

    this.expect(TokenType.COLON);
    const inlineLangs: Record<string, string[]> = {};
    const inlineNeutral: string[] = [];
    while (this.check(TokenType.LEFT_BRACKET) && this.peek().value === '[') {
      const pair = this.parseOneDeukInlineBracketPair();
      this.mergeLanguageAttributes(inlineLangs, pair.languageAttributes);
      inlineNeutral.push(...pair.neutral);
    }

    let presence: DeukPackPresence = 'implicit';
    if (this.check(TokenType.REQUIRED)) {
      presence = 'required';
      this.advance();
    } else if (this.check(TokenType.OPTIONAL)) {
      presence = 'optional';
      this.advance();
    }
    const typeSpec = this.parseType();
    const name = this.expectFieldName();
    const annotations = this.tryParseAnnotations();
    let defaultValue: unknown = undefined;
    if (this.check(TokenType.EQUALS)) {
      this.advance();
      defaultValue = this.parseDefaultValue();
    }
    if (this.check(TokenType.COMMA)) this.advance();
    if (this.check(TokenType.SEMICOLON)) this.advance();
    const schema = buildFieldSchema(id, name, typeSpec, this.typeContext(), defaultValue);
    const result: DeukPackField = {
      id, name, schema, required: presence === 'required', presence,
    };
    if (rawComment) {
      const parsed = this.parseDocCommentAndLanguageAttributes(rawComment);
      if (parsed.docComment) result.docComment = parsed.docComment;
      if (Object.keys(inlineLangs).length || parsed.languageAttributes) {
        result.languageAttributes = { ...inlineLangs };
        this.mergeLanguageAttributes(result.languageAttributes, parsed.languageAttributes);
      }
    } else if (Object.keys(inlineLangs).length) {
      result.languageAttributes = { ...inlineLangs };
    }
    if (annotations) result.annotations = annotations;
    return result;
  }

  /** Rebuild source fragment for bracket bodies; string literals need quotes for `[c#: Obsolete("x")]`. */
  private deukBracketTokenFragment(t: DeukPackToken): string {
    if (t.type === TokenType.STRING_LITERAL) {
      return JSON.stringify(t.value);
    }
    return t.value;
  }

  /** Collect inner text until `]` at parenthesis depth 0 (bracket body for `[c#: …]` and `:value`). */
  private consumeDeukBracketInnerUntilRightBracket(): string {
    let depth = 0;
    let s = '';
    while (!this.isAtEnd()) {
      if (this.check(TokenType.RIGHT_BRACKET) && depth === 0) {
        return s;
      }
      if (this.check(TokenType.LEFT_PAREN)) {
        depth++;
        s += '(';
        this.advance();
        continue;
      }
      if (this.check(TokenType.RIGHT_PAREN)) {
        depth--;
        s += ')';
        this.advance();
        continue;
      }
      const t = this.advance();
      s += this.deukBracketTokenFragment(t);
    }
    const cur = this.peek();
    throw new Error(`Unclosed '[' attribute at line ${cur.line}, column ${cur.column}`);
  }

  /** First token of `[name…]` — `table` etc. are keywords, not IDENTIFIER. */
  private parseDeukBracketFirstName(): string {
    const t = this.peek();
    if (
      t.type === TokenType.IDENTIFIER ||
      t.type === TokenType.TABLE ||
      t.type === TokenType.RECORD ||
      t.type === TokenType.ENTITY ||
      t.type === TokenType.REQUIRED ||
      t.type === TokenType.OPTIONAL
    ) {
      return this.advance().value;
    }
    throw new Error(
      `Expected name token in '[]' attribute, got ${t.type} (value: "${t.value}") at line ${t.line}, column ${t.column}`
    );
  }

  private neutralDeukBracketBaseName(piece: string): string {
    const head = piece.split(':')[0] ?? piece;
    return (head.split('(')[0] ?? head).trim().toLowerCase();
  }

  /**
   * Parse one `[…]` block in .deuk: `[c#: …]` / `[csharp: …]` → csharp; neutral tags → neutral; else → csharpAttributes shape.
   */
  private parseOneDeukInlineBracketPair(): { languageAttributes: Record<string, string[]>; neutral: string[] } {
    this.expect(TokenType.LEFT_BRACKET);
    const languageAttributes: Record<string, string[]> = {};
    const neutral: string[] = [];
    const first = this.parseDeukBracketFirstName();
    const firstLower = first.toLowerCase();

    if (DeukPackASTBuilder.NON_OFFICIAL_BRACKET_SKIP_FIRST.has(firstLower)) {
      this.consumeDeukBracketInnerUntilRightBracket();
      this.expect(TokenType.RIGHT_BRACKET);
      return { languageAttributes, neutral };
    }

    if (this.check(TokenType.COLON) && !DeukPackASTBuilder.NEUTRAL_DEUK_BRACKET_NAMES.has(firstLower)) {
      this.advance();
      const inner = this.consumeDeukBracketInnerUntilRightBracket().trim();
      this.expect(TokenType.RIGHT_BRACKET);
      
      let lang = firstLower;
      if (lang === 'csharp' || lang === 'c#' || lang === 'cs') lang = 'csharp';
      
      if (!languageAttributes[lang]) languageAttributes[lang] = [];
      languageAttributes[lang]!.push(`[${inner}]`);
      return { languageAttributes, neutral };
    }

    if (DeukPackASTBuilder.NON_OFFICIAL_BRACKET_SKIP_FIRST.has(firstLower)) {
      if (this.check(TokenType.COLON)) {
        this.advance();
        this.consumeDeukBracketInnerUntilRightBracket();
      }
      if (this.check(TokenType.LEFT_PAREN)) {
        this.advance();
        while (!this.check(TokenType.RIGHT_PAREN) && !this.isAtEnd()) {
          this.advance();
        }
        if (this.check(TokenType.RIGHT_PAREN)) this.advance();
      }
      this.expect(TokenType.RIGHT_BRACKET);
      return { languageAttributes: {}, neutral: [] };
    }

    let piece = first;
    if (this.check(TokenType.COLON)) {
      this.advance();
      piece += ':';
      piece += this.consumeDeukBracketInnerUntilRightBracket();
    }
    if (this.check(TokenType.LEFT_PAREN)) {
      this.advance();
      piece += '(';
      while (!this.check(TokenType.RIGHT_PAREN) && !this.isAtEnd()) {
        const t = this.advance();
        piece += this.deukBracketTokenFragment(t);
      }
      if (this.check(TokenType.RIGHT_PAREN)) {
        this.advance();
        piece += ')';
      }
    }
    this.expect(TokenType.RIGHT_BRACKET);

    const base = this.neutralDeukBracketBaseName(piece);
    if (DeukPackASTBuilder.NEUTRAL_DEUK_BRACKET_NAMES.has(base)) {
      neutral.push(piece);
    } else {
      if (!languageAttributes['csharp']) languageAttributes['csharp'] = [];
      languageAttributes['csharp']!.push(`[${piece}]`);
    }
    return { languageAttributes, neutral };
  }

  private mergeLanguageAttributes(target: Record<string, string[]>, source?: Record<string, string[]>) {
    if (!source) return;
    for (const [lang, attrs] of Object.entries(source)) {
      if (!target[lang]) target[lang] = [];
      target[lang].push(...attrs);
    }
  }


  /**
   * Parse type declaration
   */
  /**
   * Token sequence → TypeSpec (SSOT 정합).
   * TypeSpec은 typeBuilder의 입력 형태이며 자체 type 시스템이 아니라 lexer-output을 SSOT에 전달하는 명세이다.
   * IDL alias normalize는 lexer가 이미 수행했으므로 본 함수는 정식 TokenType만 받는다.
   */
  private parseType(): TypeSpec {
    const token = this.peek();
    switch (token.type) {
      case TokenType.BOOL:
      case TokenType.BYTE:
      case TokenType.SBYTE:
      case TokenType.I16:
      case TokenType.U16:
      case TokenType.I32:
      case TokenType.U32:
      case TokenType.I64:
      case TokenType.U64:
      case TokenType.FLOAT:
      case TokenType.DOUBLE:
      case TokenType.STRING:
      case TokenType.BINARY:
      // logical 타입 (Ticket 741 SCOPE 정정 #2). typeBuilder가 backing wire+logicalType로 매핑.
      case TokenType.DATETIME:
      case TokenType.TIMESTAMP:
      case TokenType.DATE:
      case TokenType.TIME:
      case TokenType.DECIMAL:
      case TokenType.NUMERIC: {
        this.advance();
        return { kind: 'primitive', token: token.type };
      }
      // tablelink<Table, KeyField>: a row reference carried on the int64 wire.
      case TokenType.TABLELINK: {
        this.advance();
        if (this.check(TokenType.LEFT_BRACKET)) {
          this.advance();
          this.parseIdentifierTypeSpec();
          this.expect(TokenType.COMMA);
          this.expect(TokenType.IDENTIFIER);
          this.expect(TokenType.RIGHT_BRACKET);
        }
        return { kind: 'primitive', token: token.type };
      }
      case TokenType.IDENTIFIER:
        return this.parseIdentifierTypeSpec();
      case TokenType.LIST:
        return this.parseListTypeSpec();
      case TokenType.ARRAY:
        return this.parseArrayTypeSpec();
      case TokenType.SET:
        return this.parseSetTypeSpec();
      case TokenType.MAP:
        return this.parseMapTypeSpec();
      default:
        throw new Error(`Unexpected token: ${token.type}`);
    }
  }

  private parseIdentifierTypeSpec(): TypeSpec {
    let typeName = this.expect(TokenType.IDENTIFIER).value;
    while (this.check(TokenType.DOT) || this.check(TokenType.COLON)) {
      if (this.check(TokenType.DOT)) this.advance();
      else { this.advance(); this.expect(TokenType.COLON); }
      const nextPart = this.expect(TokenType.IDENTIFIER).value;
      typeName += '::' + nextPart;
    }
    return { kind: 'identifier', name: typeName };
  }

  private parseListTypeSpec(): TypeSpec {
    this.advance(); // consume 'list'
    this.expect(TokenType.LEFT_BRACKET);
    const element = this.parseType();
    this.expect(TokenType.RIGHT_BRACKET);
    return { kind: 'list', element };
  }

  private parseArrayTypeSpec(): TypeSpec {
    // array<elem, size> — wire는 list와 동일. size 정보는 schema에 미반영 (필요 시 향후 별도 슬롯).
    this.advance(); // consume 'array'
    this.expect(TokenType.LEFT_BRACKET);
    const element = this.parseType();
    this.expect(TokenType.COMMA);
    this.expect(TokenType.NUMBER); // size consumed
    this.expect(TokenType.RIGHT_BRACKET);
    return { kind: 'list', element };
  }

  private parseSetTypeSpec(): TypeSpec {
    this.advance(); // consume 'set'
    this.expect(TokenType.LEFT_BRACKET);
    const element = this.parseType();
    this.expect(TokenType.RIGHT_BRACKET);
    return { kind: 'set', element };
  }

  private parseMapTypeSpec(): TypeSpec {
    this.advance(); // consume 'map'
    this.expect(TokenType.LEFT_BRACKET);
    const key = this.parseType();
    this.expect(TokenType.COMMA);
    const value = this.parseType();
    this.expect(TokenType.RIGHT_BRACKET);
    return { kind: 'map', key, value };
  }

  /**
   * Parse default value
   */
  private parseDefaultValue(): any {
    const token = this.peek();

    switch (token.type) {
      case TokenType.NUMBER:
        this.advance();
        return parseDeukNumericLiteral(token.value);
      case TokenType.STRING_LITERAL:
        this.advance();
        return token.value;
      case TokenType.BOOLEAN:
        this.advance();
        return token.value === 'true';
      case TokenType.IDENTIFIER:
        return this.parseIdentifierDefaultValue();
      case TokenType.LEFT_BRACE:
        return this.parseObjectDefaultValue();
      case TokenType.LEFT_BRACKET:
        return this.parseArrayDefaultValue();
      default:
        throw new Error(`Unexpected default value: ${token.type}`);
    }
  }

  /**
   * Parse identifier default value (handles namespaced values; . or :: in .deuk, stored as . in AST)
   */
  private parseIdentifierDefaultValue(): string {
    let value = this.expect(TokenType.IDENTIFIER).value;

    while (this.check(TokenType.DOT) || this.check(TokenType.COLON)) {
      if (this.check(TokenType.DOT)) this.advance();
      else { this.advance(); this.expect(TokenType.COLON); }
      const nextPart = this.expect(TokenType.IDENTIFIER).value;
      value += '.' + nextPart;
    }

    return value;
  }

  /**
   * Parse array default value (handles values like [{"weight":30}, {"weight":30}] or [])
   */
  private parseArrayDefaultValue(): any[] {
    this.expect(TokenType.LEFT_BRACKET);

    // Handle empty array []
    if (this.check(TokenType.RIGHT_BRACKET)) {
      this.advance();
      return [];
    }

    // Parse array content
    const arr: any[] = [];

    while (!this.check(TokenType.RIGHT_BRACKET) && !this.isAtEnd()) {
      // Skip whitespace and comments
      if (this.check(TokenType.LINE_COMMENT) || this.check(TokenType.BLOCK_COMMENT)) {
        this.advance();
        continue;
      }

      // Parse array element
      let element: any = undefined;
      if (this.check(TokenType.STRING_LITERAL)) {
        element = this.expect(TokenType.STRING_LITERAL).value;
      } else if (this.check(TokenType.NUMBER)) {
        element = parseDeukNumericLiteral(this.expect(TokenType.NUMBER).value);
      } else if (this.check(TokenType.BOOLEAN)) {
        element = this.expect(TokenType.BOOLEAN).value === 'true';
      } else if (this.check(TokenType.LEFT_BRACE)) {
        element = this.parseObjectDefaultValue();
      } else if (this.check(TokenType.LEFT_BRACKET)) {
        element = this.parseArrayDefaultValue();
      }

      if (element !== undefined) {
        arr.push(element);
      }

      // Skip comma if present
      if (this.check(TokenType.COMMA)) {
        this.advance();
      }
    }

    this.expect(TokenType.RIGHT_BRACKET);
    return arr;
  }

  /**
   * Parse object default value (handles values like { "version": 20250802 } or {})
   */
  private parseObjectDefaultValue(): any {
    this.expect(TokenType.LEFT_BRACE);

    // Handle empty object {}
    if (this.check(TokenType.RIGHT_BRACE)) {
      this.advance();
      return {};
    }

    // Parse object content
    const obj: any = {};

    while (!this.check(TokenType.RIGHT_BRACE) && !this.isAtEnd()) {
      // Skip whitespace and comments
      if (this.check(TokenType.LINE_COMMENT) || this.check(TokenType.BLOCK_COMMENT)) {
        this.advance();
        continue;
      }

      // Parse key-value pairs
      if (this.check(TokenType.STRING_LITERAL)) {
        const key = this.expect(TokenType.STRING_LITERAL).value;

        // Skip colon
        if (this.check(TokenType.COLON)) {
          this.advance();
        }

        // Parse value (string, number, boolean, object, or identifier e.g. id_e.req_login)
        let value: any = undefined;
        if (this.check(TokenType.STRING_LITERAL)) {
          value = this.expect(TokenType.STRING_LITERAL).value;
        } else if (this.check(TokenType.NUMBER)) {
          value = parseDeukNumericLiteral(this.expect(TokenType.NUMBER).value);
        } else if (this.check(TokenType.BOOLEAN)) {
          value = this.expect(TokenType.BOOLEAN).value === 'true';
        } else if (this.check(TokenType.LEFT_BRACE)) {
          value = this.parseObjectDefaultValue();
        } else if (this.check(TokenType.IDENTIFIER)) {
          value = this.parseIdentifierDefaultValue();
        }

        obj[key] = value;

        // Skip comma if present
        if (this.check(TokenType.COMMA)) {
          this.advance();
        }
      } else {
        this.advance(); // Skip unknown tokens
      }
    }

    if (this.check(TokenType.RIGHT_BRACE)) {
      this.advance();
    }

    return obj;
  }

  /**
   * Parse enum declaration
   */
  private parseEnum(docComment?: string): DeukPackEnum {
    this.advance(); // consume 'enum'

    const rawName = this.expect(TokenType.IDENTIFIER).value;
    const name = this.currentNamespace ? `${this.currentNamespace}::${rawName}` : rawName;
    const annotations = this.tryParseAnnotations();
    this.expect(TokenType.LEFT_BRACE);

    const values: { [key: string]: number | bigint } = {};
    const valueComments: { [key: string]: string } = {};
    const valueTexts: { [key: string]: string } = {};
    let currentValue: number | bigint = 0;

    while (!this.check(TokenType.RIGHT_BRACE)) {
      const memberComment = this.collectLeadingComments();
      if (this.check(TokenType.RIGHT_BRACE)) break;

      const enumName = this.expect(TokenType.IDENTIFIER).value;

      if (this.check(TokenType.EQUALS)) {
        this.advance();
        currentValue = parseDeukNumericLiteral(this.expect(TokenType.NUMBER).value);
      }

      values[enumName] = currentValue;
      // a string after the member is its text: what the json format reads and writes for it
      if (this.check(TokenType.STRING_LITERAL)) valueTexts[enumName] = this.advance().value;
      if (memberComment) valueComments[enumName] = memberComment;
      currentValue++;

      if (this.check(TokenType.COMMA)) this.advance();
      while (this.check(TokenType.WHITESPACE) || this.check(TokenType.NEWLINE)) {
        this.advance();
      }
    }

    this.expect(TokenType.RIGHT_BRACE);

    // Register enum FQN to typeBuilder context — 같은 namespace 내 후행 record가 본 enum 참조 시 즉시 해소.
    this.knownEnums.add(name);

    const result: DeukPackEnum = { name, values };
    if (docComment) {
      const parsed = this.parseDocCommentAndLanguageAttributes(docComment);
      if (parsed.docComment) result.docComment = parsed.docComment;
      if (parsed.languageAttributes) result.languageAttributes = parsed.languageAttributes;
    }
    if (Object.keys(valueComments).length) result.valueComments = valueComments;
    if (Object.keys(valueTexts).length) result.valueTexts = valueTexts;
    if (annotations) result.annotations = annotations;
    return result;
  }

  /**
   * Parse service declaration
   */
  private parseService(docComment?: string): DeukPackService {
    this.advance(); // consume 'service'

    const rawName = this.expect(TokenType.IDENTIFIER).value;
    const name = this.currentNamespace ? `${this.currentNamespace}::${rawName}` : rawName;
    const annotations = this.tryParseAnnotations();
    this.expect(TokenType.LEFT_BRACE);

    const methods: DeukPackMethod[] = [];

    while (!this.check(TokenType.RIGHT_BRACE)) {
      if (this.check(TokenType.LINE_COMMENT) || this.check(TokenType.BLOCK_COMMENT)) {
        this.advance(); // skip comments
        continue;
      }
      methods.push(this.parseServiceMethod());
      if (this.check(TokenType.COMMA) || this.check(TokenType.SEMICOLON)) {
        this.advance();
      }
    }

    this.expect(TokenType.RIGHT_BRACE);

    const result: DeukPackService = { name, methods };
    if (docComment) result.docComment = docComment;
    if (annotations) result.annotations = annotations;
    return result;
  }

  /**
   * Parse a single service method: returnType methodName( [ params ] )
   */
  private parseServiceMethod(): DeukPackMethod {
    const returnSpec = this.parseType();
    const methodName = this.expect(TokenType.IDENTIFIER).value;
    this.expect(TokenType.LEFT_PAREN);
    const parameters: DeukPackField[] = [];
    while (this.check(TokenType.NUMBER) && !this.isAtEnd()) {
      const idToken = this.advance();
      const fieldId = typeof idToken.value === 'number' ? idToken.value : parseInt(String(idToken.value), 10);
      if (this.check(TokenType.COLON)) this.advance();
      const paramSpec = this.parseType();
      const paramName = this.expect(TokenType.IDENTIFIER).value;
      const paramSchema = buildFieldSchema(fieldId, paramName, paramSpec, this.typeContext());
      parameters.push({ id: fieldId, name: paramName, schema: paramSchema, required: true });
      if (this.check(TokenType.COMMA)) this.advance();
    }
    if (this.check(TokenType.RIGHT_PAREN)) this.advance();
    // returnSchema는 id=0/name="" inner schema 형태 — buildTypeSchema 결과를 DpSchemaField로 박는다.
    const returnInner = buildTypeSchema(returnSpec, this.typeContext());
    const returnSchema: DpSchemaField = {
      id: 0, name: '',
      wireType: returnInner.wireType,
      ...(returnInner.elementType !== undefined ? { elementType: returnInner.elementType } : {}),
      ...(returnInner.keyType !== undefined ? { keyType: returnInner.keyType } : {}),
      ...(returnInner.valueType !== undefined ? { valueType: returnInner.valueType } : {}),
      ...(returnInner.recordType !== undefined ? { recordType: returnInner.recordType } : {}),
      ...(returnInner.enumType !== undefined ? { enumType: returnInner.enumType } : {}),
    };
    return { name: methodName, returnSchema, parameters, oneway: false };
  }

  /**
   * Parse include statement
   */
  private parseInclude(): string {
    this.advance(); // consume 'include'
    const fileName = this.expect(TokenType.STRING_LITERAL).value;
    // Include statements don't require semicolons
    return fileName;
  }
 
  /**
   * Parse using statement: using namespace_path
   */
  private parseUsing(): string {
    this.advance(); // consume 'using'
    
    // Check if next is 'namespace' (optional for now, but good for explicit syntax)
    if (this.check(TokenType.NAMESPACE)) {
      this.advance();
    }
    
    let name = this.expect(TokenType.IDENTIFIER).value;
    while (this.check(TokenType.DOT) || this.check(TokenType.COLON)) {
      if (this.check(TokenType.DOT)) {
        this.advance();
      } else {
        this.advance();
        this.expect(TokenType.COLON);
      }
      name += '::' + this.expect(TokenType.IDENTIFIER).value;
    }
    
    if (this.check(TokenType.SEMICOLON)) this.advance();
    return name;
  }

  /**
   * Parse typedef declaration
   */
  private parseTypedef(docComment?: string): { name: string; schema: DpSchemaField; docComment?: string; annotations?: Record<string, string>; sourceFile?: string } {
    this.advance(); // consume 'typedef'

    const typeSpec = this.parseType();
    const rawName = this.expect(TokenType.IDENTIFIER).value;
    const name = this.currentNamespace ? `${this.currentNamespace}::${rawName}` : rawName;
    const annotations = this.tryParseAnnotations();
    const schema = buildFieldSchema(0, name, typeSpec, this.typeContext());

    const result: { name: string; schema: DpSchemaField; docComment?: string; annotations?: Record<string, string> } = { name, schema };
    if (docComment) result.docComment = docComment;
    if (annotations) result.annotations = annotations;
    return result;
  }

  /**
   * Parse const declaration
   */
  private parseConst(docComment?: string): { name: string; schema: DpSchemaField; value: unknown; docComment?: string; annotations?: Record<string, string>; sourceFile?: string } {
    this.advance(); // consume 'const'

    const typeSpec = this.parseType();
    const name = this.expect(TokenType.IDENTIFIER).value;
    const annotations = this.tryParseAnnotations();
    this.expect(TokenType.EQUALS);
    const value = this.parseDefaultValue();
    const schema = buildFieldSchema(0, name, typeSpec, this.typeContext());

    const result: { name: string; schema: DpSchemaField; value: unknown; docComment?: string; annotations?: Record<string, string> } = { name, schema, value };
    if (docComment) result.docComment = docComment;
    if (annotations) result.annotations = annotations;
    return result;
  }


  /**
   * Check if current token matches expected type
   */
  private check(type: TokenType): boolean {
    if (this.isAtEnd()) return false;
    return this.peek().type === type;
  }

  /**
   * Expect token of specific type and advance
   */
  private expect(type: TokenType): DeukPackToken {
    if (this.check(type)) {
      return this.advance();
    }
    const current = this.peek();
    throw new Error(`Expected ${type}, got ${current.type} (value: "${current.value}") at line ${current.line}, column ${current.column}`);
  }

  /**
   * Advance and return current token
   */
  private advance(): DeukPackToken {
    if (!this.isAtEnd()) {
      this.position++;
    }
    return this.previous();
  }

  /**
   * Get current token without advancing
   */
  private peek(): DeukPackToken {
    return this.tokens[this.position] || { type: TokenType.EOF, value: '', position: 0, line: 0, column: 0 };
  }

  /**
   * Get previous token
   */
  private previous(): DeukPackToken {
    return this.tokens[this.position - 1] || { type: TokenType.EOF, value: '', position: 0, line: 0, column: 0 };
  }

  /**
   * Check if at end of tokens
   */
  private isAtEnd(): boolean {
    return this.peek().type === TokenType.EOF;
  }
}
