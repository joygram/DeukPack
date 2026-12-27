<p align="center"><b>English</b> | <a href="DEUK_EXTRAS.ko.md">한국어</a></p>

# `.deuk` extras

- `.deuk` is optional. Everything in DeukPack works without it
- Start from your `.proto` `.thrift`, or `deukpack schema` (TS types, JSON Schema, JSON samples, pydantic)
- Move to `.deuk` when you need one of the features below

## What `.proto` and `.thrift` lack

| Feature | `.deuk` | proto3 | Thrift |
|---|---|---|---|
| Inheritance `extends` | yes | no | no |
| `required` | yes | no | yes |
| Declared field defaults | yes | no | yes |
| `optional` vs implicit | yes | partly | partly |
| 8-bit, 16-bit integers | yes | no | partly |
| Unsigned integers | yes | yes | no |
| `set<T>` | yes | no | yes |
| Collections inside collections | yes | no | yes |
| Enum as map key | yes | no | yes |

## Examples

| Feature | Example |
|---|---|
| Inheritance | [`record Player extends Unit { ... }`](INHERITANCE.md) |
| Required | `1> required string name` |
| Default | `3> int32 count = 1` |
| Enum default | `4> Grade grade = Grade.Silver` |
| Small integers | `5> byte level`, `6> int16 hp` |
| Set | `7> required set<string> tags` |
| Nested collections | `8> required list<list<int64>> grid` |
| Enum-keyed map | `9> required map<Grade, int32> counts` |

## How to adopt

- Keep your current schema; move only the records that need an extra to `.deuk`
- `deukpack schema` drafts a `.deuk` from your types; review its `// infer:` lines
- Agents write and edit `.deuk` through the deukpack skill
- Full grammar: [IDL.md](IDL.md)

## Formats

- `dppack` `xtbinary` `xtcompact` `dpjson` carry every `.deuk` feature
- `xpb`: records proto3 can express (no nested collections, no enum keys)
- `dpcsv`: flat records only
