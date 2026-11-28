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
  readonly equalsBody: string;
  readonly fields: readonly { readonly id: number; readonly schemaName: string }[];
  readonly writeBody: string;
  readonly readCases: string;
  readonly requiredChecks: string;
  readonly seenDeclarations: string;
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
    const equalsBody: string[] = [];
    const writeBody: string[] = [];
    const readCases: string[] = [];
    const requiredChecks: string[] = [];
    const seenDeclarations: string[] = [];
    const codecConsts: string[] = [];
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

      const unpacked = field.unpacked ? ', True' : '';
      if (field.cardinality === 'required') {
        writeBody.push(`dp_write_required(w, ${field.id}, '${field.schemaName}', ${codec}, ${member}, '${plan.name}.${field.schemaName}'${unpacked})`);
      } else if (field.cardinality === 'optional') {
        writeBody.push(`dp_write_optional(w, ${field.id}, '${field.schemaName}', ${codec}, ${member}${unpacked})`);
      } else {
        writeBody.push(`dp_write_implicit(w, ${field.id}, '${field.schemaName}', ${codec}, ${member}, ${field.declaredDefault ? 'True' : 'False'}${unpacked})`);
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
      const slot = `held['${context.memberName}']`;
      const mark = `marked.add('${context.memberName}')`;
      readCases.push(`case ${field.id}:`);
      readCases.push(`${INDENT}${slot} = dp_read(r, ${codec})`);
      readCases.push(`${INDENT}${mark}`);
      if (tracked) {
        readCases.push(`${INDENT}${seen} = True`);
        seenDeclarations.push(`${seen} = False`);
      }

      const where = `'${plan.name}.${field.schemaName}'`;
      // what the member holds now
      const current = member;
      if (tracked && !isCollection) {
        const required = field.cardinality === 'required';
        // A required record that requires itself directly has no finite zero value.
        const selfRequired = field.node.kind === 'record' && typeContext.recordType === name;
        if (required && selfRequired) {
          requiredChecks.push(`dp_missing_self(${seen}, ${where})`);
        } else if (required) {
          zeroBody.push(`${slot} = ${codec}.zero()`, mark);
          requiredChecks.push(`${slot} = dp_missing(r, ${seen}, ${codec}, ${current}, ${where})`, mark);
        } else if (field.node.kind !== 'record' && !field.declaredDefault) {
          // A record field without presence keeps what it holds when absent; a declared default stays.
          requiredChecks.push(`${slot} = dp_absent(r, ${seen}, ${codec}, ${current})`, mark);
        }
      } else if (tracked && isCollection) {
        // On a wire that drops zero values an absent collection is the empty one, not a declared default.
        requiredChecks.push(`${slot} = dp_absent(r, ${seen}, ${codec}, ${current})`, mark);
        // a bound model may declare a required collection without a default: its zero is the empty one
        if (bind && field.cardinality === 'required') zeroBody.push(`${slot} = ${codec}.zero()`, mark);
      }
      if (bind && field.cardinality === 'optional') {
        // a bound model may declare an optional member without a default: absent is None there
        const fill = [`if held['${context.memberName}'] is DP_UNSET:`, `${INDENT}${slot} = None`];
        requiredChecks.push(...fill);
        zeroBody.push(...fill);
      }
    });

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
        equalsBody: indentBlock(equalsBody, 4),
        fields: plan.fields.map((field) => ({ id: field.id, schemaName: field.schemaName })),
        writeBody: indentBlock(writeBody, 8),
        readCases: indentBlock(readCases, 16),
        requiredChecks: indentBlock(requiredChecks, 8),
        seenDeclarations: indentBlock(seenDeclarations, 8),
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
