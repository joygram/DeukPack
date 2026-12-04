# Go

Use Go 1.21 or later. Generate into a directory in your Go module. The generated package name is `deukpack`.

```sh
npx deukpack gen schema.deuk --lang go --out gen/dto
```

For a schema with `record Point { 1> required int32 x; 2> required int32 y }`, import the output by its module path. Replace `example.org/game` with the module name in your `go.mod`.

```go
import deukpack "example.org/game/gen/dto"

func roundTrip() (deukpack.Point, error) {
    p := deukpack.NewPoint()
    p.X, p.Y = -1, 256
    data, err := deukpack.Pack(p)
    if err != nil {
        return deukpack.Point{}, err
    }
    var back deukpack.Point
    err = deukpack.Unpack(data, &back)
    return back, err
}
```

| Generated surface | Go representation |
|---|---|
| Records and enums | Exported structs and named int32 constants in `dp_model.go` |
| Defaults | `New<Record>()` applies declared defaults |
| Optional scalars and nested records | Pointers; nil represents absence |
| List, set, map | Slices for lists and sets; Go maps for maps. Supply distinct elements for sets |
| Runtime | `dp_codec.go`, standard library, byte-slice API |
| Model-only generation | `--no-serializer` |

`Unpack` decodes into a temporary value and updates the destination after the entire input succeeds. A generated record alone can be packed or unpacked. The Go backend accepts .deuk, .proto and .thrift as schema inputs. Use `PackFormat(p, "xpb")` and `UnpackFormat(data, &back, "xpb")` for protobuf. Other format names are `dppack`, `xtbinary`, `xtcompact`, `dpjson` and `dpcsv`. CSV accepts flat records; protobuf requires a protobuf-expressible schema, and Thrift field IDs must fit a signed 16-bit integer. All decoders update the destination only on success.

| Format argument | Record on the wire |
|---|---|
| `dppack` | DeukPack binary envelope; also the default of `Pack` and `Unpack` |
| `xpb` | Protobuf message bytes; accepts packed and unpacked repeated scalars |
| `xtbinary` / `xtcompact` | Apache Thrift Binary / Compact struct payload |
| `dpjson` | JSON object; 64-bit integers as decimal strings, binary as base64 |
| `dpcsv` | Header and one data row; quoted empty strings preserve presence |

Go compatibility checks exchange Point, Event and a Batch of 16 events directly with generated Google protobuf and Apache Thrift Go models. The cross-language suite also checks all six formats against the other language backends and independent format readers.

See the [seven-language stress results and Go protocol comparison](../POINT_STRESS.md).

### Go benchmarks

`npm run bench -- --lang go` measures pack and unpack throughput and allocated bytes per operation on the shared serializer fixtures. The default `npm run bench` includes Go. After building the CLI, run `npm run bench:go:compare` to compare the generated codecs with the official Go implementations. The [stress report](../POINT_STRESS.md) lists the required compiler versions.

For the Event fixture, the following values are median nanoseconds per operation with the 3.2.0 generator (three runs of ten trials, 75,000 operations per trial, GOMAXPROCS=1). Lower values are faster. The [raw measurements](../assets/go-3.2.0-codecs.csv) also cover Point and a Batch of 16 events.

| Go codec | Pack ns/op | Unpack ns/op | Reference implementation | Pack ns/op | Unpack ns/op |
|---|---:|---:|---|---:|---:|
| dppack | 89 | 184 | Google protobuf | 144 | 216 |
| xpb | 514 | 963 | Google protobuf | 144 | 216 |
| xtbinary | 464 | 949 | Apache Thrift Binary | 216 | 322 |
| xtcompact | 417 | 939 | Apache Thrift Compact | 228 | 247 |
| dpjson | 3,062 | 4,649 | Go encoding/json | 530 | 1,158 |

The first row compares different wire formats on equivalent records. The remaining rows compare implementations of the corresponding format. CSV is measured on flat records such as Point.

### Binary compatibility projection

The Go generator emits typed field access for xpb, xtbinary and xtcompact, including optional fields, collection elements, map keys and values, and nested records. The two Thrift codecs share the schema traversal and use the selected wire format for field headers, booleans, integers, collection sizes and byte order. Nested compact records start with a fresh field-ID delta and restore the parent delta when encoding resumes. See the [Go compatibility measurements](../BENCHMARK_COMPAT.md).

XT readers consume matching headers in schema order. A required header mismatch leaves the input cursor in place for field-ID dispatch. Optional fields can be absent. The decoder still accepts reordered, duplicate and unknown fields. For numeric lists and sets in xtbinary, it checks the complete fixed-width payload before allocating the result and fills the typed slice by index.
