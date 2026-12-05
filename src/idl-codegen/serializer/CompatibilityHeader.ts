import type { SerField, SerRecord, SerWire } from './SerializerPlan';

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

export function thriftBinaryType(wire: SerWire): number {
  return thriftTypes[wire][0];
}

export function headerArguments(field: SerField): string {
  const [binary, compact] = thriftTypes[field.node.wire];
  return `${binary}, ${compact}, ${protobufShortTag(field)}`;
}

export function directProtobufRecords(plans: readonly SerRecord[]): Set<string> {
  // Keep recursive record graphs eligible while excluding any graph that
  // needs collection or map framing outside the direct writer's operations.
  const directRecords = new Set(plans.filter(p => p.proto && p.fields.length > 0).map(p => p.name));
  let removed: boolean;
  do {
    removed = false;
    for (const p of plans) {
      if (!directRecords.has(p.name)) continue;
      const supported = p.fields.every(f => {
        if (protobufScalarTag(f)) return true;
        const child = f.node.kind === 'list' ? f.node.element : f.node;
        if (f.id <= 0 || f.id > 0x1fffffff || child.kind !== 'record') return false;
        const type = child.typeName.replace(/::/g, '.');
        const local = p.name.slice(0, p.name.lastIndexOf('.') + 1) + type;
        return directRecords.has(type) || directRecords.has(local);
      });
      if (!supported) { directRecords.delete(p.name); removed = true; }
    }
  } while (removed);
  return directRecords;
}
