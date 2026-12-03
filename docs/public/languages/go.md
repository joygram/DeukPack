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
