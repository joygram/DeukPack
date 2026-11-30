import type { CsharpTypeContext } from '../../backend/csharp/CsharpContext';
import type { SerField, SerNode, SerRecord } from '../SerializerPlan';

// The dppack dedicated path of one record, C#: DpWrite and DpRead call the sealed DpOutput / DpInput directly —
// no IDpWriter / IDpReader, no IDpCodec per value. Same wire and the same field rules as Write / Read through
// DpPackWriter / DpPackReader (DpField): an unknown id is skipped, a wire type that differs from the schema fails,
// a missing required field fails.

const WIRE: Readonly<Record<string, number>> = {
  Bool: 2, Byte: 3, SByte: 4, Int16: 5, UInt16: 6, Int32: 7, UInt32: 8, Int64: 9, UInt64: 10,
  Float: 11, Double: 12, String: 13, Binary: 14, Struct: 15, List: 16, Set: 17, Map: 18,
};

export interface CsharpDirectField {
  readonly field: SerField;
  readonly memberName: string;
  readonly type: CsharpTypeContext;
  // a value type the member holds as Nullable<T>, or an optional reference
  readonly isOptional: boolean;
  // Read may fill the object the member already holds (see CsharpCodecProjector `reusable`)
  readonly reusable: boolean;
  // a field left off the wire while it holds its default (an implicit scalar or enum): the test that `v` is not
  // that default, and the default itself (the member of the codec's DpBase)
  readonly differs?: ((v: string) => string) | undefined;
  readonly base?: string | undefined;
}

function isValueType(node: SerNode): boolean {
  if (node.kind === 'enum') return true;
  return node.kind === 'scalar' && node.op !== 'string' && node.op !== 'binary';
}

function isCollection(node: SerNode): boolean {
  return node.kind === 'list' || node.kind === 'set' || node.kind === 'map';
}

class Emitter {
  private temp = 0;

  fresh(prefix: string): string {
    this.temp += 1;
    return `${prefix}${this.temp}`;
  }

  // Statements that write one non-null value.
  write(node: SerNode, type: CsharpTypeContext, v: string): string {
    switch (node.kind) {
      case 'enum':
        return `o.U32(unchecked((uint)${type.enumType}Conversion.ToWire(${v})), true);`;
      case 'record':
        return `${type.recordType}Codec.DpWrite(${v}, o, depth + 1);`;
      case 'scalar':
        switch (node.op) {
          case 'bool': return `o.Byte(${v} ? 1 : 0);`;
          case 'i8': case 'u8': return `o.Byte(${v});`;
          case 'i16': return `o.U16(unchecked((ushort)${v}), true);`;
          case 'u16': return `o.U16(${v}, true);`;
          case 'i32': return `o.U32(unchecked((uint)${v}), true);`;
          case 'u32': return `o.U32(${v}, true);`;
          case 'i64': return `o.U64(unchecked((ulong)${v}), true);`;
          case 'u64': return `o.U64(${v}, true);`;
          case 'f32': return `o.F32(${v}, true);`;
          case 'f64': return `o.F64(${v}, true);`;
          case 'string': {
            const c = this.fresh('c');
            return `{ int ${c} = Dp.Utf8Count(${v}); o.Varint((uint)${c}); o.Utf8(${v}, ${c}); }`;
          }
          case 'binary':
            return `{ if (${v} is null) throw Dp.Error("binary value is null"); o.Varint((uint)${v}.Length); o.Bytes(${v}); }`;
        }
      // every scalar op returned above
      case 'list':
      case 'set': {
        const x = this.fresh('x');
        return `o.Byte(${WIRE[node.element.wire]}); o.Varint((uint)${v}.Count); foreach (var ${x} in ${v}) { ${this.write(node.element, type.element!, x)} }`;
      }
      case 'map': {
        const e = this.fresh('e');
        return `o.Byte(${WIRE[node.key.wire]}); o.Byte(${WIRE[node.value.wire]}); o.Varint((uint)${v}.Count); `
          + `foreach (var ${e} in ${v}) { ${this.write(node.key, type.key!, `${e}.Key`)} ${this.write(node.value, type.value!, `${e}.Value`)} }`;
      }
    }
  }

