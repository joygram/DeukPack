import csv
import io
import json
import sqlite3
from contextlib import closing

from generated.dp_cells import read_cells
from generated.game import Payload
from generated.queries import Rewards, bind_json, bind_pack
from generated.dp_queries_codec import RewardsRowCodec

with closing(sqlite3.connect("test.db")) as db:
    assert Rewards(db, 1)[0].detail.items[0].cid == 9007199254740993
    assert (
        Rewards(db, 2)[0].detail.items == [] and Rewards(db, 2)[0].packed_copy is None
    )
    assert Rewards(db, 3)[0].detail.items[0].count == 1
    db.row_factory = lambda cur, row: (row[0], json.loads(row[1]), row[2])
    assert Rewards(db, 3)[0].detail.items[0].cid == 600
    db.row_factory = None
    source = csv.DictReader(
        io.StringIO('item1,item2,item3\n"600*1,603*2",,9007199254740993*3\n')
    )
    payload = read_cells(Payload, next(source))
    assert [i.cid for i in payload.items] == [600, 603, 9007199254740993]
    db.execute(
        "INSERT INTO reward VALUES(4,?,?)", (bind_json(payload), bind_pack(payload))
    )
    (row,) = Rewards(db, id=4)
    assert row.detail == payload == row.packed_copy
    assert RewardsRowCodec.unpack(RewardsRowCodec.pack(row, "dppack"), "dppack") == row
    db.execute("UPDATE reward SET packed_copy=? WHERE id=4", (bind_pack(None),))
    assert Rewards(db, 4)[0].packed_copy is None
    db.execute(
        "CREATE TABLE reward_item(reward_id INTEGER, slot INTEGER, cid INTEGER, qty INTEGER)"
    )
    db.executemany(
        "INSERT INTO reward_item VALUES(4,?,?,?)",
        [(slot, item.cid, item.count) for slot, item in enumerate(payload.items)],
    )
    assert db.execute(
        "SELECT i.cid FROM reward r JOIN reward_item i ON r.id=i.reward_id ORDER BY i.slot"
    ).fetchall() == [(i.cid,) for i in payload.items]
    for bad in ("x*1", "600", "600*1*2"):
        try:
            read_cells(Payload, {"item1": bad, "item2": "", "item3": ""})
        except ValueError:
            continue
        raise AssertionError(bad)
    try:
        bind_json("raw")
    except TypeError:
        pass
    else:
        raise AssertionError("raw text accepted")
print("CSV to typed items, child rows, JSON and dppack OK")
