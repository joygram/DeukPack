using Game;
using Microsoft.Data.Sqlite;
using System.Data;

using var db = new SqliteConnection("Data Source=test.db");
db.Open();
using var cmd = db.CreateCommand();
var value = new Payload { Items = new() { new ItemStack { Cid = 42, Count = 7 } } };
var reward = new Reward { Id = 2, Payload = value, PackedCopy = value };
cmd.CommandText = "INSERT INTO reward VALUES (2,@json,@pack)";
cmd.Parameters.AddWithValue("@json", reward.PayloadColumn.ToParameter());
cmd.Parameters.AddWithValue("@pack", reward.PackedCopyColumn.ToParameter());
cmd.ExecuteNonQuery();
reward.PackedCopyColumn.SetNull();
reward.Payload = new Payload();
cmd.CommandText = "UPDATE reward SET payload=@json,packed_copy=@pack WHERE id=2";
cmd.Parameters["@json"].Value = reward.PayloadColumn.ToParameter();
cmd.Parameters["@pack"].Value = reward.PackedCopyColumn.ToParameter();
cmd.ExecuteNonQuery();
cmd.Parameters.Clear();
cmd.CommandText = """INSERT INTO reward VALUES (3,'{"items":[{"cid":600,"count":1}]}',NULL)""";
cmd.ExecuteNonQuery();
cmd.CommandText = "SELECT * FROM reward ORDER BY id";
using var reader = cmd.ExecuteReader();
var rows = DpSql.ReadAll<Reward>(reader);
if (rows[0].Payload.Items[0].Cid != 9007199254740993 || rows[0].PackedCopy?.Items[0].Count != 3 ||
    rows[1].Payload.Items.Count != 0 || !rows[1].PackedCopyColumn.IsNull() ||
    rows[2].Payload.Items.Single().Cid != 600)
    throw new DataException("Packed projection failed");
Console.WriteLine("C# record parameters, SQL NULL and ordinary JSON OK");
