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

func TestSchemaBoundaries(t *testing.T) {
	p := NewPresence()
	expected := []byte{'D', 'P', 3, 2, 7, 1, 0, 0, 0, 0, 0}
	if data, err := Pack(p); err != nil || !bytes.Equal(data, expected) {
		t.Errorf("implicit default encoded: %x %v", data, err)
	}
	invalid := []byte{'D', 'P', 3, 2, 7, 0x81, 0x80, 0x80, 0x80, 0x80, 0, 0, 0, 0, 0, 0}
	if err := Unpack(invalid, p); err == nil {
		t.Error("accepted six-byte field id")
	}
	if _, err := Pack(Nested{Origin: &Point{}, Grade: Grade(99)}); err == nil {
		t.Error("accepted unknown enum")
	}
	good, err := Pack(Nested{Origin: &Point{}, Grade: GradeGold})
	if err != nil {
		t.Fatal(err)
	}
	good[len(good)-5] = 99
	var back Nested
	if err := Unpack(good, &back); err == nil {
		t.Fatal("decoded unknown enum")
	}
}

func TestReorderedAndUnknownFields(t *testing.T) {
	// y, an unknown string field 99, then x.
	data := []byte{'D', 'P', 3, 2, 7, 2, 0, 1, 0, 0, 13, 99, 2, 'o', 'k', 7, 1, 255, 255, 255, 255, 0}
	got := Point{X: 7, Y: 8}
	if err := Unpack(data, &got); err != nil || got != (Point{X: -1, Y: 256}) {
		t.Fatalf("evolved record: %v %v", got, err)
	}
	prev := got
	if err := Unpack(append(data, 0), &got); err == nil || got != prev {
		t.Fatalf("trailing input changed destination: %v %v", got, err)
	}
}
