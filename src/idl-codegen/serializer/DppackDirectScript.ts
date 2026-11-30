import type { SerField, SerNode, SerRecord } from './SerializerPlan';

// The dppack dedicated path of one record, JavaScript and TypeScript: two functions that write and read dppack
// bytes straight on the runtime's pack / unpack state (`dpx`, ser_runtime "dppack dedicated path") — no writer /
// reader object, no dispatch per value. Same wire and same schema-change behaviour as the codec's write / read
// through DpPackWriter / DpPackReader: an unknown id is skipped, a wire type that differs from the schema fails,
// a missing required field fails.

const WIRE: Readonly<Record<string, number>> = {
  Bool: 2, Byte: 3, SByte: 4, Int16: 5, UInt16: 6, Int32: 7, UInt32: 8, Int64: 9, UInt64: 10,
  Float: 11, Double: 12, String: 13, Binary: 14, Struct: 15, List: 16, Set: 17, Map: 18,
};
const WIDTH: Readonly<Record<string, number>> = { bool: 1, i8: 1, u8: 1, i16: 2, u16: 2, i32: 4, u32: 4, i64: 8, u64: 8, f32: 4, f64: 8 };

function widthOf(node: SerNode): number {
  if (node.kind === 'enum') return 4;
  return node.kind === 'scalar' ? WIDTH[node.op] ?? 0 : 0;
}

function headerOf(field: SerField): number[] {
  const out = [WIRE[field.node.wire]!];
  let rest = field.id >>> 0;
  while (rest >= 0x80) { out.push((rest & 0x7f) | 0x80); rest >>>= 7; }
  out.push(rest);
  return out;
}

// What the emitter reads off a language's projected type (JavascriptTypeContext, TypescriptTypeContext).
export interface DirectType {
  readonly recordType?: string | undefined;
  readonly enumType?: string | undefined;
  // TypeScript: the declared type of a value of this shape
  readonly declaredType?: string | undefined;
  readonly element?: DirectType | undefined;
  readonly key?: DirectType | undefined;
  readonly value?: DirectType | undefined;
}

export interface DirectField {
  readonly field: SerField;
  readonly memberName: string;
  readonly type: DirectType;
}

export interface DirectOptions {
  // TypeScript: annotations, and `!` on an indexed read (noUncheckedIndexedAccess)
  readonly typed: boolean;
  // the write / read function of a held record: a local function in its own module, the codec's member elsewhere
  write(recordType: string): string;
  read(recordType: string): string;
}

class Emitter {
  private temp = 0;
  private readonly bang: string;
  constructor(private readonly options: DirectOptions) {
    this.bang = options.typed ? '!' : '';
  }

  private fresh(prefix: string): string {
    this.temp += 1;
    return `${prefix}${this.temp}`;
  }

  private annotate(type: DirectType): string {
    return this.options.typed ? `: ${type.declaredType}` : '';
  }

  // 4 little-endian bytes of the 32-bit value `v`
  private static put32(v: string): string {
    return `dpx.s[dpx.q++] = ${v} & 255; dpx.s[dpx.q++] = (${v} >> 8) & 255; dpx.s[dpx.q++] = (${v} >> 16) & 255; dpx.s[dpx.q++] = (${v} >>> 24) & 255;`;
  }

