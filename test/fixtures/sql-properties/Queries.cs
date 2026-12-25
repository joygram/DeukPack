using Dp.Queries;

static class MonsterSql
{
    [DpQuery("many", "sqlite")]
    public static string Monsters => """
        SELECT m.cid, m.name, z.name AS zone_name FROM monster m
        LEFT JOIN zone z ON m.zone_id = z.id
        WHERE m.level >= @min ORDER BY m.cid LIMIT @take
        """;

    [DpQuery("one")]
    public static string CountMonsters { get; } = """
        -- dp: total int64
        SELECT COUNT(*) AS total FROM monster
        """;

    [DpQuery("stream", "sqlite")]
    public static string Names => "SELECT name FROM monster ORDER BY cid";

    [DpQuery("one", "mssql")]
    public static string FirstMonster => "SELECT TOP (1) cid FROM monster ORDER BY cid";
}
