export type PythonSchemaKind =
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

export interface PythonImport {
  readonly module: string;
  readonly names: readonly string[];
}

export interface PythonTypeContext {
  readonly schemaKind: PythonSchemaKind;
  readonly annotation: string;
  // The pydantic field annotation: width-bounded integers, nested through collections.
  readonly modelType: string;
  readonly recordType?: string | undefined;
  readonly enumType?: string | undefined;
  readonly element?: PythonTypeContext | undefined;
  readonly key?: PythonTypeContext | undefined;
  readonly value?: PythonTypeContext | undefined;
}

export interface PythonFieldContext {
  readonly id: number;
  readonly schemaName: string;
  readonly memberName: string;
  // the type descriptor as one expression over the shared dp_t builders
  readonly descriptorExpr: string;
  readonly schemaKind: PythonSchemaKind;
  readonly annotation: string;
  readonly modelType: string;
  readonly cardinality: 'required' | 'optional' | 'implicit';
  readonly isOptional: boolean;
  readonly hasDefault: boolean;
  readonly defaultValue?: PythonValueContext | undefined;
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
  readonly factoryLiteral?: string | undefined;

  readonly usesFactory: boolean;
  readonly guardName: string;
  readonly recordType?: string | undefined;
  readonly enumType?: string | undefined;
  readonly attributes: readonly string[];
  readonly element?: PythonTypeContext | undefined;
  readonly key?: PythonTypeContext | undefined;
  readonly value?: PythonTypeContext | undefined;
}

export interface PythonGuardContext {
  readonly guardName: string;
  readonly schemaKind: PythonSchemaKind;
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
  readonly nominalType?: string | undefined;
}

export interface PythonRecordContext {
  readonly recordName: string;
  readonly qualifiedName: string;
  readonly declarationKind: 'record' | 'entity' | 'message' | 'table';
  readonly outputModule: string;
  // the IDL file that declares it: objects are grouped one module per source module
  readonly sourceModule: string;
  readonly imports: readonly PythonImport[];
  readonly fields: readonly PythonFieldContext[];
  readonly guards: readonly PythonGuardContext[];
  readonly keyFieldNames: readonly string[];
  readonly attributes: readonly string[];
}

export interface PythonObservationFieldContext extends PythonFieldContext {
  readonly isImplicit: boolean;
  readonly sample: PythonValueContext;
  readonly mismatch: PythonValueContext;
}

export interface PythonObservationRecordContext {
  readonly recordName: string;
  readonly fieldCount: number;
  readonly fields: readonly PythonObservationFieldContext[];
}

export interface PythonObservationEnumContext {
  readonly enumName: string;
  readonly firstMemberName: string;
  readonly firstSchemaName: string;
  readonly firstWireValue: string;
  readonly unknownWireValue: string;
  readonly unknownSchemaName: string;
}

export interface PythonObservationContext {
  readonly imports: readonly PythonImport[];
  readonly records: readonly PythonObservationRecordContext[];
  readonly enums: readonly PythonObservationEnumContext[];
}

export interface PythonEnumMemberContext {
  readonly memberName: string;
  readonly schemaName: string;
  readonly wireValue: string;
  // the member's description (CanonicalEnumValue.doc): comment lines, and the whole as a string literal
  readonly hasDoc: boolean;
  readonly docLines: readonly string[];
  readonly docLiteral: string;
}

export interface PythonEnumContext {
  readonly enumName: string;
  readonly qualifiedName: string;
  readonly outputModule: string;
  readonly sourceModule: string;
  readonly members: readonly PythonEnumMemberContext[];
  readonly attributes: readonly string[];
}

export interface PythonValueContext {
  readonly isBool: boolean;
  readonly isInteger: boolean;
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
  readonly values?: readonly PythonValueContext[] | undefined;
  readonly entries?:
    | readonly { readonly key: PythonValueContext; readonly value: PythonValueContext }[]
    | undefined;
}
