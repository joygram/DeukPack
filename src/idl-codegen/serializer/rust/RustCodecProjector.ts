import { objectTransfers } from '../../contracts/ObjectTransfer';
import { headerArguments, protobufScalarTag } from '../CompatibilityHeader';
import type {
  CanonicalEnum,
  CanonicalObjectSchema,
  CanonicalRecord,
  CanonicalValue,
} from '../../contracts/CanonicalObjectSchema';
import { formatsFor, planSchema, type SerField, type SerNode } from '../SerializerPlan';
import { toSnakeCase } from '../../lang/NamingConvention';

export const RUST_ERROR_TYPE = 'DpError';
export const RUST_RUNTIME_MODULE = 'dp_serializer';
export const RUST_MODEL_MODULE = 'dp_model';
export const RUST_CODEC_MODULE = 'dp_codec';

const STD_STRING = '::std::string::String';
const STD_VEC = '::std::vec::Vec';
const STD_BOX = '::std::boxed::Box';
const STD_OPTION = '::std::option::Option';
const STD_MAP = '::std::collections::BTreeMap';
const STD_SET = '::std::collections::BTreeSet';
const STD_DEFAULT = '::std::default::Default::default()';

// Keywords a raw identifier cannot carry: these get a trailing underscore instead.
const NOT_RAW = new Set(['self', 'Self', 'super', 'crate', '_']);
const KEYWORDS = new Set([
  'as', 'break', 'const', 'continue', 'crate', 'else', 'enum', 'extern', 'false', 'fn', 'for', 'if', 'impl', 'in',
  'let', 'loop', 'match', 'mod', 'move', 'mut', 'pub', 'ref', 'return', 'self', 'Self', 'static', 'struct', 'super',
  'trait', 'true', 'type', 'unsafe', 'use', 'where', 'while', 'async', 'await', 'dyn', 'abstract', 'become', 'box',
  'do', 'final', 'macro', 'override', 'priv', 'typeof', 'unsized', 'virtual', 'yield', 'try', 'gen',
]);

export function rustIdent(name: string): string {
  let said = name.replace(/[^0-9A-Za-z_]/g, '_');
  if (said.length === 0) said = '_';
  if (/^[0-9]/.test(said)) said = `f_${said}`;
  if (NOT_RAW.has(said)) return `${said}_`;
  if (KEYWORDS.has(said)) return `r#${said}`;
  return said;
}

// A record member's identifier: the schema name; Rust's own keywords are raw identifiers.
export function rustMember(schemaName: string): string {
  return rustIdent(schemaName);
}

// An enum's variant identifiers, by member schema name: UpperCamelCase, the form Rust names a variant in
// (CDATA_SECTION -> CdataSection). An enum whose members would fold into one identifier, or into one that is
// not an identifier, keeps every schema name as it is.
// A Rust string literal: every character past printable ASCII's quote and backslash is kept or \u{..}-escaped.
function rustStringLiteral(text: string): string {
  let out = '"';
  for (const char of text) {
    const code = char.codePointAt(0)!;
    if (char === '"' || char === '\\') out += `\\${char}`;
    else if (char === '\n') out += '\\n';
    else if (code < 0x20 || code === 0x7f) out += `\\u{${code.toString(16)}}`;
    else out += char;
  }
  return `${out}"`;
}

function rustVariantNames(members: readonly string[]): Map<string, string> {
  const camel = (name: string): string =>
    name
      .split(/[^0-9A-Za-z]+/)
      .filter((part) => part.length > 0)
      .map((part) => part[0]!.toUpperCase() + (/[a-z]/.test(part) ? part.slice(1) : part.slice(1).toLowerCase()))
      .join('');
  const folded = new Map(members.map((name) => [name, camel(name)]));
  const idents = [...folded.values()];
  const usable = idents.every((ident) => /^[A-Za-z]/.test(ident) && rustIdent(ident) === ident && ident !== 'Self')
    && new Set(idents).size === new Set(members).size;
  return usable ? folded : new Map(members.map((name) => [name, rustIdent(name)]));
}

function moduleSegments(namespace: readonly string[]): string[] {
  // Rust module names = snake_case (namespace Dto → dto, MyGame.Net → my_game::net)
  return namespace.flatMap((part) => part.split(/::|\./)).filter((part) => part.length > 0).map((part) => rustIdent(toSnakeCase(part) || part));
}

interface Declared {
  readonly path: string;
  readonly namespace: string;
}

// Resolves a type name a field gives to the declaration it means: the qualified name first, then a bare name
// in the referring namespace, then the only declaration of that name.
class Names {
  private readonly byQualified = new Map<string, Declared>();
  private readonly byName = new Map<string, Declared[]>();

  add(name: string, qualifiedName: string, namespace: readonly string[]): string {
    const segments = moduleSegments(namespace);
    const path = ['crate', RUST_MODEL_MODULE, ...segments, rustIdent(name)].join('::');
    const declared = { path, namespace: segments.join('::') };
    this.byQualified.set(qualifiedName.replace(/::/g, '.'), declared);
    const list = this.byName.get(name) ?? [];
    list.push(declared);
    this.byName.set(name, list);
    return path;
  }

  resolve(typeName: string, fromNamespace: string): string {
    const normalized = typeName.replace(/::/g, '.');
    const exact = this.byQualified.get(normalized);
    if (exact) return exact.path;
    const leaf = normalized.split('.').pop()!;
    const list = this.byName.get(leaf) ?? [];
    const local = list.find((item) => item.namespace === fromNamespace);
    if (local) return local.path;
    if (list.length >= 1) return list[0]!.path;
    throw new Error(`[rust-serializer] type ${typeName} is declared nowhere`);
  }
}

interface EnumInfo {
  readonly path: string;
  // wire value -> variant identifier (the first member declaring it)
  readonly variants: Map<string, string>;
  // member schema name -> variant identifier
  readonly members: Map<string, string>;
  readonly source: CanonicalEnum;
}

interface Context {
  readonly names: Names;
  readonly enums: Map<string, EnumInfo>;
  readonly records: Map<string, CanonicalRecord>;
  // every record's field nodes by schema name, for record-valued defaults
  readonly fieldNodes: Map<CanonicalRecord, Map<string, SerNode>>;
  readonly namespace: string;
  // the record whose fields are being projected, and every record's directly held records (by path)
  readonly holder: string;
  readonly held: Map<string, readonly string[]>;
}

