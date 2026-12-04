import { thriftCompactType } from '../CompatibilityHeader';
import type { CanonicalObjectSchema, CanonicalType } from '../../contracts/CanonicalObjectSchema';
import { toPascalCase } from '../../lang/NamingConvention';

type Field = CanonicalObjectSchema['records'][number]['fields'][number];
type Project = (t: CanonicalType) => [string, string];

// Indexed by the same wire tag used by the reflective fallback. Typed fields use a literal.
const thriftTypes = [0, 0, 2, 3, 3, 6, 6, 8, 8, 10, 10, 4, 4, 11, 11, 12, 15, 14, 13];
export const goThriftTypeTable = `var thType = [...]byte{${thriftTypes.join(', ')}}`;
export function goThriftType(tag: string): number {
  const code = thriftTypes[tag.charCodeAt(0) - 65];
  if (!code) throw new Error(`unknown Go field tag: ${tag}`);
  return code;
}

export function goThriftField(field: Field, project: Project): [string, string] {
  const member = 'v.' + toPascalCase(field.schemaName);
  const type = field.type;
  const code = (t: CanonicalType) => goThriftType(project(t)[1]);
  function body(t: CanonicalType, value: string, wr: boolean, level: number): string {
    const [gt, tag] = project(t);
    const stream = wr ? 'w' : 'r';
    const depth = `${stream}.depth+${level}`;
    const i = String(level);
    let op: string;
    if (t.kind === 'list' || t.kind === 'set') {
      const elem = code(t.element);
      op = wr
        ? `fmtLimit(len(${value})); w.sequenceHeader(${elem},len(${value})); for _, e${i}:=range ${value} { ${body(t.element, 'e' + i, true, level + 1)} }`
        : `elem${i},n${i}:=r.sequenceHeader(); if elem${i}!=${elem} {fmtFail("wrong element type")}; ${value}=make(${gt},0,min(n${i},256)); for j:=0;j<n${i};j++ {var e${i} ${project(t.element)[0]}; ${body(t.element, 'e' + i, false, level + 1)}; ${value}=append(${value},e${i})}`;
      const [elementType, elementTag] = project(t.element);
      if (!wr && t.element.kind === 'record') {
        const child = elementType.slice(1);
        // Read bounded groups so a large declared count cannot cause a full
        // record-array allocation before the payload has been consumed.
        op = `elem,n:=r.sequenceHeader()
          if elem!=${elem} { fmtFail("wrong element type") }
          ${value}=make(${gt},min(n,256))
          r.depth+=${level+1}
          if n<=256 {
            items:=make([]${child},n)
            for j:=range items {
              items[j].dpDecodeFields(r,false)
              ${value}[j]=&items[j]
            }
          } else {
            ${value}=${value}[:0]
            for n>0 {
              items:=make([]${child},min(n,256))
              for j:=range items {
                items[j].dpDecodeFields(r,false)
                ${value}=append(${value},&items[j])
              }
              n-=len(items)
            }
          }
          r.depth-=${level+1}`;
      }
      const width = ({ D:1,E:1,F:2,G:2,H:4,I:4,J:8,K:8,L:8,M:8 } as Record<string,number>)[elementTag];
      if (!wr && width) {
        const word = width === 1 ? 'raw[j]' : `binary.BigEndian.Uint${width*8}(raw[j*${width}:])`;
        const decoded = ['L','M'].includes(elementTag) ? `math.Float64frombits(${word})` : word;
        const validate = t.element.kind === 'enum' ? `if !${value}[j].dpValidEnum(){fmtFail("unknown enum value")}` : '';
        const fixedRead = `elem,n:=r.sequenceHeader(); if elem!=${elem} {fmtFail("wrong element type")}; raw:=r.input.take(n*${width}); ${value}=make(${gt},n); if n>0 {fmtDepth(r.depth+${level+1})}; for j:=range ${value} { ${value}[j]=${elementType}(${decoded}); ${validate} }`;
        const isDouble = elementTag === 'L' || elementTag === 'M';
        const compactWord = isDouble ? 'math.Float64frombits(binary.LittleEndian.Uint64(raw[j*8:]))'
          : width === 1 ? 'raw[j]' : 'unzz(r.input.uvar())';
        const compactPayload = isDouble || width === 1 ? `raw:=r.input.take(n*${width});` : '';
        const compactRead = `elem,n:=r.sequenceHeader()
          if elem!=${elem} {fmtFail("wrong element type")}
          ${compactPayload}
          ${value}=make(${gt},n)
          if n>0 {fmtDepth(r.depth+${level+1})}
          for j:=range ${value} { ${value}[j]=${elementType}(${compactWord}); ${validate} }`;
        op = `if !r.compact { ${fixedRead} } else { ${compactRead} }`;
      }
    } else if (t.kind === 'map') {
      const k = code(t.key),
        v = code(t.value);
      op = wr
        ? `fmtLimit(len(${value})); w.mapHeader(${k},${v},len(${value})); for k${i},e${i}:=range ${value} { ${body(t.key, 'k' + i, true, level + 1)}; ${body(t.value, 'e' + i, true, level + 1)} }`
        : `kt${i},vt${i},n${i}:=r.mapHeader(); if (!r.compact || n${i}>0) && (kt${i}!=${k} || vt${i}!=${v}) {fmtFail("wrong map types")}; ${value}=make(${gt},min(n${i},256)); for j:=0;j<n${i};j++ { var k${i} ${project(t.key)[0]}; var e${i} ${project(t.value)[0]}; ${body(t.key, 'k' + i, false, level + 1)}; ${body(t.value, 'e' + i, false, level + 1)}; ${value}[k${i}]=e${i} }`;
    } else if (t.kind === 'record') {
      op = wr
        ? `if ${value}==nil {fmtFail("missing value")}; savedLast:=w.last; w.last=0; w.depth+=${level}; ${value}.dpWriteBinary(w); w.depth-=${level}; w.last=savedLast; w.b=append(w.b,0)`
        : `${value}=new(${gt.slice(1)}); r.depth+=${level}; ${value}.dpDecodeFields(r,false); r.depth-=${level}`;
    } else if (tag === 'C') {
      op = wr ? `w.boolValue(${value})` : `${value}=r.boolValue(${level === 1 ? 'r.flag' : '0'})`;
    } else if (tag === 'L' || tag === 'M') {
      op = wr ? `w.doubleValue(float64(${value}))` : `${value}=${gt}(r.doubleValue())`;
    } else if (tag === 'N' || tag === 'O') {
      const check = tag === 'N' ? `if !utf8.ValidString(${value}) {fmtFail("invalid UTF-8")};` : '';
      op = wr
        ? `${check} fmtBytes(len(${value})); w.length(len(${value})); w.b=append(w.b,(${value})...)`
        : `raw${i}:=r.input.take(r.length(10*1024*1024)); ${tag === 'N' ? `if !utf8.Valid(raw${i}) {fmtFail("invalid UTF-8")}; ${value}=string(raw${i})` : `${value}=append([]byte{},raw${i}...)`}`;
    } else {
      const check = t.kind === 'enum' ? `if !(${value}).dpValidEnum(){fmtFail("unknown enum value")}` : '';
      op = wr
        ? `${check}; w.integerBits(${code(t)},uint64(${value}))`
        : `${value}=${gt}(r.integerBits(${code(t)})); ${check}`;
    }
    return `fmtDepth(${depth}); { ${op} }`;
  }
  const collection = ['list', 'set', 'map'].includes(type.kind);
  const pointer = field.cardinality === 'optional' && !collection && type.kind !== 'record';
  const value = (pointer ? '*' : '') + member;
  const bool = project(type)[1] === 'C' ? value : 'false';
  let write = `if w.schemaFieldHeader(${field.id},${code(type)},${thriftCompactType(code(type))},${bool},&w.last) { ${body(type, value, true, 1)} }`;
  if (pointer || type.kind === 'record')
    write =
      `if ${member}!=nil { ${write} }` +
      (field.cardinality === 'required'
        ? ` else {fmtFail("missing required field ${field.schemaName}")}`
        : '');
  else if (collection && field.cardinality === 'optional') write = `if len(${member})!=0 { ${write} }`;
  const read = `${pointer ? `${member}=new(${project(type)[0]});` : ''} ${body(type, value, false, 1)}`;
  return [write, read];
}
