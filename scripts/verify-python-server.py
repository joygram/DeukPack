"""Run Flyway and Python against disposable loopback-only Podman containers, using local images."""

from pathlib import Path
import os, subprocess as sp, sys, secrets, tempfile, time, traceback
from sqlalchemy import create_engine, URL

root = Path(__file__).resolve().parents[1]
(root / "test-output").mkdir(exist_ok=True)
cli = root / "dist/cli/main.js"


def call(*cmd, **opts):
    r = sp.run(cmd, text=True, stdout=sp.PIPE, stderr=sp.STDOUT, timeout=100, **opts)
    if r.returncode:
        raise RuntimeError(r.stdout[-1400:])
    return r.stdout.strip()


suites = {
    "postgres": (
        "docker.io/pgvector/pgvector:pg17",
        5432,
        "postgres",
        "POSTGRES_PASSWORD",
        "postgresql+psycopg",
        "postgres",
    ),
    "mysql": (
        "docker.io/library/mysql:8.4",
        3306,
        "root",
        "MYSQL_ROOT_PASSWORD",
        "mysql+pymysql",
        "demo",
    ),
    "mssql": (
        "mcr.microsoft.com/mssql/server:2022-latest",
        1433,
        "sa",
        "MSSQL_SA_PASSWORD",
        "mssql+pyodbc",
        "demo",
    ),
}


def verify(target):
    if target == "mssql" and os.getenv("ACCEPT_EULA") != "Y":
        raise SystemExit("SQL Server requires ACCEPT_EULA=Y in your environment")
    image, port, user, key, driver, db = suites[target]
    work = Path(tempfile.mkdtemp(dir=root / "test-output"))
    os.chdir(work)
    pwd = "Dp9!" + secrets.token_hex(14)
    env = os.environ.copy()
    env[key] = pwd
    flags = {
        "postgres": [],
        "mysql": ["-e", "MYSQL_DATABASE=demo", "-e", "MYSQL_ROOT_HOST=%"],
        "mssql": ["-e", "ACCEPT_EULA", "-e", "MSSQL_PID=Developer"],
    }[target]
    container = call(
        "podman",
        "run",
        "--rm",
        "-d",
        "--pull=never",
        "-p",
        f"127.0.0.1::{port}",
        "-e",
        key,
        *flags,
        image,
        env=env,
    )
    try:
        endpoint = call("podman", "port", container, str(port) + "/tcp").splitlines()[0]
        port = int(endpoint.rsplit(":", 1)[1])
        h = "127.0.0.1"
        options = {
            "mssql": {
                "driver": "ODBC Driver 17 for SQL Server",
                "TrustServerCertificate": "yes",
            },
            "mysql": {"charset": "utf8mb4"},
        }.get(target, {})
        url = URL.create(driver, user, pwd, h, port, db, query=options)
        for attempt in range(45):
            try:
                if target == "mssql":
                    admin = create_engine(
                        url.set(database="master"), isolation_level="AUTOCOMMIT"
                    )
                    with admin.connect() as c:
                        c.exec_driver_sql(
                            "IF DB_ID('demo') IS NULL CREATE DATABASE demo"
                        )
                    admin.dispose()
                engine = create_engine(url)
                with engine.connect() as c:
                    c.exec_driver_sql("SELECT 1")
                break
            except Exception:
                if attempt == 44:
                    raise
                time.sleep(2)
        jdbc = {
            "postgres": f"postgresql://{h}:{port}/{db}",
            "mysql": f"mysql://{h}:{port}/{db}?allowPublicKeyRetrieval=true&useSsl=false",
            "mssql": f"sqlserver://{h}:{port};databaseName=demo;encrypt=false;trustServerCertificate=true",
        }[target]
        env.update(FLYWAY_URL="jdbc:" + jdbc, FLYWAY_USER=user, FLYWAY_PASSWORD=pwd)

        def sql(*args):
            return call("node", cli, "sql", *args, env=env)

        for n in [1, 2]:
            Path(f"v{n}.deuk").write_text(
                "namespace game\nrecord Payload { 1> list<int64> ids }\nentity Player [table:players] {\n 1> [key] required int64 id\n 2> required string label\n"
                + (
                    " 3> optional int32 score\n 4> [storage:dpjson] optional Payload payload\n 5> [storage:dppack] optional Payload packed_copy\n"
                    if n == 2
                    else ""
                )
                + "}\n"
            )
            sql(
                "migration",
                "add",
                "Step" + str(n),
                f"v{n}.deuk",
                "--version",
                f"000{n}",
                "--target",
                target,
                "--migrator",
                "flyway",
                "--out",
                "flyway",
                *(["--from", "v1.deuk"] if n == 2 else []),
            )
            sql(
                "migration",
                "apply",
                "--target",
                target,
                "--migrator",
                "flyway",
                "--out",
                "flyway",
            )
            if n == 1:
                with engine.begin() as c:
                    c.exec_driver_sql(
                        "INSERT INTO players(id,label) VALUES(9007199254740993,'fox')"
                    )
        for action in ["validate", "apply", "status"]:
            sql(
                "migration",
                action,
                "--target",
                target,
                "--migrator",
                "flyway",
                "--out",
                "flyway",
            )
        # Exercise both the SQLAlchemy connection and its underlying DB-API driver.
        Path("Players.sql").write_text(
            "SELECT id,label,score,payload,packed_copy FROM players WHERE id>=:minimum AND label LIKE '%' AND label=:name"
        )
        sql("python", "Players.sql", "--schema", "v2.deuk", "--out", "generated")
        sys.path.insert(0, str(work))
        from generated.queries import Players, bind_json, bind_pack
        from generated.game import Payload
        from sqlalchemy import text

        value = Payload(ids=[1, 2, 9007199254740993])
        with engine.begin() as c:
            c.execute(
                text("UPDATE players SET payload=:payload,packed_copy=:packed_copy"),
                dict(payload=bind_json(value), packed_copy=bind_pack(value)),
            )
        with engine.connect() as c:
            for dbconn in [c, c.connection.driver_connection]:
                (row,) = Players(dbconn, minimum=1, name="fox")
                assert (
                    row.id == 9007199254740993
                    and row.score is None
                    and row.payload == value == row.packed_copy
                )
                assert not Players(dbconn, 1, "' OR 1=1 --")
                print(
                    target,
                    type(dbconn).__module__,
                    "Flyway + JSON + dppack OK",
                    flush=True,
                )
        engine.dispose()
    except Exception:
        raise RuntimeError(traceback.format_exc().replace(pwd, "***")[-1600:]) from None
    finally:
        os.chdir(root)
        call("podman", "stop", "-t", "3", container)


if __name__ == "__main__":
    if len(sys.argv) != 2 or sys.argv[1] not in suites:
        raise SystemExit("Expected one of postgres, mysql, mssql")
    verify(sys.argv[1])
