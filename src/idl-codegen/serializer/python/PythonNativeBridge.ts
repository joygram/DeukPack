// python.native: a pyo3 crate beside the python codecs. The DeukPack Rust codec reads and writes the bytes, and a
// generated bridge moves its records to and from the caller's pydantic models the way pydantic-core does
// (cls.__new__, __dict__, __pydantic_fields_set__): no dict round, no second validation.
//
// Rust member types come from the Rust model the same run generates; meaning (cardinality, enums, scalar choices)
// from the canonical schema. Python containers (tuple, frozenset, ...) and enum members are the caller's: dp_native.py
// reads them from the bound models once at import and hands them to the crate.
import type { CanonicalObjectSchema, CanonicalRecord, CanonicalType } from '../../contracts/CanonicalObjectSchema';
import type { PythonBind } from './PythonCodecProjector';

export interface NativeSourceFile {
  readonly path: string;
  readonly content: string;
}

export interface RustField {
  readonly member: string;
  readonly type: string;
}

const MODEL_PATH = /crate::dp_model::[\w:]*?::(\w+)\b/g;

export function rustStructs(models: readonly NativeSourceFile[]): Map<string, Map<string, RustField>> {
  const out = new Map<string, Map<string, RustField>>();
  for (const file of models) {
    for (const struct of file.content.matchAll(/pub struct (\w+) \{([^}]*)\}/g)) {
      const fields = new Map<string, RustField>();
      for (const line of struct[2]!.split('\n')) {
        const found = /^\s*pub (r#)?(\w+): (.+),\s*$/.exec(line);
        if (!found) continue;
        const type = found[3]!
          .replace(/::std::(collections::|string::|vec::|option::|boxed::)?/g, '')
          .replace(MODEL_PATH, '$1');
        fields.set(found[2]!, { member: `${found[1] ?? ''}${found[2]}`, type });
      }
      if (out.has(struct[1]!)) throw new Error(`[python native] two Rust structs named ${struct[1]}`);
      out.set(struct[1]!, fields);
    }
  }
  return out;
}

// the Rust member of a field
export function rustFieldOf(fields: ReadonlyMap<string, RustField>, schemaName: string): RustField | undefined {
  return fields.get(schemaName);
}

export function split(type: string): { head: string; args: string[] } {
  const lt = type.indexOf('<');
  if (lt < 0) return { head: type.trim(), args: [] };
  const inner = type.slice(lt + 1, type.lastIndexOf('>'));
  const args: string[] = [];
  let depth = 0;
  let start = 0;
  for (let i = 0; i < inner.length; i += 1) {
    const ch = inner[i];
    if (ch === '<') depth += 1;
    else if (ch === '>') depth -= 1;
    else if (ch === ',' && depth === 0) {
      args.push(inner.slice(start, i).trim());
      start = i + 1;
    }
  }
  args.push(inner.slice(start).trim());
  return { head: type.slice(0, lt).trim(), args };
}

const SCALARS = new Set(['String', 'i64', 'f64', 'bool', 'i32', 'u32', 'i16', 'u16', 'i8', 'u8', 'u64', 'f32']);
const CHOICE_PY: Readonly<Record<string, string>> = { bool: 'PyBool', i64: 'PyInt', f64: 'PyFloat', String: 'PyString' };

