"""Run against a fresh verify-ddl.cjs --tools directory or a disposable SQLite database."""

import asyncio
import sqlite3
import subprocess
import sys
import tempfile
from contextlib import closing
from pathlib import Path

import aiosqlite
from sqlalchemy import create_engine
from sqlalchemy.ext.asyncio import create_async_engine

root = Path(__file__).resolve().parents[1]
(root / "test-output").mkdir(exist_ok=True)
work = Path(tempfile.mkdtemp(dir=root / "test-output"))
cli = root / "dist/cli/main.js"


def generate(source, *args, error=None):
    result = subprocess.run(
        ["node", cli, "sql", "python", source, *args, "--out", "generated"],
        cwd=work,
        capture_output=True,
        text=True,
    )
    if error:
        assert result.returncode and error in result.stderr, result.stderr
    else:
        result.check_returncode()


def query(name, text):
    (work / (name + ".sql")).write_text(text, encoding="utf-8")


def check_migrations(directory):
    query(
        "Targets",
        "SELECT zone_id, label, weight, price FROM zone_gathering_targets WHERE zone_id=:id",
    )
    generate("Targets.sql", "--schema", directory / "b.deuk")
    from generated.queries import Targets

    for name in ("flyway", "liquibase", "dbmate", "wrangler"):
        db = directory / (name + ".db")
        if name == "wrangler":
            (db,) = [f for f in directory.rglob("*.sqlite") if len(f.stem) == 64]
        with closing(sqlite3.connect(db.as_uri() + "?mode=rw", uri=True)) as conn:
            conn.execute(
                "INSERT INTO zone_gathering_targets(zone_id,ord,label) VALUES(42,1,'ore')"
            )
            (row,) = Targets(conn, id=42)
            assert (row.zone_id, row.label, row.weight, row.price) == (
                42,
                "ore",
                None,
                7,
            )
            conn.rollback()
        print(name, "migrated database read OK")


def check_drivers():
    db = work / "db.sqlite"
    with closing(sqlite3.connect(db)) as conn:
        conn.executescript("""
        CREATE TABLE player(id INTEGER, name TEXT, zone_id INTEGER, active BOOLEAN, icon BLOB);
        CREATE TABLE zone(id INTEGER, title TEXT);
        INSERT INTO player VALUES (9007199254740993,'fox',1,1,x'FF'),(2,'bee',2,0,NULL);
        INSERT INTO zone VALUES(1,'Forest');
        """)

    def check(sql, error):
        query("Bad", sql)
        generate("Bad.sql", "--sqlite", db, error=error)

    check("SELECT id, id FROM player", "duplicate")
    check("SELECT id FROM player; DELETE FROM player", "one statement")
    check("SELECT id FROM player WHERE id=? OR id=:p", "either")
    check("SELECT id FROM player WHERE id=:class", "reserved")
    (work / "Bad.sql").unlink()
    query(
        "Players",
        """SELECT p.id, p.name, z.title AS zoneName, p.active, p.icon
        FROM player p LEFT JOIN zone z ON p.zone_id=z.id
        WHERE p.id >= :minimum AND (:term IS NULL OR p.name=:term)
        AND p.name LIKE '%' AND ':ignore?'=':ignore?' ORDER BY p.id -- ?""",
    )
    query("Lookup", "SELECT id FROM player WHERE name=?")
    query("Drift", "SELECT * FROM zone")
    generate(".", "--sqlite", db)
    from generated.queries import Players, Players_async, Lookup, Drift
    from generated.dp_queries_codec import PlayersRowCodec

    with closing(sqlite3.connect(db)) as conn:
        conn.row_factory = sqlite3.Row
        expected = Players(conn, minimum=1, term=None)
        assert (
            len(expected) == 2
            and expected[0].zone_name is None
            and expected[0].active is False
        )
        row = expected[1]
        assert (row.id, row.zone_name, row.active, row.icon) == (
            9007199254740993,
            "Forest",
            True,
            b"\xff",
        )
        assert (
            PlayersRowCodec.unpack(PlayersRowCodec.pack(row, "dppack"), "dppack") == row
        )
        assert not Lookup(conn, "' OR 1=1 --")
        assert Lookup(conn, "fox")[0].id == row.id
        conn.execute("ALTER TABLE zone ADD COLUMN unexpected TEXT")
        try:
            Drift(conn)
        except ValueError as error:
            assert "unexpected" in str(error)
        else:
            raise AssertionError("projection drift undetected")
    engine = create_engine("sqlite:///" + db.as_posix())
    with engine.connect() as conn:
        assert Players(conn, 1, None) == expected
    engine.dispose()

    async def check_async():
        async with aiosqlite.connect(db) as conn:
            assert await Players_async(conn, 1, None) == expected
        engine = create_async_engine("sqlite+aiosqlite:///" + db.as_posix())
        async with engine.connect() as conn:
            assert await Players_async(conn, 1, None) == expected
        await engine.dispose()

    asyncio.run(check_async())
    print("sqlite3, aiosqlite, SQLAlchemy sync/async, dppack and drift checks passed")


sys.path.insert(0, str(work))
if len(sys.argv) == 2:
    check_migrations(Path(sys.argv[1]).resolve())
else:
    check_drivers()
