package comparisonbench

import (
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"reflect"
	"testing"
	"time"

	dp "comparisonbench/dpmodel"
	pb "comparisonbench/pbmodel"
	th "comparisonbench/thmodel"
	"github.com/apache/thrift/lib/go/thrift"
	"google.golang.org/protobuf/encoding/protowire"
	"google.golang.org/protobuf/proto"
)

type codec struct {
	name   string
	pack   func() ([]byte, error)
	unpack func([]byte) (any, error)
	equal  func(any) bool
}

func models(shape string) (any, func() any, proto.Message, thrift.TStruct, func() thrift.TStruct) {
	switch shape {
	case "Point":
		return &dp.Point{X: -1, Y: 256}, func() any { return new(dp.Point) }, &pb.Point{X: -1, Y: 256}, &th.Point{X: -1, Y: 256}, func() thrift.TStruct { return new(th.Point) }
	case "Event", "Batch":
		d, p, t := new(dp.Batch), new(pb.Batch), new(th.Batch)
		d.Source, p.Source, t.Source = "east", "east", "east"
		for i := 0; i < 16; i++ {
			seq := int64(9007199254740993 + i)
			name := fmt.Sprintf("서울-%02d", i)
			active := i%2 == 0
			score := float64(i) + 0.125
			payload := make([]byte, 64)
			for j := range payload {
				payload[j] = byte(i + j)
			}
			samples := []int32{-7, 0, 12, 65536, int32(i)}
			var opt *int32
			if active {
				v := int32(i)
				opt = &v
			}
			d.Events = append(d.Events, &dp.Event{Sequence: seq, Name: name, Active: active, Score: score, Payload: payload, Samples: samples, Retry: opt})
			p.Events = append(p.Events, &pb.Event{Sequence: seq, Name: name, Active: active, Score: score, Payload: payload, Samples: samples, Retry: opt})
			t.Events = append(t.Events, &th.Event{Sequence: seq, Name: name, Active: active, Score: score, Payload: payload, Samples: samples, Retry: opt})
		}
		if shape == "Event" {
			return d.Events[0], func() any { return new(dp.Event) }, p.Events[0], t.Events[0], func() thrift.TStruct { return new(th.Event) }
		}
		return d, func() any { return new(dp.Batch) }, p, t, func() thrift.TStruct { return new(th.Batch) }
	}
	panic(shape)
}

func codecs(shape string) []codec {
	d, newD, p, t, newT := models(shape)
	newP := map[string]func() proto.Message{
		"Point": func() proto.Message { return new(pb.Point) },
		"Event": func() proto.Message { return new(pb.Event) },
		"Batch": func() proto.Message { return new(pb.Batch) },
	}[shape]
	out := []codec{
		{"dppack", func() ([]byte, error) { return dp.Pack(d) }, func(b []byte) (any, error) { v := newD(); return v, dp.Unpack(b, v) }, func(v any) bool { return reflect.DeepEqual(d, v) }},
		{"protobuf", func() ([]byte, error) { return proto.Marshal(p) }, func(b []byte) (any, error) { v := newP(); return v, proto.Unmarshal(b, v) }, func(v any) bool { return proto.Equal(p, v.(proto.Message)) }},
		{"JSON", func() ([]byte, error) { return json.Marshal(d) }, func(b []byte) (any, error) { v := newD(); return v, json.Unmarshal(b, v) }, func(v any) bool { return reflect.DeepEqual(d, v) }},
	}
	for _, compact := range []bool{false, true} {
		s, r := thrift.NewTSerializer(), thrift.NewTDeserializer()
		name := "Thrift-binary"
		if compact {
			name = "Thrift-compact"
			s.Protocol = thrift.NewTCompactProtocolConf(s.Transport, nil)
			r.Protocol = thrift.NewTCompactProtocolConf(r.Transport, nil)
		}
		ctx := context.Background()
		out = append(out, codec{name, func() ([]byte, error) { return s.Write(ctx, t) }, func(b []byte) (any, error) { v := newT(); return v, r.Read(ctx, v, b) }, func(v any) bool { return reflect.DeepEqual(t, v) }})
	}
	for _, f := range []string{"xpb", "xtbinary", "xtcompact", "dpjson", "dpcsv"} {
		if f == "dpcsv" && shape != "Point" {
			continue
		}
		format := f
		out = append(out, codec{format, func() ([]byte, error) { return dp.PackFormat(d, format) }, func(b []byte) (any, error) { v := newD(); return v, dp.UnpackFormat(b, v, format) }, func(v any) bool { return reflect.DeepEqual(d, v) }})
	}
	return out
}

