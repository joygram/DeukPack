<p align="center"><img src="docs/public/assets/deukpack-icon.png" alt="Deuki, the DeukPack mascot" width="160"></p>

<p align="center"><b>English</b> | <a href="README.ko.md">한국어</a></p>

<h1 align="center">DeukPack</h1>

<p align="center"><b>Code generation CLI for AI coding agents, Shared DTOs, Binary serialization, C# SQL mapping</b><br>
Skills for Codex, Claude Code and Gemini CLI — <a href="skills/deukpack/SKILL.md">deukpack</a>, <a href="skills/dptable/SKILL.md">dptable</a>, <a href="skills/dpsql/SKILL.md">dpsql</a></p>

## Load items for 100 offers in one query

Suppose 100 offers reference 12 items. Mark `ShopRow.item` with `[fk:item.cid]` and DpTable generates this C# lookup.

```csharp
var items = ItemRowReader.ForShopRowItem(source, offers);
```

- **One query.** The 12 distinct keys fit in the default page of 500. You get 100 positions in offer order, with `null` for missing items.
- **Zero queries with a populated dictionary.** Pass it in place of `source`. Skip the hand-written deduplication and reorder loop.
- **Typed sales totals.** DpSql generates the result type and mapper for a query with `SUM(quantity) AS total`. Rename the alias and regenerate to let the C# compiler flag callers still using the old property.

## When should you use DpTable or DpSql in DeukPack 3.5.7?

- **DpTable** reads a table definition and generates methods to look up and save rows. You can fetch a row by key without writing SQL.
- **DpSql** reads your SQL and database schema and generates a query method and a type for its results. Those results can include totals that no table stores.

