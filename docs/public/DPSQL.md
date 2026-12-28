# Query data with DpSql in Python, C# and Node.js

## Choose a schema workflow

| Input | Start here | Review |
|---|---|---|
| JSON samples, JSONL or JSON Schema | `deukpack schema sample.json --out model.deuk` | Object shape and optional fields. Choose an entity and key separately for table storage. |
| New CSV or TSV | `deukpack table schema` | Draft entity with physical columns, types, field IDs and ordered keys |
| Reviewed entity and incoming data | `deukpack table import` | Values and keys checked against existing field IDs |
| C# `[DpQuery]` SQL property and database schema | DpSql build plugin | SELECT result type and query method. Use a separate DDL migration for database changes. |

### Add a type row to an existing CSV

Type rows, migration and import require DeukPack 3.5.6 or later. Check the installed version with `deukpack --version`.

```csv
owner,slot,label
int64,int16,string
9007199254740993,2,001
```

- Record one names the columns, record two supplies every type, and data starts at record three. TSV uses tabs and literal quotes.
- Only `--type-row` consumes record two as types. Do not combine it with inline headers such as `owner:int64`.
- Supported types are `string bool sbyte byte int16 uint16 int32 uint32 int64 float double`. Use 0 or 1 for bool and string for codes with leading zeros.
- Blank or duplicate keys fail. Empty strings stay empty. Blank optional numbers become NULL. Keep presence and key order in the reviewed entity.
- Run the first command only to draft a missing schema. If the file already contains types on record two, add `--type-row` to that command and skip migration.

```sh
deukpack table schema input.csv --namespace Game.Data --record Entry --table entries --key slot,owner --out entry.deuk
# Review entry.deuk before continuing
deukpack table migrate input.csv --schema entry.deuk --table entries --out typed.csv
deukpack table import typed.csv --type-row --schema entry.deuk --table entries
```

- Migration validates the source and writes a new file of the same format. Import validates by default. Omit `--type-row` for ordinary CSV.
- To append rows, add `--sqlite game.db` to the last command. Requires `node:sqlite`. Checks the existing schema and rolls back the entire insert on conflict.
- In the Node SDK use `DpTable.addTypeRow`, then pass `{ typeRow: true }` to `DpTable.importTable`. Scalar columns only.

## DpTable managers from CSV or TSV

On a record, `[table]` derives a snake_case table name and `[table:item]` selects the physical name `item`. Existing `entity` declarations also register tables. Field attributes `[key]`, `[fk:item.cid]`, `[unique]` and `[index]` require a table. An FK must match the type of a single primary or unique key in the loaded schema.

The full namespace identifies the logical database of a table. Within `namespace game`, both `[fk:item.cid]` and `[fk:game.item.cid]` refer to the local table. The compiler rejects `[fk:user.auth.cid]` even when the target is included. Ordinary records can still carry values across namespaces. Physical table names omit the namespace. The caller chooses the connection.

