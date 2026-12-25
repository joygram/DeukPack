using System.Collections.Concurrent;
using System.Threading.Channels;
using System.Data.Common;
using Dp.Queries;

// One set of checks for all providers. Only session-local temporary tables are used.
static class SqlScenarios
{
    public static async Task Run<T, TCancel>(Func<DbConnection> create, string query, string sql,
        Func<T,bool> valid, string createTempTable, string table, string? slow = null, int requests = 16) where T : class where TCancel : class
    {
        using var deadline = new CancellationTokenSource(TimeSpan.FromSeconds(45));
        var ct = deadline.Token;
        var timings = new ConcurrentQueue<(string Query, TimeSpan Elapsed)>();
        void Observe(string name, TimeSpan duration) => timings.Enqueue((name, duration));
        async Task Read(DbConnection db, CancellationToken token, DbTransaction? transaction = null)
        {
            await using var cmd = db.CreateCommand();
            cmd.CommandText = sql;
            cmd.Transaction = transaction;
            await foreach (var row in DpAsyncAdapter.Read<T>(cmd, query, Observe, token))
            {
                if (!valid(row)) throw new Exception("Unexpected row for " + query);
                return;
            }
            throw new Exception("Missing row for " + query);
        }

        await using var first = create();
        await using var second = create();
        await Task.WhenAll(first.OpenAsync(ct), second.OpenAsync(ct));
        var leases = Channel.CreateBounded<DbConnection>(2);
        async Task Borrow(CancellationToken token)
        {
            var db = await leases.Reader.ReadAsync(token);
            try { await Read(db, token); }
            finally
            {
                if (!leases.Writer.TryWrite(db)) throw new Exception("Double return");
            }
        }
        using (var wait = CancellationTokenSource.CreateLinkedTokenSource(ct))
        {
            var blocked = Borrow(wait.Token);
            wait.Cancel();
            try { await blocked; throw new Exception("Expected cancelled wait"); }
            catch (OperationCanceledException) when (wait.IsCancellationRequested) { }
        }
        var jobs = Enumerable.Range(0, requests).Select(_ => Borrow(ct)).ToArray();
        if (jobs.Any(job => job.IsCompleted)) throw new Exception("Pool capacity bypassed");
        await leases.Writer.WriteAsync(first, ct);
        await leases.Writer.WriteAsync(second, ct);
        await Task.WhenAll(jobs);
        if (!leases.Reader.TryRead(out var a) || !leases.Reader.TryRead(out var b) || ReferenceEquals(a, b)
            || timings.Count != jobs.Length ||
            timings.Any(t => t.Query != query || t.Elapsed <= TimeSpan.Zero))
            throw new Exception("Lost lease or query timing");
        Console.WriteLine($"adapter {query}: {jobs.Length} reads, two slots, max {timings.Max(t => t.Elapsed.TotalMilliseconds):F2}ms");

        var session = first;
        using (var cancel = CancellationTokenSource.CreateLinkedTokenSource(ct))
        {
            if (slow == null) cancel.Cancel();
            else cancel.CancelAfter(TimeSpan.FromMilliseconds(200));
            await using var cmd = session.CreateCommand();
            cmd.CommandText = slow ?? sql;
            try
            {
                await foreach (var _ in DpAsyncAdapter.Read<TCancel>(cmd, typeof(TCancel).Name, Observe, cancel.Token)) { }
                throw new Exception("Expected cancelled query");
            }
            catch (Exception e) when (!ct.IsCancellationRequested && cancel.IsCancellationRequested &&
                e is OperationCanceledException or DbException) { }
            if (timings.Count != jobs.Length + 1) throw new Exception("Missing cancellation timing");
        }
        await Read(session, ct);
        await using (var echo = session.CreateCommand())
        {
            echo.CommandText = DpQueryText.EchoValue;
            var input = echo.CreateParameter();
            input.ParameterName = "@input";
            input.DbType = System.Data.DbType.Int64;
            echo.Parameters.Add(input);
            var sample = new EchoValueRow();
            foreach (var state in Enum.GetValues<DpSqlValueState>())
            {
                switch (state)
                {
                    case DpSqlValueState.Unset: sample.EchoedColumn.Unset(); break;
                    case DpSqlValueState.Null: sample.Echoed = null; break;
                    case DpSqlValueState.DbNull: sample.EchoedColumn.SetNull(); break;
                    case DpSqlValueState.Value: sample.Echoed = 0; break;
                }
                if (sample.EchoedColumn.State != state) throw new Exception("Wrong column state");
                if (state is DpSqlValueState.Unset or DpSqlValueState.Null)
                {
                    try { sample.EchoedColumn.ToParameter(); throw new Exception("Implicit SQL NULL"); }
                    catch (InvalidOperationException) { }
                    continue;
                }
                input.Value = sample.EchoedColumn.ToParameter();
                int rows = 0;
                await foreach (var row in DpAsyncAdapter.Read<EchoValueRow>(echo, nameof(DpQueryText.EchoValue), Observe, ct))
                {
                    rows++;
                    if (row.EchoedColumn.State != state || row.Echoed != sample.Echoed)
                        throw new Exception("Parameter round trip failed");
                }
                if (rows != 1) throw new Exception("Expected one echo row");
            }
            Console.WriteLine("adapter column states and NULL parameter round trip OK");
        }
        await using var write = session.CreateCommand();
        write.CommandText = createTempTable;
        await write.ExecuteNonQueryAsync(ct);
        await using (var tx = await session.BeginTransactionAsync(ct))
        {
            write.Transaction = tx;
            write.CommandText = $"INSERT INTO {table} (id) VALUES (1)";
            if (await write.ExecuteNonQueryAsync(ct) != 1) throw new Exception("Insert failed");
            await Read(session, ct, tx);
            try { await write.ExecuteNonQueryAsync(ct); throw new Exception("Expected duplicate key"); }
            catch (DbException) { await tx.RollbackAsync(ct); }
        }
        write.Transaction = null;
        write.CommandText = $"SELECT COUNT(*) FROM {table}";
        if (Convert.ToInt64(await write.ExecuteScalarAsync(ct)) != 0)
            throw new Exception("Rollback lost");
        await Read(session, ct);
        Console.WriteLine("adapter cancellation, rollback and reuse OK");
    }
}
