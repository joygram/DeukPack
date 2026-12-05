import { directProtobufRecords, headerArguments, protobufScalarTag, thriftBinaryType } from '../CompatibilityHeader';
import type { CanonicalObjectSchema } from '../../contracts/CanonicalObjectSchema';
import { projectPythonEnum, projectPythonRecord } from '../../backend/python/PythonProjector';
import type { PythonTypeContext } from '../../backend/python/PythonContext';
import { formatsFor, planSchema, type SerNode, type SerOp } from '../SerializerPlan';

export const PY_ERROR_TYPE = 'DpProtocolError';
export const PY_RUNTIME_MODULE = 'dp_serializer';
export const PY_SERIALIZER_PACKAGE = 'dp_ser_pkg';

export interface PythonCodecRecordPlan {
  readonly recordName: string;
  readonly canonicalName: string;
  readonly outputModule: string;
  // the IDL file that declares it: codecs are grouped one module per source module
  readonly sourceModule: string;
  readonly flat: boolean;
  readonly proto: boolean;
  // one line per field: the value codec that field reads and writes through
  readonly codecConsts: string;
  readonly zeroBody: string;
  readonly deferredDefaults: string;
  readonly initializeLocals: string;
  readonly loadLocals: string;
  readonly updateExisting: string;
  readonly recordDict: string;
  readonly equalsBody: string;
  readonly fields: readonly { readonly id: number; readonly schemaName: string }[];
  readonly writeBody: string;
  readonly readCases: string;
  readonly nestedReadCases: string;
  readonly requiredChecks: string;
  readonly requiredChecksIndented: string;
  readonly seenDeclarations: string;
  readonly orderedReads: string;
  readonly binaryReads: string;
  readonly binaryWrites: string;
  // the dppack dedicated path: the fields on the dppack writer's buffer / reader's input directly
  readonly directWrite: string;
  readonly protobufWrite: string;
  readonly protobufDirectWrite: string;
  readonly scalarProtobufInput: boolean;
  readonly protobufRead: string;
  readonly predictProtobufFrame: boolean;
  readonly directPredicted: string;
}

export interface PythonCodecImport {
  readonly module: string;
  readonly names: readonly string[];
}

// The caller's own pydantic models stand for the schema's records and enums (deukpack.json python.models):
// codecs read into and write from them, and no object module is generated.
export interface PythonBind {
  // modules holding the models, searched in order for each schema name
  readonly models: readonly string[];
  // records of optional scalars whose python form is the one value they hold (a `bool | int | float | str` field)
  readonly scalarChoice: readonly string[];
  // a pyo3 crate beside the python codecs: the Rust codec reads and writes the bound models directly (native/)
  readonly native?: boolean;
}

export interface PythonCodecChoicePlan {
  readonly recordName: string;
  readonly canonicalName: string;
  readonly fields: readonly { readonly id: number; readonly schemaName: string }[];
  readonly writeBody: string;
  readonly readCases: string;
}

export interface PythonCodecBound {
  readonly modules: readonly string[];
  readonly records: readonly string[];
  readonly enums: readonly { readonly name: string; readonly pairs: readonly { readonly name: string; readonly wire: string }[] }[];
}

export interface PythonCodecModule {
  readonly module: string;
  // objects this codec module names
  readonly imports: readonly PythonCodecImport[];
  // bound mode: the models this module takes from the caller's modules; false otherwise
  readonly bound: PythonCodecBound | false;
  // codec modules of other IDL files whose records this module holds (imported as modules: imports may cycle)
  readonly codecModules: readonly string[];
  readonly choices: readonly PythonCodecChoicePlan[];
  readonly records: readonly PythonCodecRecordPlan[];
}

const CHOICE_PYTHON_TYPE: Readonly<Record<SerOp, string>> = {
  bool: 'bool', i8: 'int', u8: 'int', i16: 'int', u16: 'int', i32: 'int', u32: 'int', i64: 'int', u64: 'int',
  f32: 'float', f64: 'float', string: 'str', binary: 'bytes',
};

export interface PythonCodecContext {
  readonly errorType: string;
  readonly runtimeModule: string;
  readonly packageName: string;
  readonly formats: readonly string[];
  readonly modules: readonly PythonCodecModule[];
  // the gate-only comparison (one module for the whole schema): every record's object module
  readonly diffImports: readonly PythonCodecImport[];
  readonly records: readonly PythonCodecRecordPlan[];
}

const INDENT = '    ';

// the dppack wire type byte of each SerWire (DpType in ser_runtime)
const DPPACK_WIRE: Readonly<Record<string, number>> = {
  Bool: 2, Byte: 3, SByte: 4, Int16: 5, UInt16: 6, Int32: 7, UInt32: 8, Int64: 9, UInt64: 10,
  Float: 11, Double: 12, String: 13, Binary: 14, Struct: 15, List: 16, Set: 17, Map: 18,
};

// A fixed-width scalar on dppack: its struct code and width, and the value the writer path packs for `v` (the
// range check of DpPackWriter, taken only when the value is not a plain int already in range).
const intValue = (check: string, low: string, high: string) => (v: string): string =>
  `${v} if type(${v}) is int and ${low} <= ${v} <= ${high} else ${check}(${v})`;
const DPPACK_FIXED: Readonly<Partial<Record<SerOp, { code: string; width: number; value: (v: string) => string }>>> = {
  bool: { code: 'B', width: 1, value: (v) => `1 if ${v} else 0` },
  i8: { code: 'b', width: 1, value: intValue('_as_i8', '-128', '127') },
  u8: { code: 'B', width: 1, value: intValue('_as_u8', '0', '255') },
  i16: { code: 'h', width: 2, value: intValue('_as_i16', '-32768', '32767') },
  u16: { code: 'H', width: 2, value: intValue('_as_u16', '0', '65535') },
  i32: { code: 'i', width: 4, value: intValue('_as_i32', '-2147483648', '2147483647') },
  u32: { code: 'I', width: 4, value: intValue('_as_u32', '0', '4294967295') },
  i64: { code: 'q', width: 8, value: intValue('_as_i64', '-9223372036854775808', '9223372036854775807') },
  u64: { code: 'Q', width: 8, value: intValue('_as_u64', '0', '18446744073709551615') },
  f32: { code: 'f', width: 4, value: (v) => `_fround(${v})` },
  f64: { code: 'd', width: 8, value: (v) => `float(${v})` },
};

