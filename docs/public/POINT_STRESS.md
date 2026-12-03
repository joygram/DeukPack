# Go codec diagnosis and checked throughput

## Checked dppack round trips across seven languages

Windows x64, i7-13700K, one worker. After 100,000 warm-up round trips, each language ran five batches of 100,000 for Point(x = −1, y = 256), checking both fields every time. Times are per batch; throughput uses the median batch.

| Language | Min ms | Median ms | Max ms | Round trips/s | Errors / attempts |
|---|---|---|---|---|---|
| TypeScript | 4.171 | 4.186 | 6.304 | 23,891,437 | 0 / 500,000 |
| JavaScript | 4.521 | 4.715 | 7.147 | 21,207,558 | 0 / 500,000 |
| Python | 327.320 | 331.455 | 335.042 | 301,700 | 0 / 500,000 |
| C++ | 4.497 | 4.548 | 4.630 | 21,985,270 | 0 / 500,000 |
| C# | 6.051 | 6.290 | 7.913 | 15,897,746 | 0 / 500,000 |
| Rust | 3.051 | 3.068 | 3.149 | 32,597,712 | 0 / 500,000 |
| Go | 3.566 | 4.099 | 5.112 | 24,396,194 | 0 / 500,000 |

### Go protocol performance

Same two int32 values. Paired metrics are pack / unpack, measured in separate Go benchmarks. Protobuf, Thrift and JSON are comparison implementations. This report measures the 3.1.1 Go dppack codec.

| Go implementation | Wire bytes | Round trips/s | ns/op | Allocated B/op | Allocs/op |
|---|---|---|---|---|---|
| dppack | 17 | 24,396,194 | 27.52 / 19.91 | 32 / 8 | 2 / 1 |
| JSON | 16 | 2,372,704 | 149.1 / 232.6 | 32 / 8 | 3 / 1 |
| protobuf | 14 | 6,052,902 | 106.2 / 115.2 | 104 / 88 | 3 / 3 |
| Thrift-binary | 15 | 4,528,370 | 182.3 / 244.0 | 240 / 240 | 4 / 4 |
| Thrift-compact | 6 | 4,110,997 | 360.5 / 305.3 | 296 / 296 | 5 / 5 |

### Repeated comparison with generated Go implementations

Each cell is the median paired ratio of peer time to dppack time (pack / unpack). Above 1 means dppack was faster. Three runs of ten batches used identical field values.

| Peer | Point | Event | Batch (16 events) |
|---|---|---|---|
| protobuf | 2.77× / 2.35× | 1.68× / 1.18× | 1.43× / 1.18× |
| Thrift-binary | 2.78× / 1.96× | 2.37× / 1.87× | 2.34× / 1.85× |
| Thrift-compact | 2.99× / 1.33× | 2.62× / 1.36× | 2.39× / 1.36× |
| JSON | 6.12× / 7.98× | 6.10× / 6.53× | 5.99× / 6.50× |

All 24 comparisons passed: the median in each run and the lower quartile of the 30 paired ratios exceeded 1. The smallest lower quartile was 1.12× for Batch decoding against protobuf.

Eight Go workers also completed 100,000 nested Bundles round trips and rejected 100,000 truncated inputs in 114.6368 ms. Each rejected decode preserved the previously decoded value.


## Go 3.1.0 → 3.1.1

| Checked Point metric | 3.1.0 | 3.1.1 |
|---|---:|---:|
| Median batch of 100,000 round trips (ms) | 62.886 | 4.099 |
| Pack / unpack (ns/op) | 244.6 / 366.9 | 27.52 / 19.91 |
| Allocated bytes per pack / unpack | 224 / 168 | 32 / 8 |
| Allocations per pack / unpack | 7 / 7 | 2 / 1 |

