package comparisonbench

import (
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
