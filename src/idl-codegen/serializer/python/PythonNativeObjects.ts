// python native objects: a pyo3 crate whose classes ARE the records. Each object holds the DeukPack Rust struct;
// unpack builds no python value, an attribute is converted when it is read, pack writes the struct as it stands.
// No pydantic, no model of the caller's: the bridge to pydantic models (PythonNativeBridge) is a separate output.
//
//   import dp_native_obj
//   p = dp_native_obj.Point.unpack(data)        # format "dppack" unless named
//   p.x; p.x = 3; p.pack(); dp_native_obj.Point(x=1, y=2)
//
// Attribute values: int, float, bool, str, bytes; an enum as a member of its enum.IntEnum class (the module holds
// one per schema enum; an int is taken when set); list, set, dict of those.
// A field that is a record, or a list of records, hands out the holder's own objects: the same object on every
// read, a change to it is the holder's. A record inside any other container is a copy.
import * as fs from 'fs';
import * as path from 'path';
import type { CanonicalObjectSchema, CanonicalRecord, CanonicalType } from '../../contracts/CanonicalObjectSchema';
import { generate, type OutputFile } from '../../Generator';
import { rustFieldOf, rustStructs, split } from './PythonNativeBridge';

const SCALARS = new Set(['String', 'i64', 'f64', 'bool', 'i32', 'u32', 'i16', 'u16', 'i8', 'u8', 'u64', 'f32']);
export const PY_NATIVE_OBJECTS_MODULE = 'dp_native_obj';

function rustString(value: string): string {
  return `"${value.replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"`;
}