// A record held directly by a field of `context.holder` is boxed only when it holds the holder back, directly or
// through other directly held records: that is the one case the holder would have no size.
function needsBox(context: Context, path: string): boolean {
  const seen = new Set<string>();
  const queue = [path];
  while (queue.length > 0) {
    const at = queue.pop()!;
    if (at === context.holder) return true;
    if (seen.has(at)) continue;
    seen.add(at);
    queue.push(...(context.held.get(at) ?? []));
  }
  return false;
}

function enumInfo(context: Context, typeName: string): EnumInfo {
  const path = context.names.resolve(typeName, context.namespace);
  const info = context.enums.get(path);
  if (!info) throw new Error(`[rust-serializer] ${typeName} is not an enum`);
  return info;
}

function recordPath(context: Context, typeName: string): string {
  return context.names.resolve(typeName, context.namespace);
}

function scalarRust(op: string): string {
  switch (op) {
    case 'bool':
      return 'bool';
    case 'f32':
      return 'f32';
    case 'f64':
      return 'f64';
    case 'string':
      return STD_STRING;
    case 'binary':
      return `${STD_VEC}<u8>`;
    default:
      return op;
  }
}

// A set element the ordered set can hold: no float, no record, no collection.
function orderable(node: SerNode): boolean {
  if (node.kind === 'enum') return true;
  return node.kind === 'scalar' && node.op !== 'f32' && node.op !== 'f64';
}

// The Rust type of a value of `node`. A record directly in a field is boxed so recursive records have a size.
function rustType(node: SerNode, context: Context, boxed: boolean): string {
  switch (node.kind) {
    case 'scalar':
      return scalarRust(node.op);
    case 'enum':
      return enumInfo(context, node.typeName).path;
    case 'record': {
      const path = recordPath(context, node.typeName);
      return boxed && needsBox(context, path) ? `${STD_BOX}<${path}>` : path;
    }
    case 'list':
      return `${STD_VEC}<${rustType(node.element, context, false)}>`;
    case 'set':
      return orderable(node.element)
        ? `${STD_SET}<${rustType(node.element, context, false)}>`
        : `${STD_VEC}<${rustType(node.element, context, false)}>`;
    case 'map':
      return `${STD_MAP}<${rustType(node.key, context, false)}, ${rustType(node.value, context, false)}>`;
  }
}

const OP_METHOD: Readonly<Record<string, string>> = { bool: 'bool_' };

function opMethod(op: string): string {
  return OP_METHOD[op] ?? op;
}

function isOptionField(field: SerField): boolean {
  return field.cardinality === 'optional' && !['list', 'set', 'map'].includes(field.node.kind);
}

// ── literals ────────────────────────────────────────────────────────────

function rustString(value: string): string {
  let out = '"';
  for (const ch of value) {
    const code = ch.codePointAt(0)!;
    if (ch === '"') out += '\\"';
    else if (ch === '\\') out += '\\\\';
    else if (ch === '\n') out += '\\n';
    else if (ch === '\r') out += '\\r';
    else if (ch === '\t') out += '\\t';
    else if (code < 0x20 || code === 0x7f) out += `\\u{${code.toString(16)}}`;
    else out += ch;
  }
  return `${out}"`;
}

function floatLiteral(decimal: string, op: string): string {
  if (decimal === 'NaN') return `${op}::NAN`;
  if (decimal === 'Infinity' || decimal === 'inf') return `${op}::INFINITY`;
  if (decimal === '-Infinity' || decimal === '-inf') return `${op}::NEG_INFINITY`;
  return `${decimal}${op}`;
}

function literal(node: SerNode, value: CanonicalValue, context: Context): string | undefined {
  switch (value.kind) {
    case 'bool':
      return value.value ? 'true' : 'false';
    case 'integer':
      if (node.kind === 'scalar' && (node.op === 'f32' || node.op === 'f64')) return floatLiteral(value.decimal, node.op);
      if (node.kind === 'enum') return enumByWire(node, value.decimal, context);
      if (node.kind !== 'scalar' || node.op === 'string' || node.op === 'binary') return undefined;
      if (node.op === 'bool') return value.decimal === '0' ? 'false' : 'true';
      return `${value.decimal}${node.op}`;
    case 'float':
      if (node.kind !== 'scalar') return undefined;
      return floatLiteral(value.decimal, node.op === 'f32' ? 'f32' : 'f64');
    case 'string':
      if (node.kind !== 'scalar') return undefined;
      if (node.op === 'string') return `${STD_STRING}::from(${rustString(value.value)})`;
      return undefined;
    case 'binary': {
      const bytes = [...Buffer.from(value.base64, 'base64')];
      return `${STD_VEC}::from([${bytes.map((b) => `${b}u8`).join(', ')}])`;
    }
    case 'enum': {
      if (node.kind !== 'enum') return undefined;
      const info = enumInfo(context, node.typeName);
      const variant = info.members.get(value.member);
      if (!variant) return undefined;
      return `${info.path}::${variant}`;
    }
    case 'list':
    case 'set': {
      if (node.kind !== 'list' && node.kind !== 'set') return undefined;
      const items = value.values.map((item) => literal(node.element, item, context));
      if (items.some((item) => item === undefined)) return undefined;
      const body = `[${items.join(', ')}]`;
      const container = rustType(node, context, false).split('<')[0];
      return `${container}::from(${body})`;
    }
    case 'map': {
      if (node.kind !== 'map') return undefined;
      const entries = value.entries.map((entry) => {
        const key = literal(node.key, entry.key, context);
        const item = literal(node.value, entry.value, context);
        return key === undefined || item === undefined ? undefined : `(${key}, ${item})`;
      });
      if (entries.some((entry) => entry === undefined)) return undefined;
      return `${STD_MAP}::from([${entries.join(', ')}])`;
    }
    case 'record': {
      if (node.kind !== 'record') return undefined;
      const path = recordPath(context, node.typeName);
      const target = context.records.get(path);
      if (!target) return undefined;
      const plan = context.fieldNodes.get(target) ?? new Map<string, SerNode>();
      const assignments: string[] = [];
      for (const given of value.fields) {
        const field = target.fields.find((item) => item.schemaName === given.schemaName);
        if (!field) continue;
        const fieldNode = plan.get(field.schemaName)!;
        const inside: Context = { ...context, namespace: namespaceOfPath(path), holder: path };
        const inner = literal(fieldNode, given.value, inside);
        if (inner === undefined) continue;
        const wrapped = fieldValue(fieldNode, field.cardinality, inner, inside);
        assignments.push(`v.${rustMember(field.schemaName)} = ${wrapped};`);
      }
      return `{ let mut v = <${path} as ::std::default::Default>::default(); ${assignments.join(' ')} v }`;
    }
  }
}

function namespaceOfPath(path: string): string {
  const parts = path.split('::');
  return parts.slice(2, parts.length - 1).join('::');
}

