---
name: deukpack
description: Use DeukPack to generate shared DTOs and binary serializers across TypeScript, JavaScript, Python, C#, C++, Rust and Go, preserve int64 IDs across Node.js and Python, or generate typed C#, Python and Node.js SQL queries with DpSql. Supports protobuf and Thrift interoperability.
---

# DeukPack

- Use when: a schema shared across languages, a compact binary wire, protobuf or Thrift bytes
- Use when: existing pydantic models read and written without JSON
- Use when: types or JSON data already exist and need a schema (`deukpack schema`)
- One IDL → objects + codecs per language. Formats: `dppack` `xpb` `xtbinary` `xtcompact` `dpjson` `dpcsv`

## Choose the workflow

- For table keys, imports and FK batch reads, use the dptable skill. For SQL projections and migrations, use dpsql.

- Existing TypeScript types, JSON Schema or Pydantic → inspect existing IDL first. Use `deukpack schema` for initial import. Review field IDs and optionality before generation.
- Shared DTO or binary protocol → use `deukpack gen` for each target or the project config. Preserve field numbers. Compare actual bytes across consumers, including an int64 above 2^53 and absent optional fields.
- C# query result mapping → use DpSql against the target schema. Verify aliases, NULLs and bound parameters. Use an application driver for execution.
- For a single local object with no serialization or SQL mapping need, skip code generation.

## Install

```bash
npm i -g deukpack          # CLI: deukpack, and this skill is registered
deukpack --version
```

- Node.js 18 or later
- Generated code needs no DeukPack package: each output carries its own runtime

## Write the IDL

```deuk
namespace shop

enum Grade {
  Bronze = 0
  Silver = 1
}

record Item {
  1> required string name
  2> optional int32 price
  3> int32 count = 1
  4> Grade grade = Grade.Silver
  5> required list<string> tags
  6> required map<string, Item> parts
}
```