- New table draft: `deukpack table schema input.tsv --namespace Game.Data --record Entry --table entries --key slot,owner --out entry.deuk`
- Physical columns `owner, slot` map to draft fields `col_1, col_2`. The option `--key slot,owner` produces `key = "col_2, col_1"`. Update key and index references if you rename fields.
- Typed header: `owner:int64`, `slot:int16`, `label:string`. Unannotated columns infer signed integer width, real, or text. Mark identifiers with significant leading zeros or decimal precision as `string`.
- Reviewed entity key: `(key = "slot, owner", index_owner_slot = "owner, slot")`. Key and named lookup order independent of field IDs and declaration order. `unique_<name>` generates a single-row lookup.
- Native C# manager: `deukpack table gen entry.deuk --out generated`. Typed `Find`, `By…`, `Insert`, `Upsert` and `Delete`.
- Read manager with application-owned `IDpSqlSource`: add `--read-only`. Typed `Find`, `All` and `By…` with DpSql row mapping, including split-column projections.
- For single integer or string keys, C# read managers generate `FindMany(source, keys)` and `By<Field>Many(source, keys)`. Unique lookups return a row or null at each input position. Nonunique indexes return a primary-key-ordered list per position, empty for missing keys. This does not infer composite keys or continuations of sparse header rows.
- Given `ItemRow [table:item]` with primary key `cid` and `[fk:item.cid]` on `ShopRow.item`, call `ItemRowReader.ForShopRowItem(source, offers)` to resolve rows in offer order. Pass an existing key dictionary instead of the source for zero SQL. Null optional references retain their positions without a lookup.
- Distinct keys are bound once in pages of 500 by default. Set `pageSize` to fit the connection limit. Duplicate positions share instances, so treat results as read-only. The caller owns the transaction when pages need a consistent snapshot.
- Existing DpSql build: `deukpack gen app.deuk --lang csharp --database sql --table-readers entries,items --out generated`. Select physical table names and generate readers alongside the same rows, mapper and `IDpSqlSource`. Use DpSql declarations for joins, aggregates, and grouped or state-dependent projections.
- Node SDK: `DpTable.draftTableSchema`, `DpTable.importTable`, `DpTable.tablePlan`, `DpTable.generateCsharpManager`. Imports bind signed integers as `bigint`, validate headers/types/duplicate keys before writes, and leave transaction ownership with the application.
- CSV uses quoted cells. TSV CLI uses literal cells. SDK delimiters and quoting are explicit options. Drafts create new IDL files. Keep field IDs in the reviewed IDL after generation.

## Apply schemas to a table row and a JSON column (3.5.3)

Look up a reward by ID and load its items together. The `Reward` entity describes a row. The `Payload` record holds a variable number of items in a single column. The optional `packed_copy` field demonstrates binary storage.

Save this schema as `game.deuk`.

```deuk
namespace game
record ItemStack {
  1> int64 cid
  2> int64 count
}
record Payload {
  1> [columns:"item1, item2, item3"] [split:",*"] list<ItemStack> items
}
entity Reward [table:reward] {
  1> [key] required int64 id
  2> [storage:dpjson] required Payload payload
  3> [storage:dppack] optional Payload packed_copy
}
```

Save this query as `Rewards.sql`.

```sql
SELECT id, payload AS detail, packed_copy FROM reward WHERE id=:id
```

### Bind and read in Python

Run once in an empty directory with Python 3.10+ and Pydantic 2. Skip the DDL step on an existing database.

```sh
deukpack sql ddl game.deuk --target sqlite --out initial.sql
deukpack sql python Rewards.sql --schema game.deuk --out generated
```

```python
import sqlite3
from contextlib import closing
from pathlib import Path
from generated.game import ItemStack, Payload
from generated.queries import Rewards, bind_json, bind_pack

value = Payload(items=[ItemStack(cid=600, count=1), ItemStack(cid=603, count=2)])
with closing(sqlite3.connect("game.db")) as db, db:
    db.executescript(Path("initial.sql").read_text(encoding="utf-8"))
    db.execute("INSERT INTO reward(id, payload, packed_copy) VALUES(?,?,?)",
               (1, bind_json(value), bind_pack(value)))
    row, = Rewards(db, id=1)
    assert row.detail == value == row.packed_copy
    print(row.detail.items[1].cid)
```

- `dpjson` accepts ordinary JSON text with matching field names. It reads numeric or quoted int64 values and writes them as strings. `dppack` binds bytes.
- `None` means SQL NULL. `Payload(items=[])` represents a present record with no items.
- `--schema` analyzes the SELECT against an in-memory SQLite schema. Direct columns retain their codec through aliases. Expressions can lose origin metadata.
- `--sqlite game.db` inspects an existing file read-only. Without the schema, TEXT and BLOB return strings and bytes. A driver may also return a decoded JSON dictionary. The same codec validates its contents.
- Pass a directory for multiple SQL files. Use one SELECT per PascalCase filename, with either `:name` or anonymous `?` bindings.