// XtBinary collection headers and element representations are fixed by the IDL.
function thriftBinaryPayload(node: SerNode, value: string, codec: string, depth = 0): string[] {
  if (node.kind === 'record' || node.kind === 'enum') return [`${codec}.put(w, ${value})`];
  if (node.kind === 'scalar') {
    const op = node.op;
    if (op === 'string' || op === 'binary') {
      const raw = op === 'string' ? `encoded${depth}` : value;
      return [...(op === 'string' ? [`${raw} = _utf8_encode(${value})`] : []),
        `buf += struct.pack('>I', len(${raw}) & 0xffffffff)`, `buf += ${raw}`];
    }
    const fixed = DPPACK_FIXED[op]!;
    const normalized = op === 'f32' || op === 'f64' ? `float(${value})` : fixed.value(value);
    return [`buf += struct.pack('>${op === 'f32' ? 'd' : fixed.code}', ${normalized})`];
  }
  if (node.kind === 'map') {
    const key = `key${depth}`, item = `item${depth}`;
    return [`buf += struct.pack('>BBI', ${thriftBinaryType(node.key.wire)}, ${thriftBinaryType(node.value.wire)}, len(${value}) & 0xffffffff)`,
      `for ${key}, ${item} in ${value}.items():`,
      ...indented(thriftBinaryPayload(node.key, key, `${codec}.parts[1]`, depth + 1)),
      ...indented(thriftBinaryPayload(node.value, item, `${codec}.parts[2]`, depth + 1))];
  }
  const item = `item${depth}`;
  const body = [`buf += struct.pack('>BI', ${thriftBinaryType(node.element.wire)}, len(${value}) & 0xffffffff)`];
  if (node.element.kind === 'scalar' && node.element.op === 'bool') {
    return [...body, `buf.extend(1 if ${item} else 0 for ${item} in ${value})`];
  }
  return [...body, `for ${item} in ${value}:`,
    ...indented(thriftBinaryPayload(node.element, item, `${codec}.parts[1]`, depth + 1))];
}

function protobufTagLiteral(tag: number): string {
  const bytes: number[] = [];
  while (tag >= 128) {
    bytes.push((tag % 128) | 128);
    tag = Math.floor(tag / 128);
  }
  bytes.push(tag);
  return bytes.map(b => '\\x' + b.toString(16).padStart(2, '0')).join('');
}

// The buffered path keeps one cursor for adjacent schema fields. The general reader
// remains responsible for streaming, unknown tags, and noncanonical field order.
function protobufTagMatch(tag: number): string {
  if (tag < 128) return `pos < end and data[pos] == ${tag}`;
  return `data.startswith(b'${protobufTagLiteral(tag)}', pos, end)`;
}

function protobufScalarPayload(op: SerOp, slot: string, decodeEnum?: string): string[] {
  if (op === 'string' || op === 'binary') {
    return ['if pos < end and data[pos] < 128:', '    size = data[pos]', '    pos += 1',
      'else:', '    source._pos = pos', '    size = _check_length(source.varint())', '    pos = source._pos',
      'if size > end - pos:', '    _fail("field overruns its message frame")',
      `${slot} = ${op === 'string' ? '_utf8_decode(data[pos:pos + size])' : 'data[pos:pos + size]'}`, 'pos += size'];
  }
  if (op === 'f32' || op === 'f64') {
    const width = op === 'f32' ? 4 : 8;
    return [`if end - pos < ${width}:`, '    _fail("field overruns its message frame")',
      `${slot} = struct.unpack_from('<${op === 'f32' ? 'f' : 'd'}', data, pos)[0]`, `pos += ${width}`];
  }
  const value = PROTOBUF_VARINT_VALUE[op];
  return ['if pos < end and data[pos] < 128:', '    raw = data[pos]', '    pos += 1',
    'else:', '    source._pos = pos', '    raw = source.varint64()', '    pos = source._pos',
    '    if pos > end:', '        _fail("field overruns its message frame")',
    `${slot} = ${decodeEnum ? `${decodeEnum}(${value})` : value}`];
}

const PROTOBUF_VARINT_VALUE = {
  bool: 'raw != 0', i8: '_as_i8(_signed(raw & 0xffffffff, 32))',
  i16: '_as_i16(_signed(raw & 0xffffffff, 32))', i32: '_signed(raw & 0xffffffff, 32)',
  u8: '_as_u8(raw & 0xffffffff)', u16: '_as_u16(raw & 0xffffffff)', u32: 'raw & 0xffffffff',
  i64: '_signed(raw, 64)', u64: 'raw',
};

const OP_CODEC: Readonly<Record<SerOp, string>> = {
  bool: 'dp_bool', i8: 'dp_i8', u8: 'dp_u8', i16: 'dp_i16', u16: 'dp_u16', i32: 'dp_i32', u32: 'dp_u32',
  i64: 'dp_i64', u64: 'dp_u64', f32: 'dp_f32', f64: 'dp_f64', string: 'dp_string', binary: 'dp_binary',
};

function indented(lines: readonly string[]): string[] {
  return lines.map((line) => INDENT + line);
}

