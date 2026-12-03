package deukpack

import (
	"context"
	"encoding/json"
	"fmt"
	"testing"
	"time"

	"github.com/apache/thrift/lib/go/thrift"
	"google.golang.org/protobuf/proto"
	"google.golang.org/protobuf/types/pluginpb"
)

type protocol struct {
	name   string
	pack   func(Point) ([]byte, error)
	unpack func([]byte) (Point, error)
}

func thriftCodec(name string, factory thrift.TProtocolFactory) protocol {
	ctx := context.Background()
	return protocol{name, func(v Point) ([]byte, error) {
		buf := thrift.NewTMemoryBuffer()
		p := factory.GetProtocol(buf)
		if err := p.WriteStructBegin(ctx, "Point"); err != nil {
			return nil, err
		}
		for i, n := range []int32{v.X, v.Y} {
			if err := p.WriteFieldBegin(ctx, []string{"x", "y"}[i], thrift.I32, int16(i+1)); err != nil {
				return nil, err
			}
			if err := p.WriteI32(ctx, n); err != nil {
				return nil, err
			}
			if err := p.WriteFieldEnd(ctx); err != nil {
				return nil, err
			}
		}
		if err := p.WriteFieldStop(ctx); err != nil {
			return nil, err
		}
		if err := p.WriteStructEnd(ctx); err != nil {
			return nil, err
		}
		return buf.Bytes(), p.Flush(ctx)
	}, func(b []byte) (Point, error) {
		var v Point
		buf := thrift.NewTMemoryBuffer()
		buf.Write(b)
		p := factory.GetProtocol(buf)
		if _, err := p.ReadStructBegin(ctx); err != nil {
			return v, err
		}
		for {
			_, kind, id, err := p.ReadFieldBegin(ctx)
			if err != nil {
				return v, err
			}
			if kind == thrift.STOP {
				break
			}
			if kind != thrift.I32 || (id != 1 && id != 2) {
				return v, fmt.Errorf("unexpected field %d", id)
			}
			n, err := p.ReadI32(ctx)
			if err != nil {
				return v, err
			}
			if id == 1 {
				v.X = n
			} else {
				v.Y = n
			}
			if err := p.ReadFieldEnd(ctx); err != nil {
				return v, err
			}
		}
		return v, p.ReadStructEnd(ctx)
	}}
}

func protocols() []protocol {
	return []protocol{
		{"dppack", func(v Point) ([]byte, error) { return Pack(v) }, func(b []byte) (Point, error) { var v Point; e := Unpack(b, &v); return v, e }},
		{"JSON", func(v Point) ([]byte, error) { return json.Marshal(v) }, func(b []byte) (Point, error) { var v Point; e := json.Unmarshal(b, &v); return v, e }},
		{"protobuf", func(v Point) ([]byte, error) { return proto.Marshal(&pluginpb.Version{Major: &v.X, Minor: &v.Y}) }, func(b []byte) (Point, error) {
			var m pluginpb.Version
			e := proto.Unmarshal(b, &m)
			return Point{X: m.GetMajor(), Y: m.GetMinor()}, e
		}},
		thriftCodec("Thrift-binary", thrift.NewTBinaryProtocolFactoryConf(nil)),
		thriftCodec("Thrift-compact", thrift.NewTCompactProtocolFactoryConf(nil)),
	}
}

var sample = Point{X: -1, Y: 256}

func TestStress(t *testing.T) {
	for _, c := range protocols() {
		for batch := 0; batch <= 5; batch++ {
			start := time.Now()
			for i := 0; i < 100000; i++ {
				b, e := c.pack(sample)
				if e != nil {
					t.Fatal(e)
				}
				v, e := c.unpack(b)
				if e != nil || v != sample {
					t.Fatal(c.name, v, e)
				}
			}
			if batch > 0 {
				fmt.Printf("%s %.3f\n", c.name, time.Since(start).Seconds()*1000)
			}
		}
	}
}

func BenchmarkPoint(b *testing.B) {
	for _, c := range protocols() {
		wire, err := c.pack(sample)
		if err != nil {
			b.Fatal(err)
		}
		for _, op := range []string{"pack", "unpack"} {
			b.Run(c.name+"/"+op, func(b *testing.B) {
				b.ReportAllocs()
				for b.Loop() {
					if op == "pack" {
						_, err = c.pack(sample)
					} else {
						_, err = c.unpack(wire)
					}
					if err != nil {
						b.Fatal(err)
					}
				}
				b.ReportMetric(float64(len(wire)), "wire-B")
			})
		}
	}
}
