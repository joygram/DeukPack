import { directProtobufRecords, headerArguments } from '../CompatibilityHeader';
import { orderedProtobufChild, readArrayInt32, writeScriptScalar, writeProtobufField, readProtobufScalar } from '../ScriptScalarField';
import type { CanonicalObjectSchema } from '../../contracts/CanonicalObjectSchema';
import {
  projectJavascriptEnum,
  projectJavascriptRecord,
} from '../../backend/javascript/JavascriptProjector';
import type { JavascriptTypeContext } from '../../backend/javascript/JavascriptContext';
import { enumFirstWire, formatsFor, planSchema, type SerNode, type SerOp } from '../SerializerPlan';
import { defaultBase, defaultDiffers, emitDppackDirect } from '../DppackDirectScript';

export const JS_ERROR_TYPE = 'DpProtocolError';
export const JS_RUNTIME_MODULE = 'dp_serializer';

export interface JavascriptCodecRecordPlan {
  readonly recordName: string;
  readonly canonicalName: string;
  // the IDL file that declares it: codecs are grouped one file per source module
  readonly sourceModule: string;
  readonly flat: boolean;
  readonly proto: boolean;
  // one line per field: the value codec that field reads and writes through
  readonly codecConsts: string;
  readonly zeroBody: string;
  readonly equalsBody: string;
  readonly fields: readonly { readonly id: number; readonly schemaName: string }[];
  readonly writeBody: string;
  readonly protobufWrite: string;
  readonly protobufRead: string;
  readonly protobufNestedRead: string;
  readonly protobufArrayRead: string;
  readonly protobufWholeRead: string;
  readonly readCases: string;
  readonly orderedReads: string;
  readonly requiredChecks: string;
  readonly seenDeclarations: string;
  // the dppack dedicated path: <recordName>_dpw and <recordName>_dpr (JavascriptDppackDirect)
  readonly directFunctions: string;
}

export interface JavascriptCodecImport {
  readonly module: string;
  readonly names: readonly string[];
}

export interface JavascriptCodecModule {
  readonly module: string;
  readonly imports: readonly JavascriptCodecImport[];
  readonly diffImports: readonly JavascriptCodecImport[];
  readonly records: readonly JavascriptCodecRecordPlan[];
}

export interface JavascriptCodecContext {
  readonly errorType: string;
  readonly runtimeModule: string;
  readonly formats: readonly string[];
  // every record, from the file of its own IDL module (the gate host's imports)
  readonly imports: readonly JavascriptCodecImport[];
  readonly modules: readonly JavascriptCodecModule[];
  readonly records: readonly JavascriptCodecRecordPlan[];
}

const OP_CODEC: Readonly<Record<SerOp, string>> = {
  bool: 'dpBool', i8: 'dpI8', u8: 'dpU8', i16: 'dpI16', u16: 'dpU16', i32: 'dpI32', u32: 'dpU32',
  i64: 'dpI64', u64: 'dpU64', f32: 'dpF32', f64: 'dpF64', string: 'dpString', binary: 'dpBinary',
};

// A codec helper call has no effect but its result: marked so a bundler drops the codec of an unused record.
const PURE = '/* @__PURE__ */ ';

// The runtime value codec for this shape (ser_runtime "codec helpers"), built once per field at module load.
// `first`: an enum's default, the wire value of the first member its definition declares
function codecOf(node: SerNode, type: JavascriptTypeContext, first: (typeName: string) => string): string {
  switch (node.kind) {
    case 'scalar':
      return OP_CODEC[node.op];
    case 'enum':
      return `${PURE}dpEnum(${type.enumType}FromWire, ${first(node.typeName)}, ${type.enumType}Texts)`;
    case 'record':
      return `${PURE}dpRecord(() => ${type.recordType}Codec, () => new ${type.recordType}())`;
    case 'list':
      return `${PURE}dpListOf(${codecOf(node.element, type.element!, first)})`;
    case 'set':
      return `${PURE}dpSetOf(${codecOf(node.element, type.element!, first)})`;
    case 'map':
      return `${PURE}dpMapOf(${codecOf(node.key, type.key!, first)}, ${codecOf(node.value, type.value!, first)})`;
  }
}

