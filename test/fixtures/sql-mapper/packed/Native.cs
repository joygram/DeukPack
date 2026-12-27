using Game;

using var db = DpSqlite.Open("test.db");
RewardTable.Create(db);
var payload = new Payload { Items = new() { new ItemStack { Cid = 9007199254740993, Count = 3 } } };
RewardTable.Upsert(db, new Reward { Id = 1, Payload = payload, PackedCopy = payload });
var row = RewardTable.Find(db, 1)!;
if (row.Payload.Items[0].Cid != 9007199254740993 || row.PackedCopy?.Items[0].Count != 3)
    throw new Exception("Native packed column round trip failed");
Console.WriteLine("native OK");
