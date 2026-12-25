using Dp.Queries;

static class MyQueries
{
    [DpQuery("one", "mysql")]
    public static string Session => "SELECT CAST(CONNECTION_ID() AS SIGNED) AS pid";
    [DpQuery("one", "mysql")]
    public static string Compute => "SELECT CAST(@n AS SIGNED) + 1 AS answer";
    [DpQuery("one", "mysql")]
    public static string Slow => "SELECT 1 AS answer FROM information_schema.schemata WHERE schema_name = 'mysql' AND SLEEP(8) = 0";
}

static class MsQueries
{
    [DpQuery("one", "mssql")]
    public static string Session => "SELECT @@SPID AS pid";
    [DpQuery("one", "mssql")]
    public static string Compute => """
        -- param: @n int
        SELECT @n + 1 AS answer
        """;
    [DpQuery("one", "mssql")]
    public static string Slow => "WAITFOR DELAY '00:00:08'; SELECT 1 AS answer";
}

static class CommonQueries
{
    [DpQuery("many")]
    public static string Pairs => "SELECT 1 AS item UNION ALL SELECT 2 AS item ORDER BY item";

    [DpQuery("stream")]
    public static string Names => "SELECT 'a' AS label UNION ALL SELECT 'b' AS label ORDER BY label";
}
