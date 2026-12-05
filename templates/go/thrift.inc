var thCompact = [...]byte{2: 1, 3: 3, 4: 7, 6: 4, 8: 5, 10: 6, 11: 8, 12: 12, 13: 11, 14: 10, 15: 9}
var thFromCompact = [...]byte{0, 2, 2, 3, 6, 8, 10, 4, 11, 15, 14, 13, 12}

func thCT(t byte) byte {
	if int(t) >= len(thCompact) || thCompact[t] == 0 {
		fmtFail("invalid thrift type")
	}
	return thCompact[t]
}
func thTT(c byte) byte {
	if c == 0 || int(c) >= len(thFromCompact) {
		fmtFail("invalid compact type")
	}
	return thFromCompact[c]
}
func zz(n int64) uint64   { return uint64(n<<1) ^ uint64(n>>63) }
func unzz(n uint64) int64 { return int64(n>>1) ^ -int64(n&1) }

type thriftOut struct {
	b       []byte
	compact bool
}

func (w *thriftOut) length(n int) {
	if w.compact {
		w.b = binary.AppendUvarint(w.b, uint64(n))
	} else {
		w.b = binary.BigEndian.AppendUint32(w.b, uint32(n))
	}
}
func (w *thriftOut) record(v reflect.Value, d int) {
	fmtDepth(d)
	writer := compatWriter{thriftOut: *w, depth: d}
	writer.recordFields(v)
	w.b = append(writer.b, 0)
}
func (w *thriftOut) fieldHeader(id int, t byte, truth bool, last *int) bool {
	return w.schemaFieldHeader(id, t, thCT(t), truth, last)
}

func (w *thriftOut) schemaFieldHeader(id int, t, c byte, truth bool, last *int) bool {
	if w.compact {
		if t == 2 && !truth {
			c = 2
		}
		delta := id - *last
		if delta > 0 && delta <= 15 {
			w.b = append(w.b, byte(delta<<4)|c)
		} else {
			w.b = append(w.b, c)
			w.b = binary.AppendUvarint(w.b, zz(int64(id)))
		}
		*last = id
		if t == 2 {
			return false
		}
	} else {
		w.b = append(w.b, t)
		w.b = binary.BigEndian.AppendUint16(w.b, uint16(id))
	}
	return true
}
func (w *thriftOut) value(v reflect.Value, tag string, d int) {
	fmtDepth(d)
	v = fmtDeref(v)
	kind := wire(tag)
	fmtEnum(v)
	switch kind {
	case 2:
		w.boolValue(v.Bool())
	case 3, 4, 5, 6, 7, 8, 9, 10:
		var bits uint64
		if v.Kind() >= reflect.Uint && v.Kind() <= reflect.Uint64 {
			bits = v.Uint()
		} else {
			bits = uint64(v.Int())
		}
		w.integerBits(thType[kind], bits)
	case 11, 12:
		w.doubleValue(v.Float())
	case 13, 14:
		fmtBytes(v.Len())
		w.length(v.Len())
		if kind == 13 {
			if !utf8.ValidString(v.String()) {
				fmtFail("invalid UTF-8")
			}
			w.b = append(w.b, v.String()...)
		} else {
			w.b = append(w.b, v.Bytes()...)
		}
	case 15:
		w.record(v, d)
	case 16, 17:
		n := v.Len()
		fmtLimit(n)
		t := thType[wire(tag[1:])]
		w.sequenceHeader(t, n)
		for i := 0; i < n; i++ {
			w.value(v.Index(i), tag[1:], d+1)
		}
	case 18:
		n := v.Len()
		fmtLimit(n)
		k, t := thType[wire(tag[1:])], thType[wire(tag[2:])]
		w.mapHeader(k, t, n)
		it := v.MapRange()
		for it.Next() {
			w.value(it.Key(), tag[1:2], d+1)
			w.value(it.Value(), tag[2:], d+1)
		}
	}
}

type thriftIn struct {
	input   formatInput
	compact bool
}