- Field = `<id>> [required | optional] <type> <name> [= default]`
- `required` = must be set. `optional` = can be absent. Neither = implicit, the default stands for absent
- Scalars: `bool`, `sbyte`..`int64`, `byte`..`uint64`, `float`, `double`, `string`, `binary`
- Collections and references: `list<T>`, `set<T>`, `map<K, V>`, other records and enums
- Field ids are the wire identity: never reuse or renumber one
- Write `record`. `struct` is read as the same declaration, for older files
- Enum member: write the name once. Languages get their own convention, json gets snake_case
- Another json rule for the whole schema: `"enumText"` in `deukpack.json` or `--enum-text` (`name` = as written, serde's default)
- A member is a name and a value: a string after the value is a parse error
- Describe a member with a comment above it or at the end of its line (`Gold = 2 // first place`)
- The description is the member's comment in generated code; look it up with `<Enum>Docs` (TS, JS), `<Enum>_DOCS` (Python), `.doc()` (Rust)
- Full grammar: `docs/public/IDL.md` in the repository

## Schema from what already exists

```bash
deukpack schema src/types.ts --out schema/app.deuk --namespace app          # interface, type, enum
deukpack schema api.schema.json --out schema/api.deuk                         # JSON Schema
deukpack schema samples/*.json events.jsonl --out schema/events.deuk          # JSON samples
deukpack schema app.models:Order --out schema/order.deuk --python .venv/bin/python   # pydantic v2
```

- Several sources → one file; a name defined twice differently = error
- Read every `// infer:` line: integer widths, TS `number`, literal unions, renamed keys
- Then `deukpack gen`, and read real data back through `dpjson` to confirm
- Stops on what .deuk cannot hold (unions, mixed sample types): fix the source or split the field
- C#, C++, Rust, Java, Go and other code: no extractor. Write the .deuk yourself:
  - one `record` per class or struct, one `enum` per enum, fields in declaration order = ids 1..n
  - nullable or `Option` = `optional`; collections carry no presence
  - integer width as declared (`int` in C# = `int32`, `long` = `int64`)
  - keep source field names when existing JSON uses them; dpjson keys = field names
  - `deukpack gen` must pass; then compare one real object packed by old and new code

## Generate

```bash
deukpack gen shop.deuk --lang typescript,python,rust --out gen
```

- PowerShell: quote the list, `--lang "typescript,python"`
- Project config: `deukpack init --idl shop.deuk --lang python=gen/py`, then `deukpack gen`
- `--no-serializer` = objects only

## Use the codecs

| Language | Pack | Unpack |
|---|---|---|
| TypeScript, JavaScript | `ItemCodec.pack(item, 'dppack')` | `ItemCodec.unpack(bytes, 'dppack')` |
| Python | `ItemCodec.pack(item, 'dppack')` | `ItemCodec.unpack(data, 'dppack')` |
| C# | `ItemCodec.Pack(item, "dppack")` | `ItemCodec.Unpack(bytes, "dppack")` |
| C++ | `shop::DpPack(item, "dppack")` | `shop::DpUnpack(item, bytes, "dppack")` |
| Go | `data, err := deukpack.Pack(item)` | `err = deukpack.Unpack(data, &item)` |
| Rust | `item.dp_pack("dppack")?` | `Item::dp_unpack(bytes, "dppack")?` |

- Files are named by namespace, not by IDL file: `namespace MyGame.Dto` → `my_game_dto`
- `<ns>.codec.*` codecs, `<ns>.*` objects. Python: `<ns>_codec.py`, `<ns>.py`
- C# namespace is PascalCase (`shop` → `Shop`)
- C++: compile `dp_serializer.cpp` and `<ns>.codec.cpp` with the app
- Go: package `deukpack`, one model file and a byte-slice runtime. Select a format with `PackFormat(value, format)` and `UnpackFormat(data, &target, format)`. Use `New<Record>()` to apply schema defaults.
- Rust: `mod dp_serializer; mod dp_model; mod dp_codec;` in the crate root

## SQL projections

- Python: `deukpack sql python Queries --schema game.deuk --out generated`. Use generated.queries with Pydantic 2 and a caller-owned connection. For SQLite metadata alone, use --sqlite game.db instead of --schema.
- Node.js: `deukpack sql node Players.sql --sqlite game.db --out generated` emits CommonJS and TypeScript declarations.
- Packed records: [storage:dpjson] for JSON text or [storage:dppack] for bytes. Keep serializers enabled. Bind using Python bind_json or bind_pack, or C# ToParameter(). See docs/public/DPSQL.md.
- Existing IDL: `deukpack gen app.deuk --lang csharp --database sql --out gen`. Use DpSql.ReadAll<T>, ReadOne<T>, Read<T> or Map<T>.
- SQL as source: mark constant static string properties with [DpQuery("many")], [DpQuery("one")] or [DpQuery("stream")]. Add a second argument for target-specific SQL.
- Run `deukpack sql Queries --target sqlite --sqlite schema.db --out obj/queries` or import templates/sql-scan/DeukPack.Sql.targets. For postgres, mysql or mssql, use DPSQL_CONNECTION in the environment and omit --sqlite. Never print connection strings.
- Give JOIN columns unique AS names. Declare expression types with a SQL line like `-- dp: total int64`. Bind parameters separately. Test generated calls against the chosen provider.
- Keep query outputs separate from other generated directories. Do not edit inferred queries.deuk.

## DpSql entity migrations (3.5.0)

- `deukpack sql ddl schema.deuk --target sqlite --out initial.sql` or add `--from previous.deuk` for delta SQL.
- `deukpack sql migration add AddPrice next.deuk --from previous.deuk --version 0002 --target postgres --migrator flyway --out migrations`. Omit --from for the first version.
- Choose one of flyway, liquibase, dbmate, wrangler or native per directory. Preserve field ids, previous imports and applied files.
- Review SQL before applying. Verify the connection independently. Consult docs/public/DPSQL.md for runner setup, provider limits and SQLite checks.

## DpSql runtime and validation (3.4.0)

- Implement generated IDpSqlPool for a custom ADO.NET pool or use DpSqlPool callbacks. Rent an exclusive open connection. Validate with a bounded ping. State can stay Open after idle expiry.
- Release on success. Discard failed leases and correlate DpSqlError.TraceId. Never automatically replay writes or transactions. Pass a caller-owned connection and transaction together.
- DpQueries preserves exceptions (DpSql.ErrorOf). DpTryQueries returns Code, Error and Value. Empty one = Ok plus null. Try buffers streams. Dispose lazy enumerators.
- Inspect Error.Stage, Code, SqlState, ProviderCode and CleanupErrors. Avoid logging raw exceptions or credentials. Override IsTimeout for SqlException.Number -2 or MySqlErrorCode.CommandTimeoutExpired.
- Godot 4.8 uses .godot/mono/temp/obj. Test a second build after changing a projection. Check idle expiry, command timeout, interrupted reads and recovery against the target provider.
- See the package docs/public/DPSQL.md for four-provider fixtures and latency methodology. Use dedicated test databases for session termination.

## DpSql column state and external async reads

- Regenerate C# code after upgrading. Raw null parameters now fail binding. Distinguish Unset, CLR Null, DbNull and Value. Use row.NameColumn.SetNull(), IsNull(), Unset() and ToParameter() directly on the row. Pass DBNull.Value explicitly for SQL NULL in a parameter dictionary.
- Inferred projections check column names before reading. SchemaMismatch (2007) differs from an empty successful result.
- Use DpQueryText and DpSql.BindRow from an application adapter. See examples/csharp/DpAsyncAdapter.cs. The caller owns the connection, transaction, cancellation and timing policy.

## DpTable: schema-driven table management and composite keys

- Draft a CSV/TSV table with `deukpack table schema input.tsv --namespace Game.Data --record Entry --table entries --key slot,owner --out entry.deuk`. Use typed headers like `slot:int16`. Review inferred types and keep the IDL as the source of truth.
- Check CLI help for type-row support. For existing tables keep the reviewed entity. Run `deukpack table migrate input.tsv --schema entry.deuk --table entries --out typed.tsv` once, then `deukpack table import typed.tsv --type-row --schema entry.deuk --table entries` for validation. Add `--sqlite` only for an intended insert into an existing database.
- Declare ordered primary and secondary keys with `(key = "slot, owner", index_owner_slot = "owner, slot")`. Run `deukpack table gen entry.deuk --out generated` to generate a typed SQLite manager.
- With existing DpSql code, use `deukpack gen app.deuk --lang csharp --database sql --table-readers entries --out generated`. Readers and SQL projections share generated types, mapping and `IDpSqlSource`. Keep JOIN, aggregate and state-dependent projections in DpSql.
- Before replacing a handwritten lookup, compare DB row order, empty results, duplicate keys and composite binding against the existing call.

## Rows in SQLite (C#)

```deuk
entity Item [table:items] {
  1> [key] required int64 owner
  2> [key] int16 slot
  3> [index] required string kind
  4> optional string memo
}
```

```bash
deukpack gen shop.deuk --lang csharp --out gen --database sqlite     # deukpack.json: "database": "sqlite"
```

```csharp
using var db = DpSqlite.Open("shop.db");
ItemTable.Create(db);
db.Transaction(() => { foreach (var item in items) ItemTable.Upsert(db, item); });
Item? one = ItemTable.Find(db, owner, slot);
List<Item> swords = ItemTable.ByKind(db, "sword");
List<Item> rows = ItemTable.Where(db, "slot > ?1", row => row.Bind(1, 3));
```

- One `entity` = one table. Tags after the field number: `[key]`, `[index]`, `[index:name]`, `[unique]`, `[unique:name]`, `[fk:table.field]`. Use the registered table name, optionally qualified with the same namespace. For `ItemRow [table:item]`, use `[fk:item.cid]`.
- A column is named as its field, or by `[column:"items#2"]`
- `optional` = NULL allowed. Lists, maps, records and `uint64` are not columns: generation stops
- A stored value of another type, or NULL in a column that is not optional, throws `DpSqliteError` with the column name
- The driver is generated. The app brings the native library: `SQLitePCLRaw.lib.e_sqlite3`, or `--sqlite-library <name>`
- `DpSqlite.Attach(handle)` reads through a connection that is already open. One thread per connection
- No migrations: an existing table is left as it is

## Messages and dispatch

```deuk
namespace net
messageHeader common.PacketHeader      // optional line

message<1001> LoginReq { 1> required string id }
message<1002> LoginAck { 1> int32 result }
```

- `message<N> Name { ... }` = a record with a message number. Its bytes are those of the same record
- Generated: enum `MsgId` per namespace (`MsgId.LoginReq = 1001`), plus the record and its codec as usual
- Member names follow each language's enum convention, as every enum does: `MsgId.LoginReq` in TS, JS, C#, `MsgId::LoginReq` in C++ and Rust, `MsgId.LOGIN_REQ` in Python, `MsgIdLoginReq` in Go
- A number used twice in a namespace, or your own `MsgId` there = error
- `messageHeader ns.Header`: every message of that namespace gets `31000> optional Header msgInfo`. No line = no field
- `msgInfo` is inside the body: use it for result codes or trace ids, not for routing
- DeukPack generates no dispatcher, handler or IO. Write them in the project, from this shape:

```ts
import { MsgId, LoginReq, LoginAck } from './gen/net';
import { LoginReqCodec, LoginAckCodec } from './gen/net.codec';

export interface NetHandler<Ctx, R = void> {
  onLoginReq(msg: LoginReq, ctx: Ctx): R;
  onLoginAck(msg: LoginAck, ctx: Ctx): R;
  onUnhandled(msgId: number, ctx: Ctx): R;
}

export function dispatch<Ctx, R>(msgId: number, body: Uint8Array, handler: NetHandler<Ctx, R>, ctx: Ctx): R {
  switch (msgId) {
    case MsgId.LoginReq: return handler.onLoginReq(LoginReqCodec.unpack(body, 'dppack'), ctx);
    case MsgId.LoginAck: return handler.onLoginAck(LoginAckCodec.unpack(body, 'dppack'), ctx);
    default: return handler.onUnhandled(msgId, ctx);
  }
}
```

- One `case` and one handler method per `MsgId` member, in enum order; nothing else in the switch
- A typed `switch`, not a map of registered callbacks: a new message then fails to compile until it is handled
- `Ctx` = the project's session or connection type. `R` = `void`, `Promise<void>`, `Task`: the project's choice
- A side that receives only some messages: an abstract base whose methods call `onUnhandled`, override what arrives
- The caller owns IO: read a frame, take `msgId` and the body bytes from it, call `dispatch`. The frame carries `msgId` outside the body
- Sending: `pack` the message, write `MsgId.<Name>` and the bytes into the project's frame
- Regenerate, then update the dispatcher whenever a message is added or removed

## Existing pydantic models

`deukpack.json`, when the app already has pydantic models of the same shape:

```json
{
  "idl": "schema.deuk",
  "languages": { "python": "gen/py" },
  "python": { "models": ["app.models"], "native": true }
}
```

- `python.models`: codecs read and write those models; no object module is generated
- `python.scalarChoice`: records whose Python form is one `bool | int | float | str` value
- `python.native`: adds a pyo3 crate in `gen/py/native/`; build it with cargo where Python runs
- `"python": { "native": true }` with no `models`: only the crate is generated (module `dp_native_obj`); records are classes over the Rust records (`Point(x=1)`, `p.pack()`, `Point.unpack(data)`), no pydantic

## Pick a format

| Need | Format |
|---|---|
| Smallest and fastest between DeukPack apps | `dppack` |
| Bytes a protobuf reader understands | `xpb` |
| Bytes a Thrift reader understands | `xtbinary`, `xtcompact` |
| Readable text | `dpjson` |
| Spreadsheet rows | `dpcsv` |

## Rules that bite

- `xpb` only for records proto3 can express: no collection directly inside a collection
- `xpb` enums must have 0 as their first member
- `dpcsv` only for flat records
- Collections carry no presence: an empty `optional` list is not written and reads back empty
- An enum field without a default starts at the first member the enum declares
- Regenerate after every IDL change; never edit generated files