  // `roomed`: the caller reserved this value's fixed width
  write(node: SerNode, type: DirectType, v: string, roomed: boolean): string {
    const reserve = (n: number): string => (roomed ? '' : `dpxRoom(${n}); `);
    switch (node.kind) {
      case 'enum': {
        const e = this.fresh('e');
        return `{ ${reserve(4)}const ${e} = ${type.enumType}FromWire(${v}); ${Emitter.put32(e)} }`;
      }
      case 'record':
        return `${this.options.write(type.recordType!)}(${v});`;
      case 'scalar':
        switch (node.op) {
          case 'bool': return `${reserve(1)}dpx.s[dpx.q++] = ${v} ? 1 : 0;`;
          case 'i8': case 'u8': return `${reserve(1)}dpx.s[dpx.q++] = ${v} & 255;`;
          case 'i16': case 'u16': return `${reserve(2)}dpx.s[dpx.q++] = ${v} & 255; dpx.s[dpx.q++] = (${v} >> 8) & 255;`;
          case 'i32': case 'u32': return `${reserve(4)}${Emitter.put32(v)}`;
          case 'i64': case 'u64': return `${reserve(8)}dpx.sv.setBigUint64(dpx.q, BigInt.asUintN(64, ${v}), true); dpx.q += 8;`;
          case 'f32': return `${reserve(4)}dpx.sv.setFloat32(dpx.q, ${v}, true); dpx.q += 4;`;
          case 'f64': return `${reserve(8)}dpx.sv.setFloat64(dpx.q, ${v}, true); dpx.q += 8;`;
          case 'string': return `dpxString(${v});`;
          case 'binary': return `dpxBinary(${v});`;
        }
      // every scalar op returned above
      case 'list':
      case 'set': {
        const x = this.fresh('x');
        const count = node.kind === 'list' ? `${v}.length` : `${v}.size`;
        const w = widthOf(node.element);
        const bulk = w > 0 ? ` dpxRoom(${count} * ${w});` : '';
        return `dpxRoom(6); dpx.s[dpx.q++] = ${WIRE[node.element.wire]}; dpxVarint(${count});${bulk} for (const ${x} of ${v}) { ${this.write(node.element, type.element!, x, w > 0)} }`;
      }
      case 'map': {
        const k = this.fresh('k');
        const x = this.fresh('x');
        return `dpxRoom(7); dpx.s[dpx.q++] = ${WIRE[node.key.wire]}; dpx.s[dpx.q++] = ${WIRE[node.value.wire]}; dpxVarint(${v}.size); `
          + `for (const [${k}, ${x}] of ${v}) { ${this.write(node.key, type.key!, k, false)} ${this.write(node.value, type.value!, x, false)} }`;
      }
    }
  }

  // An expression that reads one value, or undefined for a collection (read by statements, see readInto).
  // `checked`: the caller verified this value's fixed width lies inside the input
  readExpr(node: SerNode, type: DirectType, checked: boolean): string | undefined {
    const need = (w: number): string => (checked ? '' : `dpxNeed(${w}), `);
    const fixed = (w: number, value: (at: (k: number) => string) => string): string => {
      const at = (k: number): string => `dpx.b[dpx.p - ${w - k}]${this.bang}`;
      return `(${need(w)}dpx.p += ${w}, ${value(at)})`;
    };
    const le32 = (at: (k: number) => string): string => `${at(0)} | ${at(1)} << 8 | ${at(2)} << 16 | ${at(3)} << 24`;
    switch (node.kind) {
      case 'enum': return `${type.enumType}FromWire(${fixed(4, le32)})`;
      case 'record': return `${this.options.read(type.recordType!)}(new ${type.recordType}())`;
      case 'scalar':
        switch (node.op) {
          case 'bool': return checked ? `dpxBool()` : `(dpxNeed(1), dpxBool())`;
          case 'i8': return fixed(1, (at) => `(${at(0)} << 24) >> 24`);
          case 'u8': return fixed(1, (at) => at(0));
          case 'i16': return fixed(2, (at) => `((${at(0)} | ${at(1)} << 8) << 16) >> 16`);
          case 'u16': return fixed(2, (at) => `${at(0)} | ${at(1)} << 8`);
          case 'i32': return fixed(4, le32);
          case 'u32': return fixed(4, (at) => `(${le32(at)}) >>> 0`);
          case 'i64': return `(${need(8)}dpx.p += 8, dpxView().getBigInt64(dpx.p - 8, true))`;
          case 'u64': return `(${need(8)}dpx.p += 8, dpxView().getBigUint64(dpx.p - 8, true))`;
          case 'f32': return `(${need(4)}dpx.p += 4, dpxView().getFloat32(dpx.p - 4, true))`;
          case 'f64': return `(${need(8)}dpx.p += 8, dpxView().getFloat64(dpx.p - 8, true))`;
          case 'string': return 'dpxReadString()';
          case 'binary': return 'dpxReadBinary()';
        }
      // every scalar op returned above
      default:
        return undefined;
    }
  }