function enumByWire(node: SerNode & { kind: 'enum' }, decimal: string, context: Context): string | undefined {
  const info = enumInfo(context, node.typeName);
  const variant = info.variants.get(decimal);
  return variant ? `${info.path}::${variant}` : undefined;
}

// A field holds a record boxed where the holder needs it (needsBox) and an optional value wrapped.
function fieldValue(node: SerNode, cardinality: string, inner: string, context: Context): string {
  const boxed = node.kind === 'record' && needsBox(context, recordPath(context, node.typeName)) ? `${STD_BOX}::new(${inner})` : inner;
  const optional = cardinality === 'optional' && !['list', 'set', 'map'].includes(node.kind);
  return optional ? `${STD_OPTION}::Some(${boxed})` : boxed;
}

// ── codec lines ─────────────────────────────────────────────────────────

// the dppack wire type byte of each SerWire (DpType in ser_runtime)
const WIRE_RAW: Readonly<Record<string, number>> = {
  Bool: 2, Byte: 3, SByte: 4, Int16: 5, UInt16: 6, Int32: 7, UInt32: 8, Int64: 9, UInt64: 10,
  Float: 11, Double: 12, String: 13, Binary: 14, Struct: 15, List: 16, Set: 17, Map: 18,
};

const OP_TAG: Readonly<Record<string, string>> = {
  bool: 'TBool', i8: 'TI8', u8: 'TU8', i16: 'TI16', u16: 'TU16', i32: 'TI32', u32: 'TU32',
  i64: 'TI64', u64: 'TU64', f32: 'TF32', f64: 'TF64', string: 'TString', binary: 'TBinary',
};

// The runtime tag naming a value's wire shape (ser_runtime "codec helpers"). A record held directly by a field is
// boxed; a set of orderable elements is a BTreeSet, any other set a Vec.
function tagOf(node: SerNode, context: Context, boxed: boolean): string {
  switch (node.kind) {
    case 'scalar':
      return OP_TAG[node.op]!;
    case 'enum':
      return `TEnum<${enumInfo(context, node.typeName).path}>`;
    case 'record': {
      const held = recordPath(context, node.typeName);
      const tag = `TRec<${held}>`;
      return boxed && needsBox(context, held) ? `TBox<${tag}>` : tag;
    }
    case 'list':
      return `TList<${tagOf(node.element, context, false)}>`;
    case 'set':
      return `${orderable(node.element) ? 'TSet' : 'TSetVec'}<${tagOf(node.element, context, false)}>`;
    case 'map':
      return `TMap<${tagOf(node.key, context, false)}, ${tagOf(node.value, context, false)}>`;
  }
}
// Statements comparing `a` and `b` (references); each returns the path of the first difference.
function diffLines(node: SerNode, context: Context, a: string, b: string, where: string, level: number): string[] {
  const back = (path: string): string => `return ${STD_OPTION}::Some(${STD_STRING}::from(${rustString(path)}));`;
  switch (node.kind) {
    case 'scalar':
      if (node.op === 'f32' || node.op === 'f64') {
        return [`if !(*${a} == *${b} || (${a}.is_nan() && ${b}.is_nan())) { ${back(where)} }`];
      }
      return [`if ${a} != ${b} { ${back(where)} }`];
    case 'enum':
      return [`if ${a} != ${b} { ${back(where)} }`];
    case 'record': {
      const path = recordPath(context, node.typeName);
      return [
        `if let ${STD_OPTION}::Some(inner) = <${path}>::dp_diff(${a}, ${b}) { return ${STD_OPTION}::Some(format!("{}.{}", ${rustString(where)}, inner)); }`,
      ];
    }
    case 'list':
      return [
        `if ${a}.len() != ${b}.len() { ${back(`${where}.length`)} }`,
        `for (x${level}, y${level}) in ${a}.iter().zip(${b}.iter()) {`,
        ...diffLines(node.element, context, `x${level}`, `y${level}`, `${where}[]`, level + 1).map((line) => `    ${line}`),
        '}',
      ];
    case 'set':
      if (orderable(node.element)) {
        return [
          `if ${a}.len() != ${b}.len() { ${back(`${where}.size`)} }`,
          `if ${a} != ${b} { ${back(`${where}{}`)} }`,
        ];
      }
      return [
        `if ${a}.len() != ${b}.len() { ${back(`${where}.size`)} }`,
        `for (x${level}, y${level}) in ${a}.iter().zip(${b}.iter()) {`,
        ...diffLines(node.element, context, `x${level}`, `y${level}`, `${where}{}`, level + 1).map((line) => `    ${line}`),
        '}',
      ];
    case 'map':
      return [
        `if ${a}.len() != ${b}.len() { ${back(`${where}.size`)} }`,
        `for (k${level}, x${level}) in ${a}.iter() {`,
        `    let y${level} = match ${b}.get(k${level}) { ${STD_OPTION}::Some(found) => found, ${STD_OPTION}::None => { ${back(`${where}<key>`)} } };`,
        ...diffLines(node.value, context, `x${level}`, `y${level}`, `${where}<>`, level + 1).map((line) => `    ${line}`),
        '}',
      ];
  }
}

function indent(lines: readonly string[], spaces: number): string {
  const pad = ' '.repeat(spaces);
  return lines.map((line) => pad + line).join('\n');
}

// ── projection ──────────────────────────────────────────────────────────

export interface RustModule {
  readonly name: string;
  readonly children: RustModule[];
  // each item with the IDL file that declares it: a namespace's items of one file go to that file
  readonly items: { readonly module: string; readonly text: string }[];
}

export interface RustFile {
  readonly path: string;
  readonly content: string;
}

export interface RustCodecRecord {
  readonly path: string;
  readonly canonicalName: string;
}

export interface RustCodecContext {
  readonly errorType: string;
  readonly runtimeModule: string;
  readonly modelModule: string;
  readonly codecModule: string;
  readonly formats: readonly string[];
  readonly model: string;
  readonly codec: string;
  readonly diff: string;
  // the per-IDL-file sources dp_model.rs and dp_codec.rs include
  readonly files: readonly RustFile[];
  readonly records: readonly RustCodecRecord[];
}