// Field-by-field comparison of two records in memory (gate only). Each line returns the path of the first difference.
function equalLines(node: SerNode, type: PythonTypeContext, a: string, b: string, where: string, level: number): string[] {
  switch (node.kind) {
    case 'scalar':
      if (node.op === 'f32' || node.op === 'f64') {
        return [`if not (${a} == ${b} or (${a} != ${a} and ${b} != ${b})):`, `${INDENT}return '${where}'`];
      }
      // bytes compare by value
      return [`if ${a} != ${b}:`, `${INDENT}return '${where}'`];
    case 'enum':
      return [`if ${a} != ${b}:`, `${INDENT}return '${where}'`];
    case 'record':
      return [
        `inner${level} = ${type.recordType}Equals(${a}, ${b})`,
        `if inner${level} is not None:`,
        `${INDENT}return '${where}.' + inner${level}`,
      ];
    case 'list':
      return [
        `if len(${a}) != len(${b}):`,
        `${INDENT}return '${where}.length'`,
        `for i${level} in range(len(${a})):`,
        `${INDENT}x${level} = ${a}[i${level}]`,
        `${INDENT}y${level} = ${b}[i${level}]`,
        ...indented(equalLines(node.element, type.element!, `x${level}`, `y${level}`, `${where}[]`, level + 1)),
      ];
    case 'set':
      return [
        `if len(${a}) != len(${b}):`,
        `${INDENT}return '${where}.size'`,
        `for x${level} in ${a}:`,
        `${INDENT}if x${level} not in ${b}:`,
        `${INDENT}${INDENT}return '${where}{}'`,
      ];
    case 'map':
      return [
        `if len(${a}) != len(${b}):`,
        `${INDENT}return '${where}.size'`,
        `for k${level}, x${level} in ${a}.items():`,
        `${INDENT}if k${level} not in ${b}:`,
        `${INDENT}${INDENT}return '${where}<key>'`,
        `${INDENT}y${level} = ${b}[k${level}]`,
        ...indented(equalLines(node.value, type.value!, `x${level}`, `y${level}`, `${where}<>`, level + 1)),
      ];
  }
}

function indentBlock(lines: readonly string[], indent: number): string {
  const pad = ' '.repeat(indent);
  return lines.map((line) => pad + line).join('\n');
}