func TestComparison(t *testing.T) {
	for _, shape := range []string{"Point", "Event", "Batch"} {
		group := codecs(shape)
		count := map[string]int{"Point": 300000, "Event": 75000, "Batch": 5000}[shape]
		for trial := 0; trial <= 10; trial++ {
			for j := range group {
				c := group[(j+trial)%len(group)]
				wire, err := c.pack()
				if err != nil {
					t.Fatal(err)
				}
				value, err := c.unpack(wire)
				if err != nil || !c.equal(value) {
					t.Fatal(shape, c.name, "wire check", err)
				}
				start := time.Now()
				for i := 0; i < count; i++ {
					wire, err = c.pack()
					if err != nil {
						t.Fatal(err)
					}
				}
				pack := time.Since(start)
				start = time.Now()
				for i := 0; i < count; i++ {
					value, err = c.unpack(wire)
					if err != nil {
						t.Fatal(err)
					}
				}
				unpack := time.Since(start)
				if !c.equal(value) {
					t.Fatal(shape, c.name, "final value mismatch")
				}
				if trial > 0 {
					fmt.Printf("sample,%s,%s,%d,%d,%d,%.3f,%.3f\n", shape, c.name, trial, count, len(wire), float64(pack.Nanoseconds())/float64(count), float64(unpack.Nanoseconds())/float64(count))
				}
			}
		}
	}
}