  // Statements that read one value into `target`.
  readInto(node: SerNode, type: DirectType, target: string, checked: boolean): string {
    const expr = this.readExpr(node, type, checked);
    if (expr !== undefined) return `${target} = ${expr};`;
    const element = (inner: SerNode, innerType: DirectType, into: string): string => {
      const direct = this.readExpr(inner, innerType, false);
      if (direct !== undefined) return `const ${into} = ${direct};`;
      return `let ${into}${this.annotate(innerType)}; ${this.readInto(inner, innerType, into, false)}`;
    };
    const a = this.fresh('a');
    const n = this.fresh('n');
    const x = this.fresh('x');
    const at = (offset: string): string => `dpx.b[dpx.p${offset}]${this.bang}`;
    // A record's own member (o.<member>) is filled in place when it holds the empty collection its constructor
    // made: a second one per record is the larger part of what a tree of small records allocates.
    const held = target.startsWith('o.');
    const holder = (fresh: string, isEmpty: (v: string) => string): string => {
      if (!held) return `const ${a}${this.annotate(type)} = ${fresh};`;
      const h = this.fresh('h');
      return `const ${h} = ${target}; const ${a}${this.annotate(type)} = ${isEmpty(h)} ? ${h} : ${fresh};`;
    };
    if (node.kind === 'list' || node.kind === 'set') {
      const made = node.kind === 'list'
        ? holder('[]', (v) => `Array.isArray(${v}) && ${v}.length === 0`)
        : holder('new Set()', (v) => `${v} instanceof Set && ${v}.size === 0`);
      const add = node.kind === 'list' ? 'push' : 'add';
      return `{ dpxNeed(1); if (${at('')} !== ${WIRE[node.element.wire]}) dpxMismatch(${WIRE[node.element.wire]}, ${at('')}); dpx.p += 1; `
        + `${made} for (let ${n} = dpxCount(); ${n} > 0; ${n} -= 1) { ${element(node.element, type.element!, x)} ${a}.${add}(${x}); } ${target} = ${a}; }`;
    }
    if (node.kind !== 'map') throw new Error('dppack direct: unreachable');
    const k = this.fresh('k');
    return `{ dpxNeed(2); if (${at('')} !== ${WIRE[node.key.wire]}) dpxMismatch(${WIRE[node.key.wire]}, ${at('')}); `
      + `if (${at(' + 1')} !== ${WIRE[node.value.wire]}) dpxMismatch(${WIRE[node.value.wire]}, ${at(' + 1')}); dpx.p += 2; `
      + `${holder('new Map()', (v) => `${v} instanceof Map && ${v}.size === 0`)} for (let ${n} = dpxCount(); ${n} > 0; ${n} -= 1) { ${element(node.key, type.key!, k)} ${element(node.value, type.value!, x)} ${a}.set(${k}, ${x}); } ${target} = ${a}; }`;
  }
}

// A field whose empty value and absence are the same value: a collection; a string or binary that is not optional
// and has no declared default for an absent one to come back as.
function noPresence(field: SerField): boolean {
  if (isCollection(field.node)) return true;
  const text = field.node.kind === 'scalar' && (field.node.op === 'string' || field.node.op === 'binary');
  return text && field.cardinality !== 'optional' && !(field.cardinality === 'implicit' && field.declaredDefault);
}

