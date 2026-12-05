import { headerArguments, protobufScalarTag } from './CompatibilityHeader';
import type { SerField, SerNode, SerOp } from './SerializerPlan';
import { defaultBase, defaultDiffers } from './DppackDirectScript';

/** Emit a scalar operation at its call site. The writer owns the wire representation. */
export function writeScriptScalar(
  field: SerField, node: Extract<SerNode, { kind: 'scalar' }>, record: string, member: string, codec: string,
): string[] {
  const value = `v${field.id}`;
  const lines = [`const ${value} = record.${member};`];
  const tests: string[] = [];
  if (field.cardinality === 'required') {
    lines.push(`if (${value} == null) dpxUnset('${record}.${field.schemaName}');`);
  } else {
    tests.push(`${value} != null`);
  }
  if (field.cardinality === 'implicit') {
    const differs = defaultDiffers(field, value, `${defaultBase(record)}.${member}`);
    tests.push(`(!w.omitsDefaults || ${differs})`);
    if (!field.declaredDefault) tests.push(`(!w.dropsZero || !${codec}.isZero(${value}))`);
  }
  const lengthDelimited = node.op === 'string' || node.op === 'binary';
  if (lengthDelimited && (field.cardinality === 'required' || (field.cardinality === 'implicit' && !field.declaredDefault))) {
    tests.push(`(!w.dropsEmpty || ${value}.length !== 0)`);
  }
  const body = [
    `w.fieldBegin(${field.id}, '${field.schemaName}', ${codec}.wire, ${headerArguments(field)});`,
    ...(field.unpacked ? ['w.unpacked?.();'] : []),
    `w.${node.op}(${value});`,
    'w.fieldEnd();',
  ];
  if (tests.length === 0) return [...lines, ...body];
  return [...lines, `if (${tests.join(' && ')}) {`, ...body.map(line => '  ' + line), '}'];
}

function protobufPayload(op: SerOp, value: string): string[] {
  switch (op) {
    case 'bool': return [`out.byte(${value} ? 1 : 0);`];
    case 'i8': case 'i16': case 'i32': return [`out.protobufSigned(${value});`];
    case 'u8': case 'u16': case 'u32': return [`out.varint(${value});`];
    case 'i64': case 'u64': return [`out.varint64(${value});`];
    case 'f32': case 'f64': return [`out.${op}(${value}, true);`];
    case 'string': return [`out.lengthPrefixedText(${value}, false);`];
    case 'binary': return [`out.varint(${value}.length);`, `out.bytes(${value});`];
  }
}

function outputTag(tag: number): string {
  return tag < 128 ? `out.byte(${tag});` : `out.varint(${tag});`;
}

/** Within an xpb struct the output is already positioned at this field's tag. */
export function writeProtobufField(
  field: SerField, record: string, member: string, codec: string,
  type: { recordType?: string | undefined; enumType?: string | undefined; element?: { recordType?: string | undefined } | undefined },
): string[] {
  const node = field.node;
  const value = `v${field.id}`;
  const validId = field.id > 0 && field.id <= 0x1fffffff;
  let body: string[];
  if (validId && node.kind === 'scalar') {
    body = [outputTag(protobufScalarTag(field)), ...protobufPayload(node.op, value)];
  } else if (validId && node.kind === 'enum' && type.enumType) {
    body = [outputTag(protobufScalarTag(field)), `out.protobufSigned(${type.enumType}FromWire(${value}));`];
  } else if (validId && (node.kind === 'list' || node.kind === 'set') && node.element.kind === 'scalar') {
    const element = node.element;
    const tag = protobufScalarTag({ ...field, node: element });
    const packed = !field.unpacked && (tag & 7) !== 2;
    const count = `${value}.${node.kind === 'list' ? 'length' : 'size'}`;
    const loop = [`for (const item of ${value}) {`,
      ...[...(packed ? [] : [outputTag(tag)]), ...protobufPayload(element.op, 'item')].map(line => '  ' + line), '}'];
    body = packed ? [`if (${count} > 0) {`, '  ' + outputTag(field.id * 8 + 2),
      '  const slot = out.openPbLength();', ...loop.map(line => '  ' + line), '  out.closePbLength(slot);', '}'] : loop;
  } else if (validId && node.kind === 'record' && type.recordType) {
    body = [`w.fieldBegin(${field.id}, '${field.schemaName}', ${codec}.wire, 0, 0, ${field.id < 16 ? field.id * 8 + 2 : 0});`,
      `${type.recordType}Codec.write(${value}, w);`];
  } else if (validId && (node.kind === 'list' || node.kind === 'set') && node.element.kind === 'record' && type.element?.recordType) {
    const count = `${value}.${node.kind === 'list' ? 'length' : 'size'}`;
    body = [`w.fieldBegin(${field.id}, '${field.schemaName}', ${codec}.wire);`,
      `w.listBegin(DpType.Struct, ${count});`, `for (const item of ${value}) ${type.element.recordType}Codec.write(item, w);`, 'w.listEnd();'];
  } else {
    const args = `w, ${field.id}, '${field.schemaName}', ${codec}, record.${member}`;
    const flags = `${field.unpacked}, ${headerArguments(field)}`;
    if (field.cardinality === 'required') return [`dpWriteRequired(${args}, '${record}.${field.schemaName}', ${flags});`];
    if (field.cardinality === 'optional') return [`dpWriteOptional(${args}, ${flags});`];
    return [`dpWriteImplicit(${args}, ${field.declaredDefault}, ${flags});`];
  }
  const lines = [`const ${value} = record.${member};`];
  if (field.cardinality === 'required') return [...lines, `if (${value} == null) dpxUnset('${record}.${field.schemaName}');`, ...body];
  const skipZero = (node.kind === 'scalar' || node.kind === 'enum') && field.cardinality === 'implicit' && !field.declaredDefault ? ` && !${codec}.isZero(${value})` : '';
  return [...lines, `if (${value} != null${skipZero}) {`, ...body.map(line => '  ' + line), '}'];
}