### Keep CSV input independent of storage

Pass a parsed `csv.DictReader` row after any application-specific normalization. The adapter skips empty cells and follows declaration order.

```python
from generated.dp_cells import read_cells
value = read_cells(Payload, {"item1": "600*1,603*2", "item2": "", "item3": "701*3"})
assert [item.cid for item in value.items] == [600, 603, 701]
```

- For joins, insert one child row per entry in `value.items`. To load all items together, pass `bind_json(value)`.
- For legacy TEXT columns, declare `columns` and `split` directly on the projected row. C# `--database sql` and DDL share these declarations. This mapping is read-only.
- Specify the list separator first and the record separator second. For example, `[split:",*"]` separates items with commas and members with asterisks. Use a packed record when nesting or escaping is necessary.

### C# record parameters

- C# generation rejects fields and SQL column names that normalize to `GetType`. Rename existing `get_type` columns before generating bindings.
- C# `--database sql` treats records that no field references as result rows. List elements and nested payloads remain plain DTOs. Use a separate generation input to query an inner type independently.

Run `deukpack gen game.deuk --lang csharp --database sql --out cs`. Keep codecs enabled. For the native SQLite table API use `--database sqlite`.

```csharp
var reward = new Reward { Payload = value };
cmd.CommandText = "UPDATE reward SET payload=@json WHERE id=1";
cmd.Parameters.AddWithValue("@json", reward.PayloadColumn.ToParameter());
cmd.ExecuteNonQuery();
```

### Python drivers and migration checks

| Database | Python connections | Verified migrations |
|---|---|---|
| SQLite | sqlite3, aiosqlite, SQLAlchemy sync and async | Flyway, Liquibase, dbmate, Wrangler local D1 |
| PostgreSQL | psycopg, SQLAlchemy | Flyway |
| MySQL | PyMySQL, SQLAlchemy | Flyway |
| SQL Server | pyodbc, SQLAlchemy | Flyway |

- Callers own connections and transaction boundaries. Pass a SQLAlchemy Connection. Use `await Rewards_async(conn, id=1)` on async SQLite.
- Server queries must also prepare in SQLite. Regenerate after schema changes and verify aliases, identifiers and returned types on the target database.
- Run `node scripts/verify-sql.cjs --python` and `node scripts/verify-ddl.cjs --tools --python`. The latter uses installed tools to migrate dedicated SQLite files.
- Run `python scripts/verify-python-server.py postgres`, substituting `mysql` or `mssql` for the other servers. Tests use local Podman images, Flyway, SQLAlchemy and the target driver. SQL Server requires prior license acceptance.

## SQLite integer widths in query records (3.5.3)

The scanner reads SQL from C# properties marked with `[DpQuery]`. SQLite identifies the original table and column. The generator matches them to the entity schema before generating the result record and mapper. If `item.cid` is `int32`, `SELECT i.cid AS item_id FROM item i` also yields an `int32` field named `item_id`. No duplicate type hint is needed. The C# mapper checks the range when converting a 64-bit driver value.

```sh
deukpack sql Queries --sqlite game.db --schema tables.deuk --out generated
deukpack sql node Items.sql --sqlite game.db --schema tables.deuk --out generated-node
deukpack sql python Items.sql --sqlite game.db --schema tables.deuk --out generated-python
```

For MSBuild, set `DpSqliteFile` and `DpSqliteSchema`. With only `--schema`, the tool builds the tables in memory. It prepares queries to inspect columns without fetching rows. With only `--sqlite`, SQLite `INTEGER` defaults to `int64`. For expressions without a source column, provide a result hint such as `-- dp: total int64`. Explicit hints take priority over the schema.

## SQLite on Node.js (3.5.2)

- Tested on Node.js 22.17.0. Use one SELECT per PascalCase file and positional `?` bindings.