- In a separate 3.1.0 dppack CPU profile, field metadata parsing accounted for 25.69% of cumulative samples. Splitting struct tags accounted for 48.04% of sampled allocated bytes.
- 3.1.1 emits typed record encoders and ordered decoders, estimates output capacity and bulk-reads fixed-width lists. Reordered and unknown fields use the tagged reader with cached metadata. Point throughput rose 15.34× in this workload.
- 3.1.0 encoded implicit defaults and empty required text/binary fields. The encoder now follows the omission rules and preserves explicit optional zero values.
- 3.1.0 accepted a six-byte field ID and undeclared enum values on both write and read. Regression vectors now check the five-byte uint32 limit and enum membership.
- Interoperability coverage: Point, Flat, Bundles and Tree, filled and sparse, in both directions between Go and six peers (96 cases).

## Inputs and measurement boundaries

- Measured 2026-12-03; Go 1.27.3, Node 22.17.0 for compiled TypeScript and JavaScript, CPython 3.12.10, MSVC 19.51 Release, .NET SDK 11.0.100 Release and rustc 1.96.0 with optimization.
- JSON uses Go encoding/json. Protobuf uses google.golang.org/protobuf v1.36.6 and generated pluginpb.Version with only Major and Minor set (field IDs 1 and 2, both int32). Names differ; values, types and field IDs match.
- Apache Thrift v0.22.0 uses a fresh in-memory transport and Binary or Compact protocol per call with two I32 fields. All five paths include construction of the decoded object. Wire sizes include each encoder’s framing.
- Go ns/op, allocated bytes and allocation counts come from testing.B with a 300 ms target per operation. Each round-trip rate comes from a separate five-batch workload. Batch extrema describe run variation; individual-request percentile latency and peak RSS were not measured.
- Concurrent Bundles uses eight goroutines × 12,500 iterations, nested lists, a map, non-ASCII text and a nested record. Each iteration checks full value equality, rejects one truncated frame and verifies destination integrity. This is a functional concurrency check, not a race-detector run.

## Reproduce on Windows

From the repository root with the above toolchains, CMake and Python with pydantic v2 installed:

```sh
npm ci
npm run build
python scripts/bench/stress/run.py
```

- Select one backend with `python scripts/bench/stress/run.py go`. Protocol comparison dependencies are pinned in the benchmark module and are independent of generated Go applications.
- Raw batches and Go allocation measurements are written to `test-output/point-stress/<language>/results.txt`.
- From the generated Go benchmark directory, profile with `go test -run "^$" -bench BenchmarkPoint/dppack -cpuprofile cpu.out -memprofile mem.out`, then inspect `go tool pprof -top -cum cpu.out` and `go tool pprof -top -alloc_space mem.out`.

## Reproduce the release performance check

- Install thrift 0.23.0, protoc 36.2 and protoc-gen-go v1.36.6. The runner accepts executable paths through THRIFT, PROTOC and PROTOC_GEN_GO. Run `python scripts/bench/stress/legacy/run.py` after building the CLI.
- Generate dppack and Apache Thrift models from the same Thrift file, and protobuf models from a matching proto3 schema. Construct all inputs before timing. Use fresh decoded records and reuse the Apache serializers and deserializers. Use the standard protobuf Marshal and Unmarshal APIs.
- Point has two int32 values. Event includes a 64-bit sequence, UTF-8 name, bool, double, 64-byte payload, five signed samples and an optional retry. Batch holds 16 distinct events with alternating presence. Each codec verifies full decoded equality outside the timed loops.
- One worker, GOMAXPROCS=1, one warm-up batch per shape per run. Rotate codec order each trial. Point uses 300,000 operations per phase, Event 75,000 and Batch 5,000. Three runs of ten measured trials yield 450 samples with separate pack and unpack timings.
- The release criterion applies to each shape, peer and operation. All three per-run median paired ratios and the pooled lower quartile must exceed 1. Results describe these fixtures on this host. Single trials can reverse the ranking.
- [Raw paired measurements](assets/go-3.1.1-legacy.csv) include wire sizes and ns/op. Batch wire sizes were 2,096 bytes (dppack), 1,878 (protobuf), 2,348 (Thrift Binary) and 1,722 (Thrift Compact).
