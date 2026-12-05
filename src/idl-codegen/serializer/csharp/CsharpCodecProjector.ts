import { directProtobufRecords, headerArguments, protobufShortTag, protobufScalarTag } from '../CompatibilityHeader';
import type { CanonicalObjectSchema } from '../../contracts/CanonicalObjectSchema';
import { projectCsharpRecord } from '../../backend/csharp/CsharpProjector';
import type { CsharpTypeContext } from '../../backend/csharp/CsharpContext';
import { enumFirstWire, formatsFor, planSchema, type SerNode, type SerOp } from '../SerializerPlan';
import { emitCsharpDppackDirect, type CsharpDirectField } from './CsharpDppackDirect';

export const CS_ERROR_TYPE = 'DpProtocolError';
export const CS_RUNTIME_FILE = 'dp_serializer';

export interface CsharpCodecRecordPlan {
  readonly recordName: string;
  // the IDL file that declares it: codecs are grouped one file per source module
  readonly sourceModule: string;
  // one line per field: the IDpCodec instance that field reads and writes through
  readonly codecFields: string;
  // The record's own namespace: its codec sits beside it, so same-named records of two namespaces each have one.
  readonly namespaceName: string;
  // global::Ns.Record, for code outside the namespace (the gate host).
  readonly qualifiedType: string;
  readonly canonicalName: string;
  readonly flat: boolean;
  readonly proto: boolean;
  readonly zeroBody: string;
  readonly diffBody: string;
  readonly fields: readonly { readonly id: number; readonly schemaName: string }[];
  readonly writeBody: string;
  readonly readDeclarations: string;
  readonly readCases: string;
  readonly orderedReads: string;
  readonly protobufReads: string;
  readonly protobufWholeRead: string;
  readonly protobufWholeWrite: string;
  readonly requiredChecks: string;
  // the dppack dedicated path: the bodies of DpWrite and DpRead (CsharpDppackDirect)
  readonly directWrite: string;
  readonly directSeen: string;
  readonly directPredicted: string;
  readonly directCases: string;
  readonly directRequired: string;
}

export interface CsharpCodecContext {
  readonly namespaceName: string;
  readonly errorType: string;
  readonly formats: readonly string[];
  readonly records: readonly CsharpCodecRecordPlan[];
}

const PROTOBUF_INPUT: Readonly<Record<SerOp, string>> = {
  bool: 'input.Varint64() != 0', i8: 'unchecked((sbyte)input.Varint64())', u8: 'unchecked((byte)input.Varint64())',
  i16: 'unchecked((short)input.Varint64())', u16: 'unchecked((ushort)input.Varint64())',
  i32: 'unchecked((int)input.Varint64())', u32: 'unchecked((uint)input.Varint64())',
  i64: 'unchecked((long)input.Varint64())', u64: 'input.Varint64()',
  f32: 'input.F32()', f64: 'input.F64()',
  string: 'input.TakeUtf8(Dp.CheckLength(input.Varint()))', binary: 'input.Take(Dp.CheckLength(input.Varint()))',
};

const OP_CODEC: Readonly<Record<SerOp, string>> = {
  bool: 'Bool',
  i8: 'I8',
  u8: 'U8',
  i16: 'I16',
  u16: 'U16',
  i32: 'I32',
  u32: 'U32',
  i64: 'I64',
  u64: 'U64',
  f32: 'F32',
  f64: 'F64',
  string: 'String',
  binary: 'Binary',
};

function isValueType(node: SerNode): boolean {
  if (node.kind === 'enum') return true;
  return node.kind === 'scalar' && node.op !== 'string' && node.op !== 'binary';
}