```sql
-- Players.sql
SELECT p.id, z.title AS zoneName FROM player p
LEFT JOIN zone z ON p.zone_id = z.id WHERE p.id >= ?
```

```sh
deukpack sql node Players.sql --sqlite game.db --out generated
```

```js
import { DatabaseSync } from 'node:sqlite';
import { Players } from './generated/Players.cjs';
const db = new DatabaseSync('game.db');
try {
  console.log(Players(db, 9007199254740993n));
} finally {
  db.close();
}
```

- Outputs CommonJS `Players.cjs` and TypeScript declarations `Players.d.cts` (Node16 or NodeNext resolution).
- INTEGER maps to `bigint`, NULL to `null`, aliases to property names. Annotate expressions with SQL comments such as `-- dp: total int64`.
- Synchronous, all rows, caller-owned connection. Regenerate after alias changes and run `tsc --noEmit` to catch stale references.

## DpSql 3.5.0 DDL and migrations

- Declare tables with `entity`. Preserve field numbers and keep each IDL revision with its imports.
- Use `ddl` for initial SQL or add `--from` for a delta. Existing files are never overwritten.
- The standalone SQLite and PostgreSQL Flyway examples below are independent.

```sh
deukpack sql ddl v1.deuk --target sqlite --out initial.sql
deukpack sql migration check v1.deuk --target sqlite --database existing.db
deukpack sql migration add Init v1.deuk --target postgres --migrator flyway --version 0001 --out migrations
deukpack sql migration add AddPrice v2.deuk --from v1.deuk --target postgres --migrator flyway --version 0002 --out migrations
deukpack sql migration status --target postgres --migrator flyway --out migrations
deukpack sql migration apply --target postgres --migrator flyway --out migrations
deukpack sql migration validate --target postgres --migrator flyway --out migrations
```

| Adapter | Targets | Output | Runner |
|---|---|---|---|
| flyway | sqlite, postgres, mysql, mssql | V0001__Init.sql | FLYWAY_URL, info/migrate/validate |
| liquibase | sqlite, postgres, mysql, mssql | changelog.xml + changes/0001_Init.sql | LIQUIBASE_COMMAND_URL, status/update/validate |
| dbmate | sqlite, postgres, mysql | 0001_Init.sql, up/down | DATABASE_URL, status/migrate --strict |
| wrangler | sqlite (D1) | 0001_Init.sql | --database DB, list/apply --local |
| native | sqlite | 0001_Init.cs | Migration0001.Apply(db) |

### Running tools

- Use a dedicated directory per database and tool. Keep version numbers increasing and fixed width. Install the runner on PATH and configure its connection separately.
- Compare existing schemas before baselining with the chosen runner. No automatic baseline.
- SQLite `check` uses Node 22.13+ and compares managed table options, columns, keys, references and indexes. It excludes triggers and CHECK expressions.
- Run Wrangler from the Worker root with `--out migrations --database DB`. Use Wrangler directly for remote deployments.
- Compile native steps with the generated SQLite driver in the same namespace. Call Apply in order from the first version. Each step checks history and checksum within a transaction.

### Forward changes

- Add tables, optional or defaulted columns, rename by stable field number and change indexes.
- Review removals, type, default, key and foreign key changes manually. Never edit applied files.
- The last generated migration carries a schema fingerprint for comparison with `--from`. Check third-party migrations separately.
- Target MySQL 8.0.13+. Indexed strings use MySQL VARCHAR(191) or SQL Server NVARCHAR(450). Check composite key length limits.
- Forward only. dbmate down fails before removing history. Inspect the live schema after partial MySQL DDL failures.

[한국어 설계와 사용법](DPSQL.ko.md)

Use a query property when SQL determines the result shape. Use an IDL record when you already own the contract. Both paths generate direct C# setters. The optional build plug-in keeps the database drivers out of the standard IDL build.

