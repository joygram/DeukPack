import type { CanonicalField, CanonicalObjectSchema, CanonicalType } from '../../contracts/CanonicalObjectSchema';
import { toPascalCase } from '../../lang/NamingConvention';
import { scopedTypeName } from '../../lang/TypeNameScope';

type Projection = (t: CanonicalType) => [string, string];

const widths = [0,0,1,1,1,2,2,4,4,8,8,4,8];
const scalarNames = ['', '', 'Bool','U8','I8','I16','U16','I32','U32','I64','U64','F32','F64','String','Bytes'];
const tagNumber = (tag: string) => tag.charCodeAt(0) - 65;

function headerBytes(id: number, wire: number): number[] {
  const bytes = [wire];
  while (id >= 128) { bytes.push((id % 128) + 128); id = Math.floor(id / 128); }
  return [...bytes, id];
}

// A typed helper per distinct schema node. Container helpers call the typed element helpers.
export function goWireCode(schema: CanonicalObjectSchema, project: Projection): string {
  const functions: string[] = [];
  const helpers = new Map<string,string>();
  function helper(t: CanonicalType): string {
    const [type, tag] = project(t);
    const wire = tagNumber(tag);
    if (t.kind === 'logical' || t.kind === 'scalar') return scalarNames[wire]!;
    if (t.kind === 'record') return 'Record' + scopedTypeName(t.typeName);
    const key = tag + ':' + type;
    const existing = helpers.get(key);
    if (existing) return existing;
    const name = 'Node' + helpers.size;
    helpers.set(key, name);
    let write: string;
    let read: string;
    if (t.kind === 'enum') {
      write = 'if !v.dpValidEnum() { w.bad = true; return }; w.I32(int32(v))';
      read = 'v := ' + type + '(r.I32()); if !v.dpValidEnum() { r.bad = true }; return v';
    } else if (t.kind === 'map') {
      const k = helper(t.key), v = helper(t.value);
      const tags = [project(t.key), project(t.value)].map(p => tagNumber(p[1])).join(', ');
      write = 'w.b = append(w.b, '+tags+'); w.count(len(v)); for k, item := range v { if w.bad { break }; w.'+k+'(k); w.'+v+'(item) }';
      read = 'if !r.match('+tags+') { r.bad = true; return nil }; n := r.count(); out := make('+type+'); for i:=0;i<n && !r.bad;i++ { k:=r.'+k+'(); out[k]=r.'+v+'() }; return out';
    } else {
      const elem = helper(t.element), elemWire = tagNumber(project(t.element)[1]);
      write = 'w.b = append(w.b,'+elemWire+'); w.count(len(v)); for _,item:=range v { if w.bad { break }; w.'+elem+'(item) }';
      read = 'if !r.match('+elemWire+') { r.bad=true; return nil }; n:=r.count(); out:=make('+type+',0,min(n,256)); for i:=0;i<n && !r.bad;i++ { out=append(out,r.'+elem+'()) }; return out';
      if (t.element.kind === 'record') {
        const record = scopedTypeName(t.element.typeName);
        // Grow large/untrusted inputs incrementally. Small batches can share one backing array.
        read = 'if !r.match(15){r.bad=true;return nil}; n:=r.count(); out:=make('+type+',0,min(n,256)); ' +
          'if n<=256 { items:=make([]'+record+',n); for i:=range items { items[i].dpDefaults(); r.into'+record+
          '(&items[i]); if r.bad{return nil}; out=append(out,&items[i]) }; return out }; ' +
          'for i:=0;i<n && !r.bad;i++ {out=append(out,r.Record'+record+'())};return out';
      } else if (t.element.kind === 'scalar' && elemWire >= 3 && elemWire <= 12) {
        const width = widths[elemWire]!;
        let bits = width === 1 ? 'data[i]' : 'binary.LittleEndian.Uint'+(width*8)+'(data[i*'+width+':])';
        if (elemWire===11 || elemWire===12) bits='math.Float'+(width*8)+'frombits('+bits+')';
        read = 'if !r.match('+elemWire+'){r.bad=true;return nil}; n:=r.count(); if n>len(r.b)/'+width+
          '{r.bad=true;return nil};data:=r.b[:n*'+width+'];r.b=r.b[n*'+width+':];out:=make('+type+
          ',n);for i:=range out {out[i]='+project(t.element)[0]+'('+bits+')};return out';
      }
    }
    functions.push('func(w *dpWriter) '+name+'(v '+type+') { if !w.enter(){return}; defer w.leave(); '+write+' }',
      'func(r *dpReader) '+name+'() '+type+' { var zero '+type+'; if !r.enter(){return zero}; defer r.leave(); '+read+' }');
    return name;
  }
  function fieldCode(f: CanonicalField) {
    const [type, tag] = project(f.type), wire = tagNumber(tag);
    const header = headerBytes(f.id, wire).join(', ');
    const name = toPascalCase(f.schemaName), field = 'v.' + name;
    const op = helper(f.type);
    const opt = f.cardinality === 'optional' && wire < 15;
    let condition: string | undefined;
    if (wire >= 16) condition = 'len('+field+') != 0';
    else if (opt || (wire===15 && f.cardinality !== 'required')) condition = field+' != nil';
    else if (wire < 15 && f.cardinality === 'implicit') {
      condition = wire===14 ? '!bytes.Equal('+field+', defaults.'+name+')' : field+' != defaults.'+name;
    } else if (wire===13 || wire===14) condition = 'len('+field+') != 0';
    const write = 'w.b = append(w.b, '+header+'); w.'+op+'('+(opt?'*':'')+field+')';
    const read = opt ? 'value:=r.'+op+'(); '+field+'=&value' : field+'=r.'+op+'()';
    let absent = '';
    if (f.cardinality==='required' && (wire<13 || wire===15)) absent = ' else { r.bad=true; return }';
    else if (wire>=16 || (f.cardinality==='required' && wire===14)) absent=' else { '+field+'=nil }';
    else if (f.cardinality==='required' && wire===13) absent=' else { '+field+'="" }';
    const match = f.id<128 ? 'r.field('+header+')' : 'r.match('+header+')';
    return {write:condition?'if '+condition+' { '+write+' }':write, read:'if '+match+' { '+read+' }'+absent,
      defaults:condition?.includes('defaults.') ?? false, size:headerBytes(f.id,wire).length+(widths[wire]??8)};
  }
  const packCases: string[] = [], unpackCases: string[] = [];
  function capacity(t: CanonicalType, value: string): string {
    const w = tagNumber(project(t)[1]);
    if (w < 13) return String(widths[w]);
    if (w < 15) return '5+len('+value+')';
    if (t.kind === 'record') return value+'.dpSizeHint(depth+1)';
    if (t.kind === 'list' || t.kind === 'set') {
      if (t.element.kind === 'record') return '6+dpBatchHint('+value+',depth)';
      return '6+len('+value+')*'+String(widths[tagNumber(project(t.element)[1])] ?? 8);
    }
    return '7+len('+value+')*16';
  }
  for (const record of schema.records) {
    const name = scopedTypeName(record.qualifiedName);
    const fields = record.fields.map(fieldCode);
    functions.push('func(w *dpWriter) Record'+name+'(v *'+name+') {',
      'if v==nil || !w.enter(){ w.bad=true; return }; defer w.leave()',
      ...(fields.some(f=>f.defaults)?['defaults:=New'+name+'()']:[]),
      ...fields.map(f=>f.write), 'w.b=append(w.b,0)', '}',
      'func(r *dpReader) Record'+name+'() *'+name+' { v:=New'+name+'(); r.into'+name+'(v); return v }',
      'func(r *dpReader) into'+name+'(v *'+name+') { if !r.enter(){return}; defer r.leave()',
      ...fields.map(f=>f.read),'if !r.match(0){r.bad=true}', '}');
    const fixed = record.fields.every(f => tagNumber(project(f.type)[1]) < 13);
    const cap = fixed ? String(5 + fields.reduce((s,f)=>s+f.size,0)) : 'dpCapacity(v.dpSizeHint(0))';
    functions.push('func(v *'+name+') dpSizeHint(depth int) int {if v==nil || depth>=3{return 0}; n:=1');
    for (const f of record.fields) {
      const member = 'v.' + toPascalCase(f.schemaName);
      const w = tagNumber(project(f.type)[1]);
      const opt = f.cardinality === 'optional' && w < 15;
      const expr = capacity(f.type,opt ? '(*'+member+')' : member);
      const add = 'n += '+headerBytes(f.id,w).length+'+'+expr;
      functions.push(opt ? 'if '+member+'!=nil { '+add+' }' : add);
    }
    functions.push('return n','}');
    for (const pointer of [false,true]) {
      packCases.push('case '+(pointer?'*':'')+name+': w.b=make([]byte,0,'+cap+'); w.b=append(w.b,header...); w.Record'+name+'('+(pointer?'':'&')+'v)');
    }
    unpackCases.push('case *'+name+': if v==nil{return false}; var next '+name+'; next.dpDefaults(); r.into'+name+'(&next); if r.bad || len(r.b)!=0{return false}; *v=next');
  }
  return functions.concat('func dpTypedPack(value any)([]byte,bool){ var w dpWriter; switch v:=value.(type){',
    ...packCases,'default: _=v; return nil,false }; return w.b,!w.bad }',
    'func dpTypedRead(data []byte,target any)bool{ r:=dpReader{b:data}; _=r; switch v:=target.(type){',
    ...unpackCases,'default: _=v; return false }; return true }','').join('\n');
}