export function generatePythonNativeObjects(schema: CanonicalObjectSchema, templateRoot: string): OutputFile[] {
  const rust = generate(schema, 'rust', { templateRoot, serializer: true, gateArtifacts: false });
  const structs = rustStructs(rust.filter((file) => file.path.endsWith('.model.rs')));
  const records = schema.records;
  const names = new Set<string>();
  for (const record of records) {
    if (names.has(record.name)) throw new Error(`[python native objects] two records named ${record.name}`);
    names.add(record.name);
  }
  for (const one of schema.enums) {
    if (names.has(one.name)) throw new Error(`[python native objects] two types named ${one.name}`);
    names.add(one.name);
  }
  const recordNames = new Set(records.map((record) => record.name));
  const enumNames = new Set(schema.enums.map((one) => one.name));
  const modelPath = (record: CanonicalRecord): string => `crate::dp_model::${record.namespace.join('::')}::${record.name}`;
  const enumPath = (name: string): string => {
    const found = schema.enums.find((one) => one.name === name)!;
    return `crate::dp_model::${found.namespace.join('::')}::${name}`;
  };
  let temp = 0;

  const isBinary = (canon?: CanonicalType): boolean => canon?.kind === 'scalar' && canon.scalar === 'binary';
  const elementOf = (canon?: CanonicalType): CanonicalType | undefined =>
    canon?.kind === 'list' || canon?.kind === 'set' ? canon.element : undefined;

  // Rust value (expr: &T) -> python object, statements into `out`, the result's variable returned
  const toPy = (type: string, expr: string, out: string[], canon?: CanonicalType): string => {
    const { head, args } = split(type);
    const v = `v${(temp += 1)}`;
    if (SCALARS.has(head)) {
      out.push(`let ${v} = (${expr}).into_pyobject(py)?.to_owned().into_any();`);
      return v;
    }
    switch (head) {
      case 'Box':
        return toPy(args[0]!, `&**(${expr})`, out, canon);
      case 'Option': {
        const inner: string[] = [];
        const r = toPy(args[0]!, 'x', inner, canon);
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
        const r = toPy(args[0]!, 'x', inner, elementOf(canon));
        const made = canon?.kind === 'set' ? 'PySet::new(py, &items)?.into_any()' : 'PyList::new(py, items)?.into_any()';
        out.push(`let ${v} = { let mut items = Vec::with_capacity((${expr}).len()); for x in (${expr}).iter() { ${inner.join(' ')} items.push(${r}); } ${made} };`);
        return v;
      }
      case 'BTreeMap': {
        const ki: string[] = [];
        const vi: string[] = [];
        const kr = toPy(args[0]!, 'k', ki, canon?.kind === 'map' ? canon.key : undefined);
        const vr = toPy(args[1]!, 'x', vi, canon?.kind === 'map' ? canon.value : undefined);
        out.push(`let ${v} = { let d = PyDict::new(py); for (k, x) in (${expr}).iter() { ${ki.join(' ')} ${vi.join(' ')} d.set_item(${kr}, ${vr})?; } d.into_any() };`);
        return v;
      }
      default:
        if (enumNames.has(head)) {
          out.push(`let ${v} = enum_member(py, &E_${head}, *(${expr}) as i32)?;`);
          return v;
        }
        if (!recordNames.has(head)) throw new Error(`[python native objects] unmapped Rust type ${type}`);
        out.push(`let ${v} = Py::new(py, Py${head}::of((${expr}).clone()))?.into_bound(py).into_any();`);
        return v;
    }
  };

  // python object (expr: &Bound<PyAny>) -> Rust value
  const fromPy = (type: string, expr: string, canon?: CanonicalType): string => {
    const { head, args } = split(type);
    if (SCALARS.has(head)) return `(${expr}).extract::<${head}>()?`;
    switch (head) {
      case 'Box':
        return `Box::new(${fromPy(args[0]!, expr, canon)})`;
      case 'Option':
        return `{ let o = ${expr}; if o.is_none() { None } else { Some(${fromPy(args[0]!, 'o', canon)}) } }`;
      case 'Vec':
        if (isBinary(canon)) return `(${expr}).clone().cast_into::<PyBytes>()?.as_bytes().to_vec()`;
        return `{ let o = ${expr}; let mut out = Vec::with_capacity(o.len().unwrap_or(0)); for x in o.try_iter()? { let x = x?; out.push(${fromPy(args[0]!, '&x', elementOf(canon))}); } out }`;
      case 'BTreeSet':
        return `{ let o = ${expr}; let mut out = ::std::collections::BTreeSet::new(); for x in o.try_iter()? { let x = x?; out.insert(${fromPy(args[0]!, '&x', elementOf(canon))}); } out }`;
      case 'BTreeMap':
        return `{ let o = (${expr}).clone().cast_into::<PyDict>()?; let mut out = ::std::collections::BTreeMap::new(); for (k, x) in o.iter() { out.insert(${fromPy(args[0]!, '&k', canon?.kind === 'map' ? canon.key : undefined)}, ${fromPy(args[1]!, '&x', canon?.kind === 'map' ? canon.value : undefined)}); } out }`;
      default:
        if (enumNames.has(head)) return `${enumPath(head)}::dp_from_wire((${expr}).extract::<i32>()?).map_err(fail)?`;
        if (!recordNames.has(head)) throw new Error(`[python native objects] unmapped Rust type ${type}`);
        return `{ let held = (${expr}).extract::<PyRef<Py${head}>>()?; held.whole(held.py(), 1)? }`;
    }
  };

  // A field that holds a record, or a list of records, is handed out once: the first read moves it out of the Rust
  // record into python objects the holder keeps, so the holder and the caller see the same objects and nothing is
  // copied per read. `whole` puts them back together when the record is written or compared.
  interface Shared {
    readonly kind: 'record' | 'list';
    readonly leaf: string;
    readonly optional: boolean;
    readonly boxed: boolean;
  }
  const sharedOf = (type: string, canon: CanonicalType): Shared | undefined => {
    let at = split(type);
    if (at.head === 'Vec' && canon.kind === 'list') {
      const element = split(at.args[0]!);
      return recordNames.has(element.head) ? { kind: 'list', leaf: element.head, optional: false, boxed: false } : undefined;
    }
    const optional = at.head === 'Option';
    if (optional) at = split(at.args[0]!);
    const boxed = at.head === 'Box';
    if (boxed) at = split(at.args[0]!);
    return recordNames.has(at.head) ? { kind: 'record', leaf: at.head, optional, boxed } : undefined;
  };

  // Whether a record's Rust value can own heap pieces (a text, a collection, a box, or a record that can).
  // A record that cannot is read as an ordinary value: an arena would hold nothing.
  const heapMemo = new Map<string, boolean>();
  const typeHoldsHeap = (type: string, open: Set<string>): boolean => {
    const { head, args } = split(type);
    if (head === 'String') return true;
    if (SCALARS.has(head) || enumNames.has(head)) return false;
    if (head === 'Option') return typeHoldsHeap(args[0]!, open);
    if (recordNames.has(head)) return recordHoldsHeap(head, open);
    return true;
  };
  const recordHoldsHeap = (name: string, open: Set<string> = new Set()): boolean => {
    const known = heapMemo.get(name);
    if (known !== undefined) return known;
    // a record that holds itself does so through a collection or a box
    if (open.has(name)) return true;
    open.add(name);
    const found = [...(structs.get(name)?.values() ?? [])].some((member) => typeHoldsHeap(member.type, open));
    open.delete(name);
    heapMemo.set(name, found);
    return found;
  };

  const classes = records.map((record) => {
    const fields = structs.get(record.name);
    if (!fields) throw new Error(`[python native objects] no Rust struct for ${record.name}`);
    const members: string[] = [];
    const arms: string[] = [];
    const slots: string[] = [];
    const putBack: string[] = [];
    record.fields.forEach((field, index) => {
      const member = rustFieldOf(fields, field.schemaName);
      if (!member) throw new Error(`[python native objects] no Rust member ${record.name}.${field.schemaName}`);
      const at = `self.v.${member.member}`;
      const shared = sharedOf(member.type, field.type);
      if (shared) {
        const slot = `c${index}`;
        slots.push(slot);
        const keep = `self.${slot} = Some(made.clone().into_any().unbind()); self.touched = true; Ok(made.into_any())`;
        const again = `if let Some(held) = &self.${slot} { return Ok(held.bind(py).clone()); }`;
        // out of an arena the member is not moved: the object made for it reads the same pieces and keeps the arena
        // (a member that can hold no heap is copied: it would keep the arena for nothing)
        const lent = (place: string): string =>
          recordHoldsHeap(shared.leaf)
            ? `Py${shared.leaf}::lent(unsafe { ::std::ptr::read(${place}) }, arena.clone())`
            : `Py${shared.leaf}::of((${place}).clone())`;
        if (shared.kind === 'list') {
          members.push(
            `    #[getter(${field.schemaName})]`,
            `    fn get_f${index}<'py>(&mut self, py: Python<'py>) -> PyResult<Bound<'py, PyAny>> { ${again} let made = if let Some(arena) = self.arena.clone() { let mut items = Vec::with_capacity(${at}.len()); for x in ${at}.iter() { items.push(Py::new(py, ${lent('x')})?); } PyList::new(py, items)? } else { let taken = ::std::mem::take(&mut ${at}); let mut items = Vec::with_capacity(taken.len()); for x in taken { items.push(Py::new(py, Py${shared.leaf}::of(x))?); } PyList::new(py, items)? }; ${keep} }`,
          );
          putBack.push(
            `            if let Some(held) = &self.${slot} { let mut items = Vec::new(); for x in held.bind(py).try_iter()? { let x = x?; items.push(x.extract::<PyRef<Py${shared.leaf}>>()?.whole(py, depth + 1)?); } out.${member.member} = items; }`,
          );
        } else {
          const taken = shared.optional
            ? `let taken = match ${at}.take() { None => return Ok(py.None().into_bound(py)), Some(x) => x };`
            : `let taken = ::std::mem::take(&mut ${at});`;
          const seen = shared.optional
            ? `let x = match &${at} { None => return Ok(py.None().into_bound(py)), Some(x) => x };`
            : `let x = &${at};`;
          const inner = shared.boxed ? 'Box::new(x)' : 'x';
          members.push(
            `    #[getter(${field.schemaName})]`,
            `    fn get_f${index}<'py>(&mut self, py: Python<'py>) -> PyResult<Bound<'py, PyAny>> { ${again} let made = if let Some(arena) = self.arena.clone() { ${seen} Bound::new(py, ${lent(shared.boxed ? '&**x' : 'x')})? } else { ${taken} Bound::new(py, Py${shared.leaf}::of(${shared.boxed ? '*taken' : 'taken'}))? }; ${keep} }`,
          );
          putBack.push(
            `            if let Some(held) = &self.${slot} { let x = held.bind(py).extract::<PyRef<Py${shared.leaf}>>()?.whole(py, depth + 1)?; out.${member.member} = ${shared.optional ? `Some(${inner})` : inner}; }`,
          );
        }
        members.push(
          `    #[setter(${field.schemaName})]`,
          `    fn set_f${index}(&mut self, value: &Bound<'_, PyAny>) -> PyResult<()> { let given = ${fromPy(member.type, 'value', field.type)}; self.own(); self.${slot} = None; ${at} = given; Ok(()) }`,
        );
      } else {
        const out: string[] = [];
        const r = toPy(member.type, `&${at}`, out, field.type);
        members.push(
          `    #[getter(${field.schemaName})]`,
          `    fn get_f${index}<'py>(&self, py: Python<'py>) -> PyResult<Bound<'py, PyAny>> { ${out.join(' ')} Ok(${r}) }`,
          `    #[setter(${field.schemaName})]`,
          `    fn set_f${index}(&mut self, value: &Bound<'_, PyAny>) -> PyResult<()> { let given = ${fromPy(member.type, 'value', field.type)}; self.own(); ${at} = given; Ok(()) }`,
        );
      }
      arms.push(`                ${rustString(field.schemaName)} => out.set_f${index}(&value)?,`);
    });
    const model = modelPath(record);
    const canonical = [...record.namespace, record.name].join('.');
    const none = slots.map((slot) => `, ${slot}: None`).join('');
    const inArena = recordHoldsHeap(record.name);
    // dppack bytes are read into an arena; its first block is sized by what the last read of this record took
    const read = inArena
      ? `        if format == "dppack" {
            let room = data.len() / 16 * ROOM_${record.name}.load(Ordering::Relaxed) + data.len() / 8 + 64;
            let (v, arena) = dp_read_in_arena(room, || dp_direct_unpack::<${model}>(data, ${rustString(canonical)})).map_err(pyo3::exceptions::PyValueError::new_err)?;
            if let Some(arena) = &arena { ROOM_${record.name}.store((arena.used() * 16 / data.len().max(1) + 1).min(1 << 16), Ordering::Relaxed); }
            return Ok(Py${record.name} { v: ManuallyDrop::new(v), arena, touched: false${none} });
        }`
      : `        if format == "dppack" { return Ok(Py${record.name}::of(dp_direct_unpack::<${model}>(data, ${rustString(canonical)}).map_err(fail)?)); }`;
    return `${inArena ? `// arena bytes the last read took per 16 bytes of input\nstatic ROOM_${record.name}: AtomicUsize = AtomicUsize::new(64);\n\n` : ''}// \`arena\` set: the record's heap pieces lie in the arena. It is then read only: never changed in place, never
// dropped (the arena frees the pieces as one). A change first makes the record an ordinary value (\`own\`).
#[pyclass(name = ${rustString(record.name)}, module = ${rustString(PY_NATIVE_OBJECTS_MODULE)})]
pub struct Py${record.name} { pub v: ManuallyDrop<${model}>, arena: Option<DpArena>, touched: bool${slots.map((slot) => `, ${slot}: Option<Py<PyAny>>`).join('')} }

impl Drop for Py${record.name} {
    fn drop(&mut self) {
        // SAFETY: an ordinary value, dropped once, here
        if self.arena.is_none() { unsafe { ManuallyDrop::drop(&mut self.v) } }
    }
}

impl Py${record.name} {
    pub fn of(v: ${model}) -> Self { Py${record.name} { v: ManuallyDrop::new(v), arena: None, touched: false${none} } }

    // a record whose pieces lie in an arena another object read: this object keeps the arena too
    pub fn lent(v: ${model}, arena: DpArena) -> Self { Py${record.name} { v: ManuallyDrop::new(v), arena: Some(arena), touched: false${none} } }

    // before a change: a record in an arena becomes an ordinary value of its own
    fn own(&mut self) {
        if self.arena.is_some() {
            let owned = (*self.v).clone();
            self.v = ManuallyDrop::new(owned);
            self.arena = None;
        }
    }

    // the record as it stands: the Rust record with every handed-out member put back from its python objects
    pub fn whole(&self, py: Python<'_>, depth: usize) -> PyResult<${model}> {
        let mut out = (*self.v).clone();
        if self.touched {
            if depth > 64 { return Err(pyo3::exceptions::PyValueError::new_err("record nesting deeper than 64")); }
${putBack.join('\n')}
        }
        Ok(out)
    }
}

#[pymethods]
impl Py${record.name} {
    // every field starts at its default; keyword arguments set fields by name
    #[new]
    #[pyo3(signature = (**fields))]
    fn new(fields: Option<&Bound<'_, PyDict>>) -> PyResult<Self> {
        let mut out = Py${record.name}::of(::std::default::Default::default());
        if let Some(fields) = fields {
            for (name, value) in fields.iter() {
                let name = name.extract::<String>()?;
                match name.as_str() {
${arms.join('\n')}
                    other => return Err(pyo3::exceptions::PyTypeError::new_err(format!("${record.name} has no field {}", other))),
                }
            }
        }
        Ok(out)
    }
${members.join('\n')}
    #[pyo3(signature = (format = "dppack"))]
    fn pack<'py>(&self, py: Python<'py>, format: &str) -> PyResult<Bound<'py, PyBytes>> {
        if !self.touched { return Ok(PyBytes::new(py, &self.v.dp_pack(format).map_err(fail)?)); }
        Ok(PyBytes::new(py, &self.whole(py, 1)?.dp_pack(format).map_err(fail)?))
    }
    #[staticmethod]
    #[pyo3(signature = (data, format = "dppack"))]
    fn unpack(data: &[u8], format: &str) -> PyResult<Self> {
${read}
        Ok(Py${record.name}::of(<${model}>::dp_unpack(data.to_vec(), format).map_err(fail)?))
    }
    fn __eq__(&self, py: Python<'_>, other: &Self) -> PyResult<bool> {
        if !self.touched && !other.touched { return Ok(self.v == other.v); }
        Ok(self.whole(py, 1)? == other.whole(py, 1)?)
    }
}`;
  });

  const objects = `// DeukPack python native objects: each class holds the Rust record. Generated: edit the schema, not this file.
#![allow(unused_variables, unused_mut, non_snake_case, non_upper_case_globals, clippy::all)]
use pyo3::prelude::*;
use pyo3::types::*;
use std::mem::ManuallyDrop;
use std::sync::atomic::{AtomicUsize, Ordering};
use crate::dp_arena::*;
use crate::dp_serializer::*;

fn fail<E: ::std::fmt::Debug>(e: E) -> PyErr {
    pyo3::exceptions::PyValueError::new_err(format!("{e:?}"))
}

${classes.join('\n\n')}

// each schema enum is an enum.IntEnum of the module; its members by wire value, made once
${schema.enums.map((one) => `static E_${one.name}: ::std::sync::OnceLock<Py<PyDict>> = ::std::sync::OnceLock::new();`).join('\n')}

fn enum_member<'py>(py: Python<'py>, members: &::std::sync::OnceLock<Py<PyDict>>, wire: i32) -> PyResult<Bound<'py, PyAny>> {
    if let Some(by) = members.get() {
        if let Some(member) = by.bind(py).get_item(wire)? { return Ok(member); }
    }
    Ok(wire.into_pyobject(py)?.into_any())
}

