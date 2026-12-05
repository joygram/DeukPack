// The compatibility codecs use the schema tags emitted alongside the Go model.
type formatError struct{ error }

func fmtFail(message string) { panic(formatError{fmt.Errorf("deukpack: %s", message)}) }
func fmtCheck(err error) {
	if err != nil {
		panic(formatError{err})
	}
}
func fmtRecover(err *error) {
	if e := recover(); e != nil {
		if failure, ok := e.(formatError); ok {
			*err = failure.error
		} else {
			panic(e)
		}
	}
}
func fmtDepth(depth int) {
	if depth > 64 {
		fmtFail("nesting exceeds 64")
	}
}
func fmtLimit(n int) {
	if n > 1000000 {
		fmtFail("collection exceeds limit")
	}
}
func fmtBytes(n int) {
	if n > 10*1024*1024 {
		fmtFail("length exceeds limit")
	}
}
func fmtSchema(v reflect.Value) *compatRecordSpec { s, e := compatSchemaFor(v.Type()); fmtCheck(e); return s }
func fmtDeref(v reflect.Value) reflect.Value {
	if v.Kind() == reflect.Pointer {
		if v.IsNil() {
			fmtFail("missing value")
		}
		return v.Elem()
	}
	return v
}
func fmtDest(v reflect.Value) reflect.Value {
	if v.Kind() == reflect.Pointer {
		if v.IsNil() {
			v.Set(reflect.New(v.Type().Elem()))
		}
		return v.Elem()
	}
	return v
}
func fmtEnum(v reflect.Value) {
	if v.Kind() == reflect.Int32 && v.Type().PkgPath() != "" {
		if e, ok := v.Interface().(interface{ dpValidEnum() bool }); ok && !e.dpValidEnum() {
			fmtFail("unknown enum value")
		}
	}
}
func fmtPresent(x reflect.Value, f compatFieldSpec) bool {
	if x.Kind() == reflect.Pointer && x.IsNil() {
		if f.card == "required" {
			fmtFail("missing required field " + f.jsonName)
		}
		return false
	}
	return !(f.card == "optional" && wire(f.tag) >= 16 && x.Len() == 0)
}
func fmtRecord(v reflect.Value) { v.Addr().Interface().(interface{ dpDefaults() }).dpDefaults() }
func fmtRequired(v reflect.Value, seen map[int]bool) {
	for _, f := range fmtSchema(v).fields {
		if f.card == "required" && !seen[f.index] {
			fmtFail("missing required field " + f.jsonName)
		}
	}
}
func fmtSupported(v reflect.Value, format string) string {
	schema := fmtSchema(v)
	switch format {
	case "xpb":
		if !schema.proto {
			fmtFail("record cannot be expressed in protobuf")
		}
	case "xtbinary", "xtcompact":
		if !schema.thrift {
			fmtFail("field ID exceeds thrift range")
		}
	case "dpcsv":
		if !schema.csv {
			fmtFail("CSV requires a flat record")
		}
	case "dpjson":
	default:
		fmtFail("unknown format " + format)
	}
	return format
}
func PackFormat(value any, format string) (out []byte, err error) {
	if format == "dppack" {
		return Pack(value)
	}
	defer fmtRecover(&err)
	if format == "xpb" || format == "xtbinary" || format == "xtcompact" {
		if typed, ok := value.(compatRecord); ok {
			if reflect.ValueOf(value).IsNil() { fmtFail("missing value") }
			compatCheckFormat(typed, format)
			w := compatWriter{proto: format == "xpb"}
			w.compact = format == "xtcompact"
			w.b = make([]byte, 0, dpCapacity(typed.dpSizeHint(0)))
			typed.dpWriteBinary(&w)
			if !w.proto { w.b = append(w.b, 0) }
			return w.b, nil
		}
	}
	v := fmtDeref(reflect.ValueOf(value))
	if v.Kind() != reflect.Struct {
		fmtFail("expected generated record")
	}
	switch name := fmtSupported(v, format); name {
	case "dpjson":
		return jsonValue(v, "P", 0), nil
	case "dpcsv":
		return csvPack(v), nil
	default:
		// Go also accepts record values. Give a value the same generated methods
		// as a pointer without mutating the caller's object.
		if !v.CanAddr() {
			copy := reflect.New(v.Type()).Elem()
			copy.Set(v)
			v = copy
		}
		w := compatWriter{proto: name == "xpb"}
		w.compact = name == "xtcompact"
		if sized, ok := v.Addr().Interface().(interface{ dpSizeHint(int) int }); ok {
			w.b = make([]byte, 0, dpCapacity(sized.dpSizeHint(0)))
		}
		w.recordFields(v)
		if !w.proto {
			w.b = append(w.b, 0)
		}
		return w.b, nil
	}
}
func UnpackFormat(data []byte, target any, format string) (err error) {
	if format == "dppack" {
		return Unpack(data, target)
	}
	defer fmtRecover(&err)
	dst := reflect.ValueOf(target)
	if dst.Kind() != reflect.Pointer || dst.IsNil() || dst.Elem().Kind() != reflect.Struct {
		fmtFail("expected generated record pointer")
	}
	if format == "xpb" || format == "xtbinary" || format == "xtcompact" {
		if typed, ok := target.(compatRecord); ok {
			compatCheckFormat(typed, format)
			reader := compatReader{proto: format == "xpb"}
			reader.input.b = data
			reader.compact = format == "xtcompact"
			typed.dpDecodeWhole(reader)
			return nil
		}
	}
	v := reflect.New(dst.Elem().Type()).Elem()
	name := fmtSupported(v, format)
	switch name {
	case "dpjson":
		if !utf8.Valid(data) || !json.Valid(data) {
			fmtFail("invalid JSON")
		}
		jsonRead(data, v, "P", 0)
	case "dpcsv":
		csvUnpack(data, v)
	case "xpb":
		pbReadRecord(data, v, 0, false)
	default:
		r := thriftIn{input: formatInput{b: data}, compact: name == "xtcompact"}
		r.record(v, 0)
		if len(r.input.remaining()) != 0 {
			fmtFail("trailing bytes")
		}
	}
	dst.Elem().Set(v)
	return nil
}

