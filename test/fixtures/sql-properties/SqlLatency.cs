using System.Diagnostics;

static class SqlLatency
{
    public static void Measure(Func<long> query)
    {
        var expected = query();
        for (int i = 0; i < 20; i++) query();
        var us = new double[200];
        for (int i = 0; i < us.Length; i++)
        {
            long start = Stopwatch.GetTimestamp();
            if (query() != expected) throw new InvalidOperationException("Result changed");
            us[i] = Stopwatch.GetElapsedTime(start).TotalMicroseconds;
        }
        Array.Sort(us);
        Console.WriteLine($"SQL latency n={us.Length} p50={us[99]:F1}us p95={us[189]:F1}us");
    }
}