// The test that a field differs from its default, for a field a codec leaves off the wire while it holds that
// default (SERIALIZER_CONTRACT presence): an implicit scalar or enum. `b`: the same member of the record's default
// value. A float by its bits (-0 is not 0). Undefined for a field that is always sent.
export function defaultDiffers(field: SerField, v: string, b: string): string | undefined {
  if (field.cardinality !== 'implicit' || (field.node.kind !== 'scalar' && field.node.kind !== 'enum')) return undefined;
  if (field.node.kind === 'scalar') {
    if (field.node.op === 'f32' || field.node.op === 'f64') return `!Object.is(${v}, ${b})`;
    if (field.node.op === 'binary') return `!dpSameBytes(${v}, ${b})`;
  }
  return `${v} !== ${b}`;
}

// the record's default value, built on first use: `<recordName>_dpb` (made by `<recordName>_dpbOf`)
export function defaultBase(recordName: string): string {
  return `(${recordName}_dpb ?? (${recordName}_dpb = ${recordName}_dpbOf()))`;
}

// whether the member starts unset in the language's object: an implicit scalar or enum without a declared default.
// Its default is the zero value: the codec's own (`<recordName>_c<id>.zero()`).
function startsUnset(field: SerField): boolean {
  return field.cardinality === 'implicit' && !field.declaredDefault && (field.node.kind === 'scalar' || field.node.kind === 'enum');
}

function isCollection(node: SerNode): boolean {
  return node.kind === 'list' || node.kind === 'set' || node.kind === 'map';
}

