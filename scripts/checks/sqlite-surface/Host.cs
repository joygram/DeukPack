using System;
using System.Collections.Generic;
using System.IO;
using System.Linq;
using Store;

// Writes and reads real SQLite files through the generated code. Exit 0 = every expectation held.
internal static partial class Host
{
    private static int _checks;
    private static readonly List<string> Problems = new List<string>();

    private static void Expect(bool ok, string what)
    {
        _checks++;
        if (!ok) Problems.Add(what);
    }

    private static void Throws(string says, Action work, string what)
    {
        _checks++;
        try
        {
            work();
            Problems.Add($"{what}: no error");
        }
        catch (DpSqliteError error)
        {
            if (!error.Message.Contains(says)) Problems.Add($"{what}: {error.Message}");
        }
    }

    private static bool Same(Item a, Item b) => ItemCodec.Diff(a, b) is null;
    private static bool Same(Owner a, Owner b) => OwnerCodec.Diff(a, b) is null;

    private static Item Full(long owner, short slot) => new Item
    {
        Owner = owner, Slot = slot, Kind = "검 'a' \"b\"\0z", Shelf = int.MinValue, Open = true, Grade = Grade.Bronze,
        Weight = 0.1, Ratio = 1.5f, Blob = new byte[] { 0, 255, 7 }, Label = "", Mask = uint.MaxValue, Small = 255,
        Made = long.MaxValue, MaybeInt = -1, MaybeFlag = false, MaybeReal = 3.0, MaybeGrade = Grade.Silver,
        MaybeText = new string('글', 5000), MaybeBlob = Array.Empty<byte>(),
    };

    private static int Main(string[] args)
    {
        BatchChecks();
        var file = Path.Combine(args[0], "store.db");
        File.Delete(file);
        using (var db = DpSqlite.Open(file))
        {
            db.Execute("PRAGMA foreign_keys = ON");
            OwnerTable.Create(db);
            ItemTable.Create(db);
            BadgeTable.Create(db);
            ItemTable.Create(db);

            var owner = new Owner { Id = 7, Name = "가나" };
            OwnerTable.Insert(db, owner);
            Expect(Same(owner, OwnerTable.Find(db, 7)!), "a row with an absent optional reads back");
            Expect(OwnerTable.Find(db, 8) is null, "an unknown key finds nothing");
            Expect(OwnerTable.ByName(db, "가나")?.Id == 7, "a unique column finds its row");
            Expect(OwnerTable.ByName(db, "없음") is null, "a unique column finds nothing");

            var full = Full(7, 2);
            var plain = new Item { Owner = 7, Slot = -3, Kind = "k" };
            ItemTable.Insert(db, full);
            ItemTable.Insert(db, plain);
            Expect(Same(full, ItemTable.Find(db, 7, 2)!), "every column type reads back");
            Expect(Same(plain, ItemTable.Find(db, 7, -3)!), "defaults and absent values read back");
            Expect(!Same(full, plain), "control: different rows compare as different");
            Expect(string.Join(",", ItemTable.All(db).Select(one => one.Slot)) == "-3,2", "all rows come in key order");
            Expect(ItemTable.ByKind(db, "k").Count == 1, "an index finds its rows");
            Expect(ItemTable.ByMask(db, uint.MaxValue).Count == 1 && ItemTable.Where(db, "\"mask#2?\" = 0").Count == 1, "a column with a name of its own");
            Expect(ItemTable.ByShelfOpen(db, int.MinValue, true).Count == 1, "an index over two columns finds its rows");
            Expect(ItemTable.Where(db, "weight > ?1", row => row.Bind(1, 0.05)).Count == 1, "a condition with a value finds its rows");

            full.Label = "changed";
            full.MaybeInt = null;
            ItemTable.Upsert(db, full);
            Expect(Same(full, ItemTable.Find(db, 7, 2)!) && ItemTable.All(db).Count == 2, "upsert replaces the row of its key");
            ItemTable.Upsert(db, Full(7, 9));
            Expect(ItemTable.All(db).Count == 3, "upsert adds a row of a new key");
            Expect(ItemTable.Delete(db, 7, 9) && !ItemTable.Delete(db, 7, 9), "delete says whether a row had the key");

            BadgeTable.Upsert(db, new Badge { Grade = Grade.Silver, Row = "r" });
            BadgeTable.Upsert(db, new Badge { Grade = Grade.Silver, Row = "r" });
            Expect(BadgeTable.All(db).Count == 1 && BadgeTable.Find(db, Grade.Silver, "r") != null, "a table of keys only");

            Throws("UNIQUE", () => ItemTable.Insert(db, plain), "a key used twice");
            Throws("FOREIGN KEY", () => ItemTable.Insert(db, Full(99, 1)), "a reference to no row");
            Throws("NOT NULL", () => OwnerTable.Insert(db, new Owner { Id = 9, Name = null! }), "a missing required value");
            Throws("cannot store TEXT", () => db.Execute("UPDATE \"Item\" SET shelf = 'x'"), "a text in an integer column");
            Expect(ItemTable.All(db).Count == 2, "failed writes leave the rows as they were");

            Throws("UNIQUE", () => db.Transaction(() =>
            {
                OwnerTable.Insert(db, new Owner { Id = 10, Name = "x" });
                OwnerTable.Insert(db, new Owner { Id = 10, Name = "y" });
            }), "a transaction that fails");
            Expect(OwnerTable.Find(db, 10) is null, "a failed transaction leaves nothing");
            db.Transaction(() => OwnerTable.Insert(db, new Owner { Id = 10, Name = "x" }));
            Expect(OwnerTable.Find(db, 10) != null, "a transaction keeps its rows");

            // a statement in use is not handed out again
            using (var outer = db.Prepare("SELECT id FROM owners ORDER BY id"))
            using (var inner = db.Prepare("SELECT id FROM owners ORDER BY id"))
            {
                Expect(outer.Step() && inner.Step() && inner.Step() && outer.Int64(0) == 7 && inner.Int64(0) == 10, "two readers of one text");
            }
        }

        using (var db = DpSqlite.Open(file, DpSqliteMode.ReadOnly))
        {
            Expect(ItemTable.All(db).Count == 2, "rows are in the file");
            Throws("readonly", () => OwnerTable.Insert(db, new Owner { Id = 11, Name = "z" }), "a write to a read-only file");
        }

        // a table made elsewhere, without STRICT: values of another type are refused where they are read
        using (var db = DpSqlite.Open(":memory:"))
        {
            db.Execute("CREATE TABLE owners (id INTEGER PRIMARY KEY, name, memo); INSERT INTO owners VALUES (1, 5, NULL), (2, NULL, NULL)");
            Throws("column name holds an integer, not a text", () => OwnerTable.Find(db, 1), "a value of another type");
            Throws("column name holds NULL, not a text", () => OwnerTable.Find(db, 2), "NULL in a required column");
        }
        Throws("unable to open", () => DpSqlite.Open(Path.Combine(args[0], "none", "x.db")), "a path that cannot be opened");

        foreach (var one in Problems) Console.Error.WriteLine($"[sqlite] {one}");
        if (Problems.Count > 0) return 1;
        Console.WriteLine($"[sqlite] rows: {_checks} expectations held");
        return 0;
    }
}
