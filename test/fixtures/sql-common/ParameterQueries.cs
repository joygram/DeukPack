using Dp.Queries;

static class ParameterQueries
{
    [DpQuery(mode: "one")]
    public static string EchoValue => """
        -- param: @input bigint
        -- dp: echoed int64
        SELECT @input AS echoed
        """;
}