export function projectPythonCodec(schema: CanonicalObjectSchema, bind?: PythonBind): PythonCodecContext {
  const choiceNames = new Set(bind?.scalarChoice ?? []);
  for (const name of choiceNames) {
    if (!schema.records.some((record) => projectPythonRecord(record).recordName === name)) {
      throw new Error(`[python] scalarChoice ${name}: no such record`);
    }
  }
  const enums = schema.enums.map((source) => projectPythonEnum(source));
  // an enum's default = the first member its definition declares
  const firstWire = new Map(
    schema.enums.map((source) => [projectPythonEnum(source).enumName, source.values[0]!.integer.decimal] as const),
  );
  const projectedRecords = schema.records.map((source) => projectPythonRecord(source));
  const recordHome = new Map(projectedRecords.map((record, index) => [record.recordName, schema.records[index]!.sourceModule] as const));
  // objects live one module per IDL file (PythonIdlBackend)
  const recordObjectModule = new Map(projectedRecords.map((record) => [record.recordName, record.sourceModule] as const));
  const enumObjectModule = new Map(enums.map((item) => [item.enumName, item.sourceModule] as const));

  const plans = planSchema(schema);
  const directRecords = directProtobufRecords(plans.filter((_, i) => !choiceNames.has(projectedRecords[i]!.recordName)));
  const choicePlans = new Map<string, PythonCodecChoicePlan[]>();
  schema.records.forEach((source, recordIndex) => {
    const projected = projectedRecords[recordIndex]!;
    if (!choiceNames.has(projected.recordName)) return;
    const plan = plans[recordIndex]!;
    // the member written is the first whose python type is the value's own type (bool is not taken for int)
    const writeBody: string[] = [];
    const readCases: string[] = [];
    const taken = new Set<string>();
    plan.fields.forEach((field, index) => {
      if (field.cardinality !== 'optional' || field.node.kind !== 'scalar') {
        throw new Error(`[python] scalarChoice ${projected.recordName}.${field.schemaName}: every member must be an optional scalar`);
      }
      const pythonType = CHOICE_PYTHON_TYPE[field.node.op];
      if (taken.has(pythonType)) {
        throw new Error(`[python] scalarChoice ${projected.recordName}.${field.schemaName}: a second member of python type ${pythonType}`);
      }
      taken.add(pythonType);
      writeBody.push(`${index === 0 ? 'if' : 'elif'} type(value) is ${pythonType}:`);
      writeBody.push(`${INDENT}dp_write_optional(w, ${field.id}, '${field.schemaName}', ${OP_CODEC[field.node.op]}, value)`);
      readCases.push(`case ${field.id}:`, `${INDENT}value = dp_read(r, ${OP_CODEC[field.node.op]})`);
    });
    const list = choicePlans.get(source.sourceModule) ?? [];
    list.push(Object.freeze({
      recordName: projected.recordName,
      canonicalName: plan.name,
      fields: plan.fields.map((field) => ({ id: field.id, schemaName: field.schemaName })),
      writeBody: indentBlock(writeBody, 8),
      readCases: indentBlock(readCases, 16),
    }));
    choicePlans.set(source.sourceModule, list);
  });
  const perRecord = schema.records.flatMap((source, recordIndex) => {
    if (choiceNames.has(projectedRecords[recordIndex]!.recordName)) return [];
    const projected = projectedRecords[recordIndex]!;
    const plan = plans[recordIndex]!;
    const name = projected.recordName;
    const module = source.sourceModule;
    const zeroBody: string[] = [];
    const deferredDefaults: string[] = [];
    const locals: string[] = [];
    const initialValues: string[] = [];
    const loadLocals: string[] = [];
    const updateExisting: string[] = [];
    const entries: string[] = [];
    const equalsBody: string[] = [];
    const writeBody: string[] = [];
    const readCases: string[] = [];
    const orderedReads: string[] = [];
    const binaryReads: string[] = [];
    const binaryWrites: string[] = [];
    const requiredChecks: string[] = [];
    const seenDeclarations: string[] = [];
    const codecConsts: string[] = [];
    const directWrite: string[] = [];
    const protobufWrite: string[] = [];
    const protobufRead: string[] = [];
    const directPredicted: string[] = [];
    const heldRecords = new Set<string>();
    const heldChoices = new Set<string>();
    const usedEnums = new Set<string>();

    // the value codec of a shape; a record of another IDL file is reached through its codec module
    const codecOf = (node: SerNode, type: PythonTypeContext): string => {
      switch (node.kind) {
        case 'scalar':
          return OP_CODEC[node.op];
        case 'enum': {
          usedEnums.add(type.enumType!);
          const zero = firstWire.get(type.enumType!)!;
          // a bound enum is the caller's: its wire value comes from the schema's table, not from the member
          return bind
            ? `dp_enum(${type.enumType}_from_wire, ${zero}, ${type.enumType}_to_wire)`
            : `dp_enum(${type.enumType}_from_wire, ${zero})`;
        }
        case 'record': {
          const home = recordHome.get(type.recordType!)!;
          if (choiceNames.has(type.recordType!)) {
            heldChoices.add(type.recordType!);
            const choice = home === module ? `${type.recordType}Choice` : `_${home}_codec.${type.recordType}Choice`;
            return `dp_choice(lambda: ${choice})`;
          }
          heldRecords.add(type.recordType!);
          const codec = home === module ? `${type.recordType}Codec` : `_${home}_codec.${type.recordType}Codec`;
          return `dp_record(lambda: ${codec}, ${type.recordType})`;
        }
        case 'list':
          return `dp_list_of(${codecOf(node.element, type.element!)})`;
        case 'set':
          return `dp_set_of(${codecOf(node.element, type.element!)})`;
        case 'map':
          return `dp_map_of(${codecOf(node.key, type.key!)}, ${codecOf(node.value, type.value!)})`;
      }
    };

    plan.fields.forEach((field, index) => {
      const context = projected.fields[index]!;
      const member = `record.${context.memberName}`;
      const typeContext: PythonTypeContext = context;
      const codec = `_${name}_c${field.id}`;
      const valueCodec = codecOf(field.node, typeContext);
      // a bound model's annotation decides the python containers (tuple or list, frozenset or set)
      codecConsts.push(bind && ['list', 'set', 'map'].includes(field.node.kind)
        ? `${codec} = dp_bound_shape(${name}, '${context.memberName}', ${valueCodec})`
        : `${codec} = ${valueCodec}`);

      // A field a codec leaves off the wire while it holds its default (SERIALIZER_CONTRACT presence): an implicit
      // scalar or enum. The default is the schema's (the declared one, the zero value without one), kept beside the
      // field's codec; `differs(v)` is the test that a value is not that default (a float by its sign too: -0 is not 0).
      let differs: ((value: string) => string) | undefined;
      if (field.cardinality === 'implicit' && (field.node.kind === 'scalar' || field.node.kind === 'enum')) {
        const base = `_${name}_d${field.id}`;
        const declared = source.fields[index]!.default;
        let literal = `${codec}.zero()`;
        if (declared.kind === 'value') {
          const value = declared.value;
          switch (value.kind) {
            case 'bool': literal = value.value ? 'True' : 'False'; break;
            case 'integer': literal = value.decimal; break;
            case 'float':
              literal = field.node.kind === 'scalar' && field.node.op === 'f32' ? `_fround(float('${value.decimal}'))` : `float('${value.decimal}')`;
              break;
            case 'string': literal = JSON.stringify(value.value); break;
            case 'binary': literal = `bytes.fromhex('${Buffer.from(value.base64, 'base64').toString('hex')}')`; break;
            case 'enum': {
              const owner = schema.enums.find((one) => one.qualifiedName === value.typeName || one.name === value.typeName.split(/::|\./).pop());
              const found = owner?.values.find((one) => one.name === value.member);
              if (!found) throw new Error(`[python] ${plan.name}.${field.schemaName}: default ${value.typeName}.${value.member} names no enum member`);
              literal = `${typeContext.enumType}_from_wire(${found.integer.decimal})`;
              break;
            }
            default:
              throw new Error(`[python] ${plan.name}.${field.schemaName}: a default of kind ${value.kind} on a scalar field`);
          }
        }
        codecConsts.push(`${base} = ${literal}`);
        const float = field.node.kind === 'scalar' && (field.node.op === 'f32' || field.node.op === 'f64');
        differs = (value) => (float ? `not dp_same_float(${value}, ${base})` : `${value} != ${base}`);
      }

      const unpacked = `, ${field.unpacked ? 'True' : 'False'}, begin_field, ${headerArguments(field)}`;
      if (field.node.kind === 'scalar') {
        const value = `v${field.id}`;
        writeBody.push(`${value} = ${member}`);
        const tests: string[] = [];
        if (field.cardinality === 'required') {
          writeBody.push(`if ${value} is None:`, `${INDENT}raise ${PY_ERROR_TYPE}('required field ${plan.name}.${field.schemaName} is unset')`);
        } else {
          tests.push(`${value} is not None`);
        }
        if (differs) tests.push(`(not w.omits_defaults or ${differs(value)})`);
        if (field.cardinality === 'implicit' && !field.declaredDefault) tests.push(`(not w.drops_zero or not ${codec}.is_zero(${value}))`);
        if (['string', 'binary'].includes(field.node.op) && (field.cardinality === 'required' || (field.cardinality === 'implicit' && !field.declaredDefault))) {
          tests.push(`(len(${value}) != 0 or not dp_drops_empty(w))`);
        }
        const body = [
          `begin_field(${field.id}, '${field.schemaName}', ${codec}.wire, ${headerArguments(field)})`,
          ...(field.unpacked ? ['w.unpacked()'] : []),
          `w.${field.node.op}(${value})`,
          'w.field_end()',
        ];
        if (tests.length) writeBody.push(`if ${tests.join(' and ')}:`, ...indented(body));
        else writeBody.push(...body);
      } else if (field.cardinality === 'required') {
        writeBody.push(`dp_write_required(w, ${field.id}, '${field.schemaName}', ${codec}, ${member}, '${plan.name}.${field.schemaName}'${unpacked})`);
      } else if (field.cardinality === 'optional') {
        writeBody.push(`dp_write_optional(w, ${field.id}, '${field.schemaName}', ${codec}, ${member}${unpacked})`);
      } else {
        const call = `dp_write_implicit(w, ${field.id}, '${field.schemaName}', ${codec}, ${member}, ${field.declaredDefault ? 'True' : 'False'}${unpacked})`;
        if (differs) {
          // a format that omits defaults (dppack) does not send the field while it holds its default
          if (!writeBody.some((line) => line.startsWith('omits ='))) writeBody.unshift('omits = w.omits_defaults');
          writeBody.push(`if not omits or ${differs(member)}:`, `${INDENT}${call}`);
        } else {
          writeBody.push(call);
        }
      }

      if (field.id > 0 && field.id <= 32767) {
        const code = thriftBinaryType(field.node.wire);
        const head = [code, field.id >> 8, field.id & 255].map(b => '\\x' + b.toString(16).padStart(2, '0')).join('');
        const op = field.node.kind === 'scalar' ? field.node.op : undefined;
        const fixed = op && DPPACK_FIXED[op];
        const payload: string[] = [];
        if (op && fixed) {
          const format = op === 'f32' ? 'd' : fixed.code;
          const pack = `_${name}_tbput${index}`;
          codecConsts.push(`${pack} = struct.Struct('>3s${format}').pack`);
          payload.push(`buf += ${pack}(b'${head}', ${op === 'f32' ? 'v' : fixed.value('v')})`);
        } else {
          payload.push(`buf += b'${head}'`, ...thriftBinaryPayload(field.node, 'v', codec));
        }
        binaryWrites.push(`v = ${member}`);
        if (field.cardinality === 'required') {
          binaryWrites.push('if v is None:', `${INDENT}raise ${PY_ERROR_TYPE}('required field ${plan.name}.${field.schemaName} is unset')`, ...payload);
        } else {
          const collection = ['list', 'set', 'map'].includes(field.node.kind);
          const present = field.cardinality === 'optional' && collection ? 'v is not None and len(v) != 0' : 'v is not None';
          binaryWrites.push(`if ${present}:`, ...indented(payload));
        }
      } else {
        const args = `w, ${field.id}, '${field.schemaName}', ${codec}, ${member}`;
        if (field.cardinality === 'required') binaryWrites.push(`dp_write_required(${args}, '${plan.name}.${field.schemaName}'${unpacked})`);
        else if (field.cardinality === 'optional') binaryWrites.push(`dp_write_optional(${args}${unpacked})`);
        else binaryWrites.push(`dp_write_implicit(${args}, ${field.declaredDefault ? 'True' : 'False'}${unpacked})`);
      }

      if ((field.node.kind === 'scalar' || field.node.kind === 'enum') && protobufScalarTag(field)) {
        const op = field.node.kind === 'enum' ? 'i32' : field.node.op;
        const literal = protobufTagLiteral(protobufScalarTag(field));
        const payload: string[] = [`buf += b'${literal}'`];
        if (field.node.kind === 'enum') {
          const wire = bind ? `${context.enumType}_to_wire(v)` : `int(${context.enumType}_from_wire(int(v)))`;
          payload.push(`out.varint64(_as_i32(${wire}))`);
        } else if (op === 'string' || op === 'binary') {
          payload.push(op === 'string' ? 'data = _utf8_encode(v)' : 'data = v', 'size = len(data)',
            'if size < 128:', '    buf.append(size)', 'else:', '    out.varint(size)', 'buf += data');
        } else if (op === 'bool') {
          payload.push('buf.append(1 if v else 0)');
        } else if (op === 'f32' || op === 'f64') {
          payload.push(`out.${op}(v, True)`);
        } else {
          payload.push(`out.varint64(${DPPACK_FIXED[op]!.value('v')})`);
        }
        protobufWrite.push(`v = ${member}`);
        if (field.cardinality === 'required') {
          protobufWrite.push('if v is None:', `${INDENT}raise ${PY_ERROR_TYPE}('required field ${plan.name}.${field.schemaName} is unset')`, ...payload);
        } else {
          const nonzero = field.cardinality === 'implicit' && !field.declaredDefault ? ` and not ${codec}.is_zero(v)` : '';
          protobufWrite.push(`if v is not None${nonzero}:`, ...indented(payload));
        }
      } else if (directRecords.has(plan.name)) {
        const repeated = field.node.kind === 'list';
        const child = repeated ? context.element!.recordType! : context.recordType!;
        const home = recordHome.get(child)!;
        const childCodec = home === module ? `${child}Codec` : `_${home}_codec.${child}Codec`;
        const tag = protobufTagLiteral(field.id * 8 + 2);
        const payload = [`buf += b'${tag}'`, 'slot = out.open_pb_length()',
          `${childCodec}._write_xpb_record(${repeated ? 'item' : 'v'}, out, depth + ${repeated ? 2 : 1})`, 'out.close_pb_length(slot)'];
        const put = repeated ? ['for item in v:', ...indented(payload)] : payload;
        protobufWrite.push(`v = ${member}`);
        if (field.cardinality === 'required') protobufWrite.push('if v is None:',
          `${INDENT}raise ${PY_ERROR_TYPE}('required field ${plan.name}.${field.schemaName} is unset')`, ...put);
        else protobufWrite.push('if v is not None:', ...indented(put));
      } else {
        // Keep collection framing and message boundaries on the same writer used by scalar fields.
        const args = `${field.id}, '${field.schemaName}', ${codec}, ${member}`;
        const extra = field.cardinality === 'required' ? `, '${plan.name}.${field.schemaName}'`
          : field.cardinality === 'implicit' ? `, ${field.declaredDefault ? 'True' : 'False'}` : '';
        protobufWrite.push(`dp_write_${field.cardinality}(w, ${args}${extra}${unpacked})`);
      }

      const left = `left${field.id}`;
      const right = `right${field.id}`;
      // A collection carries no presence: unset and empty are the same.
      const isCollection = ['list', 'set', 'map'].includes(field.node.kind);
      const unset = (value: string): string => (isCollection ? `(${value} is None or len(${value}) == 0)` : `(${value} is None)`);
      equalsBody.push(`${left} = a.${context.memberName}`);
      equalsBody.push(`${right} = b.${context.memberName}`);
      equalsBody.push(`if ${unset(left)} != ${unset(right)}:`);
      equalsBody.push(`${INDENT}return '${field.schemaName}'`);
      equalsBody.push(`if ${left} is not None and ${right} is not None:`);
      equalsBody.push(...indented(equalLines(field.node, typeContext, left, right, field.schemaName, 0)));

      // Presence is decided by whether the field was on the wire, not by what the member happens to hold.
      const tracked = field.cardinality !== 'optional';
      const seen = `seen${field.id}`;
      // The codec already checked the wire value's type and range: it goes into the model without pydantic
      // assignment validation, marked set as an assignment would mark it.
      const key = `'${context.memberName}'`;
      const heldSlot = `held[${key}]`;
      const slot = bind ? heldSlot : `field_${index}`;
      if (!bind) {
        locals.push(slot);
        initialValues.push(context.hasDefault || context.isList || context.isSet || context.isMap
          ? 'DP_UNSET' : `${name}.model_fields[${key}].default`);
        loadLocals.push(`${slot} = held.get(${key}, DP_UNSET)`);
        updateExisting.push(`if ${slot} is not held.get(${key}, DP_UNSET):`, `${INDENT}${heldSlot} = ${slot}`);
        entries.push(`${key}: ${slot}`);
      }
      if (!bind && (context.hasDefault || context.isList || context.isSet || context.isMap)) {
        const factory = `_${name}_default${field.id}`;
        codecConsts.push(`${factory} = ${name}.model_fields['${context.memberName}'].default_factory`);
        deferredDefaults.push(`if ${slot} is DP_UNSET:`, `${INDENT}${slot} = ${factory}()`);
      }
      const mark = `marked.add('${context.memberName}')`;
      readCases.push(`case ${field.id}:`);
      const isRecord = field.node.kind === 'record' && !choiceNames.has(typeContext.recordType!);
      const previous = `${bind ? `held.get(${key})` : slot} if (${seen} or merging) else None`;
      const take = isRecord ? `dp_read_record_part(r, ${codec}, ${previous})` : isCollection ? `dp_read_collection_part(r, ${codec}, ${previous})` : `dp_read(r, ${codec})`;
      if (field.node.kind === 'scalar') {
        readCases.push(`${INDENT}r.expect(${codec}.wire)`, `${INDENT}${slot} = r.${field.node.op}()`);
      } else {
        readCases.push(`${INDENT}${slot} = ${take}`);
      }
      readCases.push(`${INDENT}${mark}`);
      if (tracked || isCollection || isRecord) {
        readCases.push(`${INDENT}${seen} = True`);
        seenDeclarations.push(`${seen} = False`);
      }
      // In write order: a reader that predicts the next header (dppack) takes the value with no dispatch; a miss
      // consumes nothing and the loop below reads the rest.
      const pbTag = protobufScalarTag(field);
      if (pbTag && (field.node.kind === 'scalar' || field.node.kind === 'enum')) {
        const op = field.node.kind === 'enum' ? 'i32' : field.node.op;
        const enumDecoder = field.node.kind === 'enum' ? `${context.enumType}_from_wire` : undefined;
        const width = Math.ceil((32 - Math.clz32(pbTag)) / 7);
        protobufRead.push(`if ${protobufTagMatch(pbTag)}:`, `${INDENT}pos += ${width}`,
          ...indented(protobufScalarPayload(op, slot, enumDecoder)), `${INDENT}${mark}`);
        if (tracked) protobufRead.push(`${INDENT}${seen} = True`);
      }
      if (field.id > 0 && field.id <= 0x1fffffff &&
          (isRecord || (field.node.kind === 'list' && field.node.element.kind === 'record'))) {
        const tag = field.id * 8 + 2;
        const width = Math.ceil((32 - Math.clz32(tag)) / 7);
        protobufRead.push(`if ${protobufTagMatch(tag)}:`,
          ...(plan.proto ? [`${INDENT}if frame_end is not None:`, `${INDENT.repeat(2)}r.resume_scalar_message(frame_end)`, `${INDENT.repeat(2)}frame_end = None`] : []),
          `${INDENT}source._pos = pos + ${width}`,
          `${INDENT}r._last_id = ${field.id}`, `${INDENT}r._last_wire = 2`,
          `${INDENT}${slot} = ${take}`, `${INDENT}pos = source._pos`, `${INDENT}${mark}`, `${INDENT}${seen} = True`);
      }
      const orderedValue = field.node.kind === 'scalar' ? `r.${field.node.op}()` : `${codec}.take(r)`;
      orderedReads.push(`if next_is(${codec}.wire, ${field.id}, ${headerArguments(field)}):`, `${INDENT}${slot} = ${orderedValue}`, `${INDENT}${mark}`);
      if (tracked || isCollection || isRecord) orderedReads.push(`${INDENT}${seen} = True`);

      if (field.id > 0 && field.id <= 32767) {
        const code = thriftBinaryType(field.node.wire);
        const header = [code, field.id >> 8, field.id & 255].map(b => '\\x' + b.toString(16).padStart(2, '0')).join('');
        const op = field.node.kind === 'scalar' ? field.node.op : undefined;
        const fixed = op && DPPACK_FIXED[op];
        if (fixed) {
          // Thrift represents both floating-point model types as a wire double.
          const width = op === 'f32' ? 8 : fixed.width;
          const format = op === 'f32' ? 'd' : op === 'bool' ? '?' : fixed.code;
          const unpack = `_${name}_thrift${index}`;
          codecConsts.push(`${unpack} = struct.Struct('>${format}').unpack_from`);
          const value = `${unpack}(data, pos + 3)[0]`;
          binaryReads.push(`if data.startswith(b'${header}', pos) and pos + ${3 + width} <= len(data):`,
            `${INDENT}${slot} = ${op === 'f32' ? `_fround(${value})` : value}`, `${INDENT}pos += ${3 + width}`);
        } else {
          binaryReads.push(`if data.startswith(b'${header}', pos):`, `${INDENT}source._pos = pos + 3`,
            `${INDENT}r._last_type = ${code}`, `${INDENT}${slot} = ${orderedValue}`, `${INDENT}pos = source._pos`);
        }
        binaryReads.push(`${INDENT}${mark}`);
        if (tracked || isCollection || isRecord) binaryReads.push(`${INDENT}${seen} = True`);
      }

      // ── dppack dedicated path: the field on the writer's own buffer and the reader's own input ──
      {
        const head = [DPPACK_WIRE[field.node.wire]!];
        for (let rest = field.id >>> 0; ; rest >>>= 7) {
          if (rest >= 0x80) head.push((rest & 0x7f) | 0x80);
          else { head.push(rest); break; }
        }
        const headName = `_${name}_h${field.id}`;
        codecConsts.push(`${headName} = b'${head.map((b) => `\\x${b.toString(16).padStart(2, '0')}`).join('')}'`);
        const fixed = field.node.kind === 'scalar' ? DPPACK_FIXED[field.node.op] : undefined;
        const text = field.node.kind === 'scalar' && (field.node.op === 'string' || field.node.op === 'binary');

        // write: header and a fixed-width value in one struct call; a string or bytes with its length; anything
        // else through its value codec on the same writer
        const put: string[] = [];
        if (fixed) {
          codecConsts.push(`_${name}_p${field.id} = struct.Struct('<${head.length}s${fixed.code}').pack`);
          put.push(`buf += _${name}_p${field.id}(${headName}, ${fixed.value('v')})`);
        } else if (text) {
          put.push(
            field.node.kind === 'scalar' && field.node.op === 'string' ? 'e = _utf8_encode(v)' : 'e = v',
            'n = len(e)',
            `buf += ${headName}`,
            'if n < 128:',
            `${INDENT}buf.append(n)`,
            'else:',
            `${INDENT}out.varint(n)`,
            'buf += e',
          );
        } else {
          put.push(`buf += ${headName}`, `${codec}.put(w, v)`);
        }
        directWrite.push(`v = ${member}`);
        // empty and absent are the same value for a collection, and for a string or binary that is not optional and
        // has no declared default: the empty one is not written
        const lengthed = field.node.kind === 'scalar' && (field.node.op === 'string' || field.node.op === 'binary');
        const noPresence =
          isCollection || (lengthed && field.cardinality !== 'optional' && !(field.cardinality === 'implicit' && field.declaredDefault));
        if (field.cardinality === 'required') {
          directWrite.push(
            'if v is None:',
            `${INDENT}raise ${PY_ERROR_TYPE}("required field ${plan.name}.${field.schemaName} is unset")`,
            ...(noPresence ? ['if len(v) != 0:', ...indented(put)] : put),
          );
        } else {
          const nonEmpty = noPresence ? ' and len(v) != 0' : '';
          directWrite.push(`if v is not None${nonEmpty}${differs ? ` and ${differs('v')}` : ''}:`, ...indented(put));
        }

        // read, in write order: a header that matches is taken with no dispatch; a miss consumes nothing and the
        // general loop reads the rest. An id of two bytes or more is left to the loop.
        if (head.length === 2) {
          const taken = [mark, ...(tracked ? [`${seen} = True`] : [])];
          if (fixed) {
            codecConsts.push(`_${name}_u${field.id} = struct.Struct('<${fixed.code}').unpack_from`);
            const value = `_${name}_u${field.id}(data, pos + 2)[0]`;
            directPredicted.push(`if data.startswith(${headName}, pos) and len(data) - pos >= ${2 + fixed.width}:`);
            if (field.node.kind === 'scalar' && field.node.op === 'bool') {
              directPredicted.push(
                `${INDENT}b = data[pos + 2]`,
                `${INDENT}if b > 1:`,
                `${INDENT}${INDENT}_fail("bool byte " + str(b) + " is neither 0 nor 1")`,
                `${INDENT}${slot} = b == 1`,
              );
            } else {
              directPredicted.push(`${INDENT}${slot} = ${value}`);
            }
            directPredicted.push(...indented(taken), `${INDENT}pos += ${2 + fixed.width}`);
          } else if (text) {
            const piece = 'data[pos + 3:pos + 3 + n]';
            directPredicted.push(
              `if data.startswith(${headName}, pos) and len(data) - pos >= 3:`,
              `${INDENT}n = data[pos + 2]`,
              `${INDENT}if n < 128 and len(data) - pos >= 3 + n:`,
              `${INDENT}${INDENT}${slot} = ${field.node.kind === 'scalar' && field.node.op === 'string' ? `_utf8_decode(${piece})` : piece}`,
              ...indented(indented(taken)),
              `${INDENT}${INDENT}pos += 3 + n`,
            );
          } else {
            directPredicted.push(
              `if data.startswith(${headName}, pos):`,
              `${INDENT}source._pos = pos + 2`,
              `${INDENT}r._last_type = ${head[0]}`,
              `${INDENT}${slot} = ${codec}.take(r)`,
              ...indented(taken),
              `${INDENT}data = source._buf`,
              `${INDENT}pos = source._pos`,
            );
          }
        }
      }

      const where = `'${plan.name}.${field.schemaName}'`;
      // what the member holds now
      const current = bind ? member : slot;
      if (tracked && !isCollection) {
        const required = field.cardinality === 'required';
        // A required record that requires itself directly has no finite zero value.
        const selfRequired = field.node.kind === 'record' && typeContext.recordType === name;
        if (required && selfRequired) {
          requiredChecks.push(`dp_missing_self(${seen}, ${where})`);
        } else if (required) {
          zeroBody.push(`${heldSlot} = ${codec}.zero()`, mark);
          requiredChecks.push(`if not ${seen}:`, `${INDENT}${slot} = dp_missing(r, False, ${codec}, ${current}, ${where})`, `${INDENT}${mark}`);
        } else if (field.node.kind !== 'record' && !field.declaredDefault) {
          // A record field without presence keeps what it holds when absent; a declared default stays.
          requiredChecks.push(`if not ${seen}:`, `${INDENT}${slot} = dp_absent(r, False, ${codec}, ${current})`, `${INDENT}${mark}`);
        }
      } else if (tracked && isCollection) {
        // On a wire that drops zero values an absent collection is the empty one, not a declared default.
        requiredChecks.push(`if not ${seen}:`, `${INDENT}${slot} = dp_absent(r, False, ${codec}, ${current})`, `${INDENT}${mark}`);
        // a bound model may declare a required collection without a default: its zero is the empty one
        if (bind && field.cardinality === 'required') zeroBody.push(`${heldSlot} = ${codec}.zero()`, mark);
      }
      if (bind && field.cardinality === 'optional') {
        // a bound model may declare an optional member without a default: absent is None there
        const fill = [`if held['${context.memberName}'] is DP_UNSET:`, `${INDENT}${slot} = None`];
        requiredChecks.push(...fill);
        zeroBody.push(...fill);
      }
    });

    if (locals.length) codecConsts.push(`_${name}_initial = (${initialValues.join(', ')},)`);
    return [{
      plan: Object.freeze({
        recordName: name,
        canonicalName: plan.name,
        // the objects module holding the record: the module of its IDL file
        outputModule: module,
        sourceModule: module,
        flat: plan.flat,
        proto: plan.proto,
        codecConsts: codecConsts.join('\n'),
        zeroBody: indentBlock(zeroBody, 8),
        initializeLocals: locals.length ? `            ${locals.join(', ')}, = _${name}_initial` : '',
        updateExisting: indentBlock(updateExisting, 12),
        loadLocals: indentBlock(loadLocals, 12),
        recordDict: `{${entries.join(', ')}}`,
        deferredDefaults: indentBlock(deferredDefaults, 12),
        equalsBody: indentBlock(equalsBody, 4),
        fields: plan.fields.map((field) => ({ id: field.id, schemaName: field.schemaName })),
        writeBody: indentBlock(writeBody, 8),
        readCases: indentBlock(readCases, 16),
        nestedReadCases: indentBlock(readCases, 20),
        requiredChecksIndented: indentBlock(requiredChecks, 12),
        requiredChecks: indentBlock(requiredChecks, 8),
        seenDeclarations: indentBlock(seenDeclarations, 8),
        binaryWrites: indentBlock(binaryWrites, 12),
        binaryReads: indentBlock(binaryReads, 12),
        orderedReads: indentBlock(orderedReads, 12),
        directWrite: indentBlock(directWrite, 12),
        protobufWrite: indentBlock(protobufWrite, 12),
        scalarProtobufInput: !bind && plan.proto && plan.fields.length > 0 && plan.fields.every(f => protobufScalarTag(f) !== 0),
        protobufDirectWrite: directRecords.has(plan.name) ? indentBlock(protobufWrite, 8) : '',
        predictProtobufFrame: plan.proto && protobufRead.length > 0,
        protobufRead: indentBlock(protobufRead, 12),
        directPredicted: indentBlock(directPredicted, 12),
      }),
      heldRecords,
      heldChoices,
      usedEnums,
    }];
  });

  const modules = new Map<string, typeof perRecord>();
  for (const module of choicePlans.keys()) modules.set(module, []);
  for (const entry of perRecord) {
    modules.set(entry.plan.sourceModule, [...(modules.get(entry.plan.sourceModule) ?? []), entry]);
  }
  const importsOf = (byModule: Map<string, Set<string>>): PythonCodecImport[] =>
    [...byModule]
      .sort(([a], [b]) => (a < b ? -1 : 1))
      .map(([file, names]) => ({ module: `.${file}`, names: [...names].sort() }));
  const moduleList = [...modules].map(([module, entries]) => {
    const objects = new Map<string, Set<string>>();
    const codecModules = new Set<string>();
    const need = (into: Map<string, Set<string>>, file: string, name: string): void => {
      into.set(file, new Set([...(into.get(file) ?? []), name]));
    };
    const boundRecords = new Set<string>();
    const boundEnums = new Set<string>();
    for (const entry of entries) {
      need(objects, entry.plan.outputModule, entry.plan.recordName);
      boundRecords.add(entry.plan.recordName);
      for (const held of entry.heldRecords) {
        need(objects, recordObjectModule.get(held)!, held);
        boundRecords.add(held);
        const home = recordHome.get(held)!;
        if (home !== module) codecModules.add(`${home}_codec`);
      }
      for (const held of entry.heldChoices) {
        const home = recordHome.get(held)!;
        if (home !== module) codecModules.add(`${home}_codec`);
      }
      for (const used of entry.usedEnums) {
        need(objects, enumObjectModule.get(used)!, `${used}_from_wire`);
        boundEnums.add(used);
      }
    }
    const bound: PythonCodecBound | false = bind
      ? Object.freeze({
          modules: Object.freeze([...bind.models]),
          records: Object.freeze([...boundRecords].sort()),
          enums: Object.freeze([...boundEnums].sort().map((name) => {
            const source = schema.enums.find((item) => projectPythonEnum(item).enumName === name)!;
            return { name, pairs: source.values.map((value) => ({ name: value.name, wire: value.integer.decimal })) };
          })),
        })
      : false;
    return Object.freeze({
      module,
      imports: Object.freeze(bind ? [] : importsOf(objects)),
      bound,
      codecModules: Object.freeze([...codecModules].sort()),
      choices: Object.freeze(choicePlans.get(module) ?? []),
      records: Object.freeze(entries.map((entry) => entry.plan)),
    });
  });
  const diffObjects = new Map<string, Set<string>>();
  for (const record of projectedRecords) {
    diffObjects.set(record.sourceModule, new Set([...(diffObjects.get(record.sourceModule) ?? []), record.recordName]));
  }

  return Object.freeze({
    errorType: PY_ERROR_TYPE,
    runtimeModule: PY_RUNTIME_MODULE,
    packageName: PY_SERIALIZER_PACKAGE,
    formats: formatsFor('python'),
    modules: Object.freeze(moduleList),
    diffImports: Object.freeze(importsOf(diffObjects)),
    records: Object.freeze(perRecord.map((entry) => entry.plan)),
  });
}
