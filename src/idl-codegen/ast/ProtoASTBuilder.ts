/**
 * Protocol Buffers (.proto) AST builder. Builds DeukPackAST from ProtoLexer tokens.
 * message → struct, enum → enum, package → namespace; field number and type mapping to wire format.
 */

import {
  DeukPackAST,
  DeukPackRecord,
  DeukPackField,
  DeukPackEnum,
  DeukPackNamespace,
  DeukPackPresence
} from '../types/DeukPackASTTypes';
import { ProtoToken, ProtoTokenType } from '../proto/ProtoTypes';
import { DpSchemaField, DpWireType, makeDpRecordSchema } from '../core-types/DeukProtocolCore';

const PROTO_TYPE_TO_DEUKPACK: Record<string, string> = {
  int32: 'int32', int64: 'int64', uint32: 'uint32', uint64: 'uint64',
  sint32: 'int32', sint64: 'int64', fixed32: 'uint32', fixed64: 'uint64',
  sfixed32: 'int32', sfixed64: 'int64',
  float: 'float', double: 'double',
  string: 'string', bytes: 'binary', bool: 'bool'
};

/** deuk primitive type token → SSOT wireType. */
const DEUKPACK_PRIMITIVE_TO_WIRE: Record<string, DpWireType> = {
  bool: DpWireType.Bool,
  byte: DpWireType.Byte,
  sbyte: DpWireType.SByte,
  int16: DpWireType.Int16,
  uint16: DpWireType.UInt16,
  int32: DpWireType.Int32,
  uint32: DpWireType.UInt32,
  int64: DpWireType.Int64,
  uint64: DpWireType.UInt64,
  float: DpWireType.Float,
  double: DpWireType.Double,
  string: DpWireType.String,
  binary: DpWireType.Binary,
};

/**
 * Type intent captured while parsing a proto field. SSOT DpSchemaField is built
 * in a finalize pass once all enums are known, so identifier references can be
 * classified as enum vs record correctly.
 */
type ProtoTypeIntent =
  | { kind: 'primitive'; deukToken: string }
  | { kind: 'identifier'; name: string }
  | { kind: 'list'; element: ProtoTypeIntent }
  | { kind: 'map'; key: ProtoTypeIntent; value: ProtoTypeIntent };

export class ProtoASTBuilder {
  private tokens: ProtoToken[] = [];
  private position: number = 0;
  private currentFile: string = '';
  private proto3 = false;
  private nameStack: string[] = [];
  private currentNamespace: string = '';
  /** field → captured type intent; resolved to DpSchemaField in finalize pass. */
  private fieldTypeIntent: WeakMap<DeukPackField, ProtoTypeIntent> = new WeakMap();

  // `defaultNamespace`: the namespace of a file with no `package` line. protobuf puts every package-less file
  // in one shared package, so the loader passes the same name for all of them.
  build(tokens: ProtoToken[], fileName: string, options: { defaultNamespace?: string } = {}): DeukPackAST {
    this.tokens = tokens;
    this.position = 0;
    this.currentFile = fileName;
    this.nameStack = [];
    this.currentNamespace = options.defaultNamespace ?? '';
    this.fieldTypeIntent = new WeakMap();
    // `syntax = "proto3";` or none (proto2): decides a repeated scalar's packed default
    const syntaxAt = tokens.findIndex((t) => t.type === ProtoTokenType.SYNTAX);
    this.proto3 = syntaxAt >= 0 && tokens.slice(syntaxAt + 1, syntaxAt + 4).some((t) => /proto3/.test(t.value));

    const ast: DeukPackAST = {
      namespaces: [],
      records: [],
      enums: [],
      services: [],
      typedefs: [],
      constants: [],
      includes: [],
      usings: []
    };
    if (this.currentNamespace) {
      ast.namespaces.push({ language: '*', name: this.currentNamespace, sourceFile: fileName });
    }

    while (!this.isAtEnd()) {
      this.skipIgnoredTokens();
      if (this.isAtEnd()) break;

      const t = this.peek();
      switch (t.type) {
        case ProtoTokenType.PACKAGE: {
          const ns = this.parsePackage();
          ns.sourceFile = this.currentFile;
          // a package line replaces the default namespace of a package-less file
          ast.namespaces = ast.namespaces.filter((entry) => entry.sourceFile !== this.currentFile);
          ast.namespaces.push(ns);
          this.currentNamespace = ns.name;
          break;
        }
        case ProtoTokenType.MESSAGE:
          this.parseMessage(ast);
          break;
        case ProtoTokenType.ENUM:
          this.parseEnum(ast);
          break;
        case ProtoTokenType.IMPORT:
          ast.includes.push(this.parseImport());
          break;
        case ProtoTokenType.SERVICE:
          ast.services.push(this.parseService());
          break;
        case ProtoTokenType.IDENTIFIER:
          if (this.isWord('extend')) {
            this.parseExtend();
            break;
          }
          this.advance();
          break;
        case ProtoTokenType.EOF:
          this.finalizeSchemas(ast);
          return ast;
        default:
          this.advance();
          break;
      }
    }
    this.finalizeSchemas(ast);
    return ast;
  }