// The runtime codec for a value of this shape (ser_runtime "codec helpers"): built once per field.
// `first`: an enum's default, the wire value of the first member its definition declares
function codecOf(node: SerNode, type: CsharpTypeContext, first: (typeName: string) => string): string {
  switch (node.kind) {
    case 'scalar':
      return `DpCodecs.${OP_CODEC[node.op]}`;
    case 'enum':
      return `new DpEnumCodec<${type.enumType}>(${type.enumType}Conversion.FromWire, ${type.enumType}Conversion.ToWire, ${first(node.typeName)})`;
    case 'record':
      return `${type.recordType}Codec.Instance`;
    case 'list':
      return `new DpListCodec<${type.element!.declaredType}>(${codecOf(node.element, type.element!, first)})`;
    case 'set':
      return `new DpSetCodec<${type.element!.declaredType}>(${codecOf(node.element, type.element!, first)})`;
    case 'map':
      return `new DpMapCodec<${type.key!.declaredType}, ${type.value!.declaredType}>(${codecOf(node.key, type.key!, first)}, ${codecOf(node.value, type.value!, first)})`;
  }
}
// Field-by-field comparison of two records in memory. Each line returns the path of the first difference.
function diffLines(node: SerNode, type: CsharpTypeContext, a: string, b: string, where: string, level: number): string[] {
  switch (node.kind) {
    case 'scalar':
      if (node.op === 'binary') return [`if (!${a}.AsSpan().SequenceEqual(${b})) return "${where}";`];
      if (node.op === 'f32' || node.op === 'f64') {
        const nan = node.op === 'f32' ? 'float.IsNaN' : 'double.IsNaN';
        return [`if (!(${a} == ${b} || (${nan}(${a}) && ${nan}(${b})))) return "${where}";`];
      }
      return [`if (${a} != ${b}) return "${where}";`];
    case 'enum':
      return [`if (${a} != ${b}) return "${where}";`];
    case 'record':
      return [
        '{',
        `    string? inner${level} = ${type.recordType}Codec.Diff(${a}, ${b});`,
        `    if (inner${level} != null) return "${where}." + inner${level};`,
        '}',
      ];
    case 'list':
      return [
        `if (${a}.Count != ${b}.Count) return "${where}.length";`,
        `for (int i${level} = 0; i${level} < ${a}.Count; i${level} += 1)`,
        '{',
        `    var x${level} = ${a}[i${level}];`,
        `    var y${level} = ${b}[i${level}];`,
        ...diffLines(node.element, type.element!, `x${level}`, `y${level}`, `${where}[]`, level + 1).map((line) => `    ${line}`),
        '}',
      ];
    case 'set':
      return [
        `if (${a}.Count != ${b}.Count) return "${where}.size";`,
        `foreach (var x${level} in ${a})`,
        '{',
        `    if (!${b}.Contains(x${level})) return "${where}{}";`,
        '}',
      ];
    case 'map':
      return [
        `if (${a}.Count != ${b}.Count) return "${where}.size";`,
        `foreach (var e${level} in ${a})`,
        '{',
        `    if (!${b}.TryGetValue(e${level}.Key, out var y${level})) return "${where}<key>";`,
        `    var x${level} = e${level}.Value;`,
        ...diffLines(node.value, type.value!, `x${level}`, `y${level}`, `${where}<>`, level + 1).map((line) => `    ${line}`),
        '}',
      ];
  }
}

function indentBlock(lines: readonly string[], indent: number): string {
  const pad = ' '.repeat(indent);
  return lines.map((line) => pad + line).join('\n');
}

