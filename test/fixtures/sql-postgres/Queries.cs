using Dp.Queries;

static class Queries
{
    [DpQuery("one", "postgres")]
    public static string Session => "SELECT pg_backend_pid() AS pid";

    [DpQuery("many", "postgres")]
    public static string Divide => """
        -- param: @divisor integer
        SELECT 100 / @divisor AS answer
        """;

    [DpQuery("stream", "postgres")]
    public static string ScanRows => """
        SELECT 1 / (4096 - i) AS answer FROM generate_series(1, 4096) AS t(i)
        """;

    [DpQuery("one", "postgres")]
    public static string Slow => "SELECT 1 AS answer FROM pg_sleep(5)";
}
