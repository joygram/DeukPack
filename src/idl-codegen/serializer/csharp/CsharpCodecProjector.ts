import type { CanonicalObjectSchema } from '../../contracts/CanonicalObjectSchema';
import { projectCsharpRecord } from '../../backend/csharp/CsharpProjector';
import type { CsharpTypeContext } from '../../backend/csharp/CsharpContext';
import { enumFirstWire, formatsFor, planSchema, type SerNode, type SerOp } from '../SerializerPlan';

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
  readonly requiredChecks: string;
}

export interface CsharpCodecContext {
  readonly namespaceName: string;
  readonly errorType: string;
  readonly formats: readonly string[];
  readonly records: readonly CsharpCodecRecordPlan[];
}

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
  const records = schema.records.map((source, recordIndex) => {
    const projected = projectCsharpRecord(source);
    const plan = plans[recordIndex]!;
    const zeroBody: string[] = [];
    const diffBody: string[] = [];
    const writeBody: string[] = [];
    const readDeclarations: string[] = [];
    const readCases: string[] = [];
    const requiredChecks: string[] = [];
    const codecFields: string[] = [];

    plan.fields.forEach((field, index) => {
      const context = projected.fields[index]!;
      const member = `record.${context.memberName}`;
      const typeContext: CsharpTypeContext = context;
      const required = field.cardinality === 'required';
      const codec = `C${field.id}`;
      const collection = ['list', 'set', 'map'].includes(field.node.kind);
      // one line per field: the field's codec, built once
      codecFields.push(`private static readonly IDpCodec<${typeContext.declaredType}> ${codec} = ${codecOf(field.node, typeContext, first)};`);

      const unpacked = field.unpacked ? ', true' : '';
      if (required) {
        writeBody.push(`DpField.Required(w, ${field.id}, "${field.schemaName}", ${codec}, ${member}, "${plan.name}.${field.schemaName}"${unpacked});`);
      } else if (field.cardinality === 'optional' || context.isOptional) {
        writeBody.push(`DpField.Optional(w, ${field.id}, "${field.schemaName}", ${codec}, ${member}${unpacked});`);
      } else {
        writeBody.push(`DpField.Implicit(w, ${field.id}, "${field.schemaName}", ${codec}, ${member}, ${field.declaredDefault}${unpacked});`);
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
      // a reference member may be unset (null); `!` keeps T the codec's own non-nullable type
      const current = isValueType(field.node) ? 'default' : `${member}!`;
      // Presence is decided by whether the field was on the wire, not by what the member happens to hold.
      // A wire that drops zero values has no declared defaults: an absent implicit scalar or enum is zero there,
      // and an absent collection is the empty one even with a declared default (an empty one leaves no bytes).
      const implicitZero =
        field.cardinality === 'implicit' &&
        (collection || (!field.declaredDefault && (field.node.kind === 'scalar' || field.node.kind === 'enum')));
      const tracked = required || implicitZero;
      readCases.push(
        `case ${field.id}: ${member} = DpField.Read(r, ${codec}, ${current}, ${reusable});${tracked ? ` seen${field.id} = true;` : ''} break;`,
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
      }
    });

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
      requiredChecks: indentBlock(requiredChecks, 8),
    });
  });

  return Object.freeze({
    namespaceName,
    errorType: CS_ERROR_TYPE,
    formats: formatsFor('csharp'),
    records: Object.freeze(records),
  });
}
