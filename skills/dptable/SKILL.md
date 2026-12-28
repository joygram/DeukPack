---
name: dptable
description: Design DeukPack table relations and typed DpTable reads for CSV, TSV and SQLite. Use for PK and FK migration, sparse groups, packet lists, generated C# JOINs, nested queries and performance regressions.
---

# DpTable

Start at the caller that opens the list. Trace SQL through helpers, properties and callbacks. Choose the read shape before writing the loop.

- Both sides live in tables. Declare the relationship on the source table and generate a joined reader. For two roles pointing to `ItemRow [table:item]`, put `[fk:item.cid]` on both fields. With an index on `shop_cid`, use `ShopRowReader.ByShopCidWithItemRow(source, shopCid)`. Consume each tuple as `(offer, product, currency)`. Keep separate role instances even when the keys match. Never fetch items again from the loop.
- The input is packet or state keys. Use `FindMany` or `By<Field>Many` once per bounded page. For already loaded records, use the generated relationship accessor with an existing dictionary when possible. Keep duplicate positions, nulls and caller order. Retain only state needed by the caller.
- Several rows can match. Check row multiplication and order by the physical key. Keep independent collections separate. For aggregates or narrow projections use a typed DpSql query. Do not hydrate wide records for counts or existence checks.

## Schema and generation

Read the project's actual IDL and build command. Resolve FK targets by registered table name within the same namespace. Validate type and uniqueness. Use an existing `relations` annotation for optional or nonunique joins. Preserve sparse headers through `row_groups` and test repeated IDs and parent changes. Never infer a foreign key from a suffix alone. Reference typed derived fields directly. Avoid parallel relation lists, string key conversion, runtime JSON reparsing and hand-written lookup extensions.

For a new import, draft with `deukpack table schema input.tsv --namespace Game.Data --record Entry --table entries --key slot,owner --out entry.deuk`. Review widths, optionality, leading zeros, field IDs and key order. Run `deukpack table import input.tsv --schema entry.deuk --table entries` before publication.

Regenerate with the project build or `deukpack gen app.deuk --lang csharp --database sql --table-readers shop,item --out generated`. Include all join targets. Inspect emitted signatures. Use the existing IDpSqlSource adapter and native reader when available. Fix generator defects at the source. Remove redundant generated paths and obsolete callers together.

## Verification

Check empty, missing, duplicate and optional keys, page boundaries, group continuations and both roles of self joins. Compare complete results with the old path. Alternate warm runs on identical data and connections. Record SQL calls, median, p95 and allocations. Inspect query plans for scans. Investigate wide repeated columns if SQL calls fall while time or memory rises. Report the measured scope separately from full screen performance.