function collect(node: SerNode, type: JavascriptTypeContext, records: Set<string>, enums: Set<string>): void {
  if (node.kind === 'record') records.add(type.recordType!);
  else if (node.kind === 'enum') enums.add(type.enumType!);
  else if (node.kind === 'list' || node.kind === 'set') collect(node.element, type.element!, records, enums);
  else if (node.kind === 'map') {
    collect(node.key, type.key!, records, enums);
    collect(node.value, type.value!, records, enums);
  }
}

// Field-by-field comparison of two records in memory (gate only). Each line returns the path of the first difference.
function equalLines(node: SerNode, type: JavascriptTypeContext, a: string, b: string, where: string, level: number): string[] {
  switch (node.kind) {
    case 'scalar':
      if (node.op === 'binary') return [`if (!dpBytesEqual(${a}, ${b})) return '${where}';`];
      if (node.op === 'f32' || node.op === 'f64') {
        return [`if (!(${a} === ${b} || (${a} !== ${a} && ${b} !== ${b}))) return '${where}';`];
      }
      return [`if (${a} !== ${b}) return '${where}';`];
    case 'enum':
      return [`if (${a} !== ${b}) return '${where}';`];
    case 'record':
      return [
        '{',
        `  const inner${level} = ${type.recordType}Equals(${a}, ${b});`,
        `  if (inner${level} !== undefined) return \`${where}.\${inner${level}}\`;`,
        '}',
      ];
    case 'list':
      return [
        `if (${a}.length !== ${b}.length) return '${where}.length';`,
        `for (let i${level} = 0; i${level} < ${a}.length; i${level} += 1) {`,
        `  const x${level} = ${a}[i${level}];`,
        `  const y${level} = ${b}[i${level}];`,
        ...equalLines(node.element, type.element!, `x${level}`, `y${level}`, `${where}[]`, level + 1).map((line) => `  ${line}`),
        '}',
      ];
    case 'set':
      return [
        `if (${a}.size !== ${b}.size) return '${where}.size';`,
        `for (const x${level} of ${a}) {`,
        `  if (!${b}.has(x${level})) return '${where}{}';`,
        '}',
      ];
    case 'map':
      return [
        `if (${a}.size !== ${b}.size) return '${where}.size';`,
        `for (const [k${level}, x${level}] of ${a}) {`,
        `  if (!${b}.has(k${level})) return '${where}<key>';`,
        `  const y${level} = ${b}.get(k${level});`,
        ...equalLines(node.value, type.value!, `x${level}`, `y${level}`, `${where}<>`, level + 1).map((line) => `  ${line}`),
        '}',
      ];
  }
}

function indentBlock(lines: readonly string[], indent: number): string {
  const pad = ' '.repeat(indent);
  return lines.map((line) => pad + line).join('\n');
}

function importsOf(byModule: Map<string, Set<string>>, self: string): JavascriptCodecImport[] {
  return [...byModule]
    .filter(([module]) => module !== self)
    .sort(([a], [b]) => (a < b ? -1 : 1))
    .map(([module, names]) => ({ module: `./${module}.js`, names: [...names].sort() }));
}