// `recordName`: the record's class; the functions are `<recordName>_dpw(o)` and `<recordName>_dpr(o)`.
export function emitDppackDirect(plan: SerRecord, recordName: string, fields: readonly DirectField[], options: DirectOptions): string {
  const emitter = new Emitter(options);
  const typed = options.typed;

  // ── write: every header, every fixed-width value and the STOP are reserved together ──
  const fixed = fields.reduce((sum, entry) => sum + headerOf(entry.field).length + widthOf(entry.field.node), 1);
  const writeLines = fields.map(({ field, memberName, type }) => {
    const v = `o.${memberName}`;
    const head = headerOf(field).map((b) => `dpx.s[dpx.q++] = ${b};`).join(' ');
    // a value that reserves for itself may leave less than the fixed part behind it
    const again = widthOf(field.node) > 0 ? '' : ` dpxRoom(${fixed});`;
    const body = `${head} ${emitter.write(field.node, type, v, true)}${again}`;
    // a collection has no presence: empty is not written, whatever the field's cardinality
    const empty = field.node.kind === 'set' || field.node.kind === 'map' ? `${v}.size === 0` : `${v}.length === 0`;
    if (field.cardinality === 'required') {
      const unset = `  if (${v} === undefined || ${v} === null) dpxUnset('${plan.name}.${field.schemaName}');\n`;
      return noPresence(field) ? `${unset}  if (!(${empty})) { ${body} }` : `${unset}  ${body}`;
    }
    const skipEmpty = noPresence(field) ? ` && !(${empty})` : '';
    // an implicit scalar or enum that holds its default is not sent: the reading codec fills it in
    const differs = defaultDiffers(field, v, `b.${memberName}`);
    return `  if (${v} !== undefined && ${v} !== null${skipEmpty}${differs ? ` && ${differs}` : ''}) { ${body} }`;
  });
  const omits = fields.some((entry) => defaultDiffers(entry.field, '', '') !== undefined);
  // a member the object leaves unset takes the zero value: what an absent field is, and what a sent one is compared to
  const fills = fields
    .filter((entry) => startsUnset(entry.field))
    .map(({ field, memberName }) => `if (o.${memberName} === undefined || o.${memberName} === null) o.${memberName} = ${recordName}_c${field.id}.zero();`);
  const write = [
    `let ${recordName}_dpb${typed ? `: ${recordName} | undefined` : ''};`,
    `function ${recordName}_dpbOf()${typed ? `: ${recordName}` : ''} { const o = new ${recordName}(); ${fills.join(' ')} return o; }`,
    `function ${recordName}_dpw(o${typed ? `: ${recordName}` : ''})${typed ? ': void' : ''} {`,
    ...(omits ? [`  const b = ${defaultBase(recordName)};`] : []),
    `  dpxEnter();`,
    `  dpxRoom(${fixed});`,
    ...writeLines,
    `  dpx.s[dpx.q++] = 0;`,
    `  dpx.wd -= 1;`,
    `}`,
  ];

  // ── read: the headers in write order first (a miss consumes nothing), then the general loop ──
  // an absent collection reads as empty: only a required field that is not a collection must be on the wire
  const mustAppear = (field: SerField): boolean => field.cardinality === 'required' && !noPresence(field);
  const required = fields.filter((entry) => mustAppear(entry.field));
  // a collection without presence that was not on the wire is the empty one: whatever the record held is replaced
  const emptied = fields.filter((entry) => entry.field.cardinality !== 'optional' && noPresence(entry.field));
  const tracked = [...required, ...emptied];
  const seen = (field: SerField): string =>
    (mustAppear(field) || (field.cardinality !== 'optional' && noPresence(field)) ? ` s${field.id} = true;` : '');
  const emptyOf = (field: SerField): string => {
    const node = field.node;
    if (node.kind === 'scalar') return node.op === 'string' ? "''" : 'new Uint8Array(0)';
    return node.kind === 'list' ? '[]' : node.kind === 'set' ? 'new Set()' : 'new Map()';
  };
  const isEmpty = (field: SerField, v: string): string =>
    (field.node.kind === 'set' || field.node.kind === 'map' ? `${v}.size === 0` : `${v}.length === 0`);
  const predicted = fields.map(({ field, memberName, type }) => {
    const head = headerOf(field);
    const w = widthOf(field.node);
    const match = head.map((b, k) => `dpx.b[dpx.p${k === 0 ? '' : ` + ${k}`}] === ${b}`).join(' && ');
    return `  if (dpx.p + ${head.length + w} <= dpx.e && ${match}) { dpx.p += ${head.length}; ${emitter.readInto(field.node, type, `o.${memberName}`, w > 0)}${seen(field)} }`;
  });
  const cases = fields.map(({ field, memberName, type }) =>
    `      case ${field.id}: if (t !== ${WIRE[field.node.wire]}) dpxMismatch(${WIRE[field.node.wire]}, t); ${emitter.readInto(field.node, type, `o.${memberName}`, false)}${seen(field)} break;`);
  const read = [
    `function ${recordName}_dpr(o${typed ? `: ${recordName}` : ''})${typed ? `: ${recordName}` : ''} {`,
    `  dpxDescend();`,
    ...(tracked.length > 0 ? [`  let ${tracked.map((entry) => `s${entry.field.id} = false`).join(', ')};`] : []),
    ...predicted,
    `  for (;;) {`,
    `    dpxNeed(1);`,
    `    const t = dpx.b[dpx.p++]${typed ? '!' : ''};`,
    `    if (t === 0) break;`,
    `    const id = dpxReadVarint();`,
    `    if (id === 0) dpxFail('field id 0 is reserved');`,
    `    switch (id) {`,
    ...cases,
    `      default: dpxSkip(t, dpx.d);`,
    `    }`,
    `  }`,
    `  dpx.d -= 1;`,
    ...required.map((entry) => `  if (!s${entry.field.id}) dpxFail('required field ${plan.name}.${entry.field.schemaName} is missing');`),
    ...emptied.map(({ field, memberName }) =>
      `  if (!s${field.id}) { const h = o.${memberName}; if (h === undefined || h === null || !(${isEmpty(field, 'h')})) o.${memberName} = ${emptyOf(field)}; }`),
    ...fills.map((line) => `  ${line}`),
    `  return o;`,
    `}`,
  ];
  return [...write, ...read].join('\n');
}
