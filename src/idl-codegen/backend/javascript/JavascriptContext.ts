export type JavascriptSchemaKind =
  | 'bool'
  | 'integer'
  | 'bigint'
  | 'float'
  | 'string'
  | 'binary'
  | 'enum'
  | 'record'
  | 'list'
  | 'set'
  | 'map';

export interface JavascriptImport {
  readonly module: string;
  readonly names: readonly string[];
}

export interface JavascriptTypeContext {
  readonly schemaKind: JavascriptSchemaKind;
  readonly jsdocType: string;
  readonly recordType?: string | undefined;
  readonly enumType?: string | undefined;
  readonly element?: JavascriptTypeContext | undefined;
  readonly key?: JavascriptTypeContext | undefined;
  readonly value?: JavascriptTypeContext | undefined;
}

export interface JavascriptFieldContext {
  readonly id: number;
  readonly schemaName: string;
  readonly memberName: string;
  readonly schemaKind: JavascriptSchemaKind;
  readonly jsdocType: string;
  readonly cardinality: 'required' | 'optional' | 'implicit';
  readonly isOptional: boolean;
  readonly hasDefault: boolean;
  readonly defaultValue?: JavascriptValueContext | undefined;
  readonly isBool: boolean;
  readonly isInteger: boolean;
  readonly isBigint: boolean;
  readonly isFloat: boolean;
  readonly isString: boolean;
  readonly isBinary: boolean;
  readonly isEnum: boolean;
  readonly isRecord: boolean;
  readonly isList: boolean;
  readonly isSet: boolean;
  readonly isMap: boolean;
  readonly guardName: string;
  // the type descriptor as one expression over the shared dpT builders
  readonly descriptorExpr: string;
  readonly recordType?: string | undefined;
  readonly enumType?: string | undefined;
  readonly element?: JavascriptTypeContext | undefined;
  readonly key?: JavascriptTypeContext | undefined;
  readonly value?: JavascriptTypeContext | undefined;
  readonly attributes: readonly string[];
}

export interface JavascriptGuardContext {
  readonly guardName: string;
  readonly schemaKind: JavascriptSchemaKind;
  readonly expectedLabel: string;
  readonly isBool: boolean;
  readonly isInteger: boolean;
  readonly isBigint: boolean;
  readonly isFloat: boolean;
  readonly isString: boolean;
  readonly isBinary: boolean;
  readonly isEnum: boolean;
  readonly isRecord: boolean;
  readonly isList: boolean;
  readonly isSet: boolean;
  readonly isMap: boolean;
}

export interface JavascriptRecordContext {
  readonly recordName: string;
  readonly qualifiedName: string;
  readonly declarationKind: 'record' | 'entity' | 'message' | 'table';
  readonly outputModule: string;
  // the IDL file that declares it: objects are grouped one file per source module
  readonly sourceModule: string;
  readonly imports: readonly JavascriptImport[];
  readonly fields: readonly JavascriptFieldContext[];
  readonly guards: readonly JavascriptGuardContext[];
  readonly keyFieldNames: readonly string[];
  readonly attributes: readonly string[];
}

export interface JavascriptObservationFieldContext extends JavascriptFieldContext {
  readonly isOptional: boolean;
  readonly isImplicit: boolean;
  readonly sample: JavascriptValueContext;
  readonly mismatch: JavascriptValueContext;
}

export interface JavascriptObservationRecordContext {
  readonly recordName: string;
  readonly fieldCount: number;
  readonly fields: readonly JavascriptObservationFieldContext[];
}

export interface JavascriptObservationEnumContext {
  readonly enumName: string;
  readonly firstMemberName: string;
  readonly firstSchemaName: string;
  readonly firstWireValue: string;
  readonly unknownWireValue: string;
  readonly unknownSchemaName: string;
}

export interface JavascriptObservationContext {
  readonly imports: readonly JavascriptImport[];
  readonly records: readonly JavascriptObservationRecordContext[];
  readonly enums: readonly JavascriptObservationEnumContext[];
}

export interface JavascriptEnumMemberContext {
  readonly memberName: string;
  readonly schemaName: string;
  readonly wireValue: string;
  // the member's text in the json format, as a string literal
  readonly jsonText: string;
  // the member's description (CanonicalEnumValue.doc): comment lines, and the whole as a string literal
  readonly hasDoc: boolean;
  readonly docLines: readonly string[];
  readonly docLiteral: string;
}

export interface JavascriptEnumContext {
  readonly enumName: string;
  readonly qualifiedName: string;
  readonly outputModule: string;
  readonly sourceModule: string;
  readonly members: readonly JavascriptEnumMemberContext[];
  readonly attributes: readonly string[];
}

export interface JavascriptValueContext {
  readonly isBool: boolean;
  readonly isInteger: boolean;
  readonly isBigint: boolean;
  readonly isFloat: boolean;
  readonly isString: boolean;
  readonly isBinary: boolean;
  readonly isEnum: boolean;
  readonly isList: boolean;
  readonly isSet: boolean;
  readonly isMap: boolean;
  readonly isRecord?: boolean | undefined;
  readonly recordType?: string | undefined;
  // A record default: the whole construction expression.
  readonly literal?: string | undefined;
  readonly boolValue?: boolean | undefined;
  readonly decimal?: string | undefined;
  readonly quoted?: string | undefined;
  readonly enumType?: string | undefined;
  readonly memberName?: string | undefined;
  readonly values?: readonly JavascriptValueContext[] | undefined;
  readonly entries?:
    | readonly { readonly key: JavascriptValueContext; readonly value: JavascriptValueContext }[]
    | undefined;
}
