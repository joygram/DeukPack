type compatFieldSpec struct {
	index, id int
	tag, card string

	jsonName               string
	hasDefault, pbUnpacked bool
}

type compatRecordSpec struct {
	fields             []compatFieldSpec
	byID               map[uint64]int
	defaults           reflect.Value
	proto, thrift, csv bool
}

// The generated field plan is shared by the record writer and reader.
type compatFields struct {
	value     reflect.Value
	remaining []compatFieldSpec
}

func (s *compatRecordSpec) walk(value reflect.Value) compatFields {
	return compatFields{value, s.fields}
}
func (it *compatFields) next() (compatFieldSpec, reflect.Value, bool) {
	if len(it.remaining) == 0 {
		return compatFieldSpec{}, reflect.Value{}, false
	}
	f := it.remaining[0]
	it.remaining = it.remaining[1:]
	return f, it.value.Field(f.index), true
}
func (s *compatRecordSpec) fieldForID(value reflect.Value, id uint64) (compatFieldSpec, reflect.Value, bool) {
	i, found := s.byID[id]
	if !found {
		return compatFieldSpec{}, reflect.Value{}, false
	}
	f := s.fields[i]
	return f, value.Field(f.index), true
}

var compatSchemas sync.Map // reflect.Type -> *compatRecordSpec, immutable after publication

func compatSchemaFor(typ reflect.Type) (*compatRecordSpec, error) {
	if cached, ok := compatSchemas.Load(typ); ok {
		return cached.(*compatRecordSpec), nil
	}
	defaults := reflect.New(typ)
	model, ok := defaults.Interface().(interface{ dpDefaults() })
	if !ok {
		return nil, fmt.Errorf("expected a generated record, got %s", typ)
	}
	model.dpDefaults()
	spec := &compatRecordSpec{byID: make(map[uint64]int), defaults: defaults.Elem()}
	if generated, ok := model.(interface{ dpWireFields() []compatFieldSpec }); ok {
		spec.fields = generated.dpWireFields()
	} else {
		// Models generated before field descriptors were introduced carry the same information in tags.
		for i := 0; i < typ.NumField(); i++ {
			field := typ.Field(i)
			id, tag, card, err := fieldInfo(field)
			if err != nil {
				return nil, err
			}
			spec.fields = append(spec.fields, compatFieldSpec{
				index: i, id: id, tag: tag, card: card,

				jsonName:   strings.SplitN(field.Tag.Get("json"), ",", 2)[0],
				hasDefault: field.Tag.Get("dpDefault") != "",
				pbUnpacked: field.Tag.Get("pbUnpacked") != "",
			})
		}
	}
	for _, field := range spec.fields {
		spec.byID[uint64(field.id)] = field.index
	}
	if formats, ok := defaults.Interface().(interface{ dpFormats() (bool, bool, bool) }); ok {
		spec.proto, spec.thrift, spec.csv = formats.dpFormats()
	}
	cached, _ := compatSchemas.LoadOrStore(typ, spec)
	return cached.(*compatRecordSpec), nil
}

type compatRecord interface {
	dpWriteBinary(*compatWriter)
	dpDecodeFields(*compatReader, bool)
	dpDecodeWhole(compatReader)
	dpFormats() (bool, bool, bool)
	dpSizeHint(int) int
}

func binaryRecordAt(v reflect.Value) compatRecord {
	if !v.CanAddr() {
		return nil
	}
	record, _ := v.Addr().Interface().(compatRecord)
	return record
}

type compatWriter struct {
	thriftOut
	proto       bool
	last, depth int
}

func (w *compatWriter) recordFields(v reflect.Value) {
	if record := binaryRecordAt(v); record != nil {
		record.dpWriteBinary(w)
		return
	}
	fields := fmtSchema(v).walk(v)
	for f, value, ok := fields.next(); ok; f, value, ok = fields.next() {
		w.field(f, value)
	}
}

func (w *compatWriter) integer(f compatFieldSpec, bits uint64) {
	if w.proto {
		if f.card == "implicit" && !f.hasDefault && bits == 0 {
			return
		}
		fmtDepth(w.depth + 1)
		w.b = binary.AppendUvarint(pbTag(w.b, f.id, 0), bits)
		return
	}
	fmtDepth(w.depth + 1)
	t := thType[wire(f.tag)]
	w.fieldHeader(f.id, t, false, &w.last)
	w.integerBits(t, bits)
}

func (w *compatWriter) field(f compatFieldSpec, value reflect.Value) {
	if w.proto {
		w.b = pbWriteField(w.b, f, value, w.depth)
		return
	}
	if !fmtPresent(value, f) {
		return
	}
	x := fmtDeref(value)
	t := thType[wire(f.tag)]
	if w.fieldHeader(f.id, t, t == 2 && x.Bool(), &w.last) {
		w.value(x, f.tag, w.depth+1)
	}
}

type compatReader struct {
	thriftIn
	proto     bool
	depth     int
	typ, flag byte
}

