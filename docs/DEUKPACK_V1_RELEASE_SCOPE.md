# DeukPack release scope

- Current release: see [npm deukpack](https://www.npmjs.com/package/deukpack)
- Input: `.deuk`, `.proto`, `.thrift`
- Output: TypeScript, JavaScript, Python, C#, C++, Rust
- Formats: `dppack`, `xpb` (protobuf), `xtbinary` `xtcompact` (Thrift), `dpjson`, `dpcsv`
- I/O: bytes, stream, file
- Every language × format cell passes the cross-language gate

## Details

- Support matrix: [README](../README.md#support-matrix)
- Scope source of truth: [TARGET_SCOPE.md](public/architecture/TARGET_SCOPE.md)
- Not in scope yet: Excel, Unity (UPM), VS Code extension, DB, Java, Elixir

## Try it

- `npm i -g deukpack`, then [Quick start](../README.md#quick-start)
