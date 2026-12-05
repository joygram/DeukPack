import { thriftCompactType } from '../CompatibilityHeader';
import type { CanonicalObjectSchema, CanonicalType } from '../../contracts/CanonicalObjectSchema';
import { goThriftField, goThriftType } from './GoThriftFieldProjector';
import { goProtobufField, goProtobufWire } from './GoProtobufFieldProjector';
import { toPascalCase } from '../../lang/NamingConvention';
import { scopedTypeName } from '../../lang/TypeNameScope';

// The three binary compatibility formats share one projection of the model.
// Writers supply field framing; readers supply the field ID from the input.
export function goBinaryFields(schema: CanonicalObjectSchema, project: (type: CanonicalType) => [string, string]): string {
  return schema.records.map(record => {
    const name = scopedTypeName(record.qualifiedName);
    const descriptors: string[] = [];
    const writes: string[] = [];
    const thriftMethods: string[] = [];
    const orderedReads: string[] = [];
    const reads: string[] = [];
    const protobufWrites: string[] = [];
    const protobufReads: string[] = [];
    const orderedProtobufReads: string[] = [];
    const protobufMethods: string[] = [];
    const clearDefaults: string[] = [];
    const required: string[] = [];
    const children: string[] = [];
    let keepDefaults = false;
    record.fields.forEach((field, index) => {
      const spec = `dpFields${name}[${index}]`;
      const member = `v.${toPascalCase(field.schemaName)}`;
      const [, tag] = project(field.type);
      const kind = tag.charCodeAt(0) - 65;
      descriptors.push(`{index:${index}, id:${field.id}, tag:${JSON.stringify(tag)}, card:${JSON.stringify(field.cardinality)}, ` +
        `jsonName:${JSON.stringify(field.schemaName)}, ` +
        `hasDefault:${field.default.kind === 'value'}, pbUnpacked:${Boolean(field.unpacked)}},`);
      const id = field.id < 0 ? `^uint64(${-field.id - 1})` : String(field.id);
      const [pbWrite, pbRead] = goProtobufField(field, project);
      const [thriftWrite, thriftRead] = goThriftField(field, project);
      protobufWrites.push(`{ ${pbWrite} }`);
      writes.push(thriftWrite);
      if (field.id > 0 && field.id < 16 && (field.type.kind === 'scalar' || field.type.kind === 'enum')) {
        const wire = goProtobufWire(tag);
        const method = `dpReadProtobufField${index}`;
        protobufMethods.push(`func (v *${name}) ${method}(r *compatReader) { ${pbRead} }`);
        orderedProtobufReads.push(`if len(r.input.remaining())>0 && r.input.b[r.input.pos]==${field.id * 8 + wire} { r.input.pos++; r.typ=${wire}; v.${method}(r) }`);
        protobufReads.push(`case ${id}: v.${method}(r)`);
      } else {
        protobufReads.push(`case ${id}: ${pbRead}`);
      }
      const retain = field.default.kind === 'value' && field.cardinality !== 'required' &&
        (field.cardinality === 'optional' || kind < 16);
      keepDefaults ||= retain;
      if (!retain && (field.default.kind === 'value' || field.type.kind === 'enum')) {
        clearDefaults.push(`${member} = zero.${toPascalCase(field.schemaName)}`);
      }
      const needed = field.cardinality === 'required';
      if (needed) required.push(`if orderedUntil <= ${index} && !seen[${index}] { fmtFail("missing required field " + ${spec}.jsonName) }`);
      if (needed && field.type.kind === 'record') {
        children.push(`if ${member} == nil { ${member} = new(${scopedTypeName(field.type.typeName)}); child := compatReader{proto:true,depth:r.depth+1}; ${member}.dpDecodeFields(&child,false) }`);
      }
      const method = `dpReadThriftField${index}`;
      thriftMethods.push(`func (v *${name}) ${method}(r *compatReader) { ${thriftRead} }`);
      const decode = `v.${method}(r)${needed ? `; seen[${index}] = true` : ''}`;
      orderedReads.push(`if r.matchThriftField(${field.id},${goThriftType(tag)},${thriftCompactType(goThriftType(tag))},&last) { v.${method}(r) }${needed ? ` else { orderedUntil=${index}; goto thriftFallback }` : ''}`);
      reads.push(`case ${id}: if r.typ!=${goThriftType(tag)} {fmtFail("thrift wire type mismatch")}; ${decode}`);
    });
    return [
      `var dpFields${name} = []compatFieldSpec{`, ...descriptors, '}',
      `func (*${name}) dpWireFields() []compatFieldSpec { return dpFields${name} }`,
      `func (v *${name}) dpWriteBinary(w *compatWriter) {`, 'if w.proto {', ...protobufWrites, 'return }', ...writes, '}',
      `func (v *${name}) dpDecodeFields(r *compatReader, merge bool) {`,
      'fmtDepth(r.depth)',
      `if !merge { var zero ${name}; *v = zero; if !r.proto { v.dpDefaults() }`,
      ...(keepDefaults ? ['if r.proto { v.dpDefaults()', ...clearDefaults, '}'] : []), '}',
      'if r.proto {', ...orderedProtobufReads, 'for len(r.input.remaining())>0 { id,typ:=pbKey(&r.input); r.typ=typ; switch id {',
      ...protobufReads, 'default: pbSkip(&r.input,id,typ,r.depth) } }', ...children, 'return }',
      ...(required.length ? [`orderedUntil := ${record.fields.length}`] : []),
      'last := 0', ...orderedReads,
      'if len(r.input.remaining())>0 && r.input.b[r.input.pos]==0 { r.input.pos++; return }',
      ...(required.length ? ['thriftFallback:', `var seen [${record.fields.length}]bool`] : []),
      'for { id, more := r.nextField(&last); if !more { break }; switch id {',
      ...reads, 'default: r.skipField(id)', '} }',
      ...(required.length ? ['if !r.proto {', ...required, '}'] : []),
      '}',
      ...thriftMethods, ...protobufMethods,
      `func (v *${name}) dpDecodeWhole(r compatReader) { var next ${name}; next.dpDecodeFields(&r,false)`,
      'if len(r.input.remaining())!=0 { fmtFail("trailing bytes") }; *v=next', '}',
    ].join('\n');
  }).join('\n');
}