// The module tree of dp_model.rs: each namespace includes the one file holding its items (<module>.model.rs).
function renderModules(module: RustModule, depth: number, segments: readonly string[], files: RustFile[]): string[] {
  const pad = '    '.repeat(depth);
  const lines: string[] = [];
  const byModule = new Map<string, string[]>();
  for (const item of module.items) byModule.set(item.module, [...(byModule.get(item.module) ?? []), item.text]);
  for (const [source, texts] of byModule) {
    const path = `${source}.model.rs`;
    files.push({ path, content: `${texts.join('\n\n')}\n` });
    lines.push(`${pad}include!(${rustString(path)});`);
  }
  for (const child of module.children) {
    lines.push(`${pad}pub mod ${child.name} {`);
    lines.push(`${pad}    #![allow(unused_imports)]`);
    lines.push(...renderModules(child, depth + 1, [...segments, child.name], files));
    lines.push(`${pad}}`);
  }
  return lines;
}

function moduleAt(root: RustModule, segments: readonly string[]): RustModule {
  let at = root;
  for (const segment of segments) {
    let next = at.children.find((child) => child.name === segment);
    if (!next) {
      next = { name: segment, children: [], items: [] };
      at.children.push(next);
    }
    at = next;
  }
  return at;
}

export function projectRustCodec(schema: CanonicalObjectSchema): RustCodecContext {
  const names = new Names();
  const enums = new Map<string, EnumInfo>();
  const records = new Map<string, CanonicalRecord>();
  const plans = planSchema(schema);
  const planByRecord = new Map<CanonicalRecord, Map<string, SerNode>>();
  schema.records.forEach((record, index) => {
    planByRecord.set(record, new Map(plans[index]!.fields.map((field) => [field.schemaName, field.node])));
  });

  for (const source of schema.enums) {
    const path = names.add(source.name, source.qualifiedName, source.namespace);
    const variants = new Map<string, string>();
    const members = new Map<string, string>();
    const variantName = rustVariantNames(source.values.map((value) => value.name));
    for (const value of source.values) {
      const ident = variantName.get(value.name)!;
      if (!variants.has(value.integer.decimal)) variants.set(value.integer.decimal, ident);
      members.set(value.name, variants.get(value.integer.decimal)!);
    }
    enums.set(path, { path, variants, members, source });
  }
  const recordPaths = schema.records.map((source) => {
    const path = names.add(source.name, source.qualifiedName, source.namespace);
    records.set(path, source);
    return path;
  });
  const held = new Map<string, readonly string[]>();
  schema.records.forEach((source, index) => {
    const inside = moduleSegments(source.namespace).join('::');
    held.set(
      recordPaths[index]!,
      plans[index]!.fields.flatMap((field) => (field.node.kind === 'record' ? [names.resolve(field.node.typeName, inside)] : [])),
    );
  });

  const model: RustModule = { name: '', children: [], items: [] };
  // codec lines per IDL file; `codecLines` is the current declaration's file
  const codecByModule = new Map<string, string[]>();
  const codecFor = (module: string): string[] => {
    if (!codecByModule.has(module)) codecByModule.set(module, []);
    return codecByModule.get(module)!;
  };
  let codecLines: string[] = [];
  // gate only: the field-by-field comparison, in its own file
  const diffLinesOut: string[] = [];

  for (const [path, info] of enums) {
    const source = info.source;
    const segments = moduleSegments(source.namespace);
    const name = rustIdent(source.name);
    const declared = [...info.variants.entries()];
    // the default value: the first member the definition declares
    const zero = source.values[0] ? info.variants.get(source.values[0].integer.decimal) : undefined;
    const item: string[] = [];
    item.push('#[derive(Clone, Copy, Debug, PartialEq, Eq, PartialOrd, Ord, Hash)]');
    item.push('#[repr(i64)]');
    item.push(`pub enum ${name} {`);
    // the first member that declares a wire value gives the variant its description
    const docOf = (wire: string): string => source.values.find((value) => value.integer.decimal === wire)!.doc;
    for (const [wire, variant] of declared) {
      for (const line of docOf(wire) === '' ? [] : docOf(wire).split('\n')) item.push(`    /// ${line}`);
      item.push(`    ${variant} = ${wire},`);
    }
    item.push('}');
    // a member that repeats an earlier member's wire value: a constant of the enum, under its schema name
    const firstOfWire = new Set<string>();
    const aliases = source.values.filter((value) => {
      if (!firstOfWire.has(value.integer.decimal)) {
        firstOfWire.add(value.integer.decimal);
        return false;
      }
      return true;
    });
    if (aliases.length > 0) {
      item.push(`impl ${name} {`);
      const seen = new Set(declared.map(([, variant]) => variant));
      for (const alias of aliases) {
        const ident = rustIdent(alias.name);
        if (seen.has(ident)) continue;
        seen.add(ident);
        item.push(`    pub const ${ident}: ${name} = ${name}::${info.variants.get(alias.integer.decimal)};`);
      }
      item.push('}');
    }
    // the member's text: what the json format writes for it (its name under the enumText rule); and its
    // description: the comment the IDL writes on the member, "" when none
    item.push(`impl ${name} {`);
    item.push("    pub fn doc(&self) -> &'static str {");
    item.push('        match self {');
    for (const [wire, variant] of declared) item.push(`            ${name}::${variant} => ${rustStringLiteral(docOf(wire))},`);
    item.push('        }');
    item.push('    }');
    item.push("    pub fn as_str(&self) -> &'static str {");
    item.push('        match self {');
    for (const [wire, variant] of declared) {
      const text = source.values.find((value) => value.integer.decimal === wire)!.text;
      item.push(`            ${name}::${variant} => ${JSON.stringify(text)},`);
    }
    item.push('        }');
    item.push('    }');
    item.push('}');
    if (zero !== undefined) {
      item.push(`impl ::std::default::Default for ${name} {`);
      item.push(`    fn default() -> Self { ${name}::${zero} }`);
      item.push('}');
    }
    moduleAt(model, segments).items.push({ module: source.sourceModule, text: item.join('\n') });
    codecLines = codecFor(source.sourceModule);

    codecLines.push(`impl ${path} {`);
    codecLines.push(`    pub fn dp_from_wire(wire: i32) -> DpResult<Self> {`);
    codecLines.push('        match wire as i64 {');
    for (const [wire, variant] of declared) codecLines.push(`            ${wire} => Ok(${path}::${variant}),`);
    codecLines.push(`            _ => dp_fail(format!("[${source.name}] unknown wire value {}", wire)),`);
    codecLines.push('        }');
    codecLines.push('    }');
    codecLines.push('}');
    // (wire, text) per declared wire value: the first member that declares the value gives its text
    const texts = declared.map(([wire]) => `(${wire}, ${JSON.stringify(source.values.find((value) => value.integer.decimal === wire)!.text)})`);
    codecLines.push(`impl DpEnumWire for ${path} { const DP_TEXTS: DpEnumTexts = &[${texts.join(', ')}]; fn dp_from_wire(wire: i32) -> DpResult<Self> { ${path}::dp_from_wire(wire) } fn dp_to_wire(self) -> i32 { self as i32 } }`);
    codecLines.push('');
  }

  const transfer = objectTransfers(schema);
  const codecRecords: RustCodecRecord[] = [];
  schema.records.forEach((source, index) => {
    const plan = plans[index]!;
    const path = recordPaths[index]!;
    const segments = moduleSegments(source.namespace);
    const namespace = segments.join('::');
    const context: Context = { names, enums, records, fieldNodes: planByRecord, namespace, holder: path, held };
    const name = rustIdent(source.name);

    // model
    const fieldDecls: string[] = [];
    const defaults: string[] = [];
    const taken = new Map<string, string>();
    plan.fields.forEach((field, fieldIndex) => {
      const canonical = source.fields[fieldIndex]!;
      const member = rustMember(field.schemaName);
      const other = taken.get(member);
      if (other !== undefined) throw new Error(`[rust] ${source.name}: fields ${other} and ${field.schemaName} share the member ${member}`);
      taken.set(member, field.schemaName);
      const base = rustType(field.node, context, true);
      const type = isOptionField(field) ? `${STD_OPTION}<${base}>` : base;
      fieldDecls.push(`    pub ${member}: ${type},`);
      let initial: string | undefined;
      if (canonical.default.kind === 'value') {
        const inner = literal(field.node, canonical.default.value, context);
        if (inner !== undefined) initial = fieldValue(field.node, field.cardinality, inner, context);
      }
      if (initial === undefined) {
        initial = isOptionField(field) ? `${STD_OPTION}::None` : STD_DEFAULT;
      }
      defaults.push(`            ${member}: ${initial},`);
    });
    const item: string[] = [];
    item.push('#[derive(Clone, Debug, PartialEq)]');
    item.push(`pub struct ${name} {`);
    item.push(...fieldDecls);
    item.push('}');
    item.push(`impl ::std::default::Default for ${name} {`);
    item.push('    fn default() -> Self {');
    item.push(`        ${name} {`);
    item.push(...defaults);
    item.push('        }');
    item.push('    }');
    item.push('}');
    moduleAt(model, segments).items.push({ module: source.sourceModule, text: item.join('\n') });
    codecLines = codecFor(source.sourceModule);

    // Only generate conversions for members of the same inheritance tree.
    const targetFields = new Map(plan.fields.map(f => [f.id, f]));
    const copies: string[] = [];
    for (const other of transfer.sources(source.qualifiedName)) {
      const from = recordPaths[other.index]!;
      copies.push('impl crate::dp_model::DpAssign<' + from + '> for ' + name + ' {',
        '    fn dp_assign(&mut self, _source: &' + from + ') {');
      if (from === path) {
        copies.push('        self.clone_from(_source);', '    }', '}');
        continue;
      }
      for (const f of other.fields) {
        const member = rustMember(f.schemaName);
        const field = targetFields.get(f.id)!;
        let expression = '_source.' + member + '.clone()';
        // A recursive member can be boxed on just one side of an inheritance boundary.
        if (field.node.kind === 'record') {
          const inner = recordPath(context, field.node.typeName);
          const boxed = needsBox(context, inner);
          if (boxed !== needsBox({ ...context, holder: from }, inner)) {
            const wrap = boxed ? STD_BOX + '::new' : '';
            expression = isOptionField(field)
              ? expression + (boxed ? '.map(' + wrap + ')' : '.map(|v| *v)')
              : boxed ? wrap + '(' + expression + ')' : '*' + expression;
          }
        }
        copies.push('        self.' + member + ' = ' + expression + ';');
      }
      copies.push('    }', '}');
    }
    moduleAt(model, segments).items.push({ module: source.sourceModule, text: copies.join('\n') });

    // codec: one helper call per field over the runtime tags (ser_runtime "codec helpers")
    const zeroBody: string[] = [];
    const diffBody: string[] = [];
    const writeBody: string[] = [];
    const protobufFields: string[] = [];
    let scalarCapacity = 0;
    const protobufReads: string[] = [];
    const protobufAssign: string[] = [];
    const seenDecls: string[] = [];
    const readCases: string[] = [];
    const orderedReads: string[] = [];
    const checks: string[] = [];
    // the dppack dedicated path (ser_runtime "dppack dedicated path")
    const directWrite: string[] = [];
    const directSeen: string[] = [];
    const directPredicted: string[] = [];
    const directCases: string[] = [];
    const directChecks: string[] = [];
    // per field left off while it holds its default: the test that it differs
    const omittable: string[] = [];
    plan.fields.forEach((field) => {
      const member = `self.${rustMember(field.schemaName)}`;
      const option = isOptionField(field);
      const collection = ['list', 'set', 'map'].includes(field.node.kind);
      const required = field.cardinality === 'required';
      const tag = tagOf(field.node, context, true);
      const pbTag = protobufScalarTag(field);
      if (pbTag && (field.node.kind === 'scalar' || field.node.kind === 'enum')) {
        const value = option ? '(*value)' : member;
        const body = [pbTag < 128 ? `out.byte(${pbTag});` : `out.varint(${pbTag});`];
        const op = field.node.kind === 'enum' ? 'enum' : field.node.op;
        const payloadWidth = op === 'bool' ? 1 : op === 'f32' ? 4 : op === 'f64' ? 8
          : op === 'u8' ? 2 : op === 'u16' ? 3 : op === 'u32' ? 5 : 10;
        scalarCapacity += Math.ceil((32 - Math.clz32(pbTag)) / 7) + payloadWidth;
        const raw = op === 'string' || op === 'binary' ? `input.protobuf_${op}()?`
          : op === 'f32' || op === 'f64' ? `input.${op}(true)?`
          : op === 'bool' ? 'input.varint64()? != 0'
          : op === 'enum' ? 'DpEnumWire::dp_from_wire(input.varint64()? as i32)?' : `input.varint64()? as ${op}`;
        protobufReads.push(`if input.at_end() || input.varint()? != ${pbTag} { return Ok(false); }`,
          `let field_${field.id} = ${raw};`);
        protobufAssign.push(`${member} = ${option ? `Some(field_${field.id})` : `field_${field.id}`};`);
        if (op === 'string' || op === 'binary') {
          body.push(`out.protobuf_bytes(${value}.${op === 'string' ? 'as_bytes' : 'as_slice'}())?;`);
        } else if (op === 'f32' || op === 'f64') body.push(`out.${op}(${value}, true);`);
        else if (op === 'bool') body.push(`out.byte(u8::from(${value}));`);
        else body.push(`out.varint64(${value}${op === 'enum' ? '.dp_to_wire()' : ''} as u64);`);
        const guard = option ? `if let Some(value) = ${member}.as_ref()`
          : field.cardinality === 'implicit' && !field.declaredDefault ? `if !<${tag} as DpTag>::is_zero(&${member})` : '';
        if (guard) protobufFields.push(`${guard} {`, ...body.map(line => '    ' + line), '}');
        else protobufFields.push(...body);
      }
      if (field.id > 0 && field.id <= 0x1fffffff &&
          (field.node.kind === 'record' || (field.node.kind === 'list' && field.node.element.kind === 'record'))) {
        const repeated = field.node.kind === 'list';
        const tag = field.id * 8 + 2;
        const value = option || repeated ? 'item' : `&${member}`;
        const childType = field.node.kind === 'record' ? field.node.typeName : field.node.element.kind === 'record' ? field.node.element.typeName : '';
        const path = recordPath(context, childType);
        const body = [tag < 128 ? `out.byte(${tag});` : `out.varint(${tag});`,
          `out.protobuf_record::<${path}>(${value}, depth + ${repeated ? 2 : 1})?;`];
        if (repeated || option) {
          const begin = repeated ? `for item in &${member}` : `if let Some(item) = ${member}.as_ref()`;
          protobufFields.push(`${begin} {`, ...body.map(line => '    ' + line), '}');
        } else protobufFields.push(...body);
      }
      const unpacked = field.unpacked ? 'true' : 'false';
      const name = rustString(field.schemaName);

      // empty and absent are the same value: a collection always; a string or binary that is not optional and has
      // no declared default for an absent one to come back as
      const text = field.node.kind === 'scalar' && (field.node.op === 'string' || field.node.op === 'binary');
      const droppable = collection || (text && !option && !(field.cardinality === 'implicit' && field.declaredDefault));
      // the field differs from its default (`base` is the record's default value): a float by its bits, -0 is not 0
      const float = field.node.kind === 'scalar' && (field.node.op === 'f32' || field.node.op === 'f64');
      const baseMember = `base.${rustMember(field.schemaName)}`;
      const differs =
        field.cardinality === 'implicit' && !option && (field.node.kind === 'scalar' || field.node.kind === 'enum')
          ? float
            ? `${member}.to_bits() != ${baseMember}.to_bits()`
            : `${member} != ${baseMember}`
          : undefined;
      if (differs) omittable.push(differs);

      // write
      if (option) {
        writeBody.push(`dp_write_schema_opt::<${tag}>(w, ${field.id}, ${name}, &${member}, ${unpacked}, (${headerArguments(field)}))?;`);
      } else {
        // a collection carries no presence: an optional empty one is not written; an implicit field without a
        // declared default is left off a format that drops zero values while it holds zero
        const skip = field.cardinality === 'optional' && collection
          ? 'Empty'
          : droppable
            ? 'EmptyOnDrop'
          : field.cardinality === 'implicit' && !field.declaredDefault && field.node.kind !== 'record'
            ? 'ZeroOnDrop'
            : 'Never';
        const write = skip === 'Never' && field.node.kind === 'scalar' && !text && !field.unpacked
          ? `w.schema_field_begin(${field.id}, ${name}, <${tag} as DpTag>::WIRE, (${headerArguments(field)}))?; w.${field.node.op === 'bool' ? 'bool_' : field.node.op}(${member})?; w.field_end()?;`
          : `dp_write_schema_field::<${tag}>(w, ${field.id}, ${name}, &${member}, DpSkip::${skip}, ${unpacked}, (${headerArguments(field)}))?;`;
        // codec to codec (dppack) an implicit scalar or enum that holds its default is left off: the reading codec
        // fills its own default in
        writeBody.push(differs ? `if base.map_or(true, |base| ${differs}) { ${write} }` : write);
      }

      // dedicated path: [type][varint id] as literal bytes, then the value through its tag
      {
        const head = [WIRE_RAW[field.node.wire]!];
        for (let rest = field.id >>> 0; ; rest >>>= 7) {
          if (rest >= 0x80) head.push((rest & 0x7f) | 0x80);
          else { head.push(rest); break; }
        }
        const headBytes = `&[${head.map((b) => `${b}u8`).join(', ')}]`;
        if (option) {
          directWrite.push(`dp_direct_opt::<${tag}>(o, ${headBytes}, &${member}, depth)?;`);
        } else {
          const direct = `dp_direct_field::<${tag}>(o, ${headBytes}, &${member}, ${droppable}, depth)?;`;
          directWrite.push(differs ? `if ${differs} { ${direct} }` : direct);
        }
        const wrap = (value: string): string => (option ? `${STD_OPTION}::Some(${value})` : value);
        // a collection has no presence: empty is not written, absent reads as empty, required or not
        // a collection without presence that was not on the wire is the empty one: what the record held is emptied
        const emptied = droppable && !option;
        const mark = (required && !droppable) || emptied ? ` seen${field.id} = true;` : '';
        // in write order: a header that matches is taken with no dispatch; a miss consumes nothing
        if (head.length === 2) {
          directPredicted.push(`if c.take_if2(${head[0]}, ${head[1]}) { ${member} = ${wrap(`<${tag} as DpTag>::direct_take(c, depth)?`)};${mark} }`);
        }
        directCases.push(`${field.id} => { ${member} = ${wrap(`dp_direct_take::<${tag}>(c, ty, depth)?`)};${mark} }`);
        if (required && !droppable) {
          directSeen.push(`let mut seen${field.id} = false;`);
          directChecks.push(`if !seen${field.id} { return dp_fail(${rustString(`required field ${plan.name}.${field.schemaName} is missing`)}); }`);
        }
        if (emptied) {
          directSeen.push(`let mut seen${field.id} = false;`);
          directChecks.push(`if !seen${field.id} { ${member}.clear(); }`);
        }
      }

      // diff (gate only)
      const a = `a.${rustMember(field.schemaName)}`;
      const b = `b.${rustMember(field.schemaName)}`;
      if (option) {
        diffBody.push(`match (&${a}, &${b}) {`);
        diffBody.push(`    (${STD_OPTION}::None, ${STD_OPTION}::None) => {}`);
        diffBody.push(`    (${STD_OPTION}::Some(left), ${STD_OPTION}::Some(right)) => {`);
        diffBody.push(...diffLines(field.node, context, 'left', 'right', field.schemaName, 0).map((line) => `        ${line}`));
        diffBody.push('    }');
        diffBody.push(`    _ => return ${STD_OPTION}::Some(${STD_STRING}::from(${rustString(field.schemaName)})),`);
        diffBody.push('}');
      } else {
        diffBody.push(`{ let left = &${a}; let right = &${b};`);
        diffBody.push(...diffLines(field.node, context, 'left', 'right', field.schemaName, 0).map((line) => `    ${line}`));
        diffBody.push('}');
      }

      // read
      // tracked: a check below reads whether the field was on the wire (a required field, or one absent is zero for)
      const tracked =
        required ||
        (field.cardinality !== 'optional' && (collection || (!field.declaredDefault && (field.node.kind === 'scalar' || field.node.kind === 'enum'))));
      const take = `dp_take::<${tag}>(r)?`;
      const isRecord = field.node.kind === 'record';
      const assign = `${member} = ${option ? `${STD_OPTION}::Some(${take})` : take}`;
      const target = option ? `${member}.as_mut().unwrap()` : `&mut ${member}`;
      const canMerge = `(seen${field.id} || merging) && r.absent_is_zero()${option ? ` && ${member}.is_some()` : ''}`;
      let merge: string | undefined;
      if (isRecord) merge = `r.expect(DpType::Struct)?; (${target}).dp_read_part(r, true)?`;
      else if (field.node.kind === 'list') merge = `<${tag}>::append_part(r, ${target})?`;
      else if (collection) merge = `(${target}).extend(${take}); dp_check_collection_size((${target}).len())?`;
      const read = merge ? `if ${canMerge} { ${merge} } else { ${assign} }` : assign;
      readCases.push(`${field.id} => { ${read};${(tracked || collection || isRecord) ? ` seen${field.id} = true;` : ''} }`);
      // In write order: a reader that predicts the next header (dppack) takes the value with no dispatch; a miss
      // consumes nothing and the loop below reads the rest.
      const direct = field.node.kind === 'scalar'
        ? `r.${field.node.op === 'bool' ? 'bool_' : field.node.op}()?`
        : `<${tag} as DpTag>::take(r)?`;
      orderedReads.push(
        `if r.next_schema_field(<${tag} as DpTag>::WIRE, ${field.id}, ${headerArguments(field)}) { ${member} = ${option ? `${STD_OPTION}::Some(${direct})` : direct};${(tracked || collection || isRecord) ? ` seen${field.id} = true;` : ''} }`,
      );
      if (tracked || collection || isRecord) seenDecls.push(`let mut seen${field.id} = false;`);

      const where = rustString(`${plan.name}.${field.schemaName}`);
      const selfRequired = field.node.kind === 'record' && recordPath(context, field.node.typeName) === path;
      if (required) {
        if (selfRequired) {
          checks.push(`dp_required_self(seen${field.id}, ${where})?;`);
        } else {
          if (!collection) zeroBody.push(`record.${rustMember(field.schemaName)} = <${tag} as DpTag>::zero();`);
          checks.push(`${droppable ? 'dp_required_collection' : 'dp_required'}::<${tag}>(r, seen${field.id}, &mut ${member}, ${where})?;`);
        }
      } else if (tracked && (collection || (!field.declaredDefault && (field.node.kind === 'scalar' || field.node.kind === 'enum')))) {
        // a wire that drops zero values: absent is zero there (a collection: empty, declared default or not)
        checks.push(`${droppable ? 'dp_absent_collection' : 'dp_absent'}::<${tag}>(r, seen${field.id}, &mut ${member});`);
      }
    });

    const fieldTable = plan.fields.map((field) => `(${field.id}, ${rustString(field.schemaName)})`).join(', ');
    codecLines.push(`impl ${path} {`);
    codecLines.push(`    pub const DP_FIELDS: DpFieldTable = &[${fieldTable}];`);
    // dppack goes the dedicated path; every other format through its writer / reader
    // inline: a format named by a literal at the call site picks its path at compile time
    codecLines.push('    #[inline]');
    codecLines.push(`    pub fn dp_pack(&self, format: &str) -> DpResult<Vec<u8>> { if format == "dppack" { dp_direct_pack(self) } else { dp_pack_record(self, format) } }`);
    codecLines.push('    #[inline]');
    codecLines.push(`    pub fn dp_unpack(data: Vec<u8>, format: &str) -> DpResult<Self> { Self::dp_unpack_slice(&data, format) }`);
    codecLines.push(`    pub fn dp_unpack_slice(data: &[u8], format: &str) -> DpResult<Self> { dp_unpack_slice(data, format, ${rustString(plan.name)}) }`);
    if (omittable.length > 0) {
      // the record's default value, built once: what a field is compared to before it is sent codec to codec
      codecLines.push('    #[inline]');
      codecLines.push(`    pub fn dp_base() -> &'static Self { static BASE: ::std::sync::OnceLock<${path}> = ::std::sync::OnceLock::new(); BASE.get_or_init(::std::default::Default::default) }`);
    }
    codecLines.push('}');
    codecLines.push(`impl DpRecord for ${path} {`);
    codecLines.push(`    const DP_FLAT: bool = ${plan.flat ? 'true' : 'false'};`);
    codecLines.push(`    const DP_PROTO: bool = ${plan.proto ? 'true' : 'false'};`);
    // A record of fixed-width fields that are always written: its bytes are one array, appended in one step.
    let fixedWrite: string[] | undefined;
    {
      // envelope 4 + per field [type][varint id] + its fixed width + STOP 1, when every field is always written
      const WIDTH: Readonly<Record<string, number>> = { bool: 1, i8: 1, u8: 1, i16: 2, u16: 2, i32: 4, u32: 4, i64: 8, u64: 8, f32: 4, f64: 8 };
      let size: number | undefined = 5;
      const lets: string[] = [];
      const bytes: string[] = [];
      for (const field of plan.fields) {
        const width = field.node.kind === 'enum' ? 4 : field.node.kind === 'scalar' ? WIDTH[field.node.op] : undefined;
        if (size === undefined || width === undefined || isOptionField(field)) { size = undefined; break; }
        let idBytes = 1;
        for (let rest = field.id >>> 7; rest > 0; rest >>>= 7) idBytes += 1;
        size += 1 + idBytes + width;
        bytes.push(`${WIRE_RAW[field.node.wire]!}u8`);
        for (let rest = field.id >>> 0; ; rest >>>= 7) {
          if (rest >= 0x80) bytes.push(`${(rest & 0x7f) | 0x80}u8`);
          else { bytes.push(`${rest}u8`); break; }
        }
        const member = `self.${rustMember(field.schemaName)}`;
        if (width === 1) {
          bytes.push(field.node.kind === 'scalar' && field.node.op === 'u8' ? member : `${member} as u8`);
        } else {
          const b = `b${field.id}`;
          lets.push(`let ${b} = ${field.node.kind === 'enum' ? `${member}.dp_to_wire()` : member}.to_le_bytes();`);
          for (let at = 0; at < width; at += 1) bytes.push(`${b}[${at}]`);
        }
      }
      if (size !== undefined) fixedWrite = [...lets, `o.extend_from_slice(&[${[...bytes, '0u8'].join(', ')}]);`];
      codecLines.push(`    const DP_DIRECT_SIZE: Option<usize> = ${size === undefined ? 'None' : `Some(${size})`};`);
    }
    codecLines.push('    // A record whose required fields hold their zero values.');
    codecLines.push('    fn dp_zero() -> Self {');
    codecLines.push(`        let mut record = <Self as ::std::default::Default>::default();`);
    codecLines.push(indent(zeroBody, 8));
    codecLines.push('        let _ = &mut record;');
    codecLines.push('        record');
    codecLines.push('    }');
    if (plan.proto && protobufFields.length && plan.fields.every(f => protobufScalarTag(f))) {
      codecLines.push('    fn dp_read_ordered_xpb(&mut self, data: &[u8]) -> DpResult<bool> {',
        '        let mut input = DpInputBuffer::new(data);', indent(protobufReads, 8),
        '        if !input.at_end() { return Ok(false); }', indent(protobufAssign, 8), '        Ok(true)', '    }');
    }
    if (plan.proto && protobufFields.length && plan.fields.every(f => protobufScalarTag(f) ||
        (f.id > 0 && f.id <= 0x1fffffff && (f.node.kind === 'record' || (f.node.kind === 'list' && f.node.element.kind === 'record'))))) {
      codecLines.push('    fn dp_write_xpb(&self, out: &mut DpOutput, depth: usize) -> DpResult<()> {',
        '        dp_direct_depth(depth)?;',
        ...(plan.fields.every(f => protobufScalarTag(f)) ? [`        out.reserve(${Math.min(256, scalarCapacity)});`] : []),
        indent(protobufFields, 8), '        Ok(())', '    }');
    }
    codecLines.push('    dp_record_writer!(self, w, {');
    codecLines.push(`        w.struct_begin(${path}::DP_FIELDS)?;`);
    if (omittable.length > 0) {
      codecLines.push(`        let base: Option<&${path}> = if w.omits_defaults() { Some(${path}::dp_base()) } else { None };`);
    }
    codecLines.push(indent(writeBody, 8));
    codecLines.push('        w.struct_end()');
    codecLines.push('    });');
    codecLines.push('    fn dp_read(&mut self, r: &mut dyn DpReader) -> DpResult<()> { self.dp_read_part(r, false) }');
    codecLines.push('    dp_record_reader!(self, r, merging, {');
    codecLines.push(`        r.struct_begin(${path}::DP_FIELDS)?;`);
    codecLines.push(indent(seenDecls, 8));
    codecLines.push(indent(orderedReads, 8));
    codecLines.push('        loop {');
    codecLines.push('            let id = r.field_begin()?;');
    codecLines.push('            if id == 0 { break; }');
    codecLines.push('            match id {');
    codecLines.push(indent(readCases, 16));
    codecLines.push('                _ => r.skip()?,');
    codecLines.push('            }');
    codecLines.push('            r.field_end()?;');
    codecLines.push('        }');
    codecLines.push('        r.struct_end()?;');
    codecLines.push('        if merging { return Ok(()); }');
    codecLines.push(indent(checks, 8));
    codecLines.push('        Ok(())');
    codecLines.push('    });');
    if (fixedWrite) codecLines.push('    #[inline]');
    codecLines.push('    fn dp_direct_write(&self, o: &mut Vec<u8>, depth: usize) -> DpResult<()> {');
    codecLines.push('        dp_direct_depth(depth)?;');
    if (omittable.length > 0) codecLines.push(`        let base = ${path}::dp_base();`);
    if (fixedWrite && omittable.length > 0) {
      // every field away from its default: the bytes are the one array; otherwise field by field
      codecLines.push(`        if ${omittable.map((one) => `(${one})`).join(' && ')} {`);
      codecLines.push(indent(fixedWrite, 12));
      codecLines.push('            return Ok(());');
      codecLines.push('        }');
      codecLines.push(indent([...directWrite, 'o.push(0);'], 8));
    } else {
      codecLines.push(indent(fixedWrite ?? [...directWrite, 'o.push(0);'], 8));
    }
    codecLines.push('        Ok(())');
    codecLines.push('    }');
    codecLines.push('    fn dp_direct_read(&mut self, c: &mut DpCursor<\'_>, depth: usize) -> DpResult<()> {');
    codecLines.push('        dp_direct_depth(depth)?;');
    codecLines.push(indent(directSeen, 8));
    codecLines.push(indent(directPredicted, 8));
    codecLines.push('        loop {');
    codecLines.push('            let ty = c.byte()?;');
    codecLines.push('            if ty == 0 { break; }');
    codecLines.push('            let id = c.field_id()?;');
    codecLines.push('            match id {');
    codecLines.push(indent(directCases, 16));
    codecLines.push('                _ => c.skip(ty, depth)?,');
    codecLines.push('            }');
    codecLines.push('        }');
    codecLines.push(indent(directChecks, 8));
    codecLines.push('        Ok(())');
    codecLines.push('    }');
    codecLines.push('}');
    codecLines.push('');
    diffLinesOut.push(`impl DpDiff for ${path} {`);
    diffLinesOut.push(`    fn dp_diff(a: &Self, b: &Self) -> ${STD_OPTION}<${STD_STRING}> {`);
    diffLinesOut.push(indent(diffBody, 8));
    diffLinesOut.push(`        ${STD_OPTION}::None`);
    diffLinesOut.push('    }');
    diffLinesOut.push('}');
    diffLinesOut.push('');
    codecRecords.push({ path, canonicalName: plan.name });
  });

  const modelFiles: RustFile[] = [];
  const modelText = renderModules(model, 0, [], modelFiles).join('\n');
  return Object.freeze({
    errorType: RUST_ERROR_TYPE,
    runtimeModule: RUST_RUNTIME_MODULE,
    modelModule: RUST_MODEL_MODULE,
    codecModule: RUST_CODEC_MODULE,
    formats: formatsFor('rust'),
    model: modelText,
    codec: [...codecByModule.keys()].map((module) => `include!(${rustString(`${module}.codec.rs`)});`).join('\n'),
    diff: diffLinesOut.join('\n'),
    files: [
      ...modelFiles,
      ...[...codecByModule].map(([module, lines]) => ({ path: `${module}.codec.rs`, content: `${lines.join('\n')}\n` })),
    ],
    records: codecRecords,
  });
}
