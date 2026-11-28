# DeukPack

A code generator that turns one IDL into typed objects and serializers.

**Languages:** [English](README.md) · [한국어](README.ko.md)

Made by deuklab. Homepage and manual: [deuklab.com/deukpack](https://deuklab.com/deukpack). npm: `deukpack`.

## Scope

- Input IDL: `.deuk` · `.proto` · `.thrift`
- Output languages: C# · Python · JavaScript · TypeScript · C++
- Output language: Rust
- Formats: DeukPack native (`dppack`) · protobuf-compatible (`xpb`) · Thrift-compatible (`xtbinary` `xtcompact`) · JSON (`dpjson`) · CSV (`dpcsv`)
- I/O: bytes · stream · file
- Source of truth: [docs/public/architecture/TARGET_SCOPE.md](docs/public/architecture/TARGET_SCOPE.md)

## Support matrix

Only cells whose gate (`npm run verify`) passes are listed. An empty cell means unsupported.

<!-- support-matrix:begin -->
| Format | TypeScript | JavaScript | Python | C++ | C# | Rust |
|---|:---:|:---:|:---:|:---:|:---:|:---:|
| `dppack` | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ |
| `xpb` | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ |
| `xtbinary` | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ |
| `xtcompact` | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ |
| `dpjson` | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ |
| `dpcsv` | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ |
<!-- support-matrix:end -->

- Every cell covers bytes, streams and files. `xpb` alone carries one record per input and applies to records proto3 can express
- Check 1, against official implementations in both directions: Apache Thrift, protobufjs, `JSON.parse`, `csv-parse`, and a dppack decoder written separately from the spec
- Check 2, across languages: one language packs, the other five unpack and compare (30 directions × 6 formats)
- Input schemas: fixtures, their proto and thrift conversions, and seed-generated schemas
- Platforms observed: Windows x64 (C++ on MSVC), Linux x64 (C++ on GCC). Clang and macOS are not observed
- Rust: observed on Windows x64 and Linux x64 (cargo 1.75 on the linux build agent)
- Measured performance: [docs/public/BENCHMARK.md](docs/public/BENCHMARK.md)

## Performance

Operations per second, `dppack`, one machine, one run. Written by `npm run bench -- --write-doc`.

<!-- bench:begin -->
| dppack, ops/s (pack / unpack) | Point | Flat | Bundles | Tree |
|---|---:|---:|---:|---:|
| typescript | 2.90M / 12.1M | 643K / 1.20M | 162K / 238K | 20K / 31K |
| javascript | 3.08M / 11.3M | 649K / 1.26M | 167K / 237K | 20K / 31K |
| python | 582K / 359K | 101K / 62K | 25K / 17K | 4K / 2K |
| cpp | 16.9M / 17.8M | 7.18M / 3.56M | 2.46M / 417K | 359K / 112K |
| csharp | 42.6M / 37.9M | 8.44M / 5.73M | 1.74M / 866K | 278K / 115K |
| rust | 8.05M / 13.0M | 2.78M / 2.36M | 1.36M / 530K | 277K / 69K |
<!-- bench:end -->

- Machine, method and every format: [docs/public/BENCHMARK.md](docs/public/BENCHMARK.md)

## AI agents

- `npm i -g deukpack` registers the DeukPack skill at `~/.claude/skills/deukpack/`
- Agents that read Agent Skills (Claude Code and others) then know how to write IDL, generate and call codecs
- Register again: `deukpack skill`. Skip at install: `DEUKPACK_NO_SKILL=1`
- Skill source: [skills/deukpack/SKILL.md](skills/deukpack/SKILL.md)

## IDL example

```deuk
namespace Dto

struct Hero {
  1> required int32 id
  2> required string name
  3> optional float hp
}
```

- Full grammar: [docs/public/IDL.md](docs/public/IDL.md)

## Install

```bash
npm i -g deukpack                  # CLI on PATH: deukpack
npx deukpack --version             # or run without installing
```

- Needs Node.js 18 or later
- The generated code needs no DeukPack package: each output carries its own runtime

## Usage

```bash
deukpack gen hero.deuk --lang csharp,python --out generated
```

- PowerShell: quote the list, `--lang "csharp,python"`

### Using the generated code

One codec per record. `format` = `dppack` `xpb` `xtbinary` `xtcompact` `dpjson` `dpcsv`.

| Language | Pack | Unpack |
|---|---|---|
| TypeScript, JavaScript | `HeroCodec.pack(hero, 'dppack')` | `HeroCodec.unpack(bytes, 'dppack')` |
| Python | `HeroCodec.pack(hero, 'dppack')` | `HeroCodec.unpack(data, 'dppack')` |
| C# | `HeroCodec.Pack(hero, "dppack")` | `HeroCodec.Unpack(bytes, "dppack")` |
| C++ | `Dto::DpPack(hero, "dppack")` | `Dto::DpUnpack(hero, bytes, "dppack")` |
| Rust | `hero.dp_pack("dppack")?` | `Hero::dp_unpack(bytes, "dppack")?` |

- Files: `<idl>.codec.*` holds the codecs, `<idl>.*` the objects
- Python: `<idl>_codec.py`, `<idl>.py`
- C#: the namespace is PascalCase (`namespace Dto` → `Dto`)
- C++: build `dp_serializer.cpp` and `<idl>.codec.cpp` with your sources
- Rust: `mod dp_serializer; mod dp_model; mod dp_codec;` in your crate root

### With a project config

```bash
deukpack init --idl schema/hero.deuk --lang typescript=gen/ts --lang python=gen/py --lang rust=gen/rs
deukpack gen                       # every language deukpack.json names
deukpack gen --config <file>       # another config file
```

- `init` writes `deukpack.json` in the current directory: the IDL, an output directory per language, `--cpp-allocator`, `--no-serializer`
- An existing file is an error; `--force` replaces it
- Paths are relative to `deukpack.json`. An unknown key, an unknown language or empty `languages` is an error
- Each language's output carries its own format runtime: no per-language DeukPack package to install


### Common

- Input: one `.deuk`, `.proto` or `.thrift` file
- `--lang`: `typescript` `javascript` `python` `cpp` `csharp` `rust`; several go to `<out>/<language>/`
- Output: objects, codecs and the format runtime; `--no-serializer` emits objects only
- C++ arena: `--cpp-allocator pmr` makes generated objects use `std::pmr` containers and propagates the memory resource you pass through every nested level. The default stays plain standard containers. Keep one arena per thread or per message
- C# output builds for both netstandard2.1 and the installed .NET runtime, in C# 9 syntax
- Python objects are pydantic v2 models (`pip install "pydantic>=2"`): strict, validated on assignment, integer widths range-checked
- `python.models` in `deukpack.json`: codecs read and write your own pydantic models, no object module
- `python.scalarChoice`: a `bool | int | float | str` field carried as one record
- `python.native: true`: adds a pyo3 crate (`native/`) and `dp_native.py`, the Rust codec over your models
- `python.native` build: cargo, on the machine that runs Python

## Development

```bash
mise install
npm ci
npm run verify                     # every gate
npm run build                      # dist/
npm run dev:install                # this checkout: build, pack, install globally
npm run bench -- --idl <file>      # pack / unpack timings per format, all six languages
npx tsx scripts/compile-gate/serializer-cross.ts   # cross-language data integrity
npx tsx scripts/compile-gate/serializer-gate.ts <language> [--idl <file>] [--fuzz <seed>]
```

- Tool versions: `.tool-versions`
- Gate inputs are fixture schemas, their proto and thrift conversions, and seed-generated ones; `--idl` checks any schema

## Documents

| Kind | Location |
|---|---|
| IDL grammar | [docs/public/IDL.md](docs/public/IDL.md) |
| Scope | [docs/public/architecture/TARGET_SCOPE.md](docs/public/architecture/TARGET_SCOPE.md) |
| Serializer contract | [docs/public/architecture/SERIALIZER_CONTRACT.md](docs/public/architecture/SERIALIZER_CONTRACT.md) |
| Generated object contract | [docs/public/architecture/GENERATED_OBJECT_CONTRACT.md](docs/public/architecture/GENERATED_OBJECT_CONTRACT.md) |
| Format specs | [docs/public/protocol/specs/](docs/public/protocol/specs/) |
| Releases | [releases](https://github.com/joygram/DeukPack/releases) |
| Releasing | [RELEASING.md](RELEASING.md) |
| Document layout | [docs/README.md](docs/README.md) |
| Measured performance | [docs/public/BENCHMARK.md](docs/public/BENCHMARK.md) |
| Naming | [docs/public/IDENTITY.md](docs/public/IDENTITY.md) |
| Support | [SUPPORT.md](SUPPORT.md) |

## Deferred

- Excel integration · Unity (UPM) · VS Code extension · DB · MCP
- Languages: Java, Elixir

## License

Apache License 2.0 — [LICENSE](LICENSE) · [NOTICE](NOTICE). Not an Apache Thrift subproject.

---

Made by deuklab, built together with AI (Claude Code).
