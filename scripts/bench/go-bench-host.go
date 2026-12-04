package deukpack

import (
	"fmt"
	"os"
	"path/filepath"
	"runtime"
	"sort"
	"testing"
)

type timing struct {
	rate  float64
	bytes int64
}

func measureCodec(op func() error) timing {
	var samples [3]timing
	for i := range samples {
		result := testing.Benchmark(func(b *testing.B) {
			for j := 0; j < b.N; j++ {
				if err := op(); err != nil {
					b.Fatal(err)
				}
			}
		})
		samples[i] = timing{float64(result.N) / result.T.Seconds(), result.AllocedBytesPerOp()}
	}
	sort.Slice(samples[:], func(i, j int) bool { return samples[i].rate < samples[j].rate })
	return samples[1]
}

func TestCodecBenchmark(t *testing.T) {
	stage := os.Getenv("DP_GO_CROSS")
	fmt.Printf("tool\tGo testing.Benchmark\t%s\n", runtime.Version())
	names := make([]string, 0, len(crossRecords))
	for name := range crossRecords {
		names = append(names, name)
	}
	sort.Strings(names)
	for _, name := range names {
		create := crossRecords[name]
		value := create()
		seed, err := os.ReadFile(filepath.Join(stage, "oracle", name+".filled.seed"))
		if err != nil {
			t.Fatal(err)
		}
		if err = Unpack(seed, value); err != nil {
			t.Fatal(name, err)
		}
		proto, thrift, csv := value.(interface{ dpFormats() (bool, bool, bool) }).dpFormats()
		for _, format := range []string{"dppack", "xpb", "xtbinary", "xtcompact", "dpjson", "dpcsv"} {
			if (format == "xpb" && !proto) || ((format == "xtbinary" || format == "xtcompact") && !thrift) || (format == "dpcsv" && !csv) {
				continue
			}
			wire, err := PackFormat(value, format)
			if err != nil {
				t.Fatal(name, format, err)
			}
			if err = UnpackFormat(wire, create(), format); err != nil {
				t.Fatal(name, format, err)
			}
			pack := measureCodec(func() error { _, err := PackFormat(value, format); return err })
			unpack := measureCodec(func() error { return UnpackFormat(wire, create(), format) })
			fmt.Printf("bench\t%s\t%s\t%d\t%.3f\t%.3f\t%d\t%d\n", name, format, len(wire), pack.rate, unpack.rate, pack.bytes, unpack.bytes)
		}
	}
	fmt.Println("done\tgo")
}