  /**
   * Build SSOT DpSchemaField for every field and record dpSchema, now that all
   * enums in the file are known. Identifier references map to enumType when the
   * name matches a parsed enum, otherwise recordType (proto message reference).
   */
  private finalizeSchemas(ast: DeukPackAST): void {
    const enumNames = new Set(ast.enums.map((e) => e.name));

    const intentToSchema = (intent: ProtoTypeIntent, id: number, name: string): DpSchemaField => {
      switch (intent.kind) {
        case 'primitive': {
          const wire = DEUKPACK_PRIMITIVE_TO_WIRE[intent.deukToken];
          if (wire === undefined) throw new Error(`[ProtoASTBuilder] no SSOT wireType for proto type: ${intent.deukToken}`);
          return { id, name, wireType: wire };
        }
        case 'identifier': {
          const resolved = enumNames.has(intent.name) ? intent.name : this.qualify(intent.name);
          if (enumNames.has(resolved)) {
            return { id, name, wireType: DpWireType.Int32, enumType: resolved };
          }
          return { id, name, wireType: DpWireType.Struct, recordType: intent.name };
        }
        case 'list':
          return { id, name, wireType: DpWireType.List, elementType: intentToSchema(intent.element, 0, '') };
        case 'map':
          return {
            id, name, wireType: DpWireType.Map,
            keyType: intentToSchema(intent.key, 0, ''),
            valueType: intentToSchema(intent.value, 0, ''),
          };
      }
    };

    for (const record of ast.records) {
      for (const field of record.fields) {
        const intent = this.fieldTypeIntent.get(field);
        if (!intent) throw new Error(`[ProtoASTBuilder] missing type intent for field ${record.name}.${field.name}`);
        field.schema = intentToSchema(intent, field.id, field.name);
      }
      record.dpSchema = makeDpRecordSchema(record.name, record.fields.map((f) => f.schema));
    }
    for (const extension of this.extensions) {
      for (const field of extension.fields) {
        const intent = this.fieldTypeIntent.get(field);
        if (!intent) throw new Error(`[ProtoASTBuilder] missing type intent for extension field ${extension.target}.${field.name}`);
        field.schema = intentToSchema(intent, field.id, field.name);
      }
    }
    if (this.extensions.length > 0) ast.protoExtensions = [...this.extensions];
  }

  private skipIgnoredTokens(): void {
    while (!this.isAtEnd()) {
      const t = this.peek();
      if (t.type === ProtoTokenType.SYNTAX || t.type === ProtoTokenType.OPTION || t.type === ProtoTokenType.SEMICOLON) {
        this.skipToNextStatement();
        continue;
      }
      if (t.type === ProtoTokenType.LINE_COMMENT || t.type === ProtoTokenType.BLOCK_COMMENT) {
        // We skip stand-alone comments here, but they will be picked up by consumeLeadingComment
        this.advance();
        continue;
      }
      break;
    }
  }

  private consumeLeadingComment(): string | undefined {
    let pos = this.position - 1;
    const comments: string[] = [];
    while (pos >= 0) {
      const t = this.tokens[pos];
      if (!t) break;
      if (t.type === ProtoTokenType.LINE_COMMENT || t.type === ProtoTokenType.BLOCK_COMMENT) {
        comments.unshift(t.value.trim());
        pos--;
      } else if (t.type === ProtoTokenType.SEMICOLON || t.type === ProtoTokenType.LEFT_BRACE || t.type === ProtoTokenType.RIGHT_BRACE || t.type === ProtoTokenType.RIGHT_ANGLE) {
        break;
      } else {
        // Any other non-whitespace token breaks the block of potential doc comments
        break;
      }
    }
    return comments.length > 0 ? comments.join('\n') : undefined;
  }

  private peek(): ProtoToken {
    const t = this.tokens[this.position];
    if (t) return t;
    const last = this.tokens[this.tokens.length - 1];
    return last ?? { type: ProtoTokenType.EOF, value: '', position: 0, line: 1, column: 1 };
  }

