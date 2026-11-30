# DeukPack with OpenAPI and JSON Schema

- Starting point: the JSON Schema you already have (OpenAPI component schemas are JSON Schema)
- `deukpack schema <schema.json> --out api.deuk` → a `.deuk` draft; review its `// infer:` lines
- `deukpack gen api.deuk --lang typescript,csharp --out gen` → types and codecs per language
- JSON on the wire: `dpjson`; compact binary: `dppack`; same calls, one argument
- Direct OpenAPI document import: not in the current release

## Other starting points

- TypeScript types, JSON samples, pydantic models: `deukpack schema`
- `.proto`, `.thrift`: read as they are, no conversion
- Guide: [README](../README.md), `.deuk` extras: [DEUK_EXTRAS.md](public/DEUK_EXTRAS.md)
