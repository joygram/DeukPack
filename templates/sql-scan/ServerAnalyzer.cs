#if postgres || mssql
using System.Data;
using System.Data.Common;
using System.Text.RegularExpressions;

sealed class ServerAnalyzer : IDisposable
{
#if postgres
    readonly Npgsql.NpgsqlConnection db;
#else
    readonly Microsoft.Data.SqlClient.SqlConnection db;
#endif
    public ServerAnalyzer(string connection)
    {
        db = new(connection);
        db.Open();
    }

    public object Describe(string sql)
    {
        using var command = db.CreateCommand();
        // Parameter declarations are metadata, never application values.
        var parameters = Regex.Matches(sql, @"(?m)^\s*--\s*param:\s*(@\w+)\s+(\w+)\s*$");
#if postgres
        command.CommandText = sql;
        foreach (Match match in parameters)
        {
            var param = command.CreateParameter();
            param.ParameterName = match.Groups[1].Value;
            param.DataTypeName = match.Groups[2].Value;
            param.Value = DBNull.Value;
            command.Parameters.Add(param);
        }
        using var reader = command.ExecuteReader(CommandBehavior.SchemaOnly);
        var columns = reader.GetColumnSchema().Select(c => new { name = c.ColumnName, type = c.DataTypeName }).ToArray();
        if (reader.NextResult()) throw new Exception("Expected one result set");
        return columns;
#else
        command.CommandType = CommandType.StoredProcedure;
        command.CommandText = "sys.sp_describe_first_result_set";
        command.Parameters.Add("@tsql", SqlDbType.NVarChar, -1).Value = sql;
        command.Parameters.Add("@params", SqlDbType.NVarChar, -1).Value = string.Join(", ",
            parameters.Select(m => m.Groups[1].Value + " " + m.Groups[2].Value));
        using var reader = command.ExecuteReader();
        var columns = new List<object>();
        while (reader.Read())
            if (!(bool)reader["is_hidden"]) columns.Add(new { name = reader["name"], type = reader["system_type_name"] });
        return columns;
#endif
    }

    public void Dispose() => db.Dispose();
}
#endif
