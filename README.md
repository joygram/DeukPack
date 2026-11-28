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

One machine, one run. Written by `npm run bench -- --write-doc`.

<!-- bench:begin -->
Measured with each language's standard harness: TS, JS = tinybench / Python = pyperf / C++ = Google Benchmark / C# = BenchmarkDotNet / Rust = criterion.

**1. Speed**: dppack operations per second, pack / unpack. Higher = faster

| dppack, ops/s (pack / unpack) | Point | Flat | Bundles | Tree |
|---|---:|---:|---:|---:|
| typescript | 2.38M / 6.51M | 526K / 809K | 164K / 238K | 16K / 27K |
| javascript | 2.65M / 11.3M | 724K / 1.33M | 190K / 311K | 21K / 37K |
| python | 614K / 379K | 104K / 65K | 26K / 17K | 5K / 2K |
| cpp | 16.8M / 20.2M | 7.48M / 4.05M | 2.58M / 444K | 375K / 120K |
| csharp | 23.8M / 20.0M | 5.02M / 3.11M | 1.19M / 658K | 156K / 74K |
| rust | 7.40M / 12.7M | 2.91M / 2.46M | 1.42M / 524K | 275K / 73K |

**2. dppack vs other formats**: ×N = dppack is N times as fast (geometric mean over records). Below ×1 = slower

| dppack speed vs (pack / unpack) | xpb | xtbinary | xtcompact | dpjson |
|---|---:|---:|---:|---:|
| typescript | ×2.2 / ×2.6 | ×1.0 / ×1.0 | ×1.3 / ×1.7 | ×4.7 / ×6.0 |
| javascript | ×2.7 / ×3.6 | ×1.1 / ×1.0 | ×1.4 / ×2.0 | ×5.5 / ×8.0 |
| python | ×1.7 / ×1.8 | ×1.2 / ×1.2 | ×1.4 / ×1.2 | ×2.4 / ×6.3 |
| cpp | ×1.5 / ×1.5 | ×1.3 / ×1.0 | ×1.4 / ×1.1 | ×3.3 / ×4.8 |
| csharp | ×1.5 / ×1.4 | ×1.3 / ×1.0 | ×1.3 / ×1.1 | ×4.0 / ×6.6 |
| rust | ×1.7 / ×1.3 | ×1.0 / ×1.0 | ×1.1 / ×1.1 | ×3.5 / ×6.9 |

**3. Encoded size**: bytes per record. Smaller = less network and disk

| bytes | dppack | xpb | xtbinary | xtcompact | dpjson |
|---|---:|---:|---:|---:|---:|
| Point | 17 | 17 | 15 | 9 | 24 |
| Flat | 130 | 122 | 162 | 83 | 316 |
| Bundles | 596 |  | 722 | 483 | 1215 |
| Tree | 3462 | 2839 | 4849 | 2851 | 7038 |

**4. Memory**: heap bytes per call, pack / unpack, and how many times less than other formats. Smaller = less GC. Python = peak held during the call, others = total allocated

| dppack heap bytes per call (pack / unpack) | Point | Flat | Bundles | Tree |
|---|---:|---:|---:|---:|
| typescript | 715 / 318 | 1K / 1K | 12K / 11K | 47K / 66K |
| javascript | 715 / 316 | 1K / 2K | 12K / 11K | 43K / 67K |
| python | 767 / 1K | 702 / 4K | 1K / 8K | 7K / 105K |
| cpp | 41 / 32 | 154 / 37 | 620 / 2K | 6K / 13K |
| csharp | 400 / 104 | 512 / 312 | 3K / 4K | 12K / 23K |
| rust | 72 / 41 | 520 / 180 | 2K / 3K | 8K / 15K |

| dppack uses N× less memory than (pack / unpack) | xpb | xtbinary | xtcompact | dpjson |
|---|---:|---:|---:|---:|
| typescript | ×3.1 / ×5.4 | ×1.0 / ×1.0 | ×1.4 / ×1.8 | ×2.0 / ×3.7 |
| javascript | ×3.2 / ×5.2 | ×1.0 / ×1.0 | ×1.5 / ×1.8 | ×5.1 / ×3.5 |
| python | ×0.9 / ×1.0 | ×1.1 / ×1.0 | ×0.9 / ×1.0 | ×1.6 / ×1.2 |
| cpp | ×8.3 / ×39 | ×1.3 / ×1.0 | ×2.2 / ×3.1 | ×7.4 / ×11 |
| csharp | ×1.2 / ×1.6 | ×1.2 / ×1.0 | ×0.9 / ×1.2 | ×6.4 / ×5.4 |
| rust | ×1.3 / ×3.3 | ×1.0 / ×1.1 | ×0.8 / ×1.1 | ×2.4 / ×3.7 |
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