## DpSql 3.4.0 breaking changes

- **Regenerate C# output.** Rebuild projects using the SQL targets. For existing IDL mappings rerun `deukpack gen`.
- **Bind SQL NULL explicitly.** A raw C# `null` parameter fails with `Bind(2001)`. Pass `DBNull.Value` or call `SetNull()` followed by `ToParameter()`.
- **Check inferred projections.** Missing, extra or duplicate columns return `SchemaMismatch(2007)` even on an empty result.
- **Run async queries in the application.** The [adapter example](../../examples/csharp/DpAsyncAdapter.cs) leaves connection, cancellation and transaction policy with the caller.

## Register queries

```csharp
using Dp.Queries;

static class MonsterSql
{
    [DpQuery("many", "sqlite")]
    public static string Monsters => """
        SELECT m.cid, m.name, z.name AS zone_name
        FROM monster m LEFT JOIN zone z ON z.id = m.zone_id
        WHERE m.level >= @min ORDER BY m.cid LIMIT @take
        """;

    [DpQuery("one")]
    public static string CountMonsters { get; } = """
        -- dp: total int64
        SELECT COUNT(*) AS total FROM monster
        """;
}
```

Use a static string property with a constant expression, a read-only initializer, or an expression-bodied getter. The scanner parses C# using Roslyn. It does not run the application or resolve project-specific conditional compilation symbols. Keep declarations in a dedicated directory, without runtime interpolation. A single property describes one read query.

```csharp
var rows = DpQueries.Monsters(db, new Dictionary<string, object?> {
    ["@min"] = 5, ["@take"] = 10
});
foreach (MonstersRow row in rows) Console.WriteLine(row.ZoneName);
var total = DpQueries.CountMonsters(db)?.Total;
```

The caller owns the open connection and optional transaction. The generated method disposes the command and reader. The default mode and `many` return a list. `one` reads the first row or returns null. Put limits in SQL to restrict server work. `stream` returns an enumerable that executes on iteration. Bind values separately.

## Run the plug-in

- Available since DeukPack 3.3.0. From a checkout run `npm ci` and `npm run build`.
- godot-enhanced 4.8.0 baseline with `Godot.NET.Sdk/4.8.0`, net11.0, Node 24.15.0 and .NET 11 SDK.
- SQLite runtime example uses `Microsoft.Data.Sqlite` 10.0.5.

For an installed package import the target in your C# project and adjust the paths.

```xml
<PropertyGroup>
  <DpSqlSource>$(MSBuildProjectDirectory)/Queries</DpSqlSource>
  <DpSqlTarget>sqlite</DpSqlTarget>
  <DpSqliteFile>$(MSBuildProjectDirectory)/schema.db</DpSqliteFile>
  <DpSqlNamespace>dp.queries</DpSqlNamespace>
</PropertyGroup>
<Import Project="node_modules/deukpack/templates/sql-scan/DeukPack.Sql.targets" />
```

## External pools and diagnostics

- Supply an application pool as `connections`. Rent an exclusive open IDbConnection. Ping returns bool.
- The default check reads State. Supply a driver-specific validate probe for stale idle sockets.
- Success or early disposal calls release. Validation, query or cleanup failure calls discard. Each defaults to Dispose.
- Wire discard to physical invalidation in your provider. A throwing return callback is never called twice.
- Pass transactions directly with their own connection. No automatic retries.

```csharp
var pool = new DpSqlPool(rent: connections.Rent, release: connections.Return,
    discard: connections.Invalidate, validate: connections.Ping, commandTimeout: 10);
var result = DpTryQueries.CountMonsters(pool);
if (result.Error is { } e)
    Console.Error.WriteLine($"{e.TraceId} {e.Query} {(int)e.Code} {e.Stage} {e.ProviderCode}");
else
    Console.WriteLine(result.Value?.Total);
```

### DpSqlCode

