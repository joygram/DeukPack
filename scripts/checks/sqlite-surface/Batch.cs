using System;
using System.Collections.Generic;
using System.Linq;
using Store;
using Sample;

internal static partial class Host
{
    private sealed class BatchSource : IDpSqlSource
    {
        private readonly DpSqlite db;
        public int Calls;
        public BatchSource(DpSqlite db) { this.db = db; }

        public IEnumerable<IEnumerable<KeyValuePair<object, object?>>> Query(string sql, IReadOnlyList<object?> bindings)
        {
            Calls++;
            using var stmt = db.Prepare(sql);
            for (var i = 0; i < bindings.Count; i++) stmt.Bind(i + 1, Convert.ToInt64(bindings[i]));
            while (stmt.Step())
            {
                if (sql.Contains(" LEFT JOIN "))
                {
                    var group = sql.Contains("detail");
                    yield return new Dictionary<object, object?> {
                        ["c4"] = group && stmt.Int64(0) != 1 ? null : stmt.Int64(4),
                        ["c3"] = group && stmt.Int64(0) != 1 ? null : stmt.Int64(3),
                        ["c2"] = stmt.Int64(2), ["c1"] = stmt.Int64(1), ["c0"] = stmt.Int64(0)
                    };
                }
                else if (sql.Contains("shop_line"))
                    yield return new Dictionary<object, object?> { ["id"] = stmt.Int64(0), ["item"] = stmt.Int64(1), ["currency"] = stmt.Int64(2) };
                else yield return new Dictionary<object, object?> { ["cid"] = stmt.Int64(0) };
            }
        }
    }

    private static void BatchChecks()
    {
        using var db = DpSqlite.Open(":memory:");
        db.Execute("CREATE TABLE item(cid INTEGER PRIMARY KEY); INSERT INTO item VALUES(1),(2);" +
            "CREATE TABLE detail(id INTEGER PRIMARY KEY, parent_id INTEGER); INSERT INTO detail VALUES(8,1),(7,1);" +
            "CREATE TABLE shop_line(id INTEGER PRIMARY KEY, item INTEGER, currency INTEGER); INSERT INTO shop_line VALUES(4,2,1),(3,1,2),(1,2,2)");
        var source = new BatchSource(db);
        var joined = ShopLineReader.AllWithItemRow(source);
        Expect(source.Calls == 1 && joined.Count == 3 && joined[1].ViaItem?.Cid == 1 &&
            joined[1].ViaCurrency?.Cid == 2 && !ReferenceEquals(joined[0].ViaItem, joined[0].ViaCurrency), "joined roles");
        source.Calls = 0;
        var details = ShopLineReader.AllWithDetailViaId(source);
        Expect(source.Calls == 1 && details.Select(r => r.ViaId?.Id).SequenceEqual(new int?[] {7, 8, null, null}),
            "group order and unmatched left join");
        var index = new Dictionary<int, ItemRow> { [1] = new ItemRow { Cid = 1 }, [2] = new ItemRow { Cid = 2 } };
        foreach (var count in new[] { 0, 1, 1000 })
        {
            source.Calls = 0;
            var rows = ItemRowReader.FindMany(source, Enumerable.Repeat(1, count).ToArray());
            Expect(rows.Count == count && rows.All(r => r?.Cid == 1) && source.Calls == (count == 0 ? 0 : 1), "duplicate batch " + count);
        }
        source.Calls = 0;
        var boundary = ItemRowReader.FindMany(source, new[] { 1, 2, 1, 2 }, 2);
        Expect(boundary.Count == 4 && source.Calls == 1 && ReferenceEquals(boundary[0], boundary[2]), "exact page and trailing duplicates");
        source.Calls = 0;
        var empty = ItemRowReader.ForShopLineItem(source, new[] { new ShopLine { Item = null } });
        Expect(empty.Count == 1 && empty[0] == null && source.Calls == 0, "null-only FK");
        var lines = new int?[] { 2, null, 1, 2, 7, 2 }.Select(id => new ShopLine { Item = id }).ToArray();
        source.Calls = 0;
        var sql = ItemRowReader.ForShopLineItem(source, lines, 2);
        var memory = ItemRowReader.ForShopLineItem(index, lines);
        Expect(sql.Select(x => x?.Cid).SequenceEqual(new int?[] { 2, null, 1, 2, null, 2 }) &&
            sql.Select(x => x?.Cid).SequenceEqual(memory.Select(x => x?.Cid)) && source.Calls == 2, "nullable FK and page boundary");
        source.Calls = 0;
        var groups = ShopLineReader.ByItemMany(source, new[] { 2, 7, 1, 2 }, 2);
        Expect(groups.Select(g => string.Join(",", g.Select(x => x.Id))).SequenceEqual(new[] { "1,4", "", "3", "1,4" })
            && source.Calls == 2, "ordered groups with duplicates and missing keys");
    }
}