func TestGeneratedWireCompatibility(t *testing.T) {
	t.Run("unknown protobuf groups preserve following fields", func(t *testing.T) {
		wire := protowire.AppendTag(nil, 20, protowire.StartGroupType)
		wire = protowire.AppendTag(wire, 21, protowire.StartGroupType)
		wire = protowire.AppendVarint(protowire.AppendTag(wire, 1, protowire.VarintType), 9)
		wire = protowire.AppendTag(wire, 21, protowire.EndGroupType)
		wire = protowire.AppendTag(wire, 20, protowire.EndGroupType)
		wire = protowire.AppendVarint(protowire.AppendTag(wire, 2, protowire.VarintType), 7)
		var official pb.Point
		if err := proto.Unmarshal(wire, &official); err != nil {
			t.Fatal(err)
		}
		var got dp.Point
		if err := dp.UnpackFormat(wire, &got, "xpb"); err != nil || got.X != official.X || got.Y != official.Y {
			t.Fatalf("unknown group: got %+v, want (%d,%d), err %v", got, official.X, official.Y, err)
		}
	})
	t.Run("unknown groups across field numbers and nesting", func(t *testing.T) {
		for _, id := range []protowire.Number{8, 16, 2048, protowire.MaxValidNumber} {
			for _, depth := range []int{1, 3, 8} {
				var group []byte
				for i := 0; i < depth; i++ {
					group = protowire.AppendTag(group, id, protowire.StartGroupType)
				}
				group = protowire.AppendFixed32(protowire.AppendTag(group, 1, protowire.Fixed32Type), 5)
				group = protowire.AppendFixed64(protowire.AppendTag(group, 2, protowire.Fixed64Type), 9)
				group = protowire.AppendString(protowire.AppendTag(group, 3, protowire.BytesType), "ignored")
				for i := 0; i < depth; i++ {
					group = protowire.AppendTag(group, id, protowire.EndGroupType)
				}
				event := protowire.AppendVarint(protowire.AppendTag(nil, 1, protowire.VarintType), 42)
				event = append(event, group...)
				event = protowire.AppendString(protowire.AppendTag(event, 2, protowire.BytesType), "after")
				batch := protowire.AppendBytes(protowire.AppendTag(nil, 2, protowire.BytesType), event)
				batch = append(batch, group...)
				var want pb.Batch
				var got dp.Batch
				if err := proto.Unmarshal(batch, &want); err != nil {
					t.Fatal(err)
				}
				if err := dp.UnpackFormat(batch, &got, "xpb"); err != nil || len(got.Events) != 1 || got.Events[0].Name != want.Events[0].Name || got.Events[0].Sequence != want.Events[0].Sequence {
					t.Fatalf("group %d depth %d: %+v, %v", id, depth, got, err)
				}
			}
		}
	})
	t.Run("thrift reordered duplicate and unknown fields", func(t *testing.T) {
		for _, c := range []struct {
			format string
			wire   []byte
		}{
			{"xtbinary", []byte{8, 0, 2, 0, 0, 0, 3, 3, 0, 8, 17, 8, 0, 1, 0, 0, 0, 5, 8, 0, 2, 0, 0, 0, 7, 0}},
			{"xtcompact", []byte{0x25, 6, 0x63, 17, 0x05, 2, 10, 0x15, 14, 0}},
		} {
			reader := thrift.NewTDeserializer()
			if c.format == "xtcompact" {
				reader.Protocol = thrift.NewTCompactProtocolConf(reader.Transport, nil)
			}
			var want th.Point
			if err := reader.Read(context.Background(), &want, c.wire); err != nil {
				t.Fatal(err)
			}
			var got dp.Point
			if err := dp.UnpackFormat(c.wire, &got, c.format); err != nil || got.X != want.X || got.Y != want.Y || got.X != 5 || got.Y != 7 {
				t.Fatalf("%s reordered stream: %+v, %v", c.format, got, err)
			}
		}
	})
	t.Run("thrift fallback checks field types and required suffix", func(t *testing.T) {
		for _, tc := range []struct {
			format string
			wire   []byte
		}{
			{"xtbinary", []byte{8, 0, 1, 0, 0, 0, 5, 3, 0, 9, 1, 0}},
			{"xtbinary", []byte{8, 0, 1, 0, 0, 0, 5, 3, 0, 2, 1, 0}},
			{"xtcompact", []byte{0x15, 10, 0x83, 1, 0}},
			{"xtcompact", []byte{0x15, 10, 0x13, 1, 0}},
		} {
			before := dp.Point{X: 17, Y: 23}
			got := before
			if err := dp.UnpackFormat(tc.wire, &got, tc.format); err == nil || got != before {
				t.Fatalf("%s invalid suffix: %+v, %v", tc.format, got, err)
			}
		}
	})
	t.Run("compact signed samples across collection headers", func(t *testing.T) {
		s := thrift.NewTSerializer()
		s.Protocol = thrift.NewTCompactProtocolConf(s.Transport, nil)
		edges := []int32{-1 << 31, -8193, -65, -64, -1, 0, 63, 64, 8192, 1<<31 - 1}
		for _, n := range []int{0, 1, 14, 15, 256, 257, 1024} {
			official := &th.Event{Samples: make([]int32, n)}
			for i := range official.Samples {
				official.Samples[i] = edges[i%len(edges)]
			}
			wire, err := s.Write(context.Background(), official)
			if err != nil {
				t.Fatal(err)
			}
			var got dp.Event
			if err := dp.UnpackFormat(wire, &got, "xtcompact"); err != nil || !reflect.DeepEqual(got.Samples, official.Samples) {
				t.Fatalf("compact samples length %d: %v", n, err)
			}
		}
	})
	t.Run("thrift record collection boundaries", func(t *testing.T) {
		for _, format := range []string{"xtbinary", "xtcompact"} {
			for _, n := range []int{0, 1, 255, 256, 257, 513} {
				input := dp.Batch{Events: make([]*dp.Event, n)}
				for i := range input.Events {
					input.Events[i] = &dp.Event{Sequence: int64(i + 1)}
				}
				wire, err := dp.PackFormat(&input, format)
				if err != nil {
					t.Fatal(err)
				}
				var out dp.Batch
				if err := dp.UnpackFormat(wire, &out, format); err != nil || len(out.Events) != n {
					t.Fatalf("%s count %d: %v", format, n, err)
				}
				for i, event := range out.Events {
					if event == nil || event.Sequence != int64(i+1) {
						t.Fatalf("%s count %d element %d", format, n, i)
					}
				}
			}
		}
	})
	t.Run("nested length prefix width boundaries", func(t *testing.T) {
		for _, size := range []int{127, 128, 16383, 16384} {
			event := &dp.Event{Name: "edge"}
			var body []byte
			for payload := size - 32; payload <= size; payload++ {
				event.Payload = bytes.Repeat([]byte{0xa5}, payload)
				var err error
				body, err = dp.PackFormat(event, "xpb")
				if err != nil {
					t.Fatal(err)
				}
				if len(body) == size {
					break
				}
			}
			if len(body) != size {
				t.Fatalf("could not construct %d-byte child", size)
			}
			batch := &dp.Batch{Source: "root", Events: []*dp.Event{event, event}}
			wire, err := dp.PackFormat(batch, "xpb")
			if err != nil {
				t.Fatal(err)
			}
			want := protowire.AppendString(protowire.AppendTag(nil, 1, protowire.BytesType), "root")
			for range batch.Events {
				want = protowire.AppendBytes(protowire.AppendTag(want, 2, protowire.BytesType), body)
			}
			if !bytes.Equal(wire, want) {
				t.Fatalf("noncanonical prefix or corrupted sibling at length %d", size)
			}
		}
	})
	t.Run("mixed repeated field encodings in nested records", func(t *testing.T) {
		// Event.samples appears unpacked, packed, then unpacked again. A single
		// logical field must accumulate all four values in encounter order.
		event := []byte{0x30, 1, 0x32, 2, 2, 3, 0x30, 4}
		wire := append([]byte{0x12, byte(len(event))}, event...)
		var got dp.Batch
		if err := dp.UnpackFormat(wire, &got, "xpb"); err != nil {
			t.Fatal(err)
		}
		if len(got.Events) != 1 || !reflect.DeepEqual(got.Events[0].Samples, []int32{1, 2, 3, 4}) {
			t.Fatalf("wrong nested samples: %+v", got)
		}
		out, err := dp.PackFormat(got, "xpb")
		if err != nil {
			t.Fatal(err)
		}
		var official pb.Batch
		if err := proto.Unmarshal(out, &official); err != nil || len(official.Events) != 1 ||
			!reflect.DeepEqual(official.Events[0].Samples, got.Events[0].Samples) {
			t.Fatalf("official nested decode: %+v, %v", &official, err)
		}
	})
	t.Run("missing fields follow the selected protocol", func(t *testing.T) {
		for pass := 0; pass < 2; pass++ {
			got := dp.Point{X: 5, Y: 6}
			// Protobuf's empty message carries the zero values of both int32 fields.
			if err := dp.UnpackFormat(nil, &got, "xpb"); err != nil || got != (dp.Point{}) {
				t.Fatalf("protobuf empty message: %v, %v", got, err)
			}
			for _, format := range []string{"xtbinary", "xtcompact"} {
				got = dp.Point{X: 5, Y: 6}
				before := got
				// STOP is a complete empty Thrift struct, missing both required fields.
				if err := dp.UnpackFormat([]byte{0}, &got, format); err == nil || got != before {
					t.Fatalf("%s missing required fields: %v, %v", format, got, err)
				}
			}
			if _, err := dp.PackFormat(&dp.Batch{}, "dpcsv"); err == nil {
				t.Fatal("nested Batch unexpectedly accepted as flat CSV")
			}
		}
	})
	t.Run("alternating formats after failed reads", func(t *testing.T) {
		original := dp.Point{X: -17, Y: 300}
		formats := []string{"dppack", "xpb", "xtbinary", "xtcompact", "dpjson", "dpcsv"}
		wires := make(map[string][]byte)
		for _, format := range formats {
			wire, err := dp.PackFormat(&original, format)
			if err != nil {
				t.Fatal(format, err)
			}
			wires[format] = append([]byte(nil), wire...)
		}
		// Exercise all ordered pairs, including switching formats after a failed read.
		for _, first := range formats {
			for _, second := range formats {
				got := dp.Point{X: 91, Y: -32}
				if err := dp.UnpackFormat(wires[first], &got, first); err != nil || got != original {
					t.Fatalf("%s initial read: %v, %v", first, got, err)
				}
				if err := dp.UnpackFormat([]byte{0x80}, &got, first); err == nil || got != original {
					t.Fatalf("%s failed read modified destination or succeeded: %v, %v", first, got, err)
				}
				wire, err := dp.PackFormat(&got, second)
				if err != nil || !bytes.Equal(wire, wires[second]) {
					t.Fatalf("%s -> %s wire changed: %x, %v", first, second, wire, err)
				}
				got = dp.Point{}
				if err := dp.UnpackFormat(wire, &got, second); err != nil || got != original {
					t.Fatalf("%s -> %s final read: %v, %v", first, second, got, err)
				}
			}
		}
	})
	t.Run("protobuf integer boundaries and malformed input", func(t *testing.T) {
		want := dp.Point{X: -2147483648, Y: 2147483647}
		wire, err := dp.PackFormat(&want, "xpb")
		if err != nil {
			t.Fatal(err)
		}
		var reference pb.Point
		if err := proto.Unmarshal(wire, &reference); err != nil || reference.X != want.X || reference.Y != want.Y {
			t.Fatalf("official decode: %v, %v", &reference, err)
		}
		// Unknown varint field followed by a duplicate X; the last X wins.
		wire = append(wire, 0x78, 0x01, 0x08, 0x09)
		var got dp.Point
		if err := dp.UnpackFormat(wire, &got, "xpb"); err != nil || got.X != 9 || got.Y != want.Y {
			t.Fatalf("unknown/duplicate fields: %v, %v", got, err)
		}
		before := got
		if err := dp.UnpackFormat(append(wire, 0x10, 0x80), &got, "xpb"); err == nil || got != before {
			t.Fatalf("truncated varint: %v, %v", got, err)
		}
		// Continue past the low 32 bits. The next tag must stay unread, and
		// an overflowing tenth byte must reject the whole record atomically.
		for width := 5; width <= 10; width++ {
			field := append([]byte{0x08}, bytes.Repeat([]byte{0xff}, width-1)...)
			field = append(field, 1, 0x10, 7)
			var ref pb.Point
			if err := proto.Unmarshal(field, &ref); err != nil {
				t.Fatal(err)
			}
			if err := dp.UnpackFormat(field, &got, "xpb"); err != nil || got.X != ref.X || got.Y != ref.Y {
				t.Fatalf("%d-byte int32: %v, %v", width, got, err)
			}
		}
		before = got
		overflow := append([]byte{0x08}, bytes.Repeat([]byte{0xff}, 9)...)
		if err := dp.UnpackFormat(append(overflow, 2), &got, "xpb"); err == nil || got != before {
			t.Fatalf("overflowing int32: %v, %v", got, err)
		}
	})

	for _, shape := range []string{"Point", "Event", "Batch"} {
		d, newD, p, thriftValue, newThrift := models(shape)
		t.Run(shape+"/protobuf", func(t *testing.T) {
			official, err := proto.Marshal(p)
			if err != nil {
				t.Fatal(err)
			}
			decoded := newD()
			if err = dp.UnpackFormat(official, decoded, "xpb"); err != nil || !reflect.DeepEqual(d, decoded) {
				t.Fatalf("protobuf -> Go: %v", err)
			}
			wire, err := dp.PackFormat(d, "xpb")
			if err != nil {
				t.Fatal(err)
			}
			got := p.ProtoReflect().New().Interface()
			if err = proto.Unmarshal(wire, got); err != nil || !proto.Equal(p, got) {
				t.Fatalf("Go -> protobuf: %v", err)
			}
		})
		for _, format := range []string{"xtbinary", "xtcompact"} {
			t.Run(shape+"/"+format, func(t *testing.T) {
				s, r := thrift.NewTSerializer(), thrift.NewTDeserializer()
				if format == "xtcompact" {
					s.Protocol = thrift.NewTCompactProtocolConf(s.Transport, nil)
					r.Protocol = thrift.NewTCompactProtocolConf(r.Transport, nil)
				}
				official, err := s.Write(context.Background(), thriftValue)
				if err != nil {
					t.Fatal(err)
				}
				decoded := newD()
				if err = dp.UnpackFormat(official, decoded, format); err != nil || !reflect.DeepEqual(decoded, d) {
					t.Fatalf("Thrift -> Go: %v", err)
				}
				wire, err := dp.PackFormat(d, format)
				if err != nil {
					t.Fatal(err)
				}
				got := newThrift()
				if err = r.Read(context.Background(), got, wire); err != nil || !reflect.DeepEqual(got, thriftValue) {
					t.Fatalf("Go -> Thrift: %v", err)
				}
			})
		}
	}
}

func BenchmarkSameWireDecode(b *testing.B) {
	for _, shape := range []string{"Point", "Event", "Batch"} {
		all := codecs(shape)
		for _, encoder := range all {
			if encoder.name != "protobuf" && encoder.name != "xpb" {
				continue
			}
			wire, err := encoder.pack()
			if err != nil {
				b.Fatal(err)
			}
			for _, decoder := range all {
				if decoder.name != "protobuf" && decoder.name != "xpb" {
					continue
				}
				b.Run(shape+"/"+encoder.name+"/"+decoder.name, func(b *testing.B) {
					v, err := decoder.unpack(wire)
					if err != nil || !decoder.equal(v) {
						b.Fatalf("decode mismatch: %v", err)
					}
					b.ReportAllocs()
					b.ResetTimer()
					for i := 0; i < b.N; i++ {
						if _, err := decoder.unpack(wire); err != nil {
							b.Fatal(err)
						}
					}
				})
			}
		}
	}
}
