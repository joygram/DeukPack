export type CppSchemaKind =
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

// Which containers a generated record is built from: the plain std ones, or the std::pmr ones that
// allocate from the memory resource the record was constructed over.
export type CppAllocatorMode = 'std' | 'pmr';

export const CPP_ALLOCATOR_MODES: readonly CppAllocatorMode[] = ['std', 'pmr'];

export interface CppInclude {
  readonly header: string;
  readonly isSystem: boolean;
}

export interface CppKindFlags {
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
  readonly isNumeric: boolean;
}

export interface CppValueContext {
  readonly isBool: boolean;
  readonly isInteger: boolean;
  readonly isFloat: boolean;
  readonly isString: boolean;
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
  readonly values?: readonly CppValueContext[] | undefined;
  readonly entries?:
    | readonly { readonly key: CppValueContext; readonly value: CppValueContext }[]
    | undefined;
}

export interface CppTypeContext extends CppKindFlags {
  readonly schemaKind: CppSchemaKind;
  readonly declaredType: string;
  readonly recordType?: string | undefined;
  readonly enumType?: string | undefined;
  readonly element?: CppTypeContext | undefined;
  readonly key?: CppTypeContext | undefined;
  readonly value?: CppTypeContext | undefined;
}

export interface CppFieldContext extends CppKindFlags {
  readonly id: number;
  readonly schemaName: string;
  readonly memberName: string;
  readonly schemaKind: CppSchemaKind;
  readonly declaredType: string;
  readonly valueType: string;
  readonly cardinality: 'required' | 'optional' | 'implicit';
  readonly isOptional: boolean;
  readonly hasDefault: boolean;
  readonly defaultValue?: CppValueContext | undefined;
  readonly recordType?: string | undefined;
  readonly enumType?: string | undefined;
  readonly attributes: readonly string[];
  readonly element?: CppTypeContext | undefined;
  readonly key?: CppTypeContext | undefined;
  readonly value?: CppTypeContext | undefined;
  // pmr mode only. The member is constructed with the record's allocator in every constructor.
  readonly allocatorBound: boolean;
  // pmr mode only. An optional whose value takes the record's allocator when it is engaged.
  readonly allocatorOptional: boolean;
  // pmr mode only. The member has no initializer of its own: every constructor initializes it.
  readonly constructorInitialized: boolean;
}

export interface CppRecordContext {
  readonly recordName: string;
  readonly qualifiedName: string;
  readonly declarationKind: 'record' | 'entity' | 'message' | 'table';
  readonly namespaceName: string;
  readonly guardMacro: string;
  readonly outputModule: string;
  readonly includes: readonly CppInclude[];
  // Records held only as list or set elements: declared ahead, their headers included after the class.
  readonly forwardDeclarations: readonly { readonly namespaceName: string; readonly name: string }[];
  readonly lateIncludes: readonly string[];
  readonly fields: readonly CppFieldContext[];
  readonly keyFieldNames: readonly string[];
  readonly attributes: readonly string[];
  readonly pmr: boolean;
  // pmr mode only: the allocator_type alias, the constructors, the assignments and get_allocator.
  readonly allocatorMembers: string;
}

export interface CppObservationFieldContext extends CppFieldContext {
  readonly isImplicit: boolean;
  readonly sample: CppValueContext;
}

export interface CppObservationRecordContext {
  readonly recordName: string;
  readonly fieldCount: number;
  readonly fields: readonly CppObservationFieldContext[];
}

export interface CppObservationEnumContext {
  readonly enumName: string;
  readonly firstMemberName: string;
  readonly firstSchemaName: string;
  readonly firstWireValue: string;
  readonly unknownWireValue: string;
  readonly unknownSchemaName: string;
}

export interface CppObservationContext {
  readonly pmr: boolean;
  readonly namespaceName: string;
  readonly includes: readonly CppInclude[];
  readonly records: readonly CppObservationRecordContext[];
  readonly enums: readonly CppObservationEnumContext[];
}

export interface CppEnumMemberContext {
  readonly memberName: string;
  readonly schemaName: string;
  readonly wireValue: string;
  // the member's description (CanonicalEnumValue.doc): comment lines, and the whole as a string literal
  readonly hasDoc: boolean;
  readonly docLines: readonly string[];
  readonly docLiteral: string;
}

export interface CppEnumContext {
  readonly enumName: string;
  readonly qualifiedName: string;
  readonly namespaceName: string;
  readonly guardMacro: string;
  readonly outputModule: string;
  readonly underlyingType: string;
  readonly members: readonly CppEnumMemberContext[];
  readonly attributes: readonly string[];
}