- 0 Ok, 1001 Rent, 1002 Connection
- 2001 Bind, 2002 Execute, 2003 Read, 2004 Map
- 2005 Timeout, 2006 Cancelled, 2007 SchemaMismatch, 3001 Release

- Code classifies the failure. Stage locates it. A closed connection during execution gives Connection / Execute.
- Timeout and Cancelled identify TimeoutException and OperationCanceledException. Inspect ProviderCode (DbException.ErrorCode) and Cause for driver-specific errors.
- TraceId identifies one failure. Query names the property. Cause and CleanupErrors may contain sensitive data.
- DpTryQueries and DpSql.TryReadOne/TryReadAll return no value on failure. An empty single result gives Ok and null.
- DpTryQueries buffers streams into lists. DpQueries streams lazily. Inspect the original exception with DpSql.ErrorOf(ex).

## PostgreSQL failure simulation

- Tested with PostgreSQL 17.11, Npgsql 10.0.2 and Godot.NET.Sdk 4.8.0 over a direct connection.
- Set DPSQL_CONNECTION to a test database Npgsql connection string. After building run `mise exec -- node scripts/verify-sql-postgres.cjs`.
- A separate control connection calls pg_terminate_backend only on this run's idle or sleeping session in a dedicated one-slot pool.
- Covers reuse, disconnect recovery, rent and command timeouts, and division by zero during execution and streaming. No application tables required.
- On .NET 5+ inspect Error.SqlState for 22012 (division by zero) or 57P01 (admin shutdown). Nested TimeoutException maps to Timeout.

## MySQL and SQL Server failure simulation

- Build DeukPack first. Podman runs a disposable container on a random loopback port and removes it after the run.
- MySQL 8.4 → `mise exec -- npm install --prefix test-output --no-save mysql2@3` then `mise exec -- node scripts/verify-sql-server.cjs mysql`
- SQL Server 2022 Developer → after license acceptance set ACCEPT_EULA=Y for the test process and run `mise exec -- node scripts/verify-sql-server.cjs mssql`
- Covers property discovery, generation, one/many/stream, external pool reuse, idle and active disconnects, SQL errors, timeouts and recovery.
- Pass a driver predicate as isTimeout to DpSqlPool. Default detection checks TimeoutException throughout the inner exception chain.

```csharp
// MySqlConnector
var mysqlPool = new DpSqlPool(rentMySql, isTimeout: ex =>
    ex is MySqlConnector.MySqlException { ErrorCode: MySqlConnector.MySqlErrorCode.CommandTimeoutExpired });
// Microsoft.Data.SqlClient
var sqlPool = new DpSqlPool(rentSqlServer, isTimeout: ex =>
    ex is Microsoft.Data.SqlClient.SqlException { Number: -2 });
```

## Custom connections

- Pass an implementation of the generated IDpSqlPool to DpQueries, DpTryQueries or DpSql.
- Rent an exclusive open IDbConnection. Validate checks server responsiveness after the state check.
- Release a healthy connection. Discard invalidates a failed lease with its original TraceId. Rent owns cleanup if it throws.
- CommandTimeout defaults to null (driver setting). Override IsTimeout for provider codes. It defaults to false.
- For positional bindings and dictionary rows outside ADO.NET implement IDpSqlSource.Query and call DpQueries.

```csharp
using System;
using System.Data;
using Dp.Queries;

sealed class AppPool(Func<IDbConnection> rent, Action<IDbConnection> release,
    Action<IDbConnection, DpSqlError> invalidate) : IDpSqlPool
{
    public IDbConnection Rent() => rent();
    public int? CommandTimeout => 10;
    public bool Validate(IDbConnection db)
    {
        using var ping = db.CreateCommand();
        ping.CommandText = "SELECT 1";
        ping.CommandTimeout = 2;
        return Convert.ToInt32(ping.ExecuteScalar()) == 1;
    }
    public void Release(IDbConnection db) => release(db);
    public void Discard(IDbConnection db, DpSqlError error) => invalidate(db, error);
}
```