func (r *thriftIn) length(limit int) int {
	var n uint64
	if r.compact {
		n = r.input.uvar()
	} else {
		n = uint64(binary.BigEndian.Uint32(r.input.take(4)))
	}
	if n > uint64(limit) {
		fmtFail("invalid thrift length")
	}
	return int(n)
}
func (r *thriftIn) record(v reflect.Value, d int) {
	fmtDepth(d)
	if v.IsValid() {
		if typed := binaryRecordAt(v); typed != nil {
			reader := compatReader{thriftIn: *r, depth: d}
			typed.dpDecodeFields(&reader, false)
			r.input = reader.input
			return
		}
	}
	var spec *compatRecordSpec
	seen := map[int]bool{}
	if v.IsValid() {
		fmtRecord(v)
		spec = fmtSchema(v)
	}
	last := 0
	for {
		id, t, flag, more := r.fieldHeader(&last)
		if !more {
			break
		}
		var x reflect.Value
		tag := ""
		if spec != nil {
			if f, field, ok := spec.fieldForID(v, uint64(id)); ok {
				x = field
				tag = f.tag
				seen[f.index] = true
			}
		}
		r.value(x, tag, t, flag, d+1)
	}
	if spec != nil {
		fmtRequired(v, seen)
	}
}
func (r *thriftIn) value(v reflect.Value, tag string, t, flag byte, d int) {
	fmtDepth(d)
	known := v.IsValid()
	var kind byte
	if known {
		kind = wire(tag)
		if thType[kind] != t {
			fmtFail("thrift wire type mismatch")
		}
		v = fmtDest(v)
	}
	switch t {
	case 2:
		truth := r.boolValue(flag)
		if known {
			v.SetBool(truth)
		}
	case 3, 6, 8, 10:
		n := r.integerBits(t)
		if known {
			if v.Kind() >= reflect.Uint && v.Kind() <= reflect.Uint64 {
				v.SetUint(uint64(n))
			} else {
				v.SetInt(n)
				fmtEnum(v)
			}
		}
	case 4:
		value := r.doubleValue()
		if known {
			v.SetFloat(value)
		}
	case 11:
		b := r.input.take(r.length(10 * 1024 * 1024))
		if known {
			if kind == 13 {
				if !utf8.Valid(b) {
					fmtFail("invalid UTF-8")
				}
				v.SetString(string(b))
			} else {
				v.SetBytes(append([]byte{}, b...))
			}
		}
	case 12:
		r.record(v, d)
	case 14, 15:
		elem, n := r.sequenceHeader()
		var et string
		if known {
			et = tag[1:]
			if thType[wire(et)] != elem {
				fmtFail("wrong element type")
			}
			v.Set(reflect.MakeSlice(v.Type(), 0, min(n, 256)))
		}
		for i := 0; i < n; i++ {
			var x reflect.Value
			if known {
				x = reflect.New(v.Type().Elem()).Elem()
			}
			r.value(x, et, elem, 0, d+1)
			if known {
				v.Set(reflect.Append(v, x))
			}
		}
	case 13:
		k, elem, n := r.mapHeader()
		var kt, et string
		if known {
			kt, et = tag[1:2], tag[2:]
			if (!r.compact || n > 0) && (thType[wire(kt)] != k || thType[wire(et)] != elem) {
				fmtFail("wrong map types")
			}
			v.Set(reflect.MakeMap(v.Type()))
		}
		for i := 0; i < n; i++ {
			var key, x reflect.Value
			if known {
				key = reflect.New(v.Type().Key()).Elem()
				x = reflect.New(v.Type().Elem()).Elem()
			}
			r.value(key, kt, k, 0, d+1)
			r.value(x, et, elem, 0, d+1)
			if known {
				v.SetMapIndex(key, x)
			}
		}
	default:
		fmtFail("invalid thrift wire type")
	}
}

func (w *thriftOut) integerBits(t byte, bits uint64) {
	switch t {
	case 3:
		w.b = append(w.b, byte(bits))
	case 6:
		if w.compact {
			w.b = binary.AppendUvarint(w.b, zz(int64(int16(bits))))
		} else {
			w.b = binary.BigEndian.AppendUint16(w.b, uint16(bits))
		}
	case 8:
		if w.compact {
			w.b = binary.AppendUvarint(w.b, zz(int64(int32(bits))))
		} else {
			w.b = binary.BigEndian.AppendUint32(w.b, uint32(bits))
		}
	case 10:
		if w.compact {
			w.b = binary.AppendUvarint(w.b, zz(int64(bits)))
		} else {
			w.b = binary.BigEndian.AppendUint64(w.b, bits)
		}
	}
}