  private advance(): ProtoToken {
    const t = this.tokens[this.position];
    if (this.position < this.tokens.length) this.position++;
    const fallback: ProtoToken = { type: ProtoTokenType.EOF, value: '', position: 0, line: 1, column: 1 };
    return t ?? this.tokens[this.tokens.length - 1] ?? fallback;
  }

  private isAtEnd(): boolean {
    return this.position >= this.tokens.length || this.peek().type === ProtoTokenType.EOF;
  }

  // A comment is never syntax: one between two tokens (`enum Name // note` then `{` on the next line) is passed over.
  private skipComments(): void {
    while (!this.isAtEnd()) {
      const type = this.peek().type;
      if (type !== ProtoTokenType.LINE_COMMENT && type !== ProtoTokenType.BLOCK_COMMENT) return;
      this.advance();
    }
  }

  private expect(type: ProtoTokenType): ProtoToken {
    this.skipComments();
    const t = this.peek();
    if (t.type !== type) throw new Error(`Expected ${type} at ${t.line}:${t.column}`);
    return this.advance();
  }

  private parseImport(): string {
    this.advance(); // import
    const path = this.expect(ProtoTokenType.STRING_LITERAL).value;
    this.optionalSemicolon();
    return path;
  }

  private qualify(rawName: string): string {
    return this.currentNamespace ? `${this.currentNamespace}::${rawName}` : rawName;
  }

  private parsePackage(): DeukPackNamespace {
    this.advance(); // package
    let name = this.consumeIdentifier();
    while (this.check(ProtoTokenType.DOT)) {
      this.advance();
      name += '::' + this.consumeIdentifier();
    }
    this.optionalSemicolon();
    return { language: '*', name };
  }

  private parseMessage(ast: DeukPackAST): void {
    const docComment = this.consumeLeadingComment();
    this.advance(); // message
    const name = this.consumeIdentifier();
    
    // Manage name nesting
    this.nameStack.push(name);
    const fullName = this.qualify(this.nameStack.join('_'));

    this.expect(ProtoTokenType.LEFT_BRACE);
    const fields: DeukPackField[] = [];
    
    while (!this.check(ProtoTokenType.RIGHT_BRACE) && !this.isAtEnd()) {
      this.skipIgnoredTokens();
      if (this.check(ProtoTokenType.RIGHT_BRACE)) break;

      if (this.check(ProtoTokenType.MESSAGE)) {
        this.parseMessage(ast);
        continue;
      }
      if (this.check(ProtoTokenType.ENUM)) {
        this.parseEnum(ast);
        continue;
      }
      if (this.check(ProtoTokenType.ONEOF)) {
        this.parseOneof(fields);
        continue;
      }
      if (this.check(ProtoTokenType.SEMICOLON)) {
        this.advance();
        continue;
      }
      if (this.check(ProtoTokenType.OPTION) || this.isWord('extensions') || this.isWord('reserved')) {
        // number ranges set aside (`extensions 8 to max;`, `reserved 2, 15;`): nothing on the wire
        this.skipToNextStatement();
        continue;
      }
      if (this.isWord('extend')) {
        this.parseExtend();
        continue;
      }

      const field = this.parseField();
      if (field) fields.push(field);
    }
    this.expect(ProtoTokenType.RIGHT_BRACE);
    this.optionalSemicolon();

    // dpSchema is a placeholder; finalizeSchemas() rebuilds it from field schemas.
    const result: DeukPackRecord = { name: fullName, fields, dpSchema: makeDpRecordSchema(fullName, []) };
    result.sourceFile = this.currentFile;
    if (docComment) result.docComment = docComment;
    ast.records.push(result);
    
    this.nameStack.pop();
  }

  private isWord(word: string): boolean {
    const t = this.peek();
    return t.type === ProtoTokenType.IDENTIFIER && t.value === word;
  }

  // `extend Target { fields }`: on the wire these are fields of Target. Target may live in an imported file, so
  // the fields are kept here and joined to it once every file is loaded (Generator, after the merge).
  private parseExtend(): void {
    this.advance(); // extend
    let target = this.consumeIdentifier();
    while (this.check(ProtoTokenType.DOT)) {
      this.advance();
      target += '.' + this.consumeIdentifier();
    }
    this.expect(ProtoTokenType.LEFT_BRACE);
    const fields: DeukPackField[] = [];
    while (!this.check(ProtoTokenType.RIGHT_BRACE) && !this.isAtEnd()) {
      this.skipIgnoredTokens();
      if (this.check(ProtoTokenType.RIGHT_BRACE)) break;
      const field = this.parseField();
      if (field) fields.push(field);
    }
    this.expect(ProtoTokenType.RIGHT_BRACE);
    this.optionalSemicolon();
    this.extensions.push({ target, namespace: this.currentNamespace, fields });
  }