export function projectPythonNative(
  schema: CanonicalObjectSchema,
  bind: PythonBind,
  rustModels: readonly NativeSourceFile[],
): { readonly bridge: string; readonly records: readonly CanonicalRecord[] } {
  const structs = rustStructs(rustModels);
  const records = schema.records;
  const recIndex = new Map(records.map((record, index) => [record.name, index] as const));
  const enumIndex = new Map(schema.enums.map((one, index) => [one.name, index] as const));
  const choices = new Set(bind.scalarChoice);
  const path = (record: CanonicalRecord): string => `crate::dp_model::${record.namespace.join('::')}::${record.name}`;
  const enumPath = (name: string): string => {
    const found = schema.enums.find((one) => one.name === name)!;
    return `crate::dp_model::${found.namespace.join('::')}::${name}`;
  };
  let tmp = 0;

  // The schema type one level down: Vec<u8> is both binary and list<byte>, so the Rust type alone cannot say.
  const isBinary = (canon?: CanonicalType): boolean => canon?.kind === 'scalar' && canon.scalar === 'binary';
  const elementOf = (canon?: CanonicalType): CanonicalType | undefined =>
    canon?.kind === 'list' || canon?.kind === 'set' ? canon.element : undefined;

  // Rust value (expr: &T) → python object; shape = the python container string from this level down
  const toPy = (type: string, expr: string, shape: string, out: string[], canon?: CanonicalType): string => {
    const { head, args } = split(type);
    const v = `v${tmp++}`;
    if (SCALARS.has(head)) {
      out.push(`let ${v} = (${expr}).into_pyobject(py)?.to_owned().into_any();`);
      return v;
    }
    switch (head) {
      case 'Box':
        return toPy(args[0]!, `&**(${expr})`, shape, out, canon);
      case 'Option': {
        const inner: string[] = [];
        const r = toPy(args[0]!, 'x', shape, inner, canon);
        out.push(`let ${v} = match ${expr} { None => py.None().into_bound(py), Some(x) => { ${inner.join(' ')} ${r} } };`);
        return v;
      }
      case 'Vec':
      case 'BTreeSet': {
        if (head === 'Vec' && isBinary(canon)) {
          out.push(`let ${v} = PyBytes::new(py, ${expr}).into_any();`);
          return v;
        }
        const inner: string[] = [];
        const r = toPy(args[0]!, 'x', `rest(${shape})`, inner, elementOf(canon));
        // a schema set whose model annotation names no container is a python set
        const made = canon?.kind === 'set' ? `{ let shape = ${shape}; if shape.is_empty() { "s" } else { shape } }` : shape;
        out.push(`let ${v} = { let mut items = Vec::with_capacity((${expr}).len()); for x in (${expr}).iter() { ${inner.join(' ')} items.push(${r}); } seq(py, ${made}, items)? };`);
        return v;
      }
      case 'BTreeMap': {
        const ki: string[] = [];
        const vi: string[] = [];
        const kr = toPy(args[0]!, 'k', '""', ki, canon?.kind === 'map' ? canon.key : undefined);
        const vr = toPy(args[1]!, 'x', `rest(${shape})`, vi, canon?.kind === 'map' ? canon.value : undefined);
        out.push(`let ${v} = { let d = PyDict::new(py); for (k, x) in (${expr}).iter() { ${ki.join(' ')} ${vi.join(' ')} d.set_item(${kr}, ${vr})?; } d.into_any() };`);
        return v;
      }
      default: {
        const e = enumIndex.get(head);
        if (e !== undefined) {
          out.push(`let ${v} = c.enums[${e}].get(&(*(${expr}) as i64)).ok_or_else(|| err("[${head}] unknown wire value"))?.bind(py).clone();`);
          return v;
        }
        const r = recIndex.get(head);
        if (r === undefined) throw new Error(`[python native] unmapped Rust type ${type}`);
        out.push(`let ${v} = ${choices.has(head) ? `choice_${r}(py, ${expr})?` : `rec_${r}(py, c, ${expr})?`};`);
        return v;
      }
    }
  };

  // python object (expr: &Bound<PyAny>) → Rust value
  const fromPy = (type: string, expr: string, canon?: CanonicalType): string => {
    const { head, args } = split(type);
    if (SCALARS.has(head)) return `(${expr}).extract::<${head}>()?`;
    switch (head) {
      case 'Box':
        return `Box::new(${fromPy(args[0]!, expr, canon)})`;
      case 'Option':
        return `{ let o = ${expr}; if o.is_none() { None } else { Some(${fromPy(args[0]!, '&o', canon)}) } }`;
      case 'Vec':
        if (isBinary(canon)) return `(${expr}).clone().cast_into::<PyBytes>()?.as_bytes().to_vec()`;
        return `{ let o = ${expr}; let mut out = Vec::with_capacity(o.len().unwrap_or(0)); for x in o.try_iter()? { let x = x?; out.push(${fromPy(args[0]!, '&x', elementOf(canon))}); } out }`;
      case 'BTreeSet':
        return `{ let o = ${expr}; let mut out = ::std::collections::BTreeSet::new(); for x in o.try_iter()? { let x = x?; out.insert(${fromPy(args[0]!, '&x', elementOf(canon))}); } out }`;
      case 'BTreeMap':
        return `{ let o = (${expr}).clone().cast_into::<PyDict>()?; let mut out = ::std::collections::BTreeMap::new(); for (k, x) in o.iter() { out.insert(${fromPy(args[0]!, '&k', canon?.kind === 'map' ? canon.key : undefined)}, ${fromPy(args[1]!, '&x', canon?.kind === 'map' ? canon.value : undefined)}); } out }`;
      default: {
        const e = enumIndex.get(head);
        if (e !== undefined) {
          return `${enumPath(head)}::dp_from_wire(c.enum_wire[${e}].bind((${expr}).py()).get_item(${expr})?.ok_or_else(|| err("[${head}] not a member"))?.extract::<i64>()? as i32).map_err(fail)?`;
        }
        const r = recIndex.get(head);
        if (r === undefined) throw new Error(`[python native] unmapped Rust type ${type}`);
        return choices.has(head) ? `choice_back_${r}(${expr})?` : `back_${r}(c, ${expr})?`;
      }
    }
  };

  const parts: string[] = [];
  for (const [k, record] of records.entries()) {
    const fields = structs.get(record.name);
    if (!fields) throw new Error(`[python native] no Rust struct for ${record.name}`);
    const rust = (schemaName: string): RustField => {
      const found = rustFieldOf(fields, schemaName);
      if (!found) throw new Error(`[python native] no Rust member ${record.name}.${schemaName}`);
      return found;
    };

    if (choices.has(record.name)) {
      // the one value the record holds, in field order; written back as the first member of the value's type
      const reads = record.fields.map((field) => {
        const member = rust(field.schemaName);
        return `if let Some(x) = &v.${member.member} { return Ok(x.into_pyobject(py)?.to_owned().into_any()); }`;
      });
      const empty = record.fields.map((field) => `${rust(field.schemaName).member}: None`).join(', ');
      const writes = record.fields.map((field) => {
        const member = rust(field.schemaName);
        const inner = split(member.type).args[0]!;
        const pyType = CHOICE_PY[inner];
        if (!pyType) throw new Error(`[python native] scalarChoice ${record.name}.${field.schemaName}: ${inner} has no python scalar`);
        return `if v.is_instance_of::<${pyType}>() { out.${member.member} = Some(v.extract()?); return Ok(out); }`;
      });
      parts.push(`fn choice_${k}<'py>(py: Python<'py>, v: &${path(record)}) -> PyResult<Bound<'py, PyAny>> {
    ${reads.join('\n    ')}
    Ok(py.None().into_bound(py))
}

fn choice_back_${k}(v: &Bound<'_, PyAny>) -> PyResult<${path(record)}> {
    let mut out = ${path(record)} { ${empty} };
    ${writes.join('\n    ')}
    Err(err("${record.name}: value of no member type"))
}`);
      continue;
    }

    const sets: string[] = [];
    const inits: string[] = [];
    for (const [fi, field] of record.fields.entries()) {
      const member = rust(field.schemaName);
      // an optional collection rides without presence: empty = absent = None (SERIALIZER_CONTRACT)
      const optionalCollection = field.cardinality === 'optional' && ['list', 'set', 'map'].includes(field.type.kind);
      const out: string[] = [];
      const r = toPy(member.type, `&v.${member.member}`, `c.shapes[${k}][${fi}].as_str()`, out, field.type);
      const value = optionalCollection ? `if (v.${member.member}).is_empty() { py.None().into_bound(py) } else { ${r} }` : r;
      sets.push(`{ ${out.join(' ')} d.set_item(c.keys[${k}][${fi}].bind(py), ${value})?; }`);
      const get = `&d.get_item(c.keys[${k}][${fi}].bind(py))?.ok_or_else(|| err("${record.name}.${field.schemaName} missing"))?`;
      const back = optionalCollection
        ? `{ let o = ${get}; if o.is_none() { Default::default() } else { ${fromPy(member.type, 'o', field.type)} } }`
        : fromPy(member.type, get, field.type);
      inits.push(`${member.member}: ${back},`);
    }
    parts.push(`fn rec_${k}<'py>(py: Python<'py>, c: &Ctx, v: &${path(record)}) -> PyResult<Bound<'py, PyAny>> {
    let d = PyDict::new(py);
    ${sets.join('\n    ')}
    finish(py, c, ${k}, d)
}

fn back_${k}(c: &Ctx, v: &Bound<'_, PyAny>) -> PyResult<${path(record)}> {
    let py = v.py();
    let d = v.getattr(c.k_dict.bind(py))?.cast_into::<PyDict>()?;
    Ok(${path(record)} {
        ${inits.join('\n        ')}
    })
}`);
  }

  const plain = records.map((record, k) => ({ record, k })).filter(({ record }) => !choices.has(record.name));
  const unpackArms = plain
    .map(({ record, k }) => `${k} => rec_${k}(py, c, &${path(record)}::dp_unpack_slice(data, format).map_err(fail)?)?,`)
    .join('\n        ');
  const packArms = plain.map(({ record, k }) => `${k} => back_${k}(c, v)?.dp_pack(format).map_err(fail)?,`).join('\n        ');

  const bridge = `// DeukPack python.native bridge. Generated: edit the schema, not this file.
#![allow(unused_variables, unused_mut, clippy::all)]
use pyo3::prelude::*;
use pyo3::types::*;
use crate::bridge_rt::*;

pub const RECORDS: &[&str] = &[${records.map((r) => `"${r.name}"`).join(', ')}];
pub const CHOICE: &[bool] = &[${records.map((r) => String(choices.has(r.name))).join(', ')}];
pub const ENUMS: &[&str] = &[${schema.enums.map((e) => `"${e.name}"`).join(', ')}];
pub const FIELDS: &[&[&str]] = &[${records.map((r) => `&[${r.fields.map((f) => `"${f.schemaName}"`).join(', ')}]`).join(', ')}];

pub fn unpack_record<'py>(py: Python<'py>, c: &Ctx, k: usize, data: &[u8], format: &str) -> PyResult<Bound<'py, PyAny>> {
    Ok(match k {
        ${unpackArms}
        _ => return Err(err("not a packable record")),
    })
}

pub fn pack_record(c: &Ctx, k: usize, v: &Bound<'_, PyAny>, format: &str) -> PyResult<Vec<u8>> {
    Ok(match k {
        ${packArms}
        _ => return Err(err("not a packable record")),
    })
}

${parts.join('\n\n')}
`;
  return { bridge, records };
}