func (r *thriftIn) integerBits(t byte) int64 {
	var n int64
	if t == 3 {
		n = int64(int8(r.input.byte()))
	} else if r.compact {
		n = unzz(r.input.uvar())
	} else {
		switch t {
		case 6:
			n = int64(int16(binary.BigEndian.Uint16(r.input.take(2))))
		case 8:
			n = int64(int32(binary.BigEndian.Uint32(r.input.take(4))))
		case 10:
			n = int64(binary.BigEndian.Uint64(r.input.take(8)))
		}
	}
	return n
}

func (r *thriftIn) sequenceHeader() (byte, int) {
	var elem byte
	var n int
	if r.compact {
		h := r.input.byte()
		elem = thTT(h & 15)
		n = int(h >> 4)
		if n == 15 {
			n = r.length(1000000)
		}
	} else {
		elem = r.input.byte()
		n = r.length(1000000)
	}
	if n > len(r.input.remaining()) {
		fmtFail("truncated collection")
	}
	return elem, n
}

func (w *thriftOut) sequenceHeader(t byte, n int) {
	if w.compact {
		w.b = append(w.b, byte(min(n, 15)<<4)|thCT(t))
		if n >= 15 {
			w.length(n)
		}
	} else {
		w.b = append(w.b, t)
		w.length(n)
	}
}

func (r *thriftIn) fieldHeader(last *int) (int, byte, byte, bool) {
	h := r.input.byte()
	if h == 0 {
		return 0, 0, 0, false
	}
	var t, flag byte
	var id int
	if r.compact {
		code := h & 15
		t = thTT(code)
		delta := int(h >> 4)
		if delta != 0 {
			id = *last + delta
		} else {
			id = int(unzz(r.input.uvar()))
		}
		if id < -32768 || id > 32767 {
			fmtFail("invalid thrift field ID")
		}
		*last = id
		if t == 2 {
			flag = code
		}
	} else {
		t = h
		id = int(int16(binary.BigEndian.Uint16(r.input.take(2))))
	}
	return id, t, flag, true
}

func (w *thriftOut) mapHeader(k, t byte, n int) {
	if w.compact {
		w.length(n)
		if n > 0 {
			w.b = append(w.b, thCT(k)<<4|thCT(t))
		}
	} else {
		w.b = append(w.b, k, t)
		w.length(n)
	}
}
func (r *thriftIn) mapHeader() (byte, byte, int) {
	var k, elem byte
	var n int
	if r.compact {
		n = r.length(1000000)
		if n > 0 {
			h := r.input.byte()
			k, elem = thTT(h>>4), thTT(h&15)
		}
	} else {
		k, elem = r.input.byte(), r.input.byte()
		n = r.length(1000000)
	}
	if n > len(r.input.remaining())/2 {
		fmtFail("truncated map")
	}
	return k, elem, n
}

func (w *thriftOut) boolValue(value bool) {
	n := byte(0)
	if value {
		n = 1
	} else if w.compact {
		n = 2
	}
	w.b = append(w.b, n)
}
func (r *thriftIn) boolValue(flag byte) bool {
	n := flag
	if n == 0 {
		n = r.input.byte()
	}
	if (r.compact && (n != 1 && n != 2)) || (!r.compact && n > 1) {
		fmtFail("invalid bool")
	}
	return n == 1
}
func (w *thriftOut) doubleValue(value float64) {
	bits := math.Float64bits(value)
	if w.compact {
		w.b = binary.LittleEndian.AppendUint64(w.b, bits)
	} else {
		w.b = binary.BigEndian.AppendUint64(w.b, bits)
	}
}
func (r *thriftIn) doubleValue() float64 {
	b := r.input.take(8)
	if r.compact {
		return math.Float64frombits(binary.LittleEndian.Uint64(b))
	}
	return math.Float64frombits(binary.BigEndian.Uint64(b))
}
