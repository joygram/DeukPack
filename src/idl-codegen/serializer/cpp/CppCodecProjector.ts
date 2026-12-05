import { directProtobufRecords, headerArguments, protobufScalarTag } from '../CompatibilityHeader';
import type { CanonicalObjectSchema } from '../../contracts/CanonicalObjectSchema';
import { projectCppEnum, projectCppRecord } from '../../backend/cpp/CppProjector';
import type { CppAllocatorMode, CppTypeContext } from '../../backend/cpp/CppContext';
import { formatsFor, planSchema, type SerNode, type SerOp } from '../SerializerPlan';

export const CPP_ERROR_TYPE = 'DpProtocolError';
export const CPP_RUNTIME_HEADER = 'dp_serializer.hpp';
export const CPP_RUNTIME_SOURCE = 'dp_serializer.cpp';
export const CPP_CODEC_HEADER = 'dp_codec.hpp';
export const CPP_RUNTIME_NAMESPACE = 'deukpack';

export interface CppCodecRecordPlan {
  readonly recordName: string;
  // <record>.codec: the stem of this record's own codec header and source
  readonly codecFile: string;
  readonly recordHeader: string;
  // the IDL file that declares it: codecs are joined one header and one source per source module
  readonly sourceModule: string;
  readonly codecGuard: string;
  // codec headers of the records this record's fields reach: all its source includes besides its own
  readonly codecIncludes: readonly string[];
  // ::ns::Record: the codec sits in one namespace and records live in their own.
  readonly qualifiedType: string;
  readonly canonicalName: string;
  readonly flat: boolean;
  readonly proto: boolean;
  readonly resetStatement: string;
  readonly zeroBody: string;
  readonly diffBody: string;
  readonly fieldCount: number;
  readonly fields: readonly { readonly id: number; readonly schemaName: string }[];
  readonly writeBody: string;
  readonly protobufScalarWrite: string;
  readonly protobufScalarRead: string;
  readonly seenDeclarations: string;
  readonly readCases: string;
  readonly orderedReads: string;
  readonly requiredChecks: string;
}

export interface CppCodecContext {
  readonly pmr: boolean;
  readonly errorType: string;
  readonly runtimeHeader: string;
  readonly codecHeader: string;
  readonly runtimeNamespace: string;
  readonly namespaceName: string;
  readonly guardMacro: string;
  readonly formats: readonly string[];
  readonly includes: readonly string[];
  // each enum's rendered header and the IDL file that declares it (the objects file that now holds it)
  readonly enumHeaders: readonly { readonly header: string; readonly sourceModule: string }[];
  readonly records: readonly CppCodecRecordPlan[];
}

const NS = CPP_RUNTIME_NAMESPACE;