const protobufRead: Record<SerOp, string> = {
  bool: 'input.varint64() !== 0n', i8: 'input.protobufLow32() | 0', i16: 'input.protobufLow32() | 0',
  i32: 'input.protobufLow32() | 0', u8: 'input.protobufLow32()', u16: 'input.protobufLow32()', u32: 'input.protobufLow32()',
  i64: 'BigInt.asIntN(64, input.varint64())', u64: 'input.varint64()', f32: 'input.f32(true)', f64: 'input.f64(true)',
  string: 'input.text(input.varint())', binary: 'input.take(input.varint())',
};

export function readProtobufScalar(field: SerField, member: string, tracked: boolean, enumType?: string, completeMessage = false): string[] {
  const tag = protobufScalarTag(field);
  if (!tag) return [];
  const value = field.node.kind === 'scalar' ? protobufRead[field.node.op]
    : field.node.kind === 'enum' && enumType ? `${enumType}FromWire(input.protobufLow32() | 0)` : undefined;
  if (!value) return [];
  const take = tag < 128 ? 'takeScalarTag' : 'takeLongScalarTag';
  if (completeMessage) return [
    `if (!input.${take}(${tag}, messageEnd)) break ordered;`,
    `${member} = ${value};`,
  ];
  return [`if (input.${take}(${tag}, messageEnd)) { ${member} = ${value};${tracked ? ` seen${field.id} = true;` : ''} }`];
}

// An ordered int32 message can stay on the caller's byte array. A tag mismatch
// or incomplete varint restarts through the regular protobuf reader.
export function readArrayInt32(field: SerField, member: string, ts: boolean): string[] {
  const tag = protobufScalarTag(field);
  if (tag <= 0 || tag >= 128 || field.node.kind !== 'scalar' ||
      !['i8', 'u8', 'i16', 'u16', 'i32', 'u32'].includes(field.node.op)) return [];
  const byte = ts ? 'data[pos++]!' : 'data[pos++]';
  const lines = ['{', `  if (data[pos++] !== ${tag}) break ordered;`,
    `  let b = ${byte};`, '  let bits = b & 127;'];
  for (let i = 1; i <= 4; i++) {
    const indent = '  '.repeat(i);
    lines.push(indent + 'if (b >= 128) {', indent + `  b = ${byte};`,
      indent + `  bits |= (b & 127) << ${7 * i};`);
  }
  lines.push('          if (b >= 128) {', '            const limit = Math.min(data.length, pos + 5);',
    '            do {', '              if (pos === limit) break ordered;',
    `              b = ${byte};`, '            } while (b >= 128);', '          }');
  for (let i = 4; i >= 1; i--) lines.push('  '.repeat(i) + '}');
  lines.push(`  ${member} = bits ${field.node.op.startsWith('u') ? '>>> 0' : '| 0'};`, '}');
  return lines;
}

export function orderedProtobufChild(field: SerField, member: string, child: string): string[] {
  const tag = field.id * 8 + 2;
  const take = `input.${tag < 128 ? 'takeScalarTag' : 'takeLongScalarTag'}(${tag}, messageEnd)`;
  const repeated = field.node.kind === 'list';
  const body = ['const length = input.varint();', 'const end = input.offset() + length;',
    'if (length > DP_MAX_LENGTH || end > messageEnd) return undefined;',
    `const item = ${child}Codec.readOrderedXpb(input, end, depth + ${repeated ? 2 : 1});`,
    'if (item === undefined) return undefined;'];
  if (repeated) return [`if (${take}) {`, `  ${member} = [];`, '  do {',
    `    if (${member}.length >= DP_MAX_COUNT) return undefined;`,
    ...body.map(line => '    ' + line), `    ${member}.push(item);`, `  } while (${take});`,
    field.cardinality === 'optional' ? '} else { return undefined; }' : `} else { ${member} = []; }`];
  return [`if (${take}) {`, ...body.map(line => '  ' + line), `  ${member} = item;`,
    field.cardinality === 'optional' ? '}' : '} else { return undefined; }'];
}