[Quick start](#quick-start)    [DpSql example](#sql-query-results-in-c)    [Agent guide](docs/public/AGENT_SKILL.md)

**Python and C#** [Bind a record to one JSON column and read it back as a typed object](docs/public/DPSQL.md)

**Node.js SQLite** [Generate JS queries and TS declarations](docs/public/DPSQL.md)

**[3.5.0 Entity DDL and migrations](docs/public/DPSQL.md)** Flyway, Liquibase, dbmate, Wrangler D1, C# SQLite

## Why use DeukPack?

### Where are the potions? How many are there?

Player 7 has three potions in slot 2 and four in slot 5.

| Question | Tool and input | Result |
|---|---|---|
| What's in slot 2? | DpTable with a `slot, owner` key and `Find(db, 2, 7)` | One slot holding three potions |
| Which slots does this player use? | DpTable's `By…` method generated from the `owner` index | Two rows, one for each slot |
| How many potions does the player have? | DpSql with `SUM(quantity) AS total` filtered to this player and item | One row with `total = 7` |

**Choose by the shape of the result.** DpTable works well when you need the stored rows. Its SQLite manager also generates `Insert` and `Upsert` for saving slots. For a sum over one table or a JOIN that adds item names from another, DpSql generates a C# type and mapper matching the query.

- **Starting from CSV?** Declare types such as `owner:int64` and infer only the remaining columns. Use `string` for codes with significant leading zeros.
- **Already using DpSql?** Add `--table-readers entries` to generate a read-only reader that reuses the row type, mapper and `IDpSqlSource`.

### How can an AI agent check its changes?

- **Before editing**, read the reviewed `.deuk` for types and key order. Even if the CSV starts with `owner`, the declared key puts `slot` first.
- **At build time**, regenerate after renaming a SQL alias. The compiler flags C# callers that still read the old property.
- **Against the database**, test key order. Swapping two arguments of the same type can compile. Put different items at `(2, 7)` and `(7, 2)` and verify which one comes back.

[CSV type rows and schema workflows for JSON and SQL](docs/public/DPSQL.md#choose-a-schema-workflow)

[DpTable and DpSql guide](docs/public/DPSQL.md#dptable-managers-from-csv-or-tsv)

### Save game items directly with definition inheritance

**Pack the bag item as it is and unpack it with the storage codec.** With `BagItem extends StoreItem`, the codec reads the ID, quantity, upgrade level, lock and owner without five manual assignments.

```js
const row = StoreItemCodec.unpack(BagItemCodec.pack(bag, 'dppack'), 'dppack');
const saved = StoreItemCodec.pack(row, 'dppack');
```

The first line gives you the storage row. Use the second when you need storage-only bytes. The bag's display label stays out of the saved file.

**[Tutorial → Save in JS and restore in C#](docs/public/INHERITANCE.md)** Complete schema, Mail branch, Field collisions, Persistence

### Preserve 64-bit IDs across languages

> “Switch player IDs to 64 bits. Make sure Node.js receives the exact ID the Python server sent.”

**Both programs can run successfully while the last digit changes.** Here is what we saw when we sent the same ID two ways.

```text
Python source ID                           9007199254740993
Node.js  JSON.parse("9007199254740993")    9007199254740992
Node.js  dppack → bigint                   9007199254740993n
```

Declare `int64 id` once. DeukPack generates Python and JavaScript models and codecs, using `bigint` in JavaScript. On the next field change, the agent can **rerun the same generator and verify the value across languages**.

## When should an AI coding agent choose DeukPack?

| Task | Input and tool | Check before finishing |
|---|---|---|
| Share DTOs across languages | TypeScript types, JSON Schema or Pydantic → `deukpack schema` | Review field numbers, types and optionality |
| Exchange binary data between services | Shared IDL → `deukpack gen` | Pack in one language, unpack in another and compare values |
| Manage tables with composite keys | Typed CSV/TSV headers and reviewed `.deuk` → DpTable | Check key order, duplicate handling and row order in the database |
| Map JOIN results in C# | SQL property and database schema → [DpSql](docs/public/DPSQL.md) | Build and check NULLs, aliases and bindings against the database |

**Rename a SQL alias and the compiler points to the C# call site.**

```diff
- SELECT m.name, z.name AS zone_name
+ SELECT m.name, z.name AS region_name
```

DpSql regenerates `MonstersRow` during the build. The old `row.ZoneName` access fails with `CS1061`. Change it to `row.RegionName` and the query runs again. [Full example](#sql-query-results-in-c)

### Try this prompt with your agent

```bash
npm i -D deukpack
```

> Use the deukpack skill to define Player in player.deuk with a required int64 id. Generate Python and JavaScript code. Pack 9007199254740993 in Python using dppack, read it in Node.js and assert the original value.

[Quick start](#quick-start)    [Agent workflow](docs/public/AGENT_SKILL.md)    [Seven-language support](#support-matrix)    [Serialization benchmarks](#performance)

[![DeukPack skill, schema inputs, wire compatibility and dppack performance](https://deuklab.com/assets/deuki-deukpack.png)](https://deuklab.com/deukpack/)

## What research and the industry point to

| Study | Finding | Where DeukPack fits |
|---|---|---|
| [Mündler et al., PLDI 2025][r1] | 94% of LLM compile errors are failed type checks | types come from the schema; nothing to guess |
| 〃 | Type constraints alone cut compile errors by over half | generated types constrain the agent |
| [Zhang et al., ISSTA 2025][r2] | Real-world code hallucinations: API, project context | the schema file is the answer key |
| [Spracklen et al., USENIX Sec 2025][r3] | 5.2% to 21.7% of AI-suggested packages do not exist | runtime ships inside; nothing to install |
| [JSONSchemaBench, 2025][r4] | Schema-constrained output: faster, better quality | schema-first is where the field is going |

[r1]: https://arxiv.org/abs/2504.09246
[r2]: https://arxiv.org/abs/2409.20550
[r3]: https://www.usenix.org/conference/usenixsecurity25/presentation/spracklen
[r4]: https://arxiv.org/abs/2501.10868

- Major LLM APIs take JSON Schema for structured output → the schema becomes the contract for AI output
- Agent Skills: the standard for teaching agents a tool → DeukPack ships its skill; agents just run the CLI
- The shift: from "write better prompts" to "give the agent a contract"

## Stop the debt that shows up after you ship

| Debt that comes later | With DeukPack |
|---|---|
| Speed: JSON first, binary rewrite when traffic grows | Format = one argument. `'dpjson'` → `'dppack'`, same calls |
| Languages: hand-port for every new client | one more `--lang` |
| Drift: hand-synced DTOs slowly diverge | edit schema + regenerate is the only path |
| Dependencies: serializer versions per language | runtime ships inside the output |
| AI code: agent-written serializers pile up | serializers belong to the generator |
| Lock-in: remove the tool, everything breaks | output is plain source; it still builds |

## For legacy and for AI-native

| | Legacy system | AI-native project |
|---|---|---|
| Start from | your `.proto` `.thrift` as they are | your types as they are; `.deuk` optional |
| Existing peers | protobuf, Thrift bytes stay compatible | `dppack` at full speed |
| Adopt by | one message, one service at a time | agent edits schema → regenerate |
| Existing code | `--no-serializer`: swap in objects only | generated types are the contract |
| You get | new languages, faster formats, no rewrite | no guessed types, reproducible output |

- Python serializes the pydantic models you already have (`python.models`)
- Generated code carries its runtime → no extra package, no versions to keep in step
- AI-native needs no `.deuk` either: start from `.proto`, or `deukpack schema` on TS types, JSON Schema, pydantic
- `.deuk` only for extras: inheritance, required and defaults, small ints, sets. [`.deuk` extras](docs/public/DEUK_EXTRAS.md)

## Speed: change the format, get the speed

- `dppack` vs protobuf-compatible: pack **×3.3 to ×21**, unpack **×3.2 to ×14** faster
- `dppack` vs JSON: pack **×4.8 to ×37**, unpack **×9.8 to ×26** faster
- Size: a large tree record is 7,038 bytes as JSON, 2,780 as `dppack`
- Harness per language: tinybench, pyperf, Google Benchmark, BenchmarkDotNet, criterion
- Full tables: [Performance](#performance)

## Compatibility: checked, not claimed

- Both directions against official implementations: Apache Thrift, protobufjs, `JSON.parse`, `csv-parse`
- Across seven languages: bytes from one language read by the other six and compared
- 42 directions, across supported formats; only passing cells get ✅. [Support matrix](#support-matrix)

## Where multi-language setups used to break

| Used to break | DeukPack |
|---|---|
| Types written per language | all generated from one schema |
| Missing fields, empty values | `required` `optional` in the schema |
| Integer width, sign | schema width; Python range-checks |
| Serializer library versions | runtime ships inside the output |
| Adding a language | one more `--lang` |

## Where to use it

- Packets between a game server and its clients (Unity C#, web TS)
- Messages between services in different languages (queues, RPC, sockets)
- Save files, caches, logs: data kept as bytes
- DTOs that frontend and backend used to sync by hand

Made by deuklab. Homepage and manual: [deuklab.com/deukpack](https://deuklab.com/deukpack). npm: `deukpack`.

## Quick start

```bash
npm i -D deukpack                  # per project (global CLI: npm i -g deukpack)
npx deukpack gen hero.deuk --lang typescript --out generated
```

`hero.deuk`:

```deuk
namespace Dto

record Hero {
  1> required int32 id
  2> required string name
  3> optional float hp
}
```

`main.ts`:

```ts
import { Hero } from './generated/dto';              // file = namespace (Dto → dto)
import { HeroCodec } from './generated/dto.codec';

const hero = new Hero();
hero.id = 1;
hero.name = 'Deuki';
const bytes = HeroCodec.pack(hero, 'dppack');      // Uint8Array
const back = HeroCodec.unpack(bytes, 'dppack');    // Hero
```

Python: `npx deukpack gen hero.deuk --lang python --out generated` (`pip install "pydantic>=2"`)

```python
from generated.dto import Hero
from generated.dto_codec import HeroCodec

hero = Hero(id=1, name="Deuki")
data = HeroCodec.pack(hero, "dppack")         # bytes
back = HeroCodec.unpack(data, "dppack")       # Hero
```

Other languages:

- [JavaScript](docs/public/languages/javascript.md)
- [C# (Unity)](docs/public/languages/csharp.md)
- [C++](docs/public/languages/cpp.md)
- [Rust](docs/public/languages/rust.md)
- [Go](docs/public/languages/go.md)

- AI agent skill: installed with the package for Claude Code, Codex and Gemini CLI. [AI agents](#ai-agents)
- Node.js 18 or later, for the CLI only
- `generated/` = objects, codecs and their runtime. The app installs nothing else
- Calls per language: [Using the generated code](#using-the-generated-code)

## SQL query results in C#

**[Breaking changes in 3.4.0](docs/public/DPSQL.md)** Regenerate C# output. Pass `DBNull.Value` for SQL NULL. Raw C# `null` parameters now fail binding.

- [Connect the DpSql build plug-in](docs/public/DPSQL.md) to your target schema and supply an ADO.NET driver.
- One SQL property generates `MonstersRow`, `DpQueries.Monsters` and `DpTryQueries.Monsters`.

```csharp
using Dp.Queries;

static class World
{
    [DpQuery("many")]
    public static string Monsters => """
        SELECT m.name, z.name AS zone_name
        FROM monster m LEFT JOIN zone z ON z.id = m.zone_id
        """;

    public static void Show(IDpSqlPool pool)
    {
        foreach (var row in DpQueries.Monsters(pool))
            System.Console.WriteLine($"{row.Name}, {row.ZoneName ?? "—"}");
    }
}
```

- Choose `one` for a single row, `many` for a list or `stream` for lazy reads. Use `--database sql` with an existing IDL.
- `DpQueries` preserves exceptions. `DpTryQueries` returns codes, stages and trace IDs and buffers streams into lists.
- An expired session may still appear Open. Ping in `Validate` to discard a failed connection before executing application SQL.
- [Pool examples, four database failure tests and latency](docs/public/DPSQL.md). npm installation registers the deukpack skill.

### DpSql language support (3.5.3)

| Target | Row models¹ | SQL → query API | External pools and diagnostics | Latency | Recovery |
|---|:---:|:---:|:---:|---|---|
| C# | ✅ | ✅ | ✅ | 4 databases measured | ✅ Tested |
| Node.js (TS and JS) | ✅ | SQLite | — | Unmeasured | Untested |
| Python | ✅ | SQLite, PostgreSQL, MySQL, SQL Server | — | Unmeasured | Untested |
| Go | ✅ | — | — | Unmeasured | Untested |

¹ Models generated from the same inferred result IDL. **Node.js supports synchronous SQLite queries.** A dash means unavailable.

### C# query latency and recovery

| Database | p50 / p95 (µs) | Connection fault | Next call after discard |
|---|---:|---|:---:|
| SQLite | 12.2 / 18.0 | Closed lease | ✅ |
| PostgreSQL | 742.1 / 1046.8 | Idle expiry and active disconnect | ✅ |
| MySQL | 661.4 / 932.3 | Idle expiry and active disconnect | ✅ |
| SQL Server | 930.0 / 1364.9 | Idle and active session termination | ✅ |

Local 3.4.0 sample, 200 calls per database. SQLite counts rows on an open connection. Server calls include checkout, ping, session ID query and release. [Measurement details and language feasibility](docs/public/DPSQL.md)

## Update

```bash
npm i -D deukpack@latest           # per project (global: npm i -g deukpack@latest)
npx deukpack --version
npx deukpack gen                   # regenerate: deukpack.json, or the same gen arguments as before
```

- Regenerate after every update. Generated runtime = the version that wrote it
- Commit the regenerated folder together with the version bump
- Releases and changes: [GitHub releases](https://github.com/joygram/DeukPack/releases)

## Scope

- Input IDL: `.deuk`, `.proto`, `.thrift`
- Output languages: C#, Python, JavaScript, TypeScript, C++
- Output languages: Rust, Go (byte slices)
- Formats: DeukPack native (`dppack`), protobuf-compatible (`xpb`), Thrift-compatible (`xtbinary` `xtcompact`), JSON (`dpjson`), CSV (`dpcsv`)
- I/O: bytes, stream, file
- Source of truth: [docs/public/architecture/TARGET_SCOPE.md](docs/public/architecture/TARGET_SCOPE.md)

## Support matrix

Only cells whose gate (`npm run verify`) passes are listed. An empty cell means unsupported.

<!-- support-matrix:begin -->
| Format | TypeScript | JavaScript | Python | C++ | C# | Rust | Go |
|---|:---:|:---:|:---:|:---:|:---:|:---:|:---:|
| `dppack` | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ |
| `xpb` | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ |
| `xtbinary` | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ |
| `xtcompact` | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ |
| `dpjson` | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ |
| `dpcsv` | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ |
<!-- support-matrix:end -->

### Definition inheritance support

| Check | TypeScript | JavaScript | Python | C++ | C# | Rust | Go |
|---|:---:|:---:|:---:|:---:|:---:|:---:|:---:|
| Generate models and codecs for multilevel inheritance | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ |
| Run bag → storage row | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ |
| Run storage row → bag | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ |

[Sample schema](docs/public/INHERITANCE.md) verified with dppack. All five shared fields survived the round trip. The bag label was omitted.


Go reads and writes all six formats. Cross-language checks use each format where the schema supports it.

- Go covers byte slices; the other six languages cover bytes, streams and files. `xpb` alone carries one record per input and applies to records proto3 can express
- Check 1, against official implementations in both directions: Apache Thrift, protobufjs, `JSON.parse`, `csv-parse`, and a dppack decoder written separately from the spec
- Check 2, across languages: one language packs, the other six unpack and compare (42 directions, across supported formats)
- Input schemas: fixtures, their proto and thrift conversions, and seed-generated schemas
- Platforms observed: Windows x64 (C++ on MSVC), Linux x64 (C++ on GCC). Clang and macOS are not observed
- Rust: observed on Windows x64 and Linux x64 (cargo 1.75 on the linux build agent)
- Measured performance: [docs/public/BENCHMARK.md](docs/public/BENCHMARK.md)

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

[Compatibility codec throughput by language (same wire format)](docs/public/BENCHMARK_COMPAT.md)    [Six-language measurements against native dppack and official libraries](docs/public/BENCHMARK_COMPAT_LANGUAGES.md)    [Compatibility throughput with dppack = 100](docs/public/BENCHMARK_DP_SCORES.md)    [Seven-language compatibility benchmarks and allocation measurements](docs/public/BENCHMARK_SCHEMA_FIELDS.md)    [Updated seven-language comparison against the reference codecs and dppack](docs/public/BENCHMARK_COMPAT_LANGUAGE_REVIEW.md)

In the seven-language comparison, xtbinary and xtcompact each matched or exceeded the reference throughput on all 27 measured model/language pairs in both directions. For xpb, 5 of 21 pairs encoded more slowly and 9 decoded more slowly. The Go rows use the preceding run.

Run `npm run bench:go:compare` for the Go codecs and official libraries. The [Go performance table and samples](docs/public/languages/go.md#go-benchmarks) include the 3.2.0 compatibility codecs.

Same two int32 values. Paired metrics are pack / unpack, measured in separate Go benchmarks. Protobuf, Thrift and JSON are comparison implementations. These timings measure the 3.1.1 dppack codec.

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

Eight Go workers also completed 100,000 nested Bundles round trips and rejected 100,000 truncated inputs in 114.6368 ms. [Methodology and Go implementation findings](docs/public/POINT_STRESS.md)

## Performance

One machine, one run. Written by `npm run bench -- --write-doc`.

<!-- bench:begin -->
**Tools**: each language's standard benchmark harness, the version this run used

| language | harness | runtime | memory |
|---|---|---|---|
| typescript | [tinybench 6.2.5](https://github.com/tinylibs/tinybench) | Node.js v22.17.0 | V8 sampling heap profiler |
| javascript | [tinybench 6.2.5](https://github.com/tinylibs/tinybench) | Node.js v22.17.0 | V8 sampling heap profiler |
| python | [pyperf 2.11.0](https://github.com/psf/pyperf) | CPython 3.14.5 | tracemalloc peak |
| cpp | [Google Benchmark 1.9.1](https://github.com/google/benchmark) | MSVC 195136260 | operator new counter |
| csharp | [BenchmarkDotNet 0.15.8.0](https://github.com/dotnet/BenchmarkDotNet) | .NET 11.0.0 | MemoryDiagnoser |
| rust | [criterion 0.5.1](https://github.com/bheisler/criterion.rs) | rustc 1.96.0 (ac68faa20 2026-05-25) | GlobalAlloc counter |
| go | [Go testing.Benchmark](https://pkg.go.dev/testing#Benchmark) | go1.27.3 | testing.BenchmarkResult.AllocedBytesPerOp |

**1. Speed**: dppack operations per second, pack / unpack. Higher = faster

| dppack, ops/s (pack / unpack) | Point | Flat | Bundles | Tree |
|---|---:|---:|---:|---:|
| typescript | 42.7M / 79.4M | 2.63M / 2.50M | 698K / 556K | 150K / 94K |
| javascript | 41.6M / 78.2M | 2.62M / 2.50M | 704K / 588K | 147K / 103K |
| python | 1.01M / 569K | 272K / 142K | 32K / 20K | 11K / 3K |
| cpp | 32.3M / 54.3M | 16.4M / 9.61M | 3.17M / 540K | 831K / 208K |
| csharp | 57.3M / 82.9M | 12.4M / 13.8M | 2.67M / 1.36M | 431K / 233K |
| rust | 37.0M / 121.8M | 16.2M / 6.37M | 5.70M / 712K | 1.06M / 135K |
| go | 38.4M / 43.1M | 4.63M / 3.95M | 1.47M / 776K | 181K / 106K |

**2. dppack vs other formats**: ×N = dppack is N times as fast (geometric mean over records). Below ×1 = slower

| dppack speed vs (pack / unpack) | xpb | xtbinary | xtcompact | dpjson |
|---|---:|---:|---:|---:|
| typescript | ×22 / ×14 | ×7.9 / ×4.1 | ×9.8 / ×6.7 | ×11 / ×15 |
| javascript | ×21 / ×12 | ×6.9 / ×2.9 | ×8.9 / ×5.5 | ×9.3 / ×15 |
| python | ×4.0 / ×3.2 | ×2.4 / ×1.9 | ×2.9 / ×1.9 | ×4.9 / ×10 |
| cpp | ×3.7 / ×4.0 | ×2.5 / ×2.2 | ×2.8 / ×2.3 | ×6.4 / ×10.0 |
| csharp | ×3.8 / ×5.4 | ×2.7 / ×3.4 | ×3.2 / ×4.0 | ×9.9 / ×20 |
| rust | ×8.0 / ×5.0 | ×4.6 / ×2.7 | ×5.5 / ×3.3 | ×12 / ×8.6 |
| go | ×4.8 / ×4.9 | ×3.8 / ×6.6 | ×3.3 / ×6.7 | ×28 / ×37 |

**3. Encoded size**: bytes per record. Smaller = less network and disk

| bytes | dppack | xpb | xtbinary | xtcompact | dpjson |
|---|---:|---:|---:|---:|---:|
| Point | 17 | 17 | 15 | 9 | 24 |
| Flat | 130 | 122 | 162 | 83 | 316 |
| Bundles | 596 |  | 722 | 483 | 1215 |
| Tree | 2780 | 2839 | 4849 | 2851 | 7038 |

**4. Memory**: heap bytes per call, pack / unpack, and how many times less than other formats. Smaller = less GC. Python = peak held during the call, others = total allocated

| dppack heap bytes per call (pack / unpack) | Point | Flat | Bundles | Tree |
|---|---:|---:|---:|---:|
| typescript | 223 / 40 | 259 / 599 | 7K / 6K | 5K / 25K |
| javascript | 226 / 40 | 269 / 797 | 8K / 6K | 5K / 24K |
| python | 736 / 1K | 685 / 4K | 1K / 8K | 6K / 104K |
| cpp | 17 / 0 | 130 / 5 | 596 / 2K | 3K / 13K |
| csharp | 48 / 72 | 160 / 280 | 624 / 3K | 3K / 21K |
| rust | 17 / 0 | 130 / 26 | 596 / 2K | 3K / 12K |
| go | 24 / 8 | 160 / 192 | 1K / 2K | 6K / 12K |

| dppack uses N× less memory than (pack / unpack) | xpb | xtbinary | xtcompact | dpjson |
|---|---:|---:|---:|---:|
| typescript | ×16 / ×18 | ×2.9 / ×3.1 | ×4.3 / ×5.0 | ×8.8 / ×9.6 |
| javascript | ×16 / ×17 | ×2.7 / ×3.1 | ×4.1 / ×4.9 | ×8.3 / ×9.1 |
| python | ×1.0 / ×1.0 | ×1.2 / ×1.0 | ×1.0 / ×1.0 | ×1.7 / ×1.2 |
| cpp | ×15 / ×46 | ×2.1 / ×2.0 | ×3.5 / ×4.1 | ×12 / ×12 |
| csharp | ×2.2 / ×2.0 | ×1.5 / ×1.2 | ×1.5 / ×1.5 | ×23 / ×6.6 |
| rust | ×4.9 / ×5.4 | ×3.7 / ×2.5 | ×2.8 / ×2.2 | ×8.0 / ×4.6 |
| go | ×2.8 / ×2.3 | ×2.3 / ×3.3 | ×1.5 / ×3.3 | ×15 / ×24 |
<!-- bench:end -->

- Machine, method and every format: [docs/public/BENCHMARK.md](docs/public/BENCHMARK.md)

## AI agents

- `npm i deukpack` (global or project) registers all three skills
- Claude Code `~/.claude/skills/`, Codex `~/.codex/skills/`, Gemini CLI `~/.gemini/skills/`
- Agents present in your home get it; none found = all three
- Agents that read Agent Skills (Claude Code, Codex, Gemini CLI) then know how to write IDL, generate and call codecs
- Register again: `deukpack skill`. Skip at install: `DEUKPACK_NO_SKILL=1`
- Skill source: [skills/deukpack/SKILL.md](skills/deukpack/SKILL.md)
- The CLI tells the agent: `npm i` log, `deukpack --help`, and every `deukpack gen`
- Ask: "Use the deukpack skill: define Hero, generate TypeScript and C#"
- Ask: "Add a `level` field to Hero and regenerate every language"
- Full guide: [docs/public/AGENT_SKILL.md](docs/public/AGENT_SKILL.md)

## IDL example

```deuk
namespace Dto

record Hero {
  1> required int32 id
  2> required string name
  3> optional float hp
}
```

- Full grammar: [docs/public/IDL.md](docs/public/IDL.md)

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
| C++ | `dto::DpPack(hero, "dppack")` | `dto::DpUnpack(hero, bytes, "dppack")` |
| Rust | `hero.dp_pack("dppack")?` | `Hero::dp_unpack(bytes, "dppack")?` |
| Go | `data, err := deukpack.Pack(hero)` | `err := deukpack.Unpack(data, &hero)` |

- Files are named by namespace, not by IDL file: `MyGame.Dto` → `my_game_dto`
- `<ns>.codec.*` holds the codecs, `<ns>.*` the objects. Python: `<ns>_codec.py`, `<ns>.py`
- IDL files sharing a namespace generate one set of files
- C#: the namespace is PascalCase (`namespace Dto` → `Dto`)
- C++: build `dp_serializer.cpp` and `<ns>.codec.cpp` with your sources
- Rust: `mod dp_serializer; mod dp_model; mod dp_codec;` in your crate root

### Schema from existing types and data

```bash
deukpack schema src/types.ts --out schema/app.deuk --namespace app        # TS interface, type, enum
deukpack schema api.schema.json --out schema/api.deuk                       # JSON Schema
deukpack schema samples/*.json events.jsonl --out schema/events.deuk        # JSON samples
deukpack schema app.models:Order --out schema/order.deuk                    # pydantic v2 model
```

- Several sources → one `.deuk`. Field ids = declaration order
- `// infer:` lines = choices to review: integer width, TS `number`, string unions, renamed keys
- Stops on what `.deuk` cannot hold: unions, one key with two types across samples
- String-valued JSON enums stay `string`: dpjson carries enums as integers
- C#, C++, Rust and other code: the agent skill writes the `.deuk`, `deukpack gen` checks it
- `.ts` needs `typescript` in your project; pydantic: `--python <exe>` picks the interpreter

### With a project config

```bash
deukpack init --idl schema/hero.deuk --lang typescript=gen/ts --lang python=gen/py --lang rust=gen/rs
deukpack gen                       # every language deukpack.json names
deukpack gen --config <file>       # another config file
```

- `init` writes `deukpack.json` in the current directory: the IDL, an output directory per language, `--cpp-allocator`, `--enum-text`, `--no-serializer`
- `"enumText"` picks the json text of enum members: `snake_case` by default, `name` for the member as written (see IDL.md)
- An existing file is an error; `--force` replaces it
- Paths are relative to `deukpack.json`. An unknown key, an unknown language or empty `languages` is an error
- Each language's output carries its own format runtime: no per-language DeukPack package to install


### Common

- Input: one `.deuk`, `.proto` or `.thrift` file
- `--lang`: `typescript` `javascript` `python` `cpp` `csharp` `rust` `go`; several go to `<out>/<language>/`
- Go generates package `deukpack`. Use `New<Record>()` for schema defaults, `Pack(record)` and `Unpack(data, &record)` for dppack. Use `PackFormat(record, "xpb")` and `UnpackFormat(data, &record, "xpb")` to select any of the six formats. All use the Go standard library.
- Output: objects, codecs and the format runtime; `--no-serializer` emits objects only
- C++ arena: `--cpp-allocator pmr` makes generated objects use `std::pmr` containers and propagates the memory resource you pass through every nested level. The default stays plain standard containers. Keep one arena per thread or per message
- C# output builds for both netstandard2.1 and the installed .NET runtime, in C# 9 syntax
- Python objects are pydantic v2 models (`pip install "pydantic>=2"`): strict, validated on assignment, integer widths range-checked
- `python.models` in `deukpack.json`: codecs read and write your own pydantic models, no object module
- `python.scalarChoice`: a `bool | int | float | str` field carried as one record
- `python.native: true`: adds a pyo3 crate (`native/`) and `dp_native.py`, the Rust codec over your models
- `python.native: true` without `python.models`: the pyo3 crate alone, module `dp_native_obj`, no pydantic
- Native objects: `Point(x=1)`, `p.x`, `p.pack()`, `Point.unpack(data)`; each class holds the Rust record
- `python.native` build: cargo, on the machine that runs Python

## Development

```bash
mise install
npm ci
npm run verify                     # every gate
npm run build                      # dist/
npm run dev:install                # this checkout: build, pack, install globally
npm run bench -- --idl <file>      # pack / unpack timings per format, all seven languages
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

- Excel integration, Unity (UPM), VS Code extension
- Languages: Java, Elixir

## Search by task and start with an AI coding agent

| Search term or task | DeukPack entry point | Verify |
|---|---|---|
| Python to Node.js int64 precision loss | [BigInt round trip](docs/public/AGENT_SKILL.md) | Exact value `9007199254740993n` |
| TypeScript, JSON Schema or Pydantic DTO code generation | [Extract an IDL](#usage) | Review field IDs and optionality, then build the targets |
| Cross-language binary serialization for game packets | [Seven-language support matrix](#support-matrix) | Compare sent and received values |
| Protobuf and Apache Thrift compatible codecs | [Wire format checks](#support-matrix) | Decode the same bytes with the peer implementation |
| C# SQL code generation and typed JOIN results | [DpSql example](#sql-query-results-in-c) | Rename an alias and catch stale property access |
| Stale database connection pool sessions | [IDpSqlPool failure tests](docs/public/DPSQL.md) | Match the discarded lease and query failure by TraceId |

**For Codex, Claude Code and Gemini CLI**

Install with `npm i -D deukpack` and mention the [deukpack skill](skills/deukpack/SKILL.md) by name. If install scripts were skipped, run `npx deukpack skill` to register it.

> Use the deukpack skill. Find this repository’s schema and generation config first. Preserve field IDs and identify source files and generated outputs. After regeneration, decode a payload from the sender on the receiving side and compare the values before and after the change.

## License

Apache License 2.0 — [LICENSE](LICENSE)    [NOTICE](NOTICE). Not an Apache Thrift subproject.

---

Made by deuklab, built together with AI.
