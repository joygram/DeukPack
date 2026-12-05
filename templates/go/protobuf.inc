func pbWire(w byte) byte {
	switch w {
	case 11:
		return 5
	case 12:
		return 1
	case 13, 14, 15, 16, 17, 18:
		return 2
	default:
		return 0
	}
}
func pbTag(b []byte, id int, t byte) []byte {
	return binary.AppendUvarint(b, (uint64(id)<<3)|uint64(t))
}
func pbBlock(b, p []byte) []byte { b = binary.AppendUvarint(b, uint64(len(p))); return append(b, p...) }

// Start with a one-byte length slot. Only move the body when its length
// needs a wider varint; nested writers append to the same backing slice.
func pbEndBlock(b []byte, slot int) []byte {
	length := len(b) - slot - 1
	if length < 128 {
		b[slot] = byte(length)
		return b
	}
	var prefix [binary.MaxVarintLen64]byte
	width := binary.PutUvarint(prefix[:], uint64(length))
	end := len(b)
	b = append(b, prefix[1:width]...)
	copy(b[slot+width:], b[slot+1:end])
	copy(b[slot:slot+width], prefix[:width])
	return b
}
func pbScalar(b []byte, v reflect.Value, tag string, d int) []byte {
	fmtDepth(d)
	v = fmtDeref(v)
	fmtEnum(v)
	switch wire(tag) {
	case 2:
		if v.Bool() {
			return append(b, 1)
		}
		return append(b, 0)
	case 3, 6, 8, 10:
		return binary.AppendUvarint(b, v.Uint())
	case 4, 5, 7, 9:
		return binary.AppendUvarint(b, uint64(v.Int()))
	case 11:
		return binary.LittleEndian.AppendUint32(b, math.Float32bits(float32(v.Float())))
	case 12:
		return binary.LittleEndian.AppendUint64(b, math.Float64bits(v.Float()))
	case 13:
		fmtBytes(v.Len())
		if !utf8.ValidString(v.String()) {
			fmtFail("invalid UTF-8")
		}
		b = binary.AppendUvarint(b, uint64(v.Len()))
		return append(b, v.String()...)
	case 14:
		fmtBytes(v.Len())
		return pbBlock(b, v.Bytes())
	case 15:
		slot := len(b)
		return pbEndBlock(pbRecord(append(b, 0), v, d), slot)
	}
	fmtFail("unsupported protobuf value")
	return nil
}
func (w *compatWriter) pbChild(child compatRecord) {
	w.depth++
	fmtDepth(w.depth)
	slot := len(w.b)
	w.b = append(w.b, 0)
	child.dpWriteBinary(w)
	w.b = pbEndBlock(w.b, slot)
	w.depth--
}
func pbRecord(b []byte, v reflect.Value, d int) []byte {
	fmtDepth(d)
	w := compatWriter{thriftOut: thriftOut{b: b}, proto: true, depth: d}
	w.recordFields(v)
	return w.b
}
func pbWriteField(b []byte, f compatFieldSpec, value reflect.Value, d int) []byte {
	if !fmtPresent(value, f) {
		return b
	}
	x := fmtDeref(value)
	w := wire(f.tag)
	if f.card == "implicit" && w < 15 && !f.hasDefault && x.IsZero() {
		return b
	}
	switch w {
	case 16, 17:
		fmtLimit(x.Len())
		if x.Len() == 0 {
			return b
		}
		et := f.tag[1:]
		ew := pbWire(wire(et))
		if ew != 2 && !f.pbUnpacked {
			b = pbTag(b, f.id, 2)
			slot := len(b)
			b = append(b, 0)
			for i := 0; i < x.Len(); i++ {
				b = pbScalar(b, x.Index(i), et, d+1)
			}
			b = pbEndBlock(b, slot)
		} else {
			for i := 0; i < x.Len(); i++ {
				b = pbScalar(pbTag(b, f.id, ew), x.Index(i), et, d+1)
			}
		}
	case 18:
		fmtLimit(x.Len())
		it := x.MapRange()
		kt, vt := f.tag[1:2], f.tag[2:]
		for it.Next() {
			b = pbTag(b, f.id, 2)
			slot := len(b)
			b = append(b, 0)
			b = pbScalar(pbTag(b, 1, pbWire(wire(kt))), it.Key(), kt, d+1)
			b = pbScalar(pbTag(b, 2, pbWire(wire(vt))), it.Value(), vt, d+1)
			b = pbEndBlock(b, slot)
		}
	default:
		b = pbScalar(pbTag(b, f.id, pbWire(w)), x, f.tag, d+1)
	}
	return b
}
func pbKey(r *formatInput) (uint64, byte) {
	k := r.uvar()
	if k>>3 == 0 || k>>3 > 536870911 {
		fmtFail("invalid protobuf tag")
	}
	return k >> 3, byte(k & 7)
}
func pbSkip(r *formatInput, id uint64, t byte, depth int) {
	switch t {
	case 0:
		r.uvar()
	case 1:
		r.take(8)
	case 2:
		r.block()
	case 3:
		fmtDepth(depth + 1)
		for {
			childID, typ := pbKey(r)
			if typ == 4 {
				if childID != id {
					fmtFail("mismatched protobuf end group")
				}
				break
			}
			pbSkip(r, childID, typ, depth+1)
		}
	case 5:
		r.take(4)
	default:
		fmtFail("invalid protobuf wire type")
	}
}
func pbReadScalar(r *formatInput, t byte, v reflect.Value, tag string, d int) {
	fmtDepth(d)
	w := wire(tag)
	if t != pbWire(w) {
		fmtFail("protobuf wire type mismatch")
	}
	merge := v.Kind() == reflect.Pointer && !v.IsNil()
	v = fmtDest(v)
	switch w {
	case 2:
		v.SetBool(r.uvar() != 0)
	case 3, 6, 8, 10:
		v.SetUint(r.uvar())
	case 4, 5, 7, 9:
		v.SetInt(int64(r.uvar()))
		fmtEnum(v)
	case 11:
		v.SetFloat(float64(math.Float32frombits(binary.LittleEndian.Uint32(r.take(4)))))
	case 12:
		v.SetFloat(math.Float64frombits(binary.LittleEndian.Uint64(r.take(8))))
	case 13, 14:
		b := r.block()
		fmtBytes(len(b))
		if w == 13 {
			if !utf8.Valid(b) {
				fmtFail("invalid UTF-8")
			}
			v.SetString(string(b))
		} else {
			v.SetBytes(append([]byte{}, b...))
		}
	case 15:
		pbReadRecord(r.block(), v, d, merge)
	}
}