  // An expression that reads one value, or undefined for a collection (read by statements, see readInto).
  // `held`: an expression for the object to fill instead of a new one (a reusable record member)
  readExpr(node: SerNode, type: CsharpTypeContext, held?: string): string | undefined {
    switch (node.kind) {
      case 'enum': return `${type.enumType}Conversion.FromWire(unchecked((int)i.U32(true)))`;
      case 'record': return `${type.recordType}Codec.DpRead(${held ? `${held} ?? new ${type.recordType}()` : `new ${type.recordType}()`}, i, depth + 1)`;
      case 'scalar':
        switch (node.op) {
          case 'bool': return 'DpDirect.Bool(i)';
          case 'i8': return 'unchecked((sbyte)i.Byte())';
          case 'u8': return '(byte)i.Byte()';
          case 'i16': return 'unchecked((short)i.U16(true))';
          case 'u16': return 'i.U16(true)';
          case 'i32': return 'unchecked((int)i.U32(true))';
          case 'u32': return 'i.U32(true)';
          case 'i64': return 'unchecked((long)i.U64(true))';
          case 'u64': return 'i.U64(true)';
          case 'f32': return 'i.F32(true)';
          case 'f64': return 'i.F64(true)';
          case 'string': return 'DpDirect.String(i)';
          case 'binary': return 'DpDirect.Binary(i)';
        }
      // every scalar op returned above
      default:
        return undefined;
    }
  }

  // Statements that read one value into `target`. `held`: the collection or record to fill instead of a new one.
  readInto(node: SerNode, type: CsharpTypeContext, target: string, held?: string): string {
    const expr = this.readExpr(node, type, held);
    if (expr !== undefined) return `${target} = ${expr};`;
    const element = (inner: SerNode, innerType: CsharpTypeContext, into: string): string => {
      const direct = this.readExpr(inner, innerType);
      if (direct !== undefined) return `var ${into} = ${direct};`;
      return `${innerType.declaredType} ${into}; ${this.readInto(inner, innerType, into)}`;
    };
    const a = this.fresh('a');
    const n = this.fresh('n');
    const k = this.fresh('k');
    const x = this.fresh('x');
    const made = held ? `${held} ?? new ${type.declaredType}()` : `new ${type.declaredType}()`;
    if (node.kind === 'list' || node.kind === 'set') {
      // a list takes its room once (bounded: the count is the sender's word until the elements are read)
      const room = node.kind === 'list' && /\bList<.*>\??$/.test(type.declaredType)
        ? `if (${a}.Capacity < ${n}) ${a}.Capacity = ${n} < 4096 ? ${n} : 4096; `
        : '';
      return `{ int ${n} = DpDirect.ListBegin(i, ${WIRE[node.element.wire]}); var ${a} = ${made}; ${a}.Clear(); ${room}`
        + `for (int ${k} = 0; ${k} < ${n}; ${k} += 1) { ${element(node.element, type.element!, x)} ${a}.Add(${x}); } ${target} = ${a}; }`;
    }
    if (node.kind !== 'map') throw new Error('csharp dppack direct: unreachable');
    const key = this.fresh('key');
    return `{ int ${n} = DpDirect.MapBegin(i, ${WIRE[node.key.wire]}, ${WIRE[node.value.wire]}); var ${a} = ${made}; ${a}.Clear(); `
      + `for (int ${k} = 0; ${k} < ${n}; ${k} += 1) { ${element(node.key, type.key!, key)} ${element(node.value, type.value!, x)} ${a}[${key}] = ${x}; } ${target} = ${a}; }`;
  }
}

function indent(lines: readonly string[], width: number): string {
  const pad = ' '.repeat(width);
  return lines.map((line) => pad + line).join('\n');
}

// The bodies of DpWrite (after the null and depth checks) and DpRead (declarations, predicted headers, cases,
// required checks), indented for ser_codec.cs.hbs.
export interface CsharpDirectBodies {
  readonly directWrite: string;
  readonly directSeen: string;
  readonly directPredicted: string;
  readonly directCases: string;
  readonly directRequired: string;
}

