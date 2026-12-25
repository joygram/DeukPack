using Dp.Queries;
using System.Data;
#if mysql
using Db = MySqlConnector.MySqlConnection;
using DriverError = MySqlConnector.MySqlException;
#else
using Db = Microsoft.Data.SqlClient.SqlConnection;
using DriverError = Microsoft.Data.SqlClient.SqlException;
#endif

var connection = Environment.GetEnvironmentVariable("DPSQL_CONNECTION")!;
#if mysql
var url = new Uri(connection);
connection = new MySqlConnector.MySqlConnectionStringBuilder {
    Server = url.Host, Port = (uint)url.Port, Database = "mysql", UserID = "root",
    Password = url.UserInfo.Split(':')[1], SslMode = MySqlConnector.MySqlSslMode.Required
}.ConnectionString;
#endif
Db Open()
{
    var db = new Db(connection + ";Pooling=False");
    db.Open();
    return db;
}
using var control = Open();
Console.WriteLine(control.ServerVersion);
using var pool = new CustomPool(Open);
void Kill(long pid)
{
    using var cmd = control.CreateCommand();
    cmd.CommandText = "KILL " + pid;
    cmd.ExecuteNonQuery();
}
static void Check(bool ok, string label)
{
    if (!ok) throw new Exception(label);
    Console.WriteLine("OK " + label);
}
static DpSqlError Failure<T>(DpSqlResult<T> result)
{
    var e = result.Error ?? throw new Exception("Expected failure");
    Console.WriteLine($"{e.Query} {e.TraceId} {e.Code}/{e.Stage} {e.Cause.GetType().Name} {(e.Cause as DriverError)?.Number} {e.SqlState} {e.Cause.InnerException?.GetType().Name}");
    return e;
}
long Session() => DpQueries.Session(pool)!.Pid!.Value;
void Recover() => Check(DpQueries.Compute(pool, new Dictionary<string,object?> { ["@n"] = 41 })?.Answer == 42, "recovery");
Check(DpQueries.Pairs(pool).Select(row => row.Item).SequenceEqual(new long?[] {1, 2}), "many");
Check(DpQueries.Names(pool).First().Label == "a", "early stream disposal");
SqlLatency.Measure(Session);
var first = Session();
Check(Session() == first, "reuse");
#if mysql
using (var expire = pool.Idle!.CreateCommand())
{
    expire.CommandText = "SET SESSION wait_timeout = 1";
    expire.ExecuteNonQuery();
}
using (var monitor = control.CreateCommand())
{
    monitor.CommandText = "SELECT COUNT(*) FROM information_schema.processlist WHERE id = " + first;
    var waiting = System.Diagnostics.Stopwatch.StartNew();
    while (Convert.ToInt32(monitor.ExecuteScalar()) != 0)
    {
        if (waiting.Elapsed > TimeSpan.FromSeconds(8)) throw new Exception("Idle session still alive");
        Thread.Sleep(100);
    }
}
#else
Kill(first);
#endif
Thread.Sleep(250);
Console.WriteLine($"Idle backend gone, client state={pool.Idle!.State}");
var stale = Failure(DpTryQueries.Session(pool));
Check(stale.Code == DpSqlCode.Connection && stale.Stage == DpSqlCode.Connection
    && pool.Errors.Count == 1 && pool.Idle == null, "stale discarded before query");
Recover();
var bad = Failure(DpSql.TryReadOne<SessionRow>(pool,"SELECT pid FROM dpsql_missing"));
Check(bad.Stage == DpSqlCode.Execute && bad.Cause is DriverError, "query error");
Recover();
pool.CommandTimeout = 1;
var slow = Failure(DpTryQueries.Slow(pool));
pool.CommandTimeout = 15;
Recover();
var pid = Session();
var task = Task.Run(() => DpTryQueries.Slow(pool));
using var status = control.CreateCommand();
#if mysql
status.CommandText = "SELECT COUNT(*) FROM information_schema.processlist WHERE state = 'User sleep' AND id = " + pid;
#else
status.CommandText = "SELECT COUNT(*) FROM sys.dm_exec_requests WHERE wait_type = 'WAITFOR' AND session_id = " + pid;
#endif
var timer = System.Diagnostics.Stopwatch.StartNew();
while (Convert.ToInt32(status.ExecuteScalar()) != 1)
{
    if (task.IsCompleted || timer.Elapsed > TimeSpan.FromSeconds(5))
        throw new Exception("Slow query did not enter wait");
    Thread.Sleep(30);
}
Kill(pid);
var lost = Failure(task.GetAwaiter().GetResult());
Recover();
Check(pool.Errors[0].TraceId == stale.TraceId, "discard trace");
Check((lost.Stage is DpSqlCode.Execute or DpSqlCode.Read) && lost.Code == DpSqlCode.Connection, "active disconnect");
Check(slow.Code == DpSqlCode.Timeout, "timeout");
Check(pool.Errors.Count == 4, "discard count");

await SqlScenarios.Run<SessionRow, SlowRow>(() => new Db(connection + ";Pooling=False"),
    nameof(DpQueryText.Session), DpQueryText.Session, row => row.Pid > 0,
#if mysql
    "CREATE TEMPORARY TABLE dp_probe(id INTEGER PRIMARY KEY)", "dp_probe",
#else
    "CREATE TABLE #dp_probe(id INTEGER PRIMARY KEY)", "#dp_probe",
#endif
    DpQueryText.Slow);

sealed class CustomPool(Func<Db> open) : IDpSqlPool, IDisposable
{
    public Db? Idle { get; private set; }
    public List<DpSqlError> Errors { get; } = new();
    public int? CommandTimeout { get; set; } = 15;
    public IDbConnection Rent()
    {
        var db = Idle ?? open();
        Idle = null;
        return db;
    }
    public bool Validate(IDbConnection db)
    {
        using var cmd = db.CreateCommand();
        cmd.CommandText = "SELECT 1";
        cmd.CommandTimeout = 3;
        return Convert.ToInt32(cmd.ExecuteScalar()) == 1;
    }
    public void Release(IDbConnection db) => Idle = (Db)db;
    public void Discard(IDbConnection db, DpSqlError error)
    {
        Errors.Add(error);
        db.Dispose();
    }
    public bool IsTimeout(Exception ex) =>
#if mysql
        ex is DriverError { ErrorCode: MySqlConnector.MySqlErrorCode.CommandTimeoutExpired };
#else
        ex is DriverError { Number: -2 };
#endif
    public void Dispose() => Idle?.Dispose();
}