  // extension fields per target, read by the loader after the merge
  readonly extensions: { target: string; namespace: string; fields: DeukPackField[] }[] = [];

  private parseOneof(fields: DeukPackField[]): void {
    this.advance(); // oneof
    this.consumeIdentifier(); // name
    this.expect(ProtoTokenType.LEFT_BRACE);
    while (!this.check(ProtoTokenType.RIGHT_BRACE) && !this.isAtEnd()) {
      this.skipIgnoredTokens();
      if (this.check(ProtoTokenType.RIGHT_BRACE)) break;
      const field = this.parseField();
      if (field) {
        // a oneof member carries presence: set or not, never an implicit zero
        field.presence = 'optional';
        field.required = false;
        fields.push(field);
      }
    }
    this.expect(ProtoTokenType.RIGHT_BRACE);
    this.optionalSemicolon();
  }

  private parseField(): DeukPackField | null {
    const docComment = this.consumeLeadingComment();
    let presence: DeukPackPresence = 'implicit';
    let repeated = false;
    if (this.check(ProtoTokenType.REQUIRED)) {
      presence = 'required';
      this.advance();
    } else if (this.check(ProtoTokenType.OPTIONAL)) {
      presence = 'optional';
      this.advance();
    } else if (this.check(ProtoTokenType.REPEATED)) {
      repeated = true;
      this.advance();
    }

    let intent: ProtoTypeIntent;
    if (this.check(ProtoTokenType.MAP)) {
      intent = this.parseMapType();
    } else {
      intent = this.parseProtoScalarOrUserType();
      if (repeated) intent = { kind: 'list', element: intent };
    }
    const name = this.consumeIdentifier();
    this.expect(ProtoTokenType.EQUALS);
    const id = parseInt(this.expect(ProtoTokenType.NUMBER).value);
    this.skipComments();
    let packed = this.proto3;
    if (this.check(ProtoTokenType.LEFT_BRACKET)) {
      this.advance();
      for (;;) {
        const option = this.consumeIdentifier();
        this.expect(ProtoTokenType.EQUALS);
        const t = this.advance();
        // only packed is read; another option (a [default = ...]) would change values if dropped
        if (option !== 'packed' || (t.value !== 'true' && t.value !== 'false')) {
          throw new Error(`[ProtoASTBuilder] ${this.currentFile}:${t.line}: field option ${option} on ${name} is not supported yet`);
        }
        packed = t.value === 'true';
        if (!this.check(ProtoTokenType.COMMA)) break;
        this.advance();
      }
      this.expect(ProtoTokenType.RIGHT_BRACKET);
    }
    this.optionalSemicolon();

    const field: DeukPackField = {
      id,
      name,
      schema: { id, name, wireType: DpWireType.Struct },
      required: presence === 'required',
      presence,
    };
    if (docComment) field.docComment = docComment;
    // a repeated scalar written element by element (proto2's default, or [packed = false])
    if (repeated && !packed) field.unpacked = true;
    this.fieldTypeIntent.set(field, intent);
    return field;
  }

  private parseProtoScalarOrUserType(): ProtoTypeIntent {
    const raw = this.expect(ProtoTokenType.IDENTIFIER).value;
    const deukToken = PROTO_TYPE_TO_DEUKPACK[raw];
    if (deukToken) return { kind: 'primitive', deukToken };
    return { kind: 'identifier', name: raw };
  }

  private parseMapType(): ProtoTypeIntent {
    this.advance(); // map
    this.expect(ProtoTokenType.LEFT_ANGLE);
    const key = this.parseProtoScalarOrUserType();
    this.expect(ProtoTokenType.COMMA);
    const value = this.parseProtoScalarOrUserType();
    this.expect(ProtoTokenType.RIGHT_ANGLE);
    return { kind: 'map', key, value };
  }