fn enum_class(m: &Bound<'_, PyModule>, name: &str, values: &[(&str, i32)], members: &::std::sync::OnceLock<Py<PyDict>>) -> PyResult<()> {
    let py = m.py();
    let named = PyDict::new(py);
    for (member, wire) in values { named.set_item(*member, *wire)?; }
    let class = py.import("enum")?.getattr("IntEnum")?.call1((name, named))?;
    class.setattr("__module__", ${rustString(PY_NATIVE_OBJECTS_MODULE)})?;
    m.add(name, &class)?;
    let by = PyDict::new(py);
    for (_, wire) in values { by.set_item(*wire, class.call1((*wire,))?)?; }
    let _ = members.set(by.unbind());
    Ok(())
}

pub fn register(m: &Bound<'_, PyModule>) -> PyResult<()> {
${schema.enums.map((one) => `    enum_class(m, ${rustString(one.name)}, &[${one.values.map((value) => `(${rustString(value.name)}, ${value.integer.decimal})`).join(', ')}], &E_${one.name})?;`).join('\n')}
${records.map((record) => `    m.add_class::<Py${record.name}>()?;`).join('\n')}
    Ok(())
}
`;

  const lib = `// DeukPack python native objects: the records as python classes over the Rust codec. Generated: edit the schema, not this file.
