---
name: dpsql
description: Use DeukPack DpSql to generate typed C#, Python or Node.js queries, map JOIN results, bind SQL parameters and review schema migrations.
---

# DpSql

1. Identify the provider, schema, query source and existing build targets. For plain key lookups and FK batches use dptable.
2. In C# mark a constant static string property with [DpQuery("many")], [DpQuery("one")] or [DpQuery("stream")]. Give JOIN columns distinct aliases and declare computed types with SQL comments such as `-- dp: total int64`. Bind values separately.
3. Run the existing build or `deukpack sql Queries --target sqlite --sqlite schema.db --out obj/queries`. For postgres, mysql or mssql use DPSQL_CONNECTION instead of --sqlite. Never log credentials.
4. Python uses `deukpack sql python Queries --schema game.deuk --out generated`. Node uses `deukpack sql node Players.sql --sqlite game.db --out generated`. Use the application driver and caller-owned transaction.
5. Regenerate and compile consumers after changing aliases. Test empty results, unmatched LEFT JOIN rows, SQL NULL and parameter values against a test database. Dispose streams and never retry failed writes automatically.
6. For schema changes inspect `deukpack sql ddl next.deuk --from previous.deuk --target sqlite --out delta.sql`. Review destructive changes and target database before applying. Keep applied migrations immutable.
