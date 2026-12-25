#nullable enable
using System;
using System.Collections.Generic;
using System.Data.Common;
using System.Diagnostics;
using System.Runtime.CompilerServices;
using System.Threading;
using System.Threading.Tasks;
using Dp.Queries;

// Application adapter. The caller owns the connection, command, transaction and cancellation policy.
public static class DpAsyncAdapter
{
    public static async IAsyncEnumerable<T> Read<T>(DbCommand command, string query,
        Action<string, TimeSpan>? observe = null,
        [EnumeratorCancellation] CancellationToken cancellation = default) where T : class
    {
        var start = Stopwatch.GetTimestamp();
        try
        {
            cancellation.ThrowIfCancellationRequested();
            await using var reader = await command.ExecuteReaderAsync(cancellation).ConfigureAwait(false);
            var current = DpSql.BindRow<T>(reader);
            while (await reader.ReadAsync(cancellation).ConfigureAwait(false))
            {
                cancellation.ThrowIfCancellationRequested();
                yield return current();
            }
        }
        finally
        {
            observe?.Invoke(query, Stopwatch.GetElapsedTime(start));
        }
    }
}
