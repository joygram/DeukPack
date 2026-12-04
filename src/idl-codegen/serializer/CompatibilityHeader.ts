import type { SerField, SerWire } from './SerializerPlan';

// Thrift Binary and Compact use different type numbers for the same IDL field.
const thriftTypes: Record<SerWire, readonly [number, number]> = {
  Bool: [2, 1], Byte: [3, 3], SByte: [3, 3], Int16: [6, 4], UInt16: [6, 4],
  Int32: [8, 5], UInt32: [8, 5], Int64: [10, 6], UInt64: [10, 6],
  Float: [4, 7], Double: [4, 7], String: [11, 8], Binary: [11, 8],
  Struct: [12, 12], List: [15, 9], Set: [14, 10], Map: [13, 11],
};

const compactByBinary = new Map<number, number>(Object.values(thriftTypes));

export function thriftCompactType(binary: number): number {
  const compact = compactByBinary.get(binary);
  if (compact === undefined) throw new Error(`unknown Thrift binary type ${binary}`);
  return compact;
}

export function protobufScalarTag(field: SerField): number {
  if (field.id <= 0 || field.id > 0x1fffffff || (field.node.kind !== 'scalar' && field.node.kind !== 'enum')) return 0;
  const type = field.node.wire;
  const wire = type === 'Float' ? 5 : type === 'Double' ? 1 : type === 'String' || type === 'Binary' ? 2 : 0;
  return field.id * 8 + wire;
}

export function protobufShortTag(field: SerField): number {
  return field.id < 16 ? protobufScalarTag(field) : 0;
}

export function headerArguments(field: SerField): string {
  const [binary, compact] = thriftTypes[field.node.wire];
  return `${binary}, ${compact}, ${protobufShortTag(field)}`;
}