type formatInput struct {
	b   []byte
	pos int
}

func (r *formatInput) remaining() []byte { return r.b[r.pos:] }

func (r *formatInput) take(n int) []byte {
	if n < 0 || n > len(r.remaining()) {
		fmtFail("truncated input")
	}
	v := r.remaining()[:n]
	r.pos += n
	return v
}
func (r *formatInput) byte() byte { return r.take(1)[0] }
func (r *formatInput) uvar() uint64 {
	if len(r.remaining()) > 0 && r.b[r.pos] < 128 {
		v := r.b[r.pos]
		r.pos++
		return uint64(v)
	}
	v, n := binary.Uvarint(r.remaining())
	if n <= 0 {
		fmtFail("invalid varint")
	}
	r.pos += n
	return v
}
func (r *formatInput) block() []byte {
	n := r.uvar()
	if n > uint64(len(r.remaining())) {
		fmtFail("invalid length")
	}
	return r.take(int(n))
}
func scalarText(v reflect.Value, w byte) string {
	fmtEnum(v)
	switch w {
	case 2:
		return strconv.FormatBool(v.Bool())
	case 3, 6, 8, 10:
		return strconv.FormatUint(v.Uint(), 10)
	case 4, 5, 7, 9:
		return strconv.FormatInt(v.Int(), 10)
	case 11, 12:
		f := v.Float()
		if math.IsInf(f, 1) {
			return "Infinity"
		}
		if math.IsInf(f, -1) {
			return "-Infinity"
		}
		return strconv.FormatFloat(f, 'g', -1, 64)
	case 13:
		if !utf8.ValidString(v.String()) {
			fmtFail("invalid UTF-8")
		}
		fmtBytes(v.Len())
		return v.String()
	case 14:
		fmtBytes(v.Len())
		return base64.StdEncoding.EncodeToString(v.Bytes())
	}
	fmtFail("expected scalar")
	return ""
}
func parseScalar(text string, v reflect.Value, w byte) {
	switch w {
	case 2:
		if text != "true" && text != "false" {
			fmtFail("invalid bool")
		}
		v.SetBool(text == "true")
	case 3, 6, 8, 10:
		n, e := strconv.ParseUint(text, 10, v.Type().Bits())
		fmtCheck(e)
		v.SetUint(n)
	case 4, 5, 7, 9:
		n, e := strconv.ParseInt(text, 10, v.Type().Bits())
		fmtCheck(e)
		v.SetInt(n)
		fmtEnum(v)
	case 11, 12:
		n, e := strconv.ParseFloat(text, v.Type().Bits())
		fmtCheck(e)
		v.SetFloat(n)
	case 13:
		fmtBytes(len(text))
		v.SetString(text)
	case 14:
		b, e := base64.StdEncoding.Strict().DecodeString(text)
		fmtCheck(e)
		fmtBytes(len(b))
		v.SetBytes(b)
	default:
		fmtFail("expected scalar")
	}
}
func quoted(s string) []byte { b, e := json.Marshal(s); fmtCheck(e); return b }
func jsonValue(v reflect.Value, tag string, d int) []byte {
	fmtDepth(d)
	v = fmtDeref(v)
	w := wire(tag)
	switch w {
	case 15:
		b := []byte{'{'}
		fields := fmtSchema(v).walk(v)
		for f, value, ok := fields.next(); ok; f, value, ok = fields.next() {
			if !fmtPresent(value, f) {
				continue
			}
			if len(b) > 1 {
				b = append(b, ',')
			}
			b = append(b, quoted(f.jsonName)...)
			b = append(b, ':')
			b = append(b, jsonValue(value, f.tag, d+1)...)
		}
		return append(b, '}')
	case 16, 17:
		fmtLimit(v.Len())
		b := []byte{'['}
		for i := 0; i < v.Len(); i++ {
			if i > 0 {
				b = append(b, ',')
			}
			b = append(b, jsonValue(v.Index(i), tag[1:], d+1)...)
		}
		return append(b, ']')
	case 18:
		fmtLimit(v.Len())
		m := map[string]json.RawMessage{}
		it := v.MapRange()
		for it.Next() {
			m[scalarText(it.Key(), wire(tag[1:]))] = jsonValue(it.Value(), tag[2:], d+1)
		}
		b, e := json.Marshal(m)
		fmtCheck(e)
		return b
	default:
		s := scalarText(v, w)
		if w == 9 || w == 10 || w == 13 || w == 14 || s == "NaN" || strings.HasSuffix(s, "Infinity") {
			return quoted(s)
		}
		return []byte(s)
	}
}
func jsonRead(b []byte, v reflect.Value, tag string, d int) {
	fmtDepth(d)
	v = fmtDest(v)
	w := wire(tag)
	b = bytes.TrimSpace(b)
	if len(b) == 0 || bytes.Equal(b, []byte("null")) {
		fmtFail("unexpected null")
	}
	switch w {
	case 15:
		fmtRecord(v)
		var obj map[string]json.RawMessage
		fmtCheck(json.Unmarshal(b, &obj))
		seen := map[int]bool{}
		for _, f := range fmtSchema(v).fields {
			x := obj[f.jsonName]
			if x == nil || bytes.Equal(bytes.TrimSpace(x), []byte("null")) {
				continue
			}
			jsonRead(x, v.Field(f.index), f.tag, d+1)
			seen[f.index] = true
		}
		fmtRequired(v, seen)
	case 16, 17:
		var arr []json.RawMessage
		fmtCheck(json.Unmarshal(b, &arr))
		fmtLimit(len(arr))
		v.Set(reflect.MakeSlice(v.Type(), len(arr), len(arr)))
		for i, x := range arr {
			jsonRead(x, v.Index(i), tag[1:], d+1)
		}
	case 18:
		var obj map[string]json.RawMessage
		fmtCheck(json.Unmarshal(b, &obj))
		fmtLimit(len(obj))
		v.Set(reflect.MakeMap(v.Type()))
		for k, x := range obj {
			key := reflect.New(v.Type().Key()).Elem()
			parseScalar(k, key, wire(tag[1:]))
			value := reflect.New(v.Type().Elem()).Elem()
			jsonRead(x, value, tag[2:], d+1)
			v.SetMapIndex(key, value)
		}
	default:
		s := string(b)
		if b[0] == '"' {
			if w != 9 && w != 10 && w != 11 && w != 12 && w != 13 && w != 14 {
				fmtFail("unexpected JSON string")
			}
			fmtCheck(json.Unmarshal(b, &s))
			if (w == 11 || w == 12) && s != "NaN" && s != "Infinity" && s != "-Infinity" {
				fmtFail("expected JSON number")
			}
		} else if w == 13 || w == 14 {
			fmtFail("expected JSON string")
		}
		parseScalar(s, v, w)
	}
}

