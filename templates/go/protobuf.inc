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
		return pbBlock(b, pbRecord(nil, v, d))
	}
	fmtFail("unsupported protobuf value")
	return nil
}
func pbRecord(b []byte, v reflect.Value, d int) []byte {
	fmtDepth(d)
	for _, f := range fmtSchema(v).fields {
		if !fmtPresent(v, f) {
			continue
		}
		x := fmtDeref(v.Field(f.index))
		w := wire(f.tag)
		s := v.Type().Field(f.index)
		if f.card == "implicit" && w < 15 && s.Tag.Get("dpDefault") == "" && x.IsZero() {
			continue
		}
		switch w {
		case 16, 17:
			fmtLimit(x.Len())
			if x.Len() == 0 {
				continue
			}
			et := f.tag[1:]
			ew := pbWire(wire(et))
			if ew != 2 && s.Tag.Get("pbUnpacked") == "" {
				var payload []byte
				for i := 0; i < x.Len(); i++ {
					payload = pbScalar(payload, x.Index(i), et, d+1)
				}
				b = pbBlock(pbTag(b, f.id, 2), payload)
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
				p := pbScalar(pbTag(nil, 1, pbWire(wire(kt))), it.Key(), kt, d+1)
				p = pbScalar(pbTag(p, 2, pbWire(wire(vt))), it.Value(), vt, d+1)
				b = pbBlock(pbTag(b, f.id, 2), p)
			}
		default:
			b = pbScalar(pbTag(b, f.id, pbWire(w)), x, f.tag, d+1)
		}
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
func pbSkip(r *formatInput, t byte) {
	switch t {
	case 0:
		r.uvar()
	case 1:
		r.take(8)
	case 2:
		r.block()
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
func pbReadRecord(data []byte, v reflect.Value, d int, merge bool) {
	fmtDepth(d)
	s := fmtSchema(v)
	if !merge {
		fmtRecord(v)
		for _, f := range s.fields {
			if f.card == "required" || (f.card != "optional" && wire(f.tag) >= 16) || v.Type().Field(f.index).Tag.Get("dpDefault") == "" {
				v.Field(f.index).SetZero()
			}
		}
	}
	r := formatInput{b: data}
	for len(r.b) > 0 {
		id, t := pbKey(&r)
		i, ok := s.byID[id]
		if !ok {
			pbSkip(&r, t)
			continue
		}
		f := s.fields[i]
		x := v.Field(i)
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
				for len(p.b) > 0 {
					add(&p, ew)
				}
			} else {
				add(&r, t)
			}
		case 18:
			if t != 2 {
				fmtFail("protobuf map wire type mismatch")
			}
			p := formatInput{b: r.block()}
			k := reflect.New(x.Type().Key()).Elem()
			val := reflect.New(x.Type().Elem()).Elem()
			for len(p.b) > 0 {
				n, wt := pbKey(&p)
				switch n {
				case 1:
					pbReadScalar(&p, wt, k, f.tag[1:2], d+1)
				case 2:
					pbReadScalar(&p, wt, val, f.tag[2:], d+1)
				default:
					pbSkip(&p, wt)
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
			pbReadScalar(&r, t, x, f.tag, d+1)
		}
	}
	// A required child omitted by a protobuf producer represents its zero message.
	for _, f := range s.fields {
		if f.card == "required" && wire(f.tag) == 15 && v.Field(f.index).IsNil() {
			pbReadRecord(nil, fmtDest(v.Field(f.index)), d+1, false)
		}
	}

}
