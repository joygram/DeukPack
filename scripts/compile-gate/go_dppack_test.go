package deukpack

import (
	"bytes"
	"testing"
)

func TestPointWire(t *testing.T) {
	wire := []byte{'D', 'P', 3, 2, 7, 1, 0xff, 0xff, 0xff, 0xff, 7, 2, 0, 1, 0, 0, 0}
	point := Point{X: -1, Y: 256}
	data, err := Pack(point)
	if err != nil || !bytes.Equal(data, wire) {
		t.Fatalf("pack: %x, %v", data, err)
	}
	var decoded Point
	if err := Unpack(wire, &decoded); err != nil || decoded != point {
		t.Fatalf("unpack: %v, %v", decoded, err)
	}
	if err := Unpack(wire[:len(wire)-1], &decoded); err == nil {
		t.Fatal("accepted truncated record")
	}
}
