using Dp.Queries;
using Npgsql;

var settings = new NpgsqlConnectionStringBuilder(Environment.GetEnvironmentVariable("DPSQL_CONNECTION"))
{
    ApplicationName = "dpsql-" + Guid.NewGuid().ToString("N"),
    Pooling = true, MaxPoolSize = 1, MinPoolSize = 0, Multiplexing = false, Timeout = 2
};
using var source = NpgsqlDataSource.Create(settings.ConnectionString);
using var control = new NpgsqlConnection(new NpgsqlConnectionStringBuilder(settings.ConnectionString)
    { Pooling = false, ApplicationName = "dpsql-control" }.ConnectionString);
control.Open();
Console.WriteLine($"PostgreSQL {control.PostgreSqlVersion}");
int returned = 0, discarded = 0;
DpSqlPool Pool(int seconds) => new(source.OpenConnection,
    release: db => { returned++; db.Dispose(); },
    discard: db => { discarded++; NpgsqlConnection.ClearPool((NpgsqlConnection)db); db.Dispose(); },
    validate: Ping, commandTimeout: seconds);
static bool Ping(System.Data.IDbConnection db)
{
    using var ping = db.CreateCommand();
    ping.CommandText = "SELECT 1";
    ping.CommandTimeout = 2;
    return (int?)ping.ExecuteScalar() == 1;
}
var pool = Pool(10);
static void Check(bool ok, string label)
{
    if (!ok) throw new Exception(label);
    Console.WriteLine("OK " + label);
}
static DpSqlError Failure<T>(DpSqlResult<T> result)
{
    var e = result.Error ?? throw new Exception("Expected SQL failure");
    Console.WriteLine($"{e.Query} {e.Code}/{e.Stage} {e.TraceId} {e.Cause.GetType().Name} {e.Cause.InnerException?.GetType().Name} {e.SqlState}");
    return e;
}
long Session() => DpQueries.Session(pool)!.Pid!.Value;
SqlLatency.Measure(Session);
var first = Session();
Check(first == Session(), "physical reuse");
bool Terminate(long pid, string state)
{
    using var kill = control.CreateCommand();
    kill.CommandText = """
        SELECT pg_terminate_backend(pid, 3000) FROM pg_stat_activity
        WHERE pid = @pid AND application_name = @app AND state = @state
          AND (@state = 'idle' OR wait_event = 'PgSleep')
          AND datname = current_database() AND usename = current_user
        """;
    kill.Parameters.AddWithValue("pid", (int)pid);
    kill.Parameters.AddWithValue("state", state);
    kill.Parameters.AddWithValue("app", settings.ApplicationName!);
    return (bool?)kill.ExecuteScalar() == true;
}
Check(Terminate(first, "idle"), "terminate only own idle backend");
var stale = Failure(DpTryQueries.Session(pool));
Check(stale.Code == DpSqlCode.Connection && discarded == 1 && Session() != first, "stale recovery");
var bad = Failure(DpTryQueries.Divide(pool, new Dictionary<string, object?> { ["@divisor"] = 0 }));
Check(bad.Stage == DpSqlCode.Execute && bad.SqlState == "22012", "division error");
Check(DpQueries.Divide(pool, new Dictionary<string, object?> { ["@divisor"] = 4 }).Single().Answer == 25, "parameter recovery");
var read = Failure(DpTryQueries.ScanRows(pool));
Check(read.Stage == DpSqlCode.Read && read.SqlState == "22012", "mid-stream failure");
var slow = Failure(DpTryQueries.Slow(Pool(1)));
Check(slow.Code == DpSqlCode.Timeout, "command timeout");
using (var held = source.OpenConnection())
{
    var exhausted = Failure(DpTryQueries.Session(pool));
    Check(exhausted.Stage == DpSqlCode.Rent && exhausted.Code == DpSqlCode.Timeout, "pool exhaustion");
}
var active = Session();
var running = Task.Run(() => DpTryQueries.Slow(pool));
var timer = System.Diagnostics.Stopwatch.StartNew();
bool killed = false;
while (!running.IsCompleted && timer.Elapsed < TimeSpan.FromSeconds(3))
{
    if (Terminate(active, "active")) { killed = true; break; }
    Thread.Sleep(25);
}
var lost = Failure(running.GetAwaiter().GetResult());
Check(killed && lost.Stage == DpSqlCode.Execute && lost.Code == DpSqlCode.Connection, "active disconnect");
Check(Session() != active && discarded == 5, $"recovery returned={returned} discarded={discarded}");

using var expired = new NpgsqlConnection(new NpgsqlConnectionStringBuilder(settings.ConnectionString)
    { Pooling = false }.ConnectionString);
expired.Open();
var expiredPid = expired.ProcessID;
using (var expire = expired.CreateCommand())
{
    expire.CommandText = "SET idle_session_timeout = '1s'";
    expire.ExecuteNonQuery();
}
using (var monitor = control.CreateCommand())
{
    monitor.CommandText = "SELECT count(*) FROM pg_stat_activity WHERE pid = @pid";
    monitor.Parameters.AddWithValue("pid", expiredPid);
    timer.Restart();
    while ((long)monitor.ExecuteScalar()! != 0)
    {
        if (timer.Elapsed > TimeSpan.FromSeconds(8)) throw new Exception("Idle session still alive");
        Thread.Sleep(100);
    }
}
Console.WriteLine($"Idle backend gone, client state={expired.State}");
int expiredDiscards = 0;
var idlePool = new DpSqlPool(() => expiredDiscards == 0 ? expired : source.OpenConnection(),
    discard: c => { expiredDiscards++; c.Dispose(); },
    validate: Ping);
var timeoutFailure = Failure(DpTryQueries.Session(idlePool));
Check(timeoutFailure.Code == DpSqlCode.Connection && timeoutFailure.Stage == DpSqlCode.Connection
    && expiredDiscards == 1, "expired lease discarded before query");
Check(DpQueries.Session(idlePool)!.Pid != expiredPid, "idle timeout recovery");

await SqlScenarios.Run<SessionRow, SlowRow>(() => new NpgsqlConnection(new NpgsqlConnectionStringBuilder(settings.ConnectionString)
    { Pooling = false }.ConnectionString), nameof(DpQueryText.Session), DpQueryText.Session,
    row => row.Pid > 0, "CREATE TEMP TABLE dp_probe(id INTEGER PRIMARY KEY)", "dp_probe", DpQueryText.Slow);