// Protobuf absence/default rules depend on the IDL, not on the incoming message.
type pbRecordPlan struct {
	initializeDefaults bool
	clearDefaults      []int
	requiredChildren   []int
}

var pbPlans sync.Map // *compatRecordSpec -> immutable protobuf-only read plan
func pbPlanFor(s *compatRecordSpec) *pbRecordPlan {
	if cached, ok := pbPlans.Load(s); ok {
		return cached.(*pbRecordPlan)
	}
	var plan pbRecordPlan
	for _, f := range s.fields {
		kind := wire(f.tag)
		if f.card == "required" && kind == 15 {
			plan.requiredChildren = append(plan.requiredChildren, f.index)
		}
		if s.defaults.Field(f.index).IsZero() {
			continue
		}
		if f.hasDefault && f.card != "required" && (f.card == "optional" || kind < 16) {
			plan.initializeDefaults = true
		} else {
			plan.clearDefaults = append(plan.clearDefaults, f.index)
		}
	}
	cached, _ := pbPlans.LoadOrStore(s, &plan)
	return cached.(*pbRecordPlan)
}

func pbReadRecord(data []byte, v reflect.Value, d int, merge bool) {
	fmtDepth(d)
	if typed := binaryRecordAt(v); typed != nil {
		reader := compatReader{proto: true, depth: d}
		reader.input.b = data
		typed.dpDecodeFields(&reader, merge)
		return
	}
	s := fmtSchema(v)
	plan := pbPlanFor(s)
	if !merge {
		v.SetZero()
		if plan.initializeDefaults {
			fmtRecord(v)
			for _, index := range plan.clearDefaults {
				v.Field(index).SetZero()
			}
		}
	}
	r := compatReader{proto: true, depth: d}
	r.input.b = data
	for len(r.input.remaining()) != 0 {
		id, typ := pbKey(&r.input)
		r.typ = typ
		if !r.readField(v, s, id) {
			pbSkip(&r.input, id, typ, d)
		}
	}
	// A required child omitted by a protobuf producer represents its zero message.
	for _, index := range plan.requiredChildren {
		child := v.Field(index)
		if child.IsNil() {
			pbReadRecord(nil, fmtDest(child), d+1, false)
		}
	}

}

