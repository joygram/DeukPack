import type { CanonicalType, CanonicalObjectSchema } from '../../contracts/CanonicalObjectSchema';
import { toPascalCase } from '../../lang/NamingConvention';

type Field = CanonicalObjectSchema['records'][number]['fields'][number];
type Project = (t: CanonicalType) => [string, string];

function appendTag(id: number, wire: number): string {
  // Preserve the fallback for schemas that cannot express this ID in protobuf.
  if (id < 1 || id > 0x1fffffff) return `w.b=pbTag(w.b,${id},${wire})`;
  const bytes: number[] = [];
  let tag = id * 8 + wire;
  while (tag >= 128) {
    bytes.push((tag % 128) | 128);
    tag = Math.floor(tag / 128);
  }
  bytes.push(tag);
  return `w.b=append(w.b,${bytes.join(',')})`;
}

export function goProtobufWire(tag: string): number {
  return tag === 'L' ? 5 : tag === 'M' ? 1 : 'NOP'.includes(tag) ? 2 : 0;
}

export function goProtobufField(f: Field, project: Project): [string, string] {
  const member = 'v.' + toPascalCase(f.schemaName);
  const number = f.id;
  function wire(t: CanonicalType) {
    return goProtobufWire(project(t)[1]);
  }
  function put(t: CanonicalType, value: string, id?: number): string {
    if (t.kind === 'record')
      return `if ${value} == nil {fmtFail("missing value")}; ${appendTag(id!, 2)}; w.pbChild(${value})`;
    const parts = ['fmtDepth(w.depth+1)'];
    if (id !== undefined) parts.push(appendTag(id, wire(t)));
    if (t.kind === 'enum') parts.push(`if !(${value}).dpValidEnum() {fmtFail("unknown enum value")}`);
    switch (project(t)[1]) {
      case 'C':
        parts.push(`if ${value} {w.b=append(w.b,1)} else {w.b=append(w.b,0)}`);
        break;
      case 'L':
        parts.push(`w.b=binary.LittleEndian.AppendUint32(w.b,math.Float32bits(${value}))`);
        break;
      case 'M':
        parts.push(`w.b=binary.LittleEndian.AppendUint64(w.b,math.Float64bits(${value}))`);
        break;
      case 'N':
        parts.push(`if !utf8.ValidString(${value}) {fmtFail("invalid UTF-8")}`); // fall through
      case 'O':
        parts.push(
          `fmtBytes(len(${value})); w.b=binary.AppendUvarint(w.b,uint64(len(${value}))); w.b=append(w.b,(${value})...)`,
        );
        break;
      default:
        parts.push(`w.b=binary.AppendUvarint(w.b,uint64(${value}))`);
    }
    return parts.join('; ');
  }
  function get(t: CanonicalType, dest: string, input: string, wt: string): string {
    const [gt, tag] = project(t);
    const parts = [`fmtDepth(r.depth+1); if ${wt} != ${wire(t)} {fmtFail("protobuf wire type mismatch")}`];
    if (t.kind === 'record') {
      parts.push(
        `mergeChild := ${dest} != nil; if !mergeChild { ${dest}=new(${gt.slice(1)}) }; child:=compatReader{proto:true,depth:r.depth+1}; child.input.b=${input}.block(); ${dest}.dpDecodeFields(&child,mergeChild)`,
      );
    } else if (tag === 'N' || tag === 'O') {
      parts.push(`raw:=${input}.block(); fmtBytes(len(raw))`);
      parts.push(
        tag === 'N'
          ? `if !utf8.Valid(raw) {fmtFail("invalid UTF-8")}; ${dest}=string(raw)`
          : `${dest}=append([]byte{},raw...)`,
      );
    } else {
      const readInteger = gt === 'int64' || gt === 'uint64' ? 'uvar' : 'pbLow32';
      const expr =
        tag === 'C'
          ? `${input}.uvar()!=0`
          : tag === 'L'
            ? `math.Float32frombits(binary.LittleEndian.Uint32(${input}.take(4)))`
            : tag === 'M'
              ? `math.Float64frombits(binary.LittleEndian.Uint64(${input}.take(8)))`
              : `${gt}(${input}.${readInteger}())`;
      parts.push(`${dest}=${expr}`);
      if (t.kind === 'enum') parts.push(`if !(${dest}).dpValidEnum() {fmtFail("unknown enum value")}`);
    }
    return parts.join('; ');
  }
  const t = f.type;
  if (t.kind === 'list' || t.kind === 'set') {
    const e = t.element;
    if (['map', 'list', 'set'].includes(e.kind))
      return ['fmtFail("unsupported protobuf collection")', 'fmtFail("unsupported protobuf collection")'];
    const packed = wire(e) !== 2 && !f.unpacked;
    const packLoop = `for _, item:=range ${member} { ${put(e, 'item', packed ? undefined : number)} }`;
    const write = packed
      ? `if len(${member})>0 { ${appendTag(number, 2)}; slot:=len(w.b); w.b=append(w.b,0); ${packLoop}; w.b=pbEndBlock(w.b,slot) }`
      : packLoop;
    const add = (input: string, wt: string, target = member) =>
      `fmtLimit(len(${target})+1); var item ${project(e)[0]}; ${get(e, 'item', input, wt)}; ${target}=append(${target},item)`;
    const width = wire(e) === 1 ? 8 : wire(e) === 5 ? 4 : 1;
    // Bound speculative capacity for long varints and malformed packed fields.
    const hint = width === 1 ? "pbVarintCapacity(p.remaining())" : `min(len(p.remaining())/${width},256)`;
    const reserve = `items:=${member}; hint:=${hint}; if len(items)==0 && hint>cap(items) { items=make(${project(t)[0]},0,hint) }`;
    const read =
      wire(e) === 2
        ? add('r.input', 'r.typ')
        : `if r.typ==2 { p:=formatInput{b:r.input.block()}; ${reserve}; for len(p.remaining())>0 { ${add('p', String(wire(e)), 'items')} }; ${member}=items } else { ${add('r.input', 'r.typ')} }`;
    return [`fmtLimit(len(${member})); ${write}`, read];
  }
  if (t.kind === 'map') {
    if (['map', 'list', 'set'].includes(t.value.kind))
      return ['fmtFail("unsupported protobuf collection")', 'fmtFail("unsupported protobuf collection")'];
    const write = `fmtLimit(len(${member})); for k,val:=range ${member} { ${appendTag(number, 2)}; slot:=len(w.b); w.b=append(w.b,0); ${put(t.key, 'k', 1)}; ${put(t.value, 'val', 2)}; w.b=pbEndBlock(w.b,slot) }`;
    const missing =
      t.value.kind === 'record'
        ? `if val==nil {val=new(${project(t.value)[0].slice(1)}); child:=compatReader{proto:true,depth:r.depth+1}; val.dpDecodeFields(&child,false)};`
        : '';
    return [
      write,
      `if r.typ!=2 {fmtFail("protobuf map wire type mismatch")}; p:=formatInput{b:r.input.block()}; var k ${project(t.key)[0]}; var val ${project(t.value)[0]}; for len(p.remaining())>0 { n,wt:=pbKey(&p); switch n {case 1: ${get(t.key, 'k', 'p', 'wt')}; case 2: ${get(t.value, 'val', 'p', 'wt')}; default: pbSkip(&p,n,wt,r.depth+1)} }; ${missing} if ${member}==nil { ${member}=make(${project(t)[0]}) }; ${member}[k]=val; fmtLimit(len(${member}))`,
    ];
  }
  const optional = f.cardinality === 'optional' && t.kind !== 'record';
  const value = (optional ? '*' : '') + member;
  let write = put(t, value, number);
  if (optional || t.kind === 'record') {
    write =
      `if ${member}!=nil { ${write} }` +
      (f.cardinality === 'required' ? ' else {fmtFail("missing required field ' + f.schemaName + '")}' : '');
  } else if (f.cardinality === 'implicit' && f.default.kind !== 'value') {
    const zero = ({ C: 'false', N: '""', O: 'nil' } as Record<string, string>)[project(t)[1]] ?? '0';
    write = `if ${member}!=${zero} { ${write} }`;
  }
  const read = optional
    ? `if ${member}==nil { ${member}=new(${project(t)[0]}) }; ${get(t, value, 'r.input', 'r.typ')}`
    : get(t, value, 'r.input', 'r.typ');
  return [write, read];
}
