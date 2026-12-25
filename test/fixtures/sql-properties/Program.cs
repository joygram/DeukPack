using Dp.Queries;
using Microsoft.Data.Sqlite;

using var db = new SqliteConnection("Data Source=game.db;Mode=ReadOnly");
db.Open();
var result = DpQueries.Monsters(db, new Dictionary<string, object?> { ["@min"] = 5, ["@take"] = 2 });
if (result.Count != 2 || result[0].Cid != 1 || result[0].ZoneName != "field" || result[1].ZoneName != null)
    throw new Exception("JOIN mapping");
if (DpQueries.CountMonsters(db)?.Total != 3 || DpQueries.Names(db).First().Name != "fox")
    throw new Exception("one or stream");
Console.WriteLine("SQL properties OK");

static void Expect(bool ok, string scenario)
{
    if (!ok) throw new Exception(scenario);
}

int rented = 0, returned = 0, discarded = 0;
SqliteConnection? idle = new SqliteConnection("Data Source=game.db;Pooling=False");
var pool = new DpSqlPool(() =>
{
    rented++;
    if (idle != null)
    {
        var connection = idle;
        idle = null;
        return connection;
    }
    var fresh = new SqliteConnection("Data Source=game.db;Pooling=False");
    fresh.Open();
    return fresh;
}, release: c => { returned++; idle = (SqliteConnection)c; },
   discard: c => { discarded++; c.Dispose(); }, commandTimeout: 10);

SqlLatency.Measure(() => DpQueries.CountMonsters(db)!.Total!.Value);
var stale = DpTryQueries.CountMonsters(pool);
Expect(stale.Code == DpSqlCode.Connection && stale.Error?.Query == "CountMonsters"
    && stale.Error.TraceId.Length == 32 && discarded == 1 && returned == 0, "closed lease");
var stream = DpQueries.Names(pool);
Expect(rented == 1, "lazy rent");
Expect(stream.First().Name == "fox" && returned == 1, "early return");
Expect(DpTryQueries.Names(pool).Value?.Count == 3 && returned == 2, "stream capture");
var failed = DpTryQueries.Monsters(pool);
Expect(failed.Code == DpSqlCode.Execute && failed.Error?.TraceId != stale.Error?.TraceId
    && discarded == 2, "missing parameters");
var mid = DpSql.TryReadAll<NamesRow>(pool,
    "SELECT 'ok' AS name UNION ALL SELECT abs(-9223372036854775808)", query: "MidRead");
Expect(mid.Code == DpSqlCode.Read && mid.Error?.Cause is SqliteException
    && mid.Error.ProviderCode != null && mid.Value == null && discarded == 3, "mid-read error");
Expect(DpTryQueries.CountMonsters(pool).Value?.Total == 3 && returned == 3, "replacement");
idle?.Dispose();
var timeout = DpTryQueries.CountMonsters(new DpSqlPool(() => throw new TimeoutException()));
Expect(timeout.Code == DpSqlCode.Timeout && timeout.Error?.Stage == DpSqlCode.Rent, "rent timeout");
var unhealthy = new DpSqlPool(() => db, discard: _ => discarded++, validate: _ => false);
Expect(DpTryQueries.CountMonsters(unhealthy).Code == DpSqlCode.Connection && discarded == 4, "failed probe");
var badCleanup = new DpSqlPool(() => db, discard: _ => throw new Exception("discard"));
var primary = DpSql.TryReadOne<NamesRow>(badCleanup, "SELECT * FROM missing");
Expect(primary.Code == DpSqlCode.Execute && primary.Error?.CleanupErrors.Count == 1, "primary failure");
var cleanup = DpTryQueries.CountMonsters(new DpSqlPool(() => db, release: _ => throw new Exception("release")));
Expect(cleanup.Code == DpSqlCode.Release, "release failure");
Expect(DpSql.TryReadOne<NamesRow>(db, "SELECT name FROM monster WHERE 0").Code == DpSqlCode.Ok,
    "empty success");
try { DpSql.ReadOne<NamesRow>(db, "SELECT * FROM missing"); throw new Exception("expected failure"); }
catch (SqliteException ex) { Expect(DpSql.ErrorOf(ex)?.Code == DpSqlCode.Execute, "original exception"); }
Expect(db.State == System.Data.ConnectionState.Open, "caller ownership");
Console.WriteLine("SQL pool and error tracking OK");
using var lost = new SqliteConnection("Data Source=game.db;Pooling=False");
lost.Open();
IEnumerable<KeyValuePair<string, object?>> DropConnection()
{
    lost.Close();
    yield break;
}
var dropped = DpTryQueries.CountMonsters(new DpSqlPool(() => lost, discard: _ => discarded++), DropConnection());
Expect(dropped.Code == DpSqlCode.Connection && dropped.Error?.Stage == DpSqlCode.Execute
    && discarded == 5, "connection lost after checkout");