export function projectCsharpCodec(schema: CanonicalObjectSchema): CsharpCodecContext {
  const first = enumFirstWire(schema);
  const firstRecord = schema.records[0];
  if (!firstRecord) {
    throw new Error('[csharp-serializer] schema declares no record; the codec has no namespace');
  }
  const namespaceName = projectCsharpRecord(firstRecord).namespaceName;

  const plans = planSchema(schema);
  const directRecords = directProtobufRecords(plans);
  const records = schema.records.map((source, recordIndex) => {
    const projected = projectCsharpRecord(source);
    const plan = plans[recordIndex]!;
    const zeroBody: string[] = [];
    const diffBody: string[] = [];
    const writeBody: string[] = [];
    const readDeclarations: string[] = [];
    const readCases: string[] = [];
    const orderedReads: string[] = [];
    const protobufReads: string[] = [];
    const protobufWholeRead: string[] = [];
    const protobufWholeWrite: string[] = [];
    const requiredChecks: string[] = [];
    const codecFields: string[] = [];
    const directFields: CsharpDirectField[] = [];
    const baseFills: string[] = [];

    plan.fields.forEach((field, index) => {
      const context = projected.fields[index]!;
      const member = `record.${context.memberName}`;
      const typeContext: CsharpTypeContext = context;
      const required = field.cardinality === 'required';
      const codec = `C${field.id}`;
      const collection = ['list', 'set', 'map'].includes(field.node.kind);
      // one line per field: the field's codec, built once
      codecFields.push(`private static readonly IDpCodec<${typeContext.declaredType}> ${codec} = ${codecOf(field.node, typeContext, first)};`);

      // A field a codec leaves off the wire while it holds its default (SERIALIZER_CONTRACT presence): an implicit
      // scalar or enum. The default is the member of DpBase, the record's default value; a member without a
      // declared default holds the zero value there. A float is compared by its bits (-0 is not 0).
      const omittable =
        field.cardinality === 'implicit' && !context.isOptional && (field.node.kind === 'scalar' || field.node.kind === 'enum');
      const base = `DpBase.${context.memberName}`;
      const differs = !omittable
        ? undefined
        : (v: string): string =>
            field.node.kind === 'scalar' && (field.node.op === 'f32' || field.node.op === 'f64')
              ? `!DpField.SameBits(${v}, ${base})`
              : field.node.kind === 'scalar' && field.node.op === 'binary'
                ? `!DpField.SameBytes(${v}, ${base})`
                : `${v} != ${base}`;
      if (omittable && !field.declaredDefault) baseFills.push(`made.${context.memberName} = ${codec}.Zero();`);

      const pbTag = protobufScalarTag(field);
      if (pbTag && (field.node.kind === 'scalar' || field.node.kind === 'enum')) {
        const value = `v${field.id}`;
        const tests: string[] = [];
        if (context.isOptional || (!required && !isValueType(field.node))) {
          tests.push(`${member} is { } ${value}`);
        } else {
          protobufWholeWrite.push(`var ${value} = ${member};`);
          if (!isValueType(field.node)) protobufWholeWrite.push(`if (${value} is null) throw new ${CS_ERROR_TYPE}("required field ${plan.name}.${field.schemaName} is unset");`);
        }
        if (omittable && !field.declaredDefault) tests.push(`!${codec}.IsZero(${value})`);
        const payload = [pbTag < 128 ? `o.Byte(${pbTag});` : `o.Varint(${pbTag}u);`];
        if (field.node.kind === 'enum') payload.push(`o.Varint64(unchecked((ulong)${typeContext.enumType}Conversion.ToWire(${value})));`);
        else switch (field.node.op) {
          case 'bool': payload.push(`o.Byte(${value} ? 1 : 0);`); break;
          case 'f32': case 'f64': payload.push(`o.${OP_CODEC[field.node.op]}(${value}, true);`); break;
          case 'string': payload.push(`int size${field.id} = Dp.Utf8Count(${value});`, `o.Varint((uint)size${field.id});`, `o.Utf8(${value}, size${field.id});`); break;
          case 'binary': payload.push(`o.Varint((uint)${value}.Length);`, `o.Bytes(${value});`); break;
          default: payload.push(`o.Varint64(unchecked((ulong)${value}));`);
        }
        if (tests.length) protobufWholeWrite.push(`if (${tests.join(' && ')})`, '{', ...payload.map(line => '    ' + line), '}');
        else protobufWholeWrite.push(...payload);
      }
      if (directRecords.has(plan.name) && !pbTag) {
        const repeated = field.node.kind === 'list';
        const child = repeated ? typeContext.element?.recordType : typeContext.recordType;
        const value = `v${field.id}`;
        protobufWholeWrite.push(`var ${value} = ${member};`);
        if (required) protobufWholeWrite.push(`if (${value} is null) throw new ${CS_ERROR_TYPE}("required field ${plan.name}.${field.schemaName} is unset");`);
        const tag = field.id * 8 + 2;
        const take = tag < 128 ? `input.TakeTag(${tag})` : `input.TakeLongTag(${tag}u)`;
        const readChild = [`var childInput${field.id} = input.Child();`,
          `var child${field.id} = ${child}Codec.ReadProtobuf(childInput${field.id}, depth + ${repeated ? 2 : 1});`,
          `if (child${field.id} is null) return null;`];
        if (repeated) {
          protobufWholeRead.push(`if (${take})`, '{', `    ${member} = new();`, '    do', '    {',
            `        Dp.CheckCount((long)${member}.Count + 1);`, ...readChild.map(line => '        ' + line),
            `        ${member}.Add(child${field.id});`, `    } while (${take});`, '}');
          if (!context.isOptional) protobufWholeRead.push(`else { ${member} = new(); }`);
        } else {
          protobufWholeRead.push(`if (${take})`, '{', ...readChild.map(line => '    ' + line),
            `    ${member} = child${field.id};`, '}');
          if (required) protobufWholeRead.push('else return null;');
        }
        const body = [tag < 128 ? `o.Byte(${tag});` : `o.Varint(${tag}u);`,
          `int slot${field.id} = o.OpenPbLength();`,
          `${child}Codec.WriteProtobuf(${repeated ? 'item' : value}, o, depth + ${repeated ? 2 : 1});`,
          `o.ClosePbLength(slot${field.id});`];
        const put = repeated ? [`foreach (var item in ${value})`, '{', ...body.map(line => '    ' + line), '}'] : body;
        if (required) protobufWholeWrite.push(...put);
        else protobufWholeWrite.push(`if (${value} is not null)`, '{', ...put.map(line => '    ' + line), '}');
      }

      const unpacked = `, ${field.unpacked}, ${headerArguments(field)}`;
      if (field.node.kind === 'scalar') {
        const value = `v${field.id}`;
        const tests: string[] = [];
        const reference = !isValueType(field.node);
        if (context.isOptional || (!required && reference)) {
          tests.push(`${member} is { } ${value}`);
        } else {
          writeBody.push(`var ${value} = ${member};`);
          if (reference) writeBody.push(`if (${value} is null) throw new ${CS_ERROR_TYPE}("required field ${plan.name}.${field.schemaName} is unset");`);
        }
        if (differs) tests.push(`(!w.OmitsDefaults || ${differs(value)})`);
        if (omittable && !field.declaredDefault) tests.push(`(!w.DropsZero || !${codec}.IsZero(${value}))`);
        if (reference && (required || (omittable && !field.declaredDefault))) tests.push(`(!w.DropsEmpty || ${value}.Length != 0)`);
        const body = [
          `w.SchemaFieldBegin(${field.id}, "${field.schemaName}", DpType.${field.node.wire}, ${headerArguments(field)});`,
          ...(field.unpacked ? ['w.Unpacked();'] : []),
          `w.${OP_CODEC[field.node.op]}(${value});`,
          'w.FieldEnd();',
        ];
        if (tests.length) writeBody.push(`if (${tests.join(' && ')})`, '{', ...body.map(line => '    ' + line), '}');
        else writeBody.push(...body);
      } else if (required) {
        writeBody.push(`DpField.Required(w, ${field.id}, "${field.schemaName}", ${codec}, ${member}, "${plan.name}.${field.schemaName}"${unpacked});`);
      } else if (field.cardinality === 'optional' || context.isOptional) {
        writeBody.push(`DpField.Optional(w, ${field.id}, "${field.schemaName}", ${codec}, ${member}${unpacked});`);
      } else {
        const call = `DpField.Implicit(w, ${field.id}, "${field.schemaName}", ${codec}, ${member}, ${field.declaredDefault}${unpacked});`;
        // a format that omits defaults (dppack) does not send the field while it holds its default
        writeBody.push(differs ? `if (!w.OmitsDefaults || ${differs(member)}) ${call}` : call);
      }

      const left = `left${field.id}`;
      const right = `right${field.id}`;
      const compare = diffLines(field.node, typeContext, left, right, field.schemaName, 0).map((line) => `    ${line}`);
      if (isValueType(field.node) && !context.isOptional) {
        diffBody.push('{');
        diffBody.push(`    var ${left} = a.${context.memberName};`);
        diffBody.push(`    var ${right} = b.${context.memberName};`);
        diffBody.push(...compare);
        diffBody.push('}');
      } else {
        // Both unset or both set; a collection that is unset and one that is empty are the same.
        const set = collection ? '{ Count: > 0 }' : '{ }';
        diffBody.push(`if (a.${context.memberName} is ${set} ${left})`);
        diffBody.push('{');
        diffBody.push(`    if (!(b.${context.memberName} is ${set} ${right})) return "${field.schemaName}";`);
        diffBody.push(...compare);
        diffBody.push('}');
        diffBody.push(`else if (b.${context.memberName} is ${set})`);
        diffBody.push('{');
        diffBody.push(`    return "${field.schemaName}";`);
        diffBody.push('}');
      }

      // A collection is cleared before it is filled, so reusing it is always safe. A record is filled field by
      // field and keeps what the wire leaves out, so only one that starts as the type's own default is reused:
      // a declared default naming fields (`= {resultCode: 1}`) would leak into a record read off the wire.
      const declared = source.fields[index]!.default;
      const namedRecordDefault =
        declared.kind === 'value' && declared.value.kind === 'record' && declared.value.fields.length > 0;
      const reusable = collection || (field.node.kind === 'record' && !namedRecordDefault);
      directFields.push({
        field, memberName: context.memberName, type: typeContext, isOptional: context.isOptional, reusable,
        differs, base: omittable ? base : undefined,
      });
      // a reference member may be unset (null); `!` keeps T the codec's own non-nullable type
      const current = isValueType(field.node) ? 'default' : `${member}!`;
      // Presence is decided by whether the field was on the wire, not by what the member happens to hold.
      // A wire that drops zero values has no declared defaults: an absent implicit scalar or enum is zero there,
      // and an absent collection is the empty one even with a declared default (an empty one leaves no bytes).
      const implicitZero =
        field.cardinality === 'implicit' &&
        (collection || (!field.declaredDefault && (field.node.kind === 'scalar' || field.node.kind === 'enum')));
      // an implicit scalar or enum with a declared default: left off by a codec that omits defaults, filled on read
      const filled = omittable && field.declaredDefault;
      const tracked = required || implicitZero || filled;
      const partMethod = { list: 'ReadListPart', set: 'ReadSetPart', map: 'ReadMapPart', record: 'ReadRecordPart' }[field.node.kind as 'list' | 'set' | 'map' | 'record'];
      if (partMethod && !tracked) readDeclarations.push(`bool seen${field.id} = false;`);
      const read = partMethod
        ? `DpField.${partMethod}(r, ${codec}, ${current}, seen${field.id} || merging${field.node.kind === 'record' ? `, ${reusable}` : ''})`
        : `DpField.Read(r, ${codec}, ${current}, ${reusable})`;
      const assign = field.node.kind === 'scalar'
        ? `${member} = DpField.Read${OP_CODEC[field.node.op]}(r);`
        : `${member} = ${read};`;
      readCases.push(
        `case ${field.id}: ${assign}${(tracked || partMethod) ? ` seen${field.id} = true;` : ''} break;`,
      );
      // In write order: a reader that predicts the next header (dppack) reads the value with no dispatch; a miss
      // consumes nothing and the loop below reads the rest.
      const orderedValue = field.node.kind === 'scalar'
        ? `r.${OP_CODEC[field.node.op]}()`
        : `${codec}.Read(r, ${current}, ${reusable})`;
      const pbValue = field.node.kind === 'scalar' ? PROTOBUF_INPUT[field.node.op]
        : field.node.kind === 'enum' ? `${typeContext.enumType}Conversion.FromWire(unchecked((int)input.Varint64()))` : undefined;
      if (pbValue && protobufScalarTag(field)) {
        protobufWholeRead.push(
          protobufScalarTag(field) < 128 ? `if (!input.TakeTag(${protobufScalarTag(field)})) return null;`
            : `if (input.AtEnd() || input.Varint() != ${protobufScalarTag(field)}u) return null;`,
          `${member} = ${pbValue};`,
        );
      }
      if (field.node.kind === 'scalar' && field.id > 0 && field.id < 16) {
        const op = field.node.op;
        protobufReads.push(
          `if (pb.TakeScalarTag(${protobufShortTag(field)}, messageEnd)) { ${member} = pb.${OP_CODEC[op]}();${tracked ? ` seen${field.id} = true;` : ''} }`,
        );
      }
      orderedReads.push(
        `if (dp.NextSchemaField(${codec}.Wire, ${field.id}, ${headerArguments(field)})) { ${member} = ${orderedValue};${tracked ? ` seen${field.id} = true;` : ''} }`,
      );

      if (required) {
        readDeclarations.push(`bool seen${field.id} = false;`);
        // A required record that requires itself directly has no finite zero value.
        const selfRequired = field.node.kind === 'record' && typeContext.recordType === projected.recordName;
        if (selfRequired) {
          requiredChecks.push(`DpField.MissingSelf(seen${field.id}, "${plan.name}.${field.schemaName}");`);
        } else {
          if (!collection) zeroBody.push(`${member} = ${codec}.Zero();`);
          requiredChecks.push(`${member} = DpField.Missing(r, seen${field.id}, ${codec}, ${member}, "${plan.name}.${field.schemaName}");`);
        }
      } else if (implicitZero) {
        readDeclarations.push(`bool seen${field.id} = false;`);
        requiredChecks.push(`${member} = DpField.Absent(r, seen${field.id}, ${codec}, ${member});`);
      } else if (filled) {
        readDeclarations.push(`bool seen${field.id} = false;`);
        requiredChecks.push(`if (!seen${field.id} && r.FillsDefaults) ${member} = ${base};`);
      }
    });
    // the record's default value, after the field codecs it takes zero values from
    codecFields.push(
      `private static readonly ${projected.recordName} DpBase = DpMakeBase();`,
      `private static ${projected.recordName} DpMakeBase() { var made = new ${projected.recordName}(); ${baseFills.join(' ')} return made; }`,
    );

    return Object.freeze({
      recordName: projected.recordName,
      sourceModule: source.sourceModule,
      codecFields: indentBlock(codecFields, 4),
      namespaceName: projected.namespaceName,
      qualifiedType: `global::${projected.namespaceName}.${projected.recordName}`,
      canonicalName: plan.name,
      flat: plan.flat,
      proto: plan.proto,
      zeroBody: indentBlock(zeroBody, 8),
      diffBody: indentBlock(diffBody, 8),
      fields: plan.fields.map((field) => ({ id: field.id, schemaName: field.schemaName })),
      writeBody: indentBlock(writeBody, 8),
      readDeclarations: indentBlock(readDeclarations, 8),
      readCases: indentBlock(readCases, 16),
      protobufReads: indentBlock(protobufReads, 12),
      protobufWholeWrite: directRecords.has(plan.name) ? indentBlock(protobufWholeWrite, 8) : '',
      protobufWholeRead: directRecords.has(plan.name) ? indentBlock(protobufWholeRead, 8) : '',
      orderedReads: indentBlock(orderedReads, 12),
      requiredChecks: indentBlock(requiredChecks, 8),
      ...emitCsharpDppackDirect(plan, directFields),
    });
  });

  return Object.freeze({
    namespaceName,
    errorType: CS_ERROR_TYPE,
    formats: formatsFor('csharp'),
    records: Object.freeze(records),
  });
}
