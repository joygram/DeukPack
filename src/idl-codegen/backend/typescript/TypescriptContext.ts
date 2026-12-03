export interface TypescriptImport {
  readonly module: string;
  readonly typeOnly: boolean;
  readonly names: readonly string[];
}

export interface TypescriptFieldContext {
  readonly id: number;
  readonly schemaName: string;
  readonly memberName: string;
  readonly schemaKind: TypescriptSchemaKind;
  readonly declaredType: string;
  readonly cardinality: 'required' | 'optional' | 'implicit';
  readonly hasDefault: boolean;
  readonly defaultValue?: TypescriptValueContext | undefined;
  readonly isList: boolean;
  readonly isSet: boolean;
  readonly isMap: boolean;
  readonly isCollection: boolean;
  readonly element?: TypescriptTypeContext | undefined;
  readonly key?: TypescriptTypeContext | undefined;
  readonly value?: TypescriptTypeContext | undefined;
  readonly recordType?: string | undefined;
  readonly enumType?: string | undefined;
  readonly attributes: readonly string[];
  readonly guardName: string;
  // the type descriptor as one expression over the shared dpT builders
  readonly descriptorExpr: string;
}

export interface TypescriptValueContext {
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
  readonly values?: readonly TypescriptValueContext[] | undefined;
  readonly entries?:
    | readonly { readonly key: TypescriptValueContext; readonly value: TypescriptValueContext }[]
    | undefined;
}

export type TypescriptSchemaKind =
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

export interface TypescriptTypeContext {
  readonly schemaKind: TypescriptSchemaKind;
  readonly declaredType: string;
  readonly recordType?: string;
  readonly enumType?: string;
  readonly element?: TypescriptTypeContext;
  readonly key?: TypescriptTypeContext;
  readonly value?: TypescriptTypeContext;
}

export interface TypescriptGuardContext {
  readonly guardName: string;
  readonly schemaKind: TypescriptSchemaKind;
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
  readonly nominalType?: string;
}

export interface TypescriptRecordContext {
  readonly recordName: string;
  readonly qualifiedName: string;
  readonly declarationKind: 'record' | 'entity' | 'message' | 'table';
  readonly outputModule: string;
  // the IDL file that declares it: objects are grouped one file per source module
  readonly sourceModule: string;
  readonly imports: readonly TypescriptImport[];
  readonly fields: readonly TypescriptFieldContext[];
  readonly keyFieldNames: readonly string[];
  readonly attributes: readonly string[];
  readonly guards: readonly TypescriptGuardContext[];
}

export interface TypescriptObservationFieldContext extends TypescriptFieldContext {
  readonly isBool: boolean;
  readonly isInteger: boolean;
  readonly isBigint: boolean;
  readonly isFloat: boolean;
  readonly isString: boolean;
  readonly isBinary: boolean;
  readonly isEnum: boolean;
  readonly isRecord: boolean;
  readonly isOptional: boolean;
  readonly isImplicit: boolean;
  readonly sample: TypescriptValueContext;
  readonly mismatch: TypescriptValueContext;
}

export interface TypescriptObservationRecordContext {
  readonly recordName: string;
  readonly fieldCount: number;
  readonly fields: readonly TypescriptObservationFieldContext[];
}

export interface TypescriptObservationEnumContext {
  readonly enumName: string;
  readonly firstMemberName: string;
  readonly firstSchemaName: string;
  readonly firstWireValue: string;
  readonly unknownWireValue: string;
  readonly unknownSchemaName: string;
}

export interface TypescriptObservationContext {
  readonly imports: readonly TypescriptImport[];
  readonly records: readonly TypescriptObservationRecordContext[];
  readonly enums: readonly TypescriptObservationEnumContext[];
}

export interface TypescriptEnumMemberContext {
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

export interface TypescriptEnumContext {
  readonly enumName: string;
  readonly qualifiedName: string;
  readonly outputModule: string;
  readonly sourceModule: string;
  readonly members: readonly TypescriptEnumMemberContext[];
  readonly attributes: readonly string[];
}