func (r *compatReader) integer(f compatFieldSpec) uint64 {
	fmtDepth(r.depth + 1)
	if r.proto {
		if r.typ != 0 {
			fmtFail("protobuf wire type mismatch")
		}
		return r.input.uvar()
	}
	if r.typ != thType[wire(f.tag)] {
		fmtFail("thrift wire type mismatch")
	}
	return uint64(r.integerBits(r.typ))
}

func (r *compatReader) field(f compatFieldSpec, target reflect.Value) {
	if r.proto {
		pbReadField(&r.input, f, target, r.typ, r.depth)
	} else {
		r.value(target, f.tag, r.typ, r.flag, r.depth+1)
	}
}

func (r *compatReader) readField(v reflect.Value, schema *compatRecordSpec, id uint64) bool {
	f, target, ok := schema.fieldForID(v, id)
	if ok {
		r.field(f, target)
	}
	return ok
}

// The generated field supplies the destination slice type. Decode into its
// backing array; protobuf may deliver the same field in several packed runs.
func compatReadSequence[T any](r *compatReader, f compatFieldSpec, target *[]T) {
	et := f.tag[1:]
	if r.proto {
		input := &r.input
		typ := r.typ
		packed := typ == 2 && pbWire(wire(et)) != 2
		if packed {
			input = &formatInput{b: r.input.block()}
			typ = pbWire(wire(et))
		}
		for !packed || len(input.remaining()) > 0 {
			fmtLimit(len(*target) + 1)
			var zero T
			*target = append(*target, zero)
			item := &(*target)[len(*target)-1]
			pbReadScalar(input, typ, reflect.ValueOf(item).Elem(), et, r.depth+1)
			if !packed {
				break
			}
		}
		return
	}
	fmtDepth(r.depth + 1)
	if thType[wire(f.tag)] != r.typ {
		fmtFail("thrift wire type mismatch")
	}
	elem, n := r.sequenceHeader()
	if elem != thType[wire(et)] {
		fmtFail("wrong element type")
	}
	values := make([]T, 0, min(n, 256))
	for i := 0; i < n; i++ {
		var zero T
		values = append(values, zero)
		r.value(reflect.ValueOf(&values[i]).Elem(), et, elem, 0, r.depth+2)
	}
	*target = values
}

func compatWriteSequence[T any](w *compatWriter, f compatFieldSpec, values []T) {
	n := len(values)
	if n == 0 && (w.proto || f.card == "optional") {
		return
	}
	fmtLimit(n)
	elemTag := f.tag[1:]
	if w.proto {
		elemWire := pbWire(wire(elemTag))
		if elemWire != 2 && !f.pbUnpacked {
			w.b = pbTag(w.b, f.id, 2)
			slot := len(w.b)
			w.b = append(w.b, 0)
			for i := range values {
				w.b = pbScalar(w.b, reflect.ValueOf(&values[i]).Elem(), elemTag, w.depth+1)
			}
			w.b = pbEndBlock(w.b, slot)
		} else {
			for i := range values {
				w.b = pbScalar(pbTag(w.b, f.id, elemWire), reflect.ValueOf(&values[i]).Elem(), elemTag, w.depth+1)
			}
		}
		return
	}
	fmtDepth(w.depth + 1)
	w.fieldHeader(f.id, thType[wire(f.tag)], false, &w.last)
	w.sequenceHeader(thType[wire(elemTag)], n)
	for i := range values {
		w.value(reflect.ValueOf(&values[i]).Elem(), elemTag, w.depth+2)
	}
}

// Consume a schema-expected header only on a complete match. All other
// encodings, including explicit compact field IDs, use the regular decoder.
func (r *compatReader) matchThriftField(id int, typ, compactType byte, last *int) bool {
	b := r.input.remaining()
	if r.compact {
		delta := id - *last
		if len(b) == 0 || delta < 1 || delta > 15 || int(b[0]>>4) != delta {
			return false
		}
		code := b[0] & 15
		if code != compactType && !(typ == 2 && code == 2) { return false }
		r.flag = code
		r.input.pos++
	} else {
		if len(b) < 3 || b[0] != typ || int(int16(binary.BigEndian.Uint16(b[1:3]))) != id { return false }
		r.flag = 0
		r.input.pos += 3
	}
	*last = id
	r.typ = typ
	return true
}
func (r *compatReader) nextField(last *int) (uint64, bool) {
	if r.proto {
		if len(r.input.remaining()) == 0 {
			return 0, false
		}
		id, typ := pbKey(&r.input)
		r.typ = typ
		return id, true
	}
	id, typ, flag, more := r.fieldHeader(last)
	r.typ, r.flag = typ, flag
	return uint64(id), more
}
func (r *compatReader) skipField(id uint64) {
	if r.proto {
		pbSkip(&r.input, id, r.typ, r.depth)
	} else {
		r.value(reflect.Value{}, "", r.typ, r.flag, r.depth+1)
	}
}
func compatCheckFormat(v compatRecord, format string) {
	proto, thrift, _ := v.dpFormats()
	if format == "xpb" && !proto {
		fmtFail("record cannot be expressed in protobuf")
	}
	if format != "xpb" && !thrift {
		fmtFail("field ID exceeds thrift range")
	}
}
