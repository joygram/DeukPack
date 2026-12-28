<p align="center"><b>English</b> | <a href="AGENT_SKILL.ko.md">한국어</a></p>

# DeukPack agent skill

- [deukpack](../../skills/deukpack/SKILL.md) → IDL, DTO, codecs
- [dptable](../../skills/dptable/SKILL.md) → CSV, TSV, C# FK batch reads
- [dpsql](../../skills/dpsql/SKILL.md) → SQL, JOIN, aggregate mapping

Start with `/dptable` in Claude Code or `$dptable` in Codex. For SQL aggregates use `/dpsql` or `$dpsql`.

## Ask an agent to update a C# query

> Use the dpsql skill to add zone names to the monster query. Keep monsters with no zone. Reuse our connection pool and verify the results on a test database.

1. Add a LEFT JOIN and a column alias to the SQL property. Rebuild to regenerate C# files.
2. Check a named zone, a database NULL and an empty result separately. An inferred column missing at runtime should yield `SchemaMismatch(2007)` even with zero rows.
3. Connect the existing pool through `IDpSqlPool`. Keep async execution and cancellation in an [external adapter](../../examples/csharp/DpAsyncAdapter.cs).
4. Follow the [DpSql guide](DPSQL.md). Report the database and test results, including the error code, stage and trace ID for any failure.

## Verify a 64-bit ID from Python to Node.js

- Input → player.deuk, outputs → dedicated py/ and js/ folders
- Use Pydantic v2 and Node.js ES modules.

```deuk
namespace Dto
record Player {
  1> required int64 id
}
```

```bash
npx deukpack gen player.deuk --lang python --out py
npx deukpack gen player.deuk --lang javascript --out js
```

```python
from pathlib import Path
from py.dto import Player
from py.dto_codec import PlayerCodec

Path("player.bin").write_bytes(PlayerCodec.pack(Player(id=9007199254740993), "dppack"))
```

```js
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { PlayerCodec } from './js/dto.codec.js';

const bytes = readFileSync('player.bin');
assert.equal(PlayerCodec.unpack(bytes, 'dppack').id, 9007199254740993n);
```

## Install

| Agent | Folder |
|---|---|
| Claude Code | `~/.claude/skills/{deukpack,dptable,dpsql}/` |
| Codex | `~/.codex/skills/{deukpack,dptable,dpsql}/` |
| Gemini CLI | `~/.gemini/skills/{deukpack,dptable,dpsql}/` |

- `npm i deukpack`, global or project → registered automatically
- Goes to the agents present in your home; none found = all three
- Register again: `deukpack skill`
- Skip at install: `DEUKPACK_NO_SKILL=1`

## How the agent learns it is there

| When | What it prints |
|---|---|
| `npm i deukpack` | folders, then `tell your agent: "use the deukpack skill"` |
| `deukpack --help` | AI agents block: skill name, contents, SKILL.md path |
| `deukpack gen` | use the skill for codec calls; never edit output |

- An agent without skill support reads the SKILL.md path that `--help` prints

## What the skill covers

| Part | Content |
|---|---|
| When to use | shared schema, compact binary, protobuf or Thrift bytes |
| IDL | fields, `required` `optional`, scalars, collections, enums |
| Generate | `deukpack gen`, `deukpack.json`, `--no-serializer` |
| Codec calls | pack and unpack: TS, JS, Python, C#, C++, Rust, Go |
| pydantic | `python.models`, `python.native` |
| Formats | `dppack` `xpb` `xtbinary` `xtcompact` `dpjson` `dpcsv` |
| Rules that bite | field ids, generated files, `xpb` and `dpcsv` limits |
| DpSql | [C# query generation](DPSQL.md) for SQLite, PostgreSQL, MySQL and SQL Server |

## Ask your agent

- "Use the deukpack skill: define Hero and Item, generate TypeScript and C#"
- "Add a `level` field to Hero and regenerate every language"
- "Generate Rust codecs from our existing `schema.proto` with deukpack"
- "Serialize these pydantic models with deukpack dppack instead of JSON"
- "Switch the save file format from dpjson to dppack"
- "Use the deukpack skill to map a C# JOIN. Adapt the existing pool to IDpSqlPool and check NULLs and expired sessions on a test database."

## How the agent works with it

1. Request → the agent edits the `.deuk` (or reads your `.proto` `.thrift`)
2. `deukpack gen` → types and codecs for every language
3. The agent writes logic on the generated types only
4. A wrong field name or type → compile error, not a runtime bug

## Rules the agent keeps

- A field id is the wire identity: never reused, never renumbered
- Generated files are output: change the IDL, regenerate
- Regenerate after every IDL change and every DeukPack update
- `xpb`: records proto3 can express; enum starts at 0
- `dpcsv`: flat records only