### Idle session failures

- Client State remained Open after a one-second PostgreSQL idle_session_timeout, MySQL wait_timeout and SQL Server KILL.
- A failed ping discards the lease before application SQL. The first call returns Connection (1002). The next rents again. Applications decide whether to retry.
- Dispose stream enumerators with foreach or using. Keep a single explicit connection throughout a transaction.

### Local latency sample (3.4.0)

- Windows, Podman loopback, Godot.NET.Sdk 4.8.0 Debug. Result check, 20 warmups and 200 sequential calls.
- SQLite counts three rows on an open connection. Server samples include rent, SELECT 1, a session ID query and release.
- Database suites ran concurrently. Workloads differ and timings depend on network and load. Avoid ranking databases from these samples.

| DB | p50 µs | p95 µs |
|---|---:|---:|
| SQLite | 12.2 | 18.0 |
| PostgreSQL 17.11 | 742.1 | 1046.8 |
| MySQL 8.4.13 | 661.4 | 932.3 |
| SQL Server 16.00.4335 | 930.0 | 1364.9 |

## Language feasibility beyond C#

- C# properties and SQL files for Node.js and Python share SQLite column analysis, type inference and alias validation.

| Runtime | Verified | Further work |
|---|---|---|
| Node.js | 3.5.2 SQLite JOIN, bigint, NULL and TypeScript alias checks | Promise and AsyncIterable, release on cancellation |
| Python | Four sync databases, async SQLite, record parameters | Async server drivers and recovery |
| Go | Generated struct compilation | database/sql, Scan and NULL handling, context cancellation and Rows.Err |

- Proposed gates → bindings, JOIN, NULL, early termination, stale sessions and recovery on four databases, then comparable p50 and p95 samples.

## godot-enhanced

- Keep the Godot SDK. Put query properties in `Queries/` and adjust the import relative to the project file.
- Debug output → `.godot/mono/temp/obj/Debug/dp-sql/sqlite/`. The target includes these files automatically.
- The target excludes scanner sources under `obj/deukpack-sql/` from game compilation.
- Run `node scripts/verify-sql.cjs` after building DeukPack to check SQLite execution and a second build with a changed projection.

## CLI

Run `dotnet build` once before relying on IDE completion. The target runs before CoreCompile. You can also invoke the plug-in directly.

```sh
deukpack sql Queries --target sqlite --sqlite schema.db --out obj/sqlite
deukpack sql Queries --target postgres --out obj/postgres
deukpack sql Queries --target mysql --out obj/mysql
deukpack sql Queries --target mssql --out obj/mssql
```

Each build selects one target. A property without a target is shared. To implement different dialects, declare properties with the same name in different classes and specify a different target on each. The scanner rejects duplicate active names. Verify equivalent results across builds. The plug-in does not translate SQL.

| Target | Metadata and prerequisites |
|---|---|
| sqlite | Node sqlite prepares the statement on a read-only file and inspects columns. |
| mysql | Install mysql2 in the consuming project. Set DPSQL_CONNECTION to a MySQL URL. The analyzer uses prepare metadata and replaces @name with ? for analysis. Avoid MySQL user variables. |
| postgres | Set DPSQL_CONNECTION to an Npgsql connection string. SchemaOnly retrieves the columns. Declare each parameter on its own SQL line, e.g. `-- param: @min bigint`. |
| mssql | Set DPSQL_CONNECTION to a Microsoft.Data.SqlClient connection string. The analyzer uses sys.sp_describe_first_result_set. Declare variables with lines such as `-- param: @min int`. |

Use a development schema with limited credentials. Server builds need connectivity. Keep secrets in the environment. The SQL itself ships in generated code. The app chooses its own runtime ADO.NET driver.

