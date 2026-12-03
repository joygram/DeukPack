package deukpack

import (
	"fmt"
	"math"
	"os"
	"path/filepath"
	"reflect"
	"strings"
	"testing"
)

func equalField(a, b reflect.Value, tag string) bool {
	if a.Kind() == reflect.Pointer {
		if a.IsNil() || b.IsNil() {
			return a.IsNil() == b.IsNil()
		}
		return equalField(a.Elem(), b.Elem(), tag)
	}
	switch wire(tag) {
	case 15:
		for i := 0; i < a.NumField(); i++ {
			_, t, _, _ := fieldInfo(a.Type().Field(i))
			if !equalField(a.Field(i), b.Field(i), t) {
				return false
			}
		}
		return true
	case 16, 17:
		if a.Len() != b.Len() {
			return false
		}
		used := make([]bool, b.Len())
		for i := 0; i < a.Len(); i++ {
			if wire(tag) == 16 {
				if !equalField(a.Index(i), b.Index(i), tag[1:]) {
					return false
				}
				continue
			}
			found := false
			for j := 0; j < b.Len(); j++ {
				if !used[j] && equalField(a.Index(i), b.Index(j), tag[1:]) {
					used[j] = true
					found = true
					break
				}
			}
			if !found {
				return false
			}
		}
		return true
	case 18:
		if a.Len() != b.Len() {
			return false
		}
		it := a.MapRange()
		for it.Next() {
			v := b.MapIndex(it.Key())
			if !v.IsValid() || !equalField(it.Value(), v, tag[2:]) {
				return false
			}
		}
		return true
	case 11, 12:
		return a.Float() == b.Float() || math.IsNaN(a.Float()) && math.IsNaN(b.Float())
	case 14:
		return string(a.Bytes()) == string(b.Bytes())
	default:
		return reflect.DeepEqual(a.Interface(), b.Interface())
	}
}

func TestFormatCross(t *testing.T) {
	stage := os.Getenv("DP_GO_CROSS")
	out := filepath.Join(stage, "out")
	if err := os.MkdirAll(out, 0755); err != nil {
		t.Fatal(err)
	}
	for name, newRecord := range crossRecords {
		for _, sample := range []string{"filled", "sparse"} {
			stem := name + "." + sample
			want := newRecord()
			seed, err := os.ReadFile(filepath.Join(stage, "oracle", stem+".seed"))
			if err != nil {
				t.Fatal(err)
			}
			if err = Unpack(seed, want); err != nil {
				t.Fatal(stem, err)
			}
			for _, format := range []string{"dppack", "xpb", "xtbinary", "xtcompact", "dpjson", "dpcsv"} {
				key := stem + "." + format
				input, err := os.ReadFile(filepath.Join(stage, "oracle", key))
				if os.IsNotExist(err) {
					continue
				}
				if err != nil {
					t.Fatal(err)
				}
				got := newRecord()
				verdict := "ok"
				if err = UnpackFormat(input, got, format); err != nil {
					verdict = err.Error()
				} else if !equalField(reflect.ValueOf(want), reflect.ValueOf(got), "P") {
					verdict = "field mismatch"
				}
				fmt.Printf("read\t%s\t%s\n", key, strings.ReplaceAll(verdict, "\n", " "))
				data, err := PackFormat(want, format)
				if err != nil {
					t.Fatal(key, err)
				}
				if err = os.WriteFile(filepath.Join(out, key), data, 0644); err != nil {
					t.Fatal(err)
				}
			}
		}
	}
	fmt.Println("done\tgo")
}