func pbReadField(r *formatInput, f compatFieldSpec, x reflect.Value, t byte, d int) {
	switch wire(f.tag) {
	case 16, 17:
		et := f.tag[1:]
		ew := pbWire(wire(et))
		add := func(input *formatInput, wireType byte) {
			fmtLimit(x.Len() + 1)
			item := reflect.New(x.Type().Elem()).Elem()
			pbReadScalar(input, wireType, item, et, d+1)
			x.Set(reflect.Append(x, item))
		}
		if t == 2 && ew != 2 {
			p := formatInput{b: r.block()}
			for len(p.remaining()) > 0 {
				add(&p, ew)
			}
		} else {
			add(r, t)
		}
	case 18:
		if t != 2 {
			fmtFail("protobuf map wire type mismatch")
		}
		p := formatInput{b: r.block()}
		k := reflect.New(x.Type().Key()).Elem()
		val := reflect.New(x.Type().Elem()).Elem()
		for len(p.remaining()) > 0 {
			n, wt := pbKey(&p)
			switch n {
			case 1:
				pbReadScalar(&p, wt, k, f.tag[1:2], d+1)
			case 2:
				pbReadScalar(&p, wt, val, f.tag[2:], d+1)
			default:
				pbSkip(&p, n, wt, d+1)
			}
		}
		if val.Kind() == reflect.Pointer && val.IsNil() {
			pbReadRecord(nil, fmtDest(val), d+1, false)
		}
		if x.IsNil() {
			x.Set(reflect.MakeMap(x.Type()))
		}
		x.SetMapIndex(k, val)
		fmtLimit(x.Len())
	default:
		pbReadScalar(r, t, x, f.tag, d+1)
	}
}

// A varint ends at a byte with its high bit clear. Bound the sizing pass;
// the decoder still validates every varint and grows the slice as needed.
func pbVarintCapacity(data []byte) int {
	data = data[:min(len(data), 256)]
	n := 0
	for len(data) >= 8 {
		n += bits.OnesCount64(^binary.LittleEndian.Uint64(data) & 0x8080808080808080)
		data = data[8:]
	}
	for _, b := range data {
		n += int(1 - b>>7)
	}
	return n
}

// int32 protobuf fields may carry a sign-extended ten-byte varint. Once the
// first four bytes continue, only four bits from byte five enter the value.
func (r *formatInput) pbLow32() uint32 {
	data := r.remaining()
	if len(data) != 0 && data[0] < 128 {
		r.pos++
		return uint32(data[0])
	}
	if len(data) >= 10 && binary.LittleEndian.Uint32(data)&0x80808080 == 0x80808080 {
		ends := ^binary.LittleEndian.Uint64(data[2:]) & 0x8080808080808080
		if ends == 0 {
			fmtFail("invalid varint")
		}
		size := 3 + bits.TrailingZeros64(ends)/8
		if size == 10 && data[9] > 1 {
			fmtFail("invalid varint")
		}
		value := uint32(data[0]&127) | uint32(data[1]&127)<<7 | uint32(data[2]&127)<<14 |
			uint32(data[3]&127)<<21 | uint32(data[4])<<28
		r.pos += size
		return value
	}
	return uint32(r.uvar())
}