Give columns distinct identifier aliases. For expressions without a usable type add a line such as `-- dp: total int64`. Hints describe the returned value. Use SQL casts for incompatible values such as dates and high-precision decimals. Inferred fields are optional to accommodate outer joins. The inferred IDL uses result ordinals as field IDs, so keep it local to the query. Use a dedicated generated directory. A changed projection updates the record and a reference to a removed property fails compilation.

## Column state and SQL NULL

| Input | Column.State | IsNull() | ToParameter() |
|---|---|---|---|
| New row, Unset() | Unset | false | Rejected |
| CLR null | Null | false | Rejected |
| SQL NULL, SetNull() | DbNull | true | DBNull.Value |
| Zero, empty string or other value | Value | false | Original value |

```csharp
var row = new MonstersRow();
row.ZoneNameColumn.SetNull();
if (row.ZoneNameColumn.IsNull())
    parameter.Value = row.ZoneNameColumn.ToParameter(); // DBNull.Value
row.ZoneName = "field"; // Value
row.ZoneName = null;    // Null
row.ZoneNameColumn.Unset();
```

- Calling `ToParameter()` on Unset or Null throws `InvalidOperationException` before binding.
- SetNull() on a required column throws DataException. Declared defaults remain visible through the property. Inspect Column.State for presence.
- Column accessors return by ref. Call directly or use a ref local to avoid mutating a copy. A trailing underscore resolves name collisions.
- Missing, extra or duplicate columns on inferred rows fail with SchemaMismatch (2007). Reordering is allowed. A valid empty single result yields Ok and null.
- Names and presence are checked before reading rows. Value conversion failures occur during Map.

## External async adapter

- [DpAsyncAdapter.cs](../../examples/csharp/DpAsyncAdapter.cs) ships as an application example for .NET 7+ using the default Dp.Queries namespace.
- Generated code exposes DpQueryText and DpSql.BindRow. Bind once per result set and map the current row after advancing the reader.
- The caller owns connections, commands, parameters and transactions. The adapter calls the async driver, forwards cancellation and disposes the reader.
- Elapsed time includes consumer processing from enumeration to disposal. Driver exceptions and cancellation propagate to the caller.

```csharp
await using var command = db.CreateCommand();
command.CommandText = DpQueryText.CountMonsters;
await foreach (var row in DpAsyncAdapter.Read<CountMonstersRow>(
    command, nameof(DpQueryText.CountMonsters),
    (query, elapsed) => Console.WriteLine($"{query} {elapsed.TotalMilliseconds:F2} ms"),
    cancellationToken))
    Console.WriteLine(row.Total);
```

- Shared checks cover two open connections, 16 queued requests, cancelled checkout, NULL round trips, duplicate key rollback and subsequent reuse.
- PostgreSQL, MySQL and SQL Server exercise in-flight cancellation. SQLite checks cancellation before execution only.

## Existing IDL and adapters

Run `deukpack gen app.deuk --lang csharp --database sql --out gen` for scalar record or entity projections. Use separate output directories and namespaces for separate generation runs. The existing `--database sqlite` option generates table CRUD.

- `DpSql.ReadAll<T>(db, sql, parameters)`, `ReadOne<T>` and `Read<T>` also accept an existing IDataReader. The caller owns a supplied reader. Column names bind once per enumeration, case-insensitively, honoring column tags.
- Unknown columns are ignored. Missing or NULL required columns, duplicate mapped columns, integer overflow and fractional integers fail. Missing or NULL non-required values retain their initializers. Enums accept a numeric value or IDL name.
- `DpSql.Map<T>(row)` supports string or object key pairs. Implement IDpSqlSource for positional engines such as Godot SQLite. Dictionary rows still incur name lookups. Alias duplicate columns before the engine constructs the dictionary.
- Keep dynamic projections on a dictionary path or split them into stable named queries. Nested object assembly is outside this version.

Run `node scripts/verify-sql.cjs` after building to exercise SQLite mapping, generation, diagnostics and recompilation.
