export type CanonicalScalarKind =
  | 'bool'
  | 'byte'
  | 'sbyte'
  | 'int16'
  | 'uint16'
  | 'int32'
  | 'uint32'
  | 'int64'
  | 'uint64'
  | 'float'
  | 'double'
  | 'string'
  | 'binary';

export type CanonicalLogicalKind =
  | 'datetime'
  | 'timestamp'
  | 'date'
  | 'time'
  | 'decimal'
  | 'numeric';

export type CanonicalType =
  | { readonly kind: 'scalar'; readonly scalar: CanonicalScalarKind }
  | { readonly kind: 'logical'; readonly logical: CanonicalLogicalKind }
  | { readonly kind: 'enum'; readonly typeName: string }
  | { readonly kind: 'record'; readonly typeName: string }
  | { readonly kind: 'list'; readonly element: CanonicalType }
  | { readonly kind: 'set'; readonly element: CanonicalType }
  | { readonly kind: 'map'; readonly key: CanonicalType; readonly value: CanonicalType };

export type CanonicalInteger = {
  readonly kind: 'integer';
  readonly decimal: string;
};

export type CanonicalFloat = {
  readonly kind: 'float';
  readonly decimal: string;
};

export type CanonicalValue =
  | { readonly kind: 'bool'; readonly value: boolean }
  | CanonicalInteger
  | CanonicalFloat
  | { readonly kind: 'string'; readonly value: string }
  | { readonly kind: 'binary'; readonly base64: string }
  | { readonly kind: 'enum'; readonly typeName: string; readonly member: string }
  | { readonly kind: 'list'; readonly values: readonly CanonicalValue[] }
  | { readonly kind: 'set'; readonly values: readonly CanonicalValue[] }
  | {
      readonly kind: 'map';
      readonly entries: readonly {
        readonly key: CanonicalValue;
        readonly value: CanonicalValue;
      }[];
    }
  // A record value: the named fields hold these values, every other field its own default.
  | {
      readonly kind: 'record';
      readonly typeName: string;
      readonly fields: readonly {
        readonly schemaName: string;
        readonly type: CanonicalType;
        readonly value: CanonicalValue;
      }[];
    };

export type CanonicalDefault =
  | { readonly kind: 'absent' }
  | { readonly kind: 'value'; readonly value: CanonicalValue };

export type CanonicalDeclarationKind = 'record' | 'entity' | 'message' | 'table';

export interface CanonicalAttributes {
  readonly byLanguage: Readonly<Record<string, readonly string[]>>;
  readonly neutral: readonly string[];
}

export interface CanonicalField {
  readonly id: number;
  readonly schemaName: string;
  readonly cardinality: 'required' | 'optional' | 'implicit';
  // xpb: a repeated scalar written one tagged element at a time (proto2's default, `[packed = false]`)
  readonly unpacked?: boolean;
  readonly type: CanonicalType;
  readonly default: CanonicalDefault;
  readonly attributes: CanonicalAttributes;
}

export interface CanonicalRecord {
  readonly kind: 'record';
  readonly declarationKind: CanonicalDeclarationKind;
  readonly name: string;
  readonly qualifiedName: string;
  readonly namespace: readonly string[];
  readonly fields: readonly CanonicalField[];
  readonly keyFieldNames: readonly string[];
  readonly attributes: CanonicalAttributes;
  // The IDL file that declares it, without directory or extension: the unit generated code is grouped by.
  readonly sourceModule: string;
}

export interface CanonicalEnumValue {
  readonly name: string;
  readonly integer: CanonicalInteger;
  // the json format's form of the member: the text the IDL declares after it, the member's name otherwise
  readonly text: string;
}

export interface CanonicalEnum {
  readonly kind: 'enum';
  readonly name: string;
  readonly qualifiedName: string;
  readonly namespace: readonly string[];
  readonly values: readonly CanonicalEnumValue[];
  readonly attributes: CanonicalAttributes;
  readonly sourceModule: string;
}

export interface CanonicalObjectSchema {
  readonly records: readonly CanonicalRecord[];
  readonly enums: readonly CanonicalEnum[];
}