export function emitCsharpDppackDirect(plan: SerRecord, fields: readonly CsharpDirectField[]): CsharpDirectBodies {
  const emitter = new Emitter();
  const write: string[] = [];
  const seen: string[] = [];
  const predicted: string[] = [];
  const cases: string[] = [];
  const required: string[] = [];

  for (const { field, memberName, type, isOptional, reusable, differs, base } of fields) {
    const member = `record.${memberName}`;
    const wire = WIRE[field.node.wire]!;
    // [type][varint id]: an id below 128 is one byte
    const head = `o.Byte(${wire}); ${field.id < 0x80 ? `o.Byte(${field.id});` : `o.Varint(${field.id}u);`}`;
    const isRequired = field.cardinality === 'required';
    const text = field.node.kind === 'scalar' && (field.node.op === 'string' || field.node.op === 'binary');
    const noPresence =
      isCollection(field.node) ||
      (text && field.cardinality !== 'optional' && !isOptional && !(field.cardinality === 'implicit' && field.declaredDefault));
    const where = `${plan.name}.${field.schemaName}`;

    // DpField.Required / Optional / Implicit, for a format that keeps zero values
    if (isValueType(field.node) && !isOptional) {
      const put = `${head} ${emitter.write(field.node, type, member)}`;
      // an implicit scalar or enum that holds its default is not sent: the reading codec fills it in
      write.push(differs ? `if (${differs(member)}) { ${put} }` : put);
    } else {
      const v = emitter.fresh('v');
      const body = `${head} ${emitter.write(field.node, type, v)}`;
      // empty and absent are the same value for a collection, and for a string or binary that is not optional and
      // has no declared default: the empty one is not written
      const filled = `${v}.${text ? 'Length' : 'Count'} > 0`;
      if (isRequired) {
        write.push(`if (${member} is not { } ${v}) throw Dp.Error("required field ${where} is unset");`);
        write.push(noPresence ? `if (${filled}) { ${body} }` : body);
      } else {
        const nonEmpty = noPresence ? ` && ${filled}` : '';
        // a string or binary with a declared default is not sent while it holds that default
        const apart = differs && !noPresence ? ` && ${differs(v)}` : '';
        write.push(`if (${member} is { } ${v}${nonEmpty}${apart}) { ${body} }`);
      }
    }

    // a reusable member is filled in place; anything else is read into a new value
    const held = reusable && !isValueType(field.node) ? member : undefined;
    // an absent collection reads as empty: only a required field that is not a collection must be on the wire
    const mustAppear = isRequired && !noPresence;
    // a collection without presence that was not on the wire is the empty one: what the record held is emptied
    const emptied = noPresence && field.cardinality !== 'optional' && !isOptional;
    // a field the writing codec left off holds this codec's default, whatever the record held before
    const filled = differs !== undefined && base !== undefined && !emptied;
    const mark = mustAppear || emptied || filled ? ` seen${field.id} = true;` : '';
    const readStatement = emitter.readInto(field.node, type, member, held);
    if (field.id < 0x80) predicted.push(`if (i.TakeIf2(${wire}, ${field.id})) { ${readStatement}${mark} }`);
    cases.push(`case ${field.id}u: if (t != ${wire}) throw Dp.TypeMismatch(${wire}, t); ${readStatement}${mark} break;`);
    if (mustAppear) {
      seen.push(`bool seen${field.id} = false;`);
      required.push(`if (!seen${field.id}) throw Dp.Error("required field ${where} is missing");`);
    }
    if (filled) {
      seen.push(`bool seen${field.id} = false;`);
      required.push(`if (!seen${field.id}) ${member} = ${base};`);
    }
    if (emptied) {
      seen.push(`bool seen${field.id} = false;`);
      required.push(
        text
          ? `if (!seen${field.id}) ${member} = ${field.node.kind === 'scalar' && field.node.op === 'string' ? '""' : 'global::System.Array.Empty<byte>()'};`
          : `if (!seen${field.id}) { if (${member} is null) ${member} = new ${type.declaredType}(); else ${member}.Clear(); }`,
      );
    }
  }

  return {
    directWrite: indent(write, 8),
    directSeen: indent(seen, 8),
    directPredicted: indent(predicted, 8),
    directCases: indent(cases, 16),
    directRequired: indent(required, 8),
  };
}