  private parseEnum(ast: DeukPackAST): void {
    const docComment = this.consumeLeadingComment();
    this.advance(); // enum
    const name = this.consumeIdentifier();
    
    this.nameStack.push(name);
    const fullName = this.qualify(this.nameStack.join('_'));

    this.expect(ProtoTokenType.LEFT_BRACE);
    const values: { [key: string]: number } = {};
    const valueComments: { [key: string]: string } = {};

    while (!this.check(ProtoTokenType.RIGHT_BRACE) && !this.isAtEnd()) {
      this.skipIgnoredTokens();
      if (this.check(ProtoTokenType.RIGHT_BRACE)) break;

      if (this.check(ProtoTokenType.OPTION) || this.check(ProtoTokenType.SEMICOLON)) {
        this.skipToNextStatement();
        continue;
      }
      
      const valDocComment = this.consumeLeadingComment();
      const valId = this.consumeIdentifier();
      if (this.check(ProtoTokenType.EQUALS)) {
        this.advance();
        const num = parseInt(this.expect(ProtoTokenType.NUMBER).value);
        values[valId] = num;
      } else {
        const nextVal = Object.keys(values).length === 0 ? 0 : Math.max(...Object.values(values)) + 1;
        values[valId] = nextVal;
      }
      
      if (valDocComment) valueComments[valId] = valDocComment;
      this.optionalSemicolon();
    }
    this.expect(ProtoTokenType.RIGHT_BRACE);
    this.optionalSemicolon();

    const result: DeukPackEnum = { name: fullName, values, valueComments };
    result.sourceFile = this.currentFile;
    if (docComment) result.docComment = docComment;
    ast.enums.push(result);
    
    this.nameStack.pop();
  }

  private parseService(): any {
    const docComment = this.consumeLeadingComment();
    this.advance(); // service
    const name = this.consumeIdentifier();
    this.expect(ProtoTokenType.LEFT_BRACE);
    const methods: any[] = [];
    while (!this.check(ProtoTokenType.RIGHT_BRACE) && !this.isAtEnd()) {
      this.skipIgnoredTokens();
      if (this.check(ProtoTokenType.RIGHT_BRACE)) break;
      if (this.check(ProtoTokenType.RPC)) {
        methods.push(this.parseRPC());
      } else {
        this.advance();
      }
    }
    this.expect(ProtoTokenType.RIGHT_BRACE);
    this.optionalSemicolon();
    return { name, methods, docComment, sourceFile: this.currentFile };
  }

  private parseRPC(): any {
    const docComment = this.consumeLeadingComment();
    this.advance(); // rpc
    const name = this.consumeIdentifier();
    this.expect(ProtoTokenType.LEFT_BRACKET); // (
    const inputType = this.consumeIdentifier();
    this.expect(ProtoTokenType.RIGHT_BRACKET); // )
    this.expect(ProtoTokenType.RETURNS);
    this.expect(ProtoTokenType.LEFT_BRACKET); // (
    const outputType = this.consumeIdentifier();
    this.expect(ProtoTokenType.RIGHT_BRACKET); // )
    
    if (this.check(ProtoTokenType.LEFT_BRACE)) {
      this.advance();
      while (!this.check(ProtoTokenType.RIGHT_BRACE) && !this.isAtEnd()) {
        this.advance();
      }
      this.expect(ProtoTokenType.RIGHT_BRACE);
    } else {
      this.optionalSemicolon();
    }
    
    return { 
      name, 
      docComment, 
      returnType: outputType, 
      parameters: [{ id: 1, name: 'req', type: inputType, required: true }] 
    };
  }

  private consumeIdentifier(): string {
    const t = this.peek();
    const allowed = [
      ProtoTokenType.IDENTIFIER,
      ProtoTokenType.MESSAGE,
      ProtoTokenType.ENUM,
      ProtoTokenType.ONEOF,
      ProtoTokenType.MAP,
      ProtoTokenType.SERVICE,
      ProtoTokenType.RPC,
      ProtoTokenType.PACKAGE,
      ProtoTokenType.IMPORT,
      ProtoTokenType.OPTION
    ];
    if (allowed.includes(t.type)) {
      return this.advance().value;
    }
    throw new Error(`Expected IDENTIFIER, got ${t.type} (value: "${t.value}") at ${t.line}:${t.column}`);
  }

  private check(type: ProtoTokenType): boolean {
    return this.peek().type === type;
  }

  private optionalSemicolon(): void {
    if (this.check(ProtoTokenType.SEMICOLON)) this.advance();
  }

  private skipToNextStatement(): void {
    while (!this.isAtEnd() && !this.check(ProtoTokenType.SEMICOLON) && !this.check(ProtoTokenType.RIGHT_BRACE) && 
           this.peek().type !== ProtoTokenType.MESSAGE && this.peek().type !== ProtoTokenType.ENUM && 
           this.peek().type !== ProtoTokenType.PACKAGE && this.peek().type !== ProtoTokenType.SERVICE)
      this.advance();
    this.optionalSemicolon();
  }

}