export function projectJavascriptCodec(schema: CanonicalObjectSchema): JavascriptCodecContext {
  const enums = schema.enums.map((source) => projectJavascriptEnum(source));
  const first = enumFirstWire(schema);
  const projectedRecords = schema.records.map((source) => projectJavascriptRecord(source));
  const moduleOfType = new Map<string, string>([
    ...projectedRecords.map((record) => [record.recordName, record.sourceModule] as const),
    ...enums.map((item) => [item.enumName, item.sourceModule] as const),
  ]);

  const plans = planSchema(schema);
  const directRecords = directProtobufRecords(plans);
  const perRecord = schema.records.map((_source, recordIndex) => {
    const projected = projectedRecords[recordIndex]!;
    const plan = plans[recordIndex]!;
    const name = projected.recordName;
    const zeroBody: string[] = [];
    const equalsBody: string[] = [];
    const writeBody: string[] = [];
    const protobufWrite: string[] = [];
    const protobufRead: string[] = [];
    const nestedReads: string[] = [];
    const integerReads: string[][] = [];
    const protobufWholeRead: string[] = [];
    const readCases: string[] = [];
    const orderedReads: string[] = [];
    const requiredChecks: string[] = [];
    const seenDeclarations: string[] = [];
    const codecConsts: string[] = [];
    const heldRecords = new Set<string>();
    const usedEnums = new Set<string>();

    plan.fields.forEach((field, index) => {
      const context = projected.fields[index]!;
      const member = `record.${context.memberName}`;
      const typeContext = context as unknown as JavascriptTypeContext;
      const codec = `${name}_c${field.id}`;
      codecConsts.push(`const ${codec} = ${codecOf(field.node, typeContext, first)};`);
      collect(field.node, typeContext, heldRecords, usedEnums);

      protobufWrite.push(...writeProtobufField(field, name, context.memberName, codec, typeContext));
      const unpacked = `, ${field.unpacked}, ${headerArguments(field)}`;
      if (field.node.kind === 'scalar') {
        writeBody.push(...writeScriptScalar(field, field.node, name, context.memberName, codec));
      } else if (field.cardinality === 'required') {
        writeBody.push(`dpWriteRequired(w, ${field.id}, '${field.schemaName}', ${codec}, ${member}, '${plan.name}.${field.schemaName}'${unpacked});`);
      } else if (field.cardinality === 'optional') {
        writeBody.push(`dpWriteOptional(w, ${field.id}, '${field.schemaName}', ${codec}, ${member}${unpacked});`);
      } else {
        const call = `dpWriteImplicit(w, ${field.id}, '${field.schemaName}', ${codec}, ${member}, ${field.declaredDefault}${unpacked});`;
        // a format that omits defaults (dppack) leaves off an implicit scalar or enum that holds its default
        const differs = defaultDiffers(field, member, `base.${context.memberName}`);
        if (differs && !writeBody.some((line) => line.startsWith('const base ='))) {
          writeBody.unshift(`const base = w.omitsDefaults ? ${defaultBase(name)} : undefined;`);
        }
        writeBody.push(differs ? `if (base === undefined || ${differs}) ${call}` : call);
      }

      const left = `left${field.id}`;
      const right = `right${field.id}`;
      equalsBody.push(`const ${left} = a.${context.memberName};`);
      equalsBody.push(`const ${right} = b.${context.memberName};`);
      equalsBody.push(
        `if ((${left} === undefined || ${left} === null) !== (${right} === undefined || ${right} === null)) return '${field.schemaName}';`,
      );
      equalsBody.push(`if (${left} !== undefined && ${left} !== null && ${right} !== undefined && ${right} !== null) {`);
      equalsBody.push(...equalLines(field.node, typeContext, left, right, field.schemaName, 0).map((line) => `  ${line}`));
      equalsBody.push('}');

      // Presence is decided by whether the field was on the wire, not by what the member happens to hold.
      const tracked = field.cardinality !== 'optional';
      const isList = field.node.kind === 'list';
      const isRecord = field.node.kind === 'record';
      const isKeyed = field.node.kind === 'map' || field.node.kind === 'set';
      const trackRead = tracked || isList || isRecord || isKeyed;
      const previous = `(seen${field.id} || merging) ? ${member} : undefined`;
      const take = isRecord || isKeyed
        ? `dpReadMergedPart(r, ${codec}, ${previous})`
        : isList ? `dpReadListPart(r, ${codec}, ${previous})` : `dpRead(r, ${codec})`;
      const read = field.node.kind === 'scalar'
        ? `r.expect(${codec}.wire); ${member} = r.${field.node.op}();`
        : `${member} = ${take};`;
      readCases.push(`case ${field.id}: ${read}${trackRead ? ` seen${field.id} = true;` : ''} break;`);
      // In write order: a reader that predicts the next header (dppack) takes the value with no dispatch; a miss
      // consumes nothing and the loop below reads the rest.
      const elementRecord = field.node.kind === 'list' && field.node.element.kind === 'record' ? typeContext.element?.recordType : undefined;
      const orderedValue = field.node.kind === 'scalar' ? `r.${field.node.op}()`
        : elementRecord ? `(r instanceof XtBinaryReader && r.constructor === XtBinaryReader ? r.readRecordList(${elementRecord}Codec, ${elementRecord}) : ${codec}.take(r))`
        : `${codec}.take(r)`;
      protobufRead.push(...readProtobufScalar(field, member, trackRead, typeContext.enumType));
      if (directRecords.has(plan.name)) {
        const child = field.node.kind === 'record' ? typeContext.recordType : elementRecord;
        if (child) nestedReads.push(...orderedProtobufChild(field, member, child));
        else nestedReads.push(...readProtobufScalar(field, member, false, typeContext.enumType, true)
          .map(line => line.replace('break ordered;', 'return undefined;')));
      }
      integerReads.push(readArrayInt32(field, member, false));
      protobufWholeRead.push(...readProtobufScalar(field, member, false, typeContext.enumType, true));
      if (field.node.kind === 'record' || (field.node.kind === 'list' && field.node.element.kind === 'record')) {
        const pbTag = field.id * 8 + 2;
        if (field.id > 0 && field.id <= 0x1fffffff) {
          protobufRead.push(`if (r.takeLengthField(${field.id}, ${pbTag}, messageEnd)) { ${member} = ${take}; seen${field.id} = true; }`);
        }
      }
      orderedReads.push(`if (r.nextIs(${codec}.wire, ${field.id}, ${headerArguments(field)})) { ${member} = ${orderedValue};${trackRead ? ` seen${field.id} = true;` : ''} }`);
      if (trackRead) seenDeclarations.push(`let seen${field.id} = false;`);

      const isCollection = field.node.kind === 'list' || field.node.kind === 'set' || field.node.kind === 'map';
      const required = field.cardinality === 'required';
      const where = `'${plan.name}.${field.schemaName}'`;
      if (tracked && !isCollection) {
        // A required record that requires itself directly has no finite zero value.
        const selfRequired = field.node.kind === 'record' && typeContext.recordType === name;
        if (required && selfRequired) {
          requiredChecks.push(`dpMissingSelf(seen${field.id}, ${where});`);
        } else if (required) {
          zeroBody.push(`${member} = ${codec}.zero();`);
          requiredChecks.push(`if (!seen${field.id}) ${member} = dpMissing(r, false, ${codec}, ${member}, ${where});`);
        } else if (field.node.kind !== 'record' && !field.declaredDefault) {
          requiredChecks.push(`if (!seen${field.id}) ${member} = dpAbsent(r, false, ${codec}, ${member});`);
        }
      } else if (tracked && isCollection) {
        // On a wire that drops zero values an absent collection is the empty one, not a declared default.
        requiredChecks.push(`if (!seen${field.id}) ${member} = dpAbsent(r, false, ${codec}, ${member});`);
      }
    });

    // A held record of this module is its local function; one of another module goes through its codec.
    const heldLocal = (recordType: string): boolean => moduleOfType.get(recordType) === projected.sourceModule;
    const directFunctions = emitDppackDirect(
      plan,
      name,
      plan.fields.map((field, index) => ({
        field,
        memberName: projected.fields[index]!.memberName,
        type: projected.fields[index]! as unknown as JavascriptTypeContext,
      })),
      {
        typed: false,
        write: (recordType) => (heldLocal(recordType) ? `${recordType}_dpw` : `${recordType}Codec.dpWrite`),
        read: (recordType) => (heldLocal(recordType) ? `${recordType}_dpr` : `${recordType}Codec.dpRead`),
      },
    );

    return {
      plan: Object.freeze({
        directFunctions,
        recordName: name,
        canonicalName: plan.name,
        sourceModule: projected.sourceModule,
        flat: plan.flat,
        proto: plan.proto,
        codecConsts: codecConsts.join('\n'),
        zeroBody: indentBlock(zeroBody, 4),
        equalsBody: indentBlock(equalsBody, 2),
        fields: plan.fields.map((field) => ({ id: field.id, schemaName: field.schemaName })),
        writeBody: indentBlock(writeBody, 4),
        protobufWrite: indentBlock(protobufWrite, 6),
        protobufRead: indentBlock(protobufRead, 6),
        protobufNestedRead: indentBlock(nestedReads, 4),
        protobufArrayRead: plan.proto && integerReads.length && integerReads.every(lines => lines.length) ? indentBlock(integerReads.flat(), 6) : '',
        protobufWholeRead: plan.proto && protobufWholeRead.length === 2 * plan.fields.length ? indentBlock(protobufWholeRead, 6) : '',
        readCases: indentBlock(readCases, 8),
        orderedReads: indentBlock(orderedReads, 6),
        requiredChecks: indentBlock(requiredChecks, 4),
        seenDeclarations: indentBlock(seenDeclarations, 4),
      }),
      heldRecords,
      usedEnums,
    };
  });

  const modules = new Map<string, typeof perRecord>();
  for (const entry of perRecord) {
    modules.set(entry.plan.sourceModule, [...(modules.get(entry.plan.sourceModule) ?? []), entry]);
  }
  const moduleList = [...modules].map(([module, entries]) => {
    const objects = new Map<string, Set<string>>();
    const codecs = new Map<string, Set<string>>();
    const diffs = new Map<string, Set<string>>();
    const need = (into: Map<string, Set<string>>, file: string, names: readonly string[]): void => {
      const set = into.get(file) ?? new Set<string>();
      for (const item of names) set.add(item);
      into.set(file, set);
    };
    for (const entry of entries) {
      need(objects, entry.plan.sourceModule, [entry.plan.recordName]);
      for (const held of entry.heldRecords) {
        const home = moduleOfType.get(held)!;
        need(objects, home, [held]);
        if (home !== module) {
          need(codecs, `${home}.codec`, [`${held}Codec`]);
          need(diffs, `${home}.diff`, [`${held}Equals`]);
        }
      }
      for (const used of entry.usedEnums) need(objects, moduleOfType.get(used)!, [`${used}FromWire`, `${used}Texts`]);
    }
    return Object.freeze({
      module,
      imports: Object.freeze([...importsOf(objects, `${module}.codec`), ...importsOf(codecs, `${module}.codec`)]),
      diffImports: Object.freeze(importsOf(diffs, `${module}.diff`)),
      records: Object.freeze(entries.map((entry) => entry.plan)),
    });
  });

  const hostImports = new Map<string, Set<string>>();
  for (const record of projectedRecords) {
    hostImports.set(record.sourceModule, new Set([...(hostImports.get(record.sourceModule) ?? []), record.recordName]));
  }

  return Object.freeze({
    errorType: JS_ERROR_TYPE,
    runtimeModule: JS_RUNTIME_MODULE,
    formats: formatsFor('javascript'),
    imports: Object.freeze(importsOf(hostImports, '')),
    modules: Object.freeze(moduleList),
    records: Object.freeze(perRecord.map((entry) => entry.plan)),
  });
}
