using Game;
using Microsoft.Data.Sqlite;
using System.Data;

static void Check(bool ok)
{
    if (!ok) throw new Exception("SQL mapping failed");
}
static void Reject(Action run)
{
    try { run(); }
    catch (DataException) { return; }
    throw new Exception("Expected invalid SQL result");
}
using var db = new SqliteConnection("Data Source=:memory:");
db.Open();
using var cmd = db.CreateCommand();
cmd.CommandText = """
    CREATE TABLE monster(id INTEGER, name TEXT, level INTEGER);
    INSERT INTO monster VALUES (1,'a',2),(2,'b',4),(3,'c',4),(4,'d',8);
    """;
cmd.ExecuteNonQuery();
cmd.CommandText = """
    SELECT name, id AS cid, NULL AS hp, level, 'Silver' AS grade, X'0102' AS icon, 9 AS extra
    FROM monster WHERE level >= @min ORDER BY level DESC, id LIMIT @take OFFSET @skip
    """;
cmd.Parameters.AddWithValue("@min", 4);
cmd.Parameters.AddWithValue("@take", 2);
cmd.Parameters.AddWithValue("@skip", 1);
using (var reader = cmd.ExecuteReader())
{
    var rows = DpSql.ReadAll<Monster>(reader);
    Check(rows.Count == 2 && rows[0].Cid == 2 && rows[1].Cid == 3);
    Check(rows[0].Name == "b" && rows[0].Grade == Grade.Silver && rows[0].Level == 4);
    Check(rows[1].Hp == null && rows[1].Icon is [1, 2]);
}
cmd.Parameters.Clear();
cmd.CommandText = "SELECT COUNT(*) AS total_count FROM monster WHERE level > 2";
using (var reader = cmd.ExecuteReader()) Check(DpSql.ReadOne<Total>(reader)?.TotalCount == 3);
cmd.CommandText = "SELECT id AS cid FROM monster ORDER BY id LIMIT 2";
using (var reader = cmd.ExecuteReader())
{
    Check(DpSql.ReadOne<Monster>(reader)?.Level == 7);
    Check(DpSql.Read<Monster>(reader).Single().Cid == 2);
    Check(DpSql.ReadOne<Monster>(reader) == null);
}
foreach (var sql in new[] { "SELECT name FROM monster LIMIT 0", "SELECT 1 AS cid, 2 AS CID",
    "SELECT NULL AS cid", "SELECT 2147483648 AS cid", "SELECT 2.1 AS cid", "SELECT 1 AS cid, 'Bogus' AS grade" })
{
    cmd.CommandText = sql;
    using var reader = cmd.ExecuteReader();
    Reject(() => DpSql.ReadAll<Monster>(reader));
}
var mapped = DpSql.Map<Monster>(new Dictionary<string, object?> { ["CID"] = 1L, ["grade"] = 1, ["level"] = DBNull.Value });
Check(mapped.LevelColumn.IsNull());
Check(mapped.HpColumn.State == DpSqlValueState.Unset);
Check(mapped.CidColumn.State == DpSqlValueState.Value);
Reject(() => mapped.CidColumn.SetNull());
Check(mapped.Cid == 1 && mapped.Level == 7 && mapped.Grade == Grade.Silver);
Check(DpSql.Map<Monster>(new Dictionary<object, object?> { ["cid"] = 2 }).Cid == 2);
Reject(() => DpSql.Map<Monster>(new Dictionary<string, object?>()));
using (var tx = db.BeginTransaction())
{
    var argsByName = new Dictionary<string, object?> { ["@level"] = 4, ["@take"] = 2 };
    var found = DpSql.ReadAll<Monster>(db, """
        SELECT m.id AS cid, m.name, m.level FROM monster m
        JOIN (SELECT DISTINCT level FROM monster WHERE level >= @level) f ON m.level=f.level
        ORDER BY m.level DESC, m.id LIMIT @take
        """, argsByName, tx);
    Check(found.Count == 2 && found[0].Cid == 4 && found[1].Cid == 2);
    Check(DpSql.ReadOne<Total>(db, "SELECT COUNT(*) AS total_count FROM monster", transaction: tx)?.TotalCount == 4);
    tx.Rollback();
}
Check(DpSql.ReadOne<Monster>(db, "SELECT id AS cid FROM monster WHERE name=@name",
    new Dictionary<string, object?> { ["@name"] = "a' OR 1=1 --" }) == null);
Check(DpSql.Read<Monster>(db, "SELECT id AS cid FROM monster").Take(1).Count() == 1);
Check(db.State == ConnectionState.Open);
Check(DpSql.ReadOne<Monster>(new EngineSource(), "SELECT ? AS cid", 8)?.Cid == 8);

var invalidRow = DpSql.TryReadAll<Monster>(db, "SELECT NULL AS cid");
Check(invalidRow.Code == DpSqlCode.Map && invalidRow.Error?.Cause is DataException);
var collision = DpSql.Map<Collision>(new Dictionary<string, object?> { ["name"] = DBNull.Value, ["name_column"] = "value" });
Check(collision.NameColumn_.IsNull() && collision.NameColumn == "value");
Console.WriteLine("SQL mapper OK");

sealed class EngineSource : IDpSqlSource
{
    public IEnumerable<IEnumerable<KeyValuePair<object, object?>>> Query(string sql, IReadOnlyList<object?> bindings)
    {
        if (sql != "SELECT ? AS cid") throw new Exception(sql);
        yield return new Dictionary<object, object?> { ["cid"] = bindings.Single() };
    }
}