use pyo3::prelude::*;

mod dp_serializer;
mod dp_model;
mod dp_codec;
mod dp_arena;
mod objects;

// a record read from bytes takes its heap pieces from one arena block; every other allocation is mimalloc's
#[global_allocator]
static DP_ALLOC: dp_arena::DpAlloc = dp_arena::DpAlloc;

#[pymodule]
fn ${PY_NATIVE_OBJECTS_MODULE}(m: &Bound<'_, PyModule>) -> PyResult<()> {
    objects::register(m)
}
`;

  // the bridge crate's manifest under this crate's own name
  const cargo = fs
    .readFileSync(path.join(templateRoot, 'python', 'native', 'Cargo.toml.hbs'), 'utf8')
    .replace(/dp_native_ext/g, PY_NATIVE_OBJECTS_MODULE)
    .replace('DeukPack python.native crate', 'DeukPack python native objects crate')
    .replace(/(\npyo3 = [^\n]*\n)/, '$1mimalloc = { version = "0.1", default-features = false }\n');
  if (!cargo.includes('mimalloc')) throw new Error('[python native objects] the crate manifest has no pyo3 dependency line');
  // the wheel build of the same crate, under this crate's own name
  const pyproject = fs
    .readFileSync(path.join(templateRoot, 'python', 'native', 'pyproject.toml.hbs'), 'utf8')
    .replace(/dp_native_ext/g, PY_NATIVE_OBJECTS_MODULE)
    .replace('DeukPack python.native crate', 'DeukPack python native objects crate');
  return [
    ...rust.map((file) => ({ artifact: 'python-native-objects', path: `native/src/${file.path}`, content: file.content })),
    { artifact: 'python-native-objects', path: 'native/Cargo.toml', content: cargo },
    { artifact: 'python-native-objects', path: 'native/pyproject.toml', content: pyproject },
    { artifact: 'python-native-objects', path: 'native/src/lib.rs', content: lib },
    {
      artifact: 'python-native-objects',
      path: 'native/src/dp_arena.rs',
      content: fs.readFileSync(path.join(templateRoot, 'python', 'native', 'arena.rs.hbs'), 'utf8'),
    },
    { artifact: 'python-native-objects', path: 'native/src/objects.rs', content: objects },
  ];
}
