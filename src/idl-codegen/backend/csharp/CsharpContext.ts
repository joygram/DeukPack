export type CsharpSchemaKind =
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

export interface CsharpKindFlags {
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
  readonly isSequence: boolean;
}

export interface CsharpValueContext {
  readonly isBool: boolean;
  readonly isInteger: boolean;
  readonly isFloat: boolean;
  readonly isString: boolean;
  readonly isBinary: boolean;
  readonly isEnum: boolean;
  readonly isList: boolean;
  readonly isSet: boolean;
  readonly isMap: boolean;
  readonly isBigint?: boolean | undefined;
  readonly isRecord?: boolean | undefined;
  readonly recordType?: string | undefined;
  // A record default: the whole construction expression.
  readonly literal?: string | undefined;
  readonly castType?: string | undefined;
  readonly boolValue?: boolean | undefined;
  readonly decimal?: string | undefined;
  readonly quoted?: string | undefined;
  readonly enumType?: string | undefined;
  readonly memberName?: string | undefined;
  readonly values?: readonly CsharpValueContext[] | undefined;
  readonly entries?:
    | readonly { readonly key: CsharpValueContext; readonly value: CsharpValueContext }[]
    | undefined;
}

export interface CsharpTypeContext extends CsharpKindFlags {
  readonly schemaKind: CsharpSchemaKind;
  readonly declaredType: string;
  readonly recordType?: string | undefined;
  readonly enumType?: string | undefined;
  readonly element?: CsharpTypeContext | undefined;
  readonly key?: CsharpTypeContext | undefined;
  readonly value?: CsharpTypeContext | undefined;
}

export interface CsharpFieldContext extends CsharpKindFlags {
  readonly id: number;
  readonly schemaName: string;
  readonly memberName: string;
  readonly schemaKind: CsharpSchemaKind;
  readonly declaredType: string;
  readonly cardinality: 'required' | 'optional' | 'implicit';
  readonly isOptional: boolean;
  readonly hasDefault: boolean;
  readonly defaultValue?: CsharpValueContext | undefined;
  readonly guardName: string;
  // the type descriptor as one expression over the shared DpT builders
  readonly descriptorExpr: string;
  // dpClone: an independent copy of the member as one expression over the shared DpCopy helpers
  readonly cloneExpr: string;
  readonly recordType?: string | undefined;
  readonly enumType?: string | undefined;
  readonly attributes: readonly string[];
  readonly element?: CsharpTypeContext | undefined;
  readonly key?: CsharpTypeContext | undefined;
  readonly value?: CsharpTypeContext | undefined;
}

export interface CsharpGuardContext {
  readonly guardName: string;
  readonly schemaKind: CsharpSchemaKind;
  readonly expectedLabel: string;
  readonly declaredType: string;
}

export interface CsharpRecordContext {
  readonly recordName: string;
  readonly qualifiedName: string;
  readonly declarationKind: 'record' | 'entity' | 'message' | 'table';
  readonly namespaceName: string;
  readonly outputModule: string;
  readonly fields: readonly CsharpFieldContext[];
  readonly guards: readonly CsharpGuardContext[];
  readonly keyFieldNames: readonly string[];
  readonly attributes: readonly string[];
}

export interface CsharpObservationFieldContext extends CsharpFieldContext {
  readonly isOptional: boolean;
  readonly isImplicit: boolean;
  readonly sample: CsharpValueContext;
  readonly mismatch: CsharpValueContext;
}

export interface CsharpObservationRecordContext {
  readonly recordName: string;
  readonly fieldCount: number;
  readonly fields: readonly CsharpObservationFieldContext[];
}

export interface CsharpObservationEnumContext {
  readonly enumName: string;
  readonly firstMemberName: string;
  readonly firstSchemaName: string;
  readonly firstWireValue: string;
  readonly unknownWireValue: string;
  readonly unknownSchemaName: string;
}

export interface CsharpObservationContext {
  readonly namespaceName: string;
  readonly records: readonly CsharpObservationRecordContext[];
  readonly enums: readonly CsharpObservationEnumContext[];
}

export interface CsharpEnumMemberContext {
  readonly memberName: string;
  readonly schemaName: string;
  readonly wireValue: string;
  // the member's description (CanonicalEnumValue.doc): comment lines, and the whole as a string literal
  readonly hasDoc: boolean;
  readonly docLines: readonly string[];
  readonly docLiteral: string;
}

export interface CsharpEnumContext {
  readonly enumName: string;
  readonly qualifiedName: string;
  readonly namespaceName: string;
  readonly outputModule: string;
  readonly members: readonly CsharpEnumMemberContext[];
  readonly attributes: readonly string[];
}