const OP_TAG: Readonly<Record<SerOp, string>> = {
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

const CARD: Readonly<Record<'required' | 'optional' | 'implicit', string>> = {
  required: `${CPP_RUNTIME_NAMESPACE}::DpCard::Required`,
  optional: `${CPP_RUNTIME_NAMESPACE}::DpCard::Optional`,
  implicit: `${CPP_RUNTIME_NAMESPACE}::DpCard::Implicit`,
};

// The compile-time tag naming a value's wire shape: the runtime helpers are instantiated once per tag.
function tagOf(node: SerNode, type: CppTypeContext): string {
  switch (node.kind) {
    case 'scalar':
      return `${NS}::tag::${OP_TAG[node.op]}`;
    case 'enum':
      return `${NS}::tag::Enum<${type.enumType}, &${type.enumType}FromWire>`;
    case 'record':
      return `${NS}::tag::Record<${type.recordType}>`;
    case 'list':
      return `${NS}::tag::List<${tagOf(node.element, type.element!)}>`;
    case 'set':
      return `${NS}::tag::Set<${tagOf(node.element, type.element!)}>`;
    case 'map':
      return `${NS}::tag::Map<${tagOf(node.key, type.key!)}, ${tagOf(node.value, type.value!)}>`;
  }
}

function indent(lines: readonly string[]): string[] {
  return lines.map((line) => `    ${line}`);
}

// How a read places what it builds.
interface ReadMode {
  readonly pmr: boolean;
}

// Puts a record back to its declared defaults. In pmr mode the defaults are built with the record's own
// allocator, so resetting never reaches for the default resource.
function resetRecord(recordType: string, target: string, mode: ReadMode): string {
  return mode.pmr ? `${target} = ${recordType}(${target}.get_allocator());` : `${target} = ${recordType}{};`;
}

// Field-by-field comparison of two records in memory. Each line returns the path of the first difference.
function diffLines(node: SerNode, type: CppTypeContext, a: string, b: string, where: string, level: number): string[] {
  switch (node.kind) {
    case 'scalar':
      if (node.op === 'f32' || node.op === 'f64') {
        return [`if (!(${a} == ${b} || (${a} != ${a} && ${b} != ${b}))) return "${where}";`];
      }
      return [`if (${a} != ${b}) return "${where}";`];
    case 'enum':
      return [`if (${a} != ${b}) return "${where}";`];
    case 'record':
      return [
        '{',
        `    const std::string inner${level} = DpDiff(${a}, ${b});`,
        `    if (!inner${level}.empty()) return "${where}." + inner${level};`,
        '}',
      ];
    case 'list':
      return [
        `if (${a}.size() != ${b}.size()) return "${where}.length";`,
        `for (std::size_t i${level} = 0; i${level} < ${a}.size(); ++i${level}) {`,
        `    const auto& x${level} = ${a}[i${level}];`,
        `    const auto& y${level} = ${b}[i${level}];`,
        ...indent(diffLines(node.element, type.element!, `x${level}`, `y${level}`, `${where}[]`, level + 1)),
        '}',
      ];
    case 'set':
      return [
        `if (${a}.size() != ${b}.size()) return "${where}.size";`,
        `for (const auto& x${level} : ${a}) {`,
        `    if (${b}.find(x${level}) == ${b}.end()) return "${where}{}";`,
        '}',
      ];
    case 'map':
      return [
        `if (${a}.size() != ${b}.size()) return "${where}.size";`,
        `for (const auto& [k${level}, x${level}] : ${a}) {`,
        `    const auto found${level} = ${b}.find(k${level});`,
        `    if (found${level} == ${b}.end()) return "${where}<key>";`,
        `    const auto& y${level} = found${level}->second;`,
        ...indent(diffLines(node.value, type.value!, `x${level}`, `y${level}`, `${where}<>`, level + 1)),
        '}',
      ];
  }
}

function indentBlock(lines: readonly string[], width: number): string {
  const pad = ' '.repeat(width);
  return lines.map((line) => pad + line).join('\n');
}

export function projectCppCodec(schema: CanonicalObjectSchema, allocator: CppAllocatorMode = 'std'): CppCodecContext {
  const mode: ReadMode = { pmr: allocator === 'pmr' };
  const enums = schema.enums.map((source) => projectCppEnum(source));
  const projectedRecords = schema.records.map((source) => projectCppRecord(source, allocator));
  const first = projectedRecords[0];
  if (!first) {
    throw new Error('[cpp-serializer] schema declares no record');
  }

  const plans = planSchema(schema);
  const directRecords = directProtobufRecords(plans);
  // Each record's codec is its own pair of files, and a codec source includes only the codecs of the records
  // its fields reach, so one record builds without the rest of the schema.
  const indexByName = new Map(plans.map((plan, index) => [plan.name, index] as const));
  const leafIndex = new Map<string, number>();
  plans.forEach((plan, index) => leafIndex.set(plan.name.split('.').pop()!, index));
  const codecFileOf = (index: number): string => `${projectedRecords[index]!.outputModule}.codec`;
  const reachedRecords = (index: number): string[] => {
    const found = new Set<number>();
    const walk = (node: SerNode): void => {
      if (node.kind === 'record') {
        const name = node.typeName.replace(/::/g, '.');
        const target = indexByName.get(name) ?? leafIndex.get(name.split('.').pop()!);
        if (target !== undefined && target !== index) found.add(target);
      } else if (node.kind === 'list' || node.kind === 'set') {
        walk(node.element);
      } else if (node.kind === 'map') {
        walk(node.key);
        walk(node.value);
      }
    };
    for (const field of plans[index]!.fields) walk(field.node);
    return [...found].map((target) => `${codecFileOf(target)}.hpp`).sort();
  };
  const records = schema.records.map((_source, recordIndex) => {
    const projected = projectedRecords[recordIndex]!;
    const plan = plans[recordIndex]!;
    const zeroBody: string[] = [];
    const diffBody: string[] = [];
    const writeBody: string[] = [];
    const protobufScalarWrite: string[] = [];
    const protobufScalarRead: string[] = [];
    const seenDeclarations: string[] = [];
    const readCases: string[] = [];
    const orderedReads: string[] = [];
    const requiredChecks: string[] = [];

    // the record's default value: a member without a declared default holds the zero value there
    const baseFills: string[] = [];
    let omitted = 0;
    // seen[k]: whether the k-th tracked field (required, or implicit with a zero to restore) was on the wire
    let tracked = 0;
    plan.fields.forEach((field, index) => {
      const context = projected.fields[index]!;
      const member = `record.${context.memberName}`;
      const type: CppTypeContext = { ...context, declaredType: context.valueType };
      const tag = tagOf(field.node, type);
      const card = CARD[field.cardinality];
      const put = `${NS}::DpWriteSchemaField<${tag}, ${card}, ${field.declaredDefault}, ${field.unpacked}, ${headerArguments(field)}>(w, ${field.id}, "${field.schemaName}", ${member});`;
      // A field a codec leaves off the wire while it holds its default (SERIALIZER_CONTRACT presence): an implicit
      // scalar or enum, compared to the same member of the record's default value (`base`); a float by its bits.
      const omittable =
        field.cardinality === 'implicit' && !context.isOptional && (field.node.kind === 'scalar' || field.node.kind === 'enum');
      if (omittable) {
        const float = field.node.kind === 'scalar' && (field.node.op === 'f32' || field.node.op === 'f64');
        const apart = float ? `!${NS}::DpSameBits(${member}, base.${context.memberName})` : `!(${member} == base.${context.memberName})`;
        if (!field.declaredDefault) baseFills.push(`${NS}::DpZeroField<${tag}>(made.${context.memberName});`);
        omitted += 1;
        writeBody.push(`if (!omits || ${apart}) ${put}`);
      } else {
        writeBody.push(put);
      }

      const pbTag = protobufScalarTag(field);
      if (pbTag && (field.node.kind === 'enum' || field.node.kind === 'scalar')) {
        protobufScalarRead.push(`if (ordered.AtEnd() || ordered.Varint() != ${pbTag}u) break;`,
          `${NS}::DpTakeField<${tag}>(scalar, record, ${member});`);
        const value = context.isOptional ? `(*${member})` : member;
        const guard = context.isOptional ? `${member}.has_value()`
          : omittable && !field.declaredDefault ? `!${NS}::detail::IsZero(${member})` : '';
        const payload = [pbTag < 128 ? `out.Byte(${pbTag});` : `out.Varint(${pbTag}u);`];
        const op = field.node.kind === 'enum' ? 'i32' : field.node.op;
        if (op === 'string' || op === 'binary') {
          payload.push(`if (${value}.size() > std::numeric_limits<std::uint32_t>::max()) ${NS}::detail::Fail("xpb payload exceeds the 32-bit length range");`,
            `out.Counted(${value}.data(), ${value}.size());`);
        } else if (op === 'f32' || op === 'f64') {
          payload.push(`out.${op.toUpperCase()}(${value}, true);`);
        } else if (op === 'bool') {
          payload.push(`out.Byte(${value} ? 1 : 0);`);
        } else {
          const integer = field.node.kind === 'enum' ? `static_cast<std::int32_t>(${value})` : value;
          payload.push(`out.Varint64(static_cast<std::uint64_t>(${integer}));`);
        }
        if (guard) protobufScalarWrite.push(`if (${guard}) {`, ...indent(payload), '}');
        else protobufScalarWrite.push(...payload);
      }

      if (directRecords.has(plan.name) && !pbTag) {
        const repeated = field.node.kind === 'list';
        const child = repeated ? 'item' : context.isOptional ? `(*${member})` : member;
        const lengthTag = field.id * 8 + 2;
        const body = [lengthTag < 128 ? `out.Byte(${lengthTag});` : `out.Varint(${lengthTag}u);`,
          'const auto slot = out.Size();', 'out.Byte(0);',
          `DpWriteXpb(${child}, out, depth + ${repeated ? 2 : 1});`, 'out.CloseProtobufSlot(slot, 1);'];
        const container = context.isOptional ? `(*${member})` : member;
        const nested = repeated ? [`${NS}::detail::CheckDepth(depth + 1);`, `for (const auto& item : ${container}) {`, ...indent(body), '}'] : body;
        const block = context.isOptional ? `if (${member}.has_value()) {` : '{';
        protobufScalarWrite.push(block, ...indent(nested), '}');
      }

      const left = `a.${context.memberName}`;
      const right = `b.${context.memberName}`;
      if (context.isOptional) {
        diffBody.push(`if (${left}.has_value() != ${right}.has_value()) return "${field.schemaName}";`);
        diffBody.push(`if (${left}.has_value() && ${right}.has_value()) {`);
        diffBody.push(...indent(diffLines(field.node, type, `(*${left})`, `(*${right})`, field.schemaName, 0)));
        diffBody.push('}');
      } else {
        diffBody.push('{');
        diffBody.push(...indent(diffLines(field.node, type, left, right, field.schemaName, 0)));
        diffBody.push('}');
      }

      // Presence is decided by whether the field was on the wire, not by what the member happens to hold.
      // An implicit scalar or enum without a declared default, or an implicit collection, reads as zero when absent.
      const implicitZero =
        field.cardinality === 'implicit' &&
        (['list', 'set', 'map'].includes(field.node.kind) ||
          (!field.declaredDefault && ['scalar', 'enum'].includes(field.node.kind)));
      const seen = field.cardinality === 'required' || implicitZero || ['list', 'set', 'map', 'record'].includes(field.node.kind) ? `seen[${tracked++}]` : undefined;
      const read = field.node.kind === 'record'
        ? `${NS}::DpReadRecordPart<${tag}>(r, record, ${member}, ${seen} || merging)`
        : ['list', 'set', 'map'].includes(field.node.kind)
        ? `${NS}::DpReadCollectionPart<${tag}>(r, record, ${member}, ${seen} || merging)`
        : `${NS}::DpReadField<${tag}>(r, record, ${member})`;
      readCases.push(`case ${field.id}: ${read};${seen ? ` ${seen} = true;` : ''} break;`);
      // In write order: a reader that predicts the next header (dppack) takes the value with no dispatch; a miss
      // consumes nothing and the loop below reads the rest.
      orderedReads.push(
        `if (r.NextSchemaField(${tag}::kWire, ${field.id}, ${headerArguments(field)})) { ${NS}::DpTakeField<${tag}>(r, record, ${member});${seen ? ` ${seen} = true;` : ''} }`,
      );

      if (field.cardinality === 'required') {
        // A required record that requires itself directly has no finite zero value.
        const selfRequired = field.node.kind === 'record' && context.recordType === `::${projected.namespaceName}::${projected.recordName}`;
        if (selfRequired) {
          requiredChecks.push(`${NS}::DpRequiredSelf(${seen}, "${plan.name}.${field.schemaName}");`);
        } else {
          if (field.node.kind === 'scalar' || field.node.kind === 'enum' || field.node.kind === 'record') {
            zeroBody.push(`${NS}::DpZeroField<${tag}>(${member});`);
          }
          requiredChecks.push(`${NS}::DpRequiredField<${tag}>(r, ${seen}, ${member}, "${plan.name}.${field.schemaName}");`);
        }
      } else if (implicitZero) {
        requiredChecks.push(
          // a collection, a string or a binary: absent is empty where the format drops empties
          `${NS}::${
            ['list', 'set', 'map'].includes(field.node.kind) || (field.node.kind === 'scalar' && ['string', 'binary'].includes(field.node.op))
              ? 'DpAbsentCollection'
              : 'DpImplicitField'
          }(r, ${seen}, ${member});`,
        );
      }
    });
    if (tracked > 0) seenDeclarations.push(`bool seen[${tracked}] = {};`);
    if (omitted > 0) {
      const type = `::${projected.namespaceName}::${projected.recordName}`;
      writeBody.unshift(
        'const bool omits = w.OmitsDefaults();',
        `static const ${type} base = [] { ${type} made{}; ${baseFills.join(' ')} return made; }();`,
      );
    }

    return Object.freeze({
      recordName: projected.recordName,
      codecFile: codecFileOf(recordIndex),
      recordHeader: `${projected.outputModule}.hpp`,
      sourceModule: schema.records[recordIndex]!.sourceModule,
      codecGuard: `${projected.outputModule.replace(/[^A-Za-z0-9]/g, '_').toUpperCase()}_DP_CODEC_HPP`,
      codecIncludes: Object.freeze(reachedRecords(recordIndex)),
      qualifiedType: `::${projected.namespaceName}::${projected.recordName}`,
      resetStatement: resetRecord(`::${projected.namespaceName}::${projected.recordName}`, 'record', mode),
      canonicalName: plan.name,
      flat: plan.flat,
      proto: plan.proto,
      zeroBody: indentBlock(zeroBody, 4),
      diffBody: indentBlock(diffBody, 4),
      fieldCount: plan.fields.length,
      fields: plan.fields.map((field) => ({ id: field.id, schemaName: field.schemaName })),
      writeBody: indentBlock(writeBody, 4),
      protobufScalarRead: plan.proto && plan.fields.every(f => protobufScalarTag(f)) ? indentBlock(protobufScalarRead, 12) : '',
      protobufScalarWrite: directRecords.has(plan.name) ? indentBlock(protobufScalarWrite, 8) : '',
      seenDeclarations: indentBlock(seenDeclarations, 4),
      readCases: indentBlock(readCases, 12),
      orderedReads: indentBlock(orderedReads, 4),
      requiredChecks: indentBlock(requiredChecks, 4),
    });
  });

  const includes = [
    ...projectedRecords.map((record) => `${record.outputModule}.hpp`),
    ...enums.map((item) => `${item.outputModule}.hpp`),
  ].sort();

  return Object.freeze({
    pmr: mode.pmr,
    errorType: CPP_ERROR_TYPE,
    runtimeHeader: CPP_RUNTIME_HEADER,
    codecHeader: CPP_CODEC_HEADER,
    runtimeNamespace: CPP_RUNTIME_NAMESPACE,
    namespaceName: first.namespaceName,
    guardMacro: `${first.guardMacro.replace(/_[A-Z0-9]+_HPP_?$/, '')}_DP_CODEC_HPP`,
    formats: formatsFor('cpp'),
    includes: Object.freeze(includes),
    enumHeaders: Object.freeze(
      enums.map((item, index) => ({ header: `${item.outputModule}.hpp`, sourceModule: schema.enums[index]!.sourceModule })),
    ),
    records: Object.freeze(records),
  });
}