func csvQuoted(s string) string { return "\"" + strings.ReplaceAll(s, "\"", "\"\"") + "\"" }
func csvPack(v reflect.Value) []byte {
	var names, cells []string
	for _, f := range fmtSchema(v).fields {
		name := f.jsonName
		if strings.ContainsAny(name, ",\"\r\n") {
			name = csvQuoted(name)
		}
		names = append(names, name)
		s := ""
		if fmtPresent(v.Field(f.index), f) {
			w := wire(f.tag)
			s = scalarText(fmtDeref(v.Field(f.index)), w)
			if w == 13 || (w == 14 && s == "") {
				s = csvQuoted(s)
			}
		}
		cells = append(cells, s)
	}
	return []byte(strings.Join(names, ",") + "\r\n" + strings.Join(cells, ",") + "\r\n")
}

type csvCell struct {
	s      string
	quoted bool
}

func csvRow(b []byte) ([]csvCell, []byte) {
	var row []csvCell
	for {
		c := csvCell{}
		if len(b) > 0 && b[0] == '"' {
			c.quoted = true
			b = b[1:]
			var s strings.Builder
			for {
				i := bytes.IndexByte(b, '"')
				if i < 0 {
					fmtFail("unterminated CSV quote")
				}
				s.Write(b[:i])
				b = b[i+1:]
				if len(b) == 0 || b[0] != '"' {
					break
				}
				s.WriteByte('"')
				b = b[1:]
			}
			c.s = s.String()
		} else {
			i := bytes.IndexAny(b, ",\r\n\"")
			if i < 0 {
				i = len(b)
			}
			c.s = string(b[:i])
			b = b[i:]
		}
		row = append(row, c)
		if len(b) == 0 {
			return row, nil
		}
		switch b[0] {
		case ',':
			b = b[1:]
		case '\n':
			return row, b[1:]
		case '\r':
			if len(b) < 2 || b[1] != '\n' {
				fmtFail("invalid CSV newline")
			}
			return row, b[2:]
		default:
			fmtFail("invalid CSV cell")
		}
	}
}
func csvUnpack(data []byte, v reflect.Value) {
	if !utf8.Valid(data) {
		fmtFail("invalid UTF-8")
	}
	head, rest := csvRow(data)
	if len(rest) == 0 {
		fmtFail("missing CSV row")
	}
	cells, tail := csvRow(rest)
	if len(tail) != 0 || len(head) != len(cells) {
		fmtFail("invalid CSV row width or trailing rows")
	}
	fmtRecord(v)
	byName := map[string]compatFieldSpec{}
	for _, f := range fmtSchema(v).fields {
		byName[f.jsonName] = f
	}
	seen := map[int]bool{}
	for i, h := range head {
		f, ok := byName[h.s]
		if !ok {
			continue
		}
		if seen[f.index] {
			fmtFail("duplicate CSV column")
		}
		cell := cells[i]
		if !cell.quoted && cell.s == "" {
			continue
		}
		parseScalar(cell.s, fmtDest(v.Field(f.index)), wire(f.tag))
		seen[f.index] = true
	}
	fmtRequired(v, seen)
}
