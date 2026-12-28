# DpSql로 Python, C#, Node.js에서 조회하기

## 입력에 따라 스키마 경로 선택하기

| 가지고 있는 것 | 시작점 | 검토할 결과 |
|---|---|---|
| JSON 샘플, JSONL, JSON Schema | `deukpack schema sample.json --out model.deuk` | 객체 구조와 선택 필드. DB 테이블로 쓰려면 별도로 엔티티와 키 결정 |
| 새 CSV 또는 TSV | `deukpack table schema` | 물리 열 이름, 타입, 필드 번호, 기본키 순서를 담은 엔티티 초안 |
| 이미 검토한 엔티티와 새 데이터 | `deukpack table import` | 기존 필드 번호를 유지하며 값과 키 검증 |
| C#의 `[DpQuery]` SQL 프로퍼티와 DB 스키마 | DpSql 빌드 플러그인 | SELECT 결과 타입과 조회 메서드. 테이블 변경은 별도 DDL 마이그레이션 |

### 기존 CSV에 타입 행 도입하기

타입 행과 이관, 임포트는 DeukPack 3.5.6부터 지원. 설치한 버전은 `deukpack --version`으로 확인.

```csv
owner,slot,label
int64,int16,string
9007199254740993,2,001
```

- 첫 레코드는 열 이름, 둘째는 모든 열의 타입, 셋째부터 데이터. TSV는 탭으로 구분하며 따옴표도 값으로 유지
- `--type-row`를 명시한 경우만 둘째 레코드를 타입으로 해석. `owner:int64` 같은 헤더와 혼용 금지
- 지원 타입은 `string bool sbyte byte int16 uint16 int32 uint32 int64 float double`. bool 값은 0 또는 1. 앞자리 0이 중요한 코드는 string
- 기본키 공란과 중복은 오류. 빈 문자열은 그대로 유지. 선택 숫자 열의 공란은 NULL. 선택 여부와 키 순서는 검토한 엔티티에서 관리
- 아래 첫 명령은 스키마가 없을 때만 실행. 이미 타입 행이 있으면 첫 명령에 `--type-row` 추가 후 이관 생략

```sh
deukpack table schema input.csv --namespace Game.Data --record Entry --table entries --key slot,owner --out entry.deuk
# Review entry.deuk before continuing
deukpack table migrate input.csv --schema entry.deuk --table entries --out typed.csv
deukpack table import typed.csv --type-row --schema entry.deuk --table entries
```

- `migrate`는 원본 검증 후 같은 형식의 새 파일만 생성. `import`는 기본적으로 검증만 수행. 기존 CSV는 타입 행 없이도 검증 가능
- DB에 추가하려면 마지막 명령에 `--sqlite game.db` 지정. Node의 `node:sqlite` 필요. 기존 DB 구조 대조 후 한 트랜잭션으로 INSERT. 충돌 시 전체 취소
- Node SDK 경로는 `DpTable.addTypeRow` → `DpTable.importTable`에 `{ typeRow: true }` 전달. 스칼라 열 전용

## DpTable과 DpSql 테이블 관리

레코드의 `[table]`은 이름을 snake_case로 바꾸고 `[table:item]`은 실제 표 이름을 `item`으로 지정한다. 기존 `entity`도 테이블 선언이다. 일반 레코드의 필드에 `[key]`, `[fk:item.cid]`, `[unique]`, `[index]`를 붙이면 생성이 실패한다. FK 대상은 스키마에 포함된 테이블의 단일 기본 키나 단일 고유 필드여야 하며 타입도 일치해야 한다.

테이블의 전체 namespace가 논리적 DB 소속을 결정한다. `namespace game` 안에서 `[fk:item.cid]`와 `[fk:game.item.cid]`는 같은 대상을 가리킨다. `[fk:user.auth.cid]`는 대상 선언을 include해도 생성 전에 거부한다. 일반 레코드에서 값을 전달하는 데는 이 제약이 없다. 물리적인 표 이름에는 namespace를 붙이지 않는다. DB 연결은 호출자가 선택한다.

- `deukpack table schema input.tsv --namespace Game.Data --record Entry --table entries --key slot,owner --out entry.deuk`
- 초안의 물리 열 `owner, slot`은 필드 `col_1, col_2`에 연결. `--key slot,owner`의 결과는 `key = "col_2, col_1"`. 필드명 변경 시 키와 인덱스도 함께 변경
- 헤더 타입 예시 `owner:int64`, `slot:int16`, `label:string`. 생략한 열만 정수 폭, 실수, 문자열 추론. 값의 앞자리 0이 중요한 식별자는 `string`으로 명시.
- 복합 기본키 `key = "slot, owner"`, 복합 보조 인덱스 `index_owner_slot = "owner, slot"`. 필드 번호와 별개로 키와 바인딩 순서를 선언. `unique_<이름>`은 단건 조회 생성.
- `deukpack table gen entry.deuk --out generated` → SQLite용 C# 테이블 관리자. `--read-only`로 `IDpSqlSource`를 받는 조회 리더 생성.
- C# 조회 리더에서 단일 정수 또는 문자열 키는 `FindMany(source, keys)`, 보조 키는 `By필드명Many(source, keys)`로 조회한다. 고유 키는 위치별 레코드 또는 null을 반환한다. 일반 인덱스는 위치마다 기본 키 순서의 목록을 반환하고 누락이면 빈 목록을 둔다. 복합 키와 상위 행에만 키가 있는 표는 이 경로로 추정하지 않는다.
- `ShopRow.item`에 `[fk:item.cid]`를 선언하고 `ItemRow [table:item]`의 cid가 단일 기본 키라면 `ItemRowReader.ForShopRowItem(source, offers)`가 매물 순서대로 대상 행을 반환한다. 준비된 키 사전을 첫 인자로 주면 SQL을 실행하지 않는다. 선택적 FK가 null이면 결과 위치를 유지하고 조회에서 제외한다.
- 중복 키는 한 번만 조회한다. 기본 페이지 크기는 500이며 연결의 바인딩 한도에 맞춰 `pageSize`를 지정할 수 있다. 중복 위치가 같은 객체를 공유하므로 읽기 전용으로 다룬다. 여러 페이지에 동일한 스냅샷이 필요하면 호출자가 트랜잭션을 유지한다.
- 기존 DpSql 빌드에 함께 생성할 때 `deukpack gen app.deuk --lang csharp --database sql --table-readers entries,items --out generated`. 물리 테이블 이름을 지정. 한 번의 생성에서 공유 행 타입과 매퍼, `dp_table_readers.cs` 출력.
- 단일 표 복합키 조회에는 DpTable 사용. JOIN, 집계, 그룹 행의 문맥과 저장 상태를 계산하는 조회에는 DpSql 사용.
- Node SDK의 `DpTable.importTable`은 승인된 IDL로 스칼라 헤더, 값 타입, 중복 기본키 검사. 정수 바인딩은 `bigint`, DB 트랜잭션은 호출자가 소유.


## 테이블 한 행과 JSON 칼럼에 각각 스키마 적용하기 (3.5.3)

보상 ID로 검색하고 아이템 목록은 통째로 읽는 예제다. `Reward`는 테이블 한 행, `Payload`는 가변 길이 목록을 담는 레코드다. `payload` 하나에 저장하므로 아이템 수에 따라 열을 추가할 필요가 없다. `packed_copy`는 바이너리 방식도 비교하기 위한 선택 필드다.

아래 정의를 `game.deuk`로 저장한다.

```deuk
namespace game
record ItemStack {
  1> int64 cid
  2> int64 count
}
record Payload {
  1> [columns:"item1, item2, item3"] [split:",*"] list<ItemStack> items
}
entity Reward [table:reward] {
  1> [key] required int64 id
  2> [storage:dpjson] required Payload payload
  3> [storage:dppack] optional Payload packed_copy
}
```

아래 조회를 `Rewards.sql`로 저장한다.

```sql
SELECT id, payload AS detail, packed_copy FROM reward WHERE id=:id
```

### Python에서 바인딩하고 읽기

빈 디렉터리에서 한 번 실행한다. Python 3.10 이상과 Pydantic 2가 필요하다. 기존 DB에서는 DDL을 다시 실행하지 않는다.

```sh
deukpack sql ddl game.deuk --target sqlite --out initial.sql
deukpack sql python Rewards.sql --schema game.deuk --out generated
```

```python
import sqlite3
from contextlib import closing
from pathlib import Path
from generated.game import ItemStack, Payload
from generated.queries import Rewards, bind_json, bind_pack

value = Payload(items=[ItemStack(cid=600, count=1), ItemStack(cid=603, count=2)])
with closing(sqlite3.connect("game.db")) as db, db:
    db.executescript(Path("initial.sql").read_text(encoding="utf-8"))
    db.execute("INSERT INTO reward(id, payload, packed_copy) VALUES(?,?,?)",
               (1, bind_json(value), bind_pack(value)))
    row, = Rewards(db, id=1)
    assert row.detail == value == row.packed_copy
    print(row.detail.items[1].cid)
```

- `dpjson`은 필드명이 일치하는 일반 JSON 텍스트를 읽는다. `int64`는 숫자와 문자열을 모두 읽고 문자열로 쓴다. `dppack`은 바이너리 열에 바인딩한다.
- `None`은 SQL NULL이다. `Payload(items=[])`는 아이템이 없는 레코드다. 두 값은 다르다.
- `--schema`는 DDL로 만든 임시 메모리 SQLite에서 SELECT를 분석한다. 원본 열을 직접 조회하면 별칭을 붙여도 코덱을 찾는다. 계산식은 원본 열 정보를 잃을 수 있다.
- `--sqlite game.db`는 기존 파일을 읽기 전용으로 분석한다. 스키마가 없으면 TEXT와 BLOB을 각각 문자열과 바이트로 돌려준다. 드라이버가 JSON 객체를 사전으로 반환해도 같은 코덱으로 검증한다.
- SQL 파일이 여러 개면 디렉터리를 한 번에 지정한다. 파일 하나당 SELECT 하나, 파일명은 PascalCase, 인자는 `:name` 또는 `?` 중 한 방식만 사용한다.

### CSV와 저장 방식 분리

`csv.DictReader`로 읽은 행을 어댑터에 전달한다. 앱별 표기 정리는 호출 전에 한다. 아래 예제는 빈 칸을 건너뛰고 선언 순서로 목록을 만든다.

```python
from generated.dp_cells import read_cells
value = read_cells(Payload, {"item1": "600*1,603*2", "item2": "", "item3": "701*3"})
assert [item.cid for item in value.items] == [600, 603, 701]
```

- 항목 검색과 조인이 필요하면 `value.items`를 순회해 자식 테이블에 저장한다. 전체를 읽는 경우에는 `bind_json(value)`를 사용한다.
- 기존 DB의 여러 TEXT 열을 그대로 읽을 때는 원본 필드의 `columns`와 `split`을 조회 행에 직접 선언한다. C# `--database sql`과 DDL이 같은 선언을 사용한다. 이 방식은 읽기 전용이다.
- 목록 구분자 하나, 레코드 내부 구분자 하나를 순서대로 지정한다. 예를 들어 `[split:",*"]`는 쉼표로 항목을 나누고 각 항목을 별표로 나눈다. 재귀 구조나 이스케이프가 필요하면 레코드 코덱을 쓴다.

### C# 레코드 파라미터

- C# 생성 시 필드명이나 SQL 열 이름이 `GetType`으로 변환되면 오류가 발생한다. `get_type`은 기존 DB에서도 이름을 변경해야 한다.
- C# `--database sql`은 다른 필드의 타입으로 참조되지 않은 최종 레코드를 조회 행으로 선택한다. 목록 원소와 JSON 내부 레코드는 일반 DTO로 생성한다. 같은 타입을 단독으로도 조회하려면 해당 조회의 입력을 분리한다.

`deukpack gen game.deuk --lang csharp --database sql --out cs`로 생성한다. 레코드 저장에는 코덱이 필요하다. SQLite 자체 테이블 API는 `--database sqlite`로 생성한다.

```csharp
var reward = new Reward { Payload = value };
cmd.CommandText = "UPDATE reward SET payload=@json WHERE id=1";
cmd.Parameters.AddWithValue("@json", reward.PayloadColumn.ToParameter());
cmd.ExecuteNonQuery();
```

### Python 드라이버와 마이그레이션 검증

| DB | Python 연결 | 검증한 마이그레이션 |
|---|---|---|
| SQLite | sqlite3, aiosqlite, SQLAlchemy 동기와 비동기 | Flyway, Liquibase, dbmate, Wrangler 로컬 D1 |
| PostgreSQL | psycopg, SQLAlchemy | Flyway |
| MySQL | PyMySQL, SQLAlchemy | Flyway |
| SQL Server | pyodbc, SQLAlchemy | Flyway |

- 연결, 트랜잭션, 커밋은 호출자가 관리한다. SQLAlchemy는 Connection을 전달한다. 비동기는 `await Rewards_async(conn, id=1)`로 호출한다.
- 서버에는 SQLite에서도 분석 가능한 공통 SELECT를 사용한다. 마이그레이션 적용 후 스키마 변경에 맞춰 다시 생성한다. SQL 식별자, 별칭, 반환 타입은 대상 DB에서 검증한다.
- 검증 명령은 `node scripts/verify-sql.cjs --python`과 `node scripts/verify-ddl.cjs --tools --python`이다. 후자는 설치된 도구로 별도 SQLite 파일을 만든다.
- 서버별 재현은 `python scripts/verify-python-server.py postgres`로 실행한다. MySQL은 `mysql`, SQL Server는 `mssql`을 지정한다. Podman 로컬 이미지, Flyway, SQLAlchemy, 대상 드라이버가 필요하다. SQL Server는 사용자가 약관에 동의한 환경에서만 실행한다.

## SQLite 조회 레코드의 정수 타입 (3.5.3)

`[DpQuery]`가 붙은 C# 프로퍼티에서 SQL을 추출한다. SQLite가 제공하는 원본 테이블명과 열 이름으로 `.deuk`의 선언을 찾아 조회 레코드와 매퍼를 생성한다. `item.cid`가 `int32`라면 `SELECT i.cid AS item_id FROM item i`의 `item_id`도 `int32`다. 타입 주석을 반복할 필요가 없다. C#은 드라이버가 반환한 64비트 정수를 범위 검사 후 변환한다.

```sh
deukpack sql Queries --sqlite game.db --schema tables.deuk --out generated
deukpack sql node Items.sql --sqlite game.db --schema tables.deuk --out generated-node
deukpack sql python Items.sql --sqlite game.db --schema tables.deuk --out generated-python
```

MSBuild에서는 `DpSqliteFile`과 `DpSqliteSchema`를 지정한다. `--schema`만 쓰면 메모리 DB에 테이블을 구성한다. 조회문은 실행하지 않고 준비 단계에서 열 정보를 읽는다. `--sqlite`만 쓰면 SQLite의 `INTEGER`는 기본적으로 `int64`다. 원본 열이 없는 계산식에는 `-- dp: total int64`처럼 결과 타입을 지정한다. 명시한 주석이 스키마보다 우선한다.

## SQLite on Node.js (3.5.2)

- Node.js 22.17.0에서 검증, 파일명은 PascalCase, 파일당 SELECT 하나, 위치 인자 `?`만 지원

```sql
-- Players.sql
SELECT p.id, z.title AS zoneName FROM player p
LEFT JOIN zone z ON p.zone_id = z.id WHERE p.id >= ?
```

```sh
deukpack sql node Players.sql --sqlite game.db --out generated
```

```js
import { DatabaseSync } from 'node:sqlite';
import { Players } from './generated/Players.cjs';
const db = new DatabaseSync('game.db');
try {
  console.log(Players(db, 9007199254740993n));
} finally {
  db.close();
}
```

- 생성물 = CommonJS 실행 모듈 `Players.cjs` + TypeScript 선언 `Players.d.cts` (모듈 해석 Node16 또는 NodeNext)
- SQLite INTEGER → `bigint`, NULL → `null`, 별칭 → 결과 속성명. 식의 타입은 SQL 주석으로 지정(예: `-- dp: total int64`)
- 동기 조회로 모든 행 반환. 연결은 호출자가 관리. 별칭 변경 후 재생성하고 `tsc --noEmit`으로 기존 참조 확인

## DpSql 3.5.0 DDL과 마이그레이션

- 원천은 `entity`와 고정 필드 번호. 이전 버전 IDL과 import 의존성 함께 보관
- `ddl` 단독 실행 시 최초 DDL, `--from` 사용 시 변경 SQL만 출력. 기존 파일 덮어쓰기 차단
- 아래 SQLite 단독 SQL과 PostgreSQL Flyway 예시는 독립 경로

```sh
deukpack sql ddl v1.deuk --target sqlite --out initial.sql
deukpack sql migration check v1.deuk --target sqlite --database existing.db
deukpack sql migration add Init v1.deuk --target postgres --migrator flyway --version 0001 --out migrations
deukpack sql migration add AddPrice v2.deuk --from v1.deuk --target postgres --migrator flyway --version 0002 --out migrations
deukpack sql migration status --target postgres --migrator flyway --out migrations
deukpack sql migration apply --target postgres --migrator flyway --out migrations
deukpack sql migration validate --target postgres --migrator flyway --out migrations
```

| Adapter | Targets | Output | Runner |
|---|---|---|---|
| flyway | sqlite, postgres, mysql, mssql | V0001__Init.sql | FLYWAY_URL, info/migrate/validate |
| liquibase | sqlite, postgres, mysql, mssql | changelog.xml + changes/0001_Init.sql | LIQUIBASE_COMMAND_URL, status/update/validate |
| dbmate | sqlite, postgres, mysql | 0001_Init.sql, up/down | DATABASE_URL, status/migrate --strict |
| wrangler | sqlite (D1) | 0001_Init.sql | --database DB, list/apply --local |
| native | sqlite | 0001_Init.cs | Migration0001.Apply(db) |

### 운영 조건

- DB, 도구별 전용 폴더, 고정 자릿수 증가 버전, 도구 CLI는 PATH에 설치. 연결 정보는 도구별 환경 설정 사용
- 기존 DB는 관리 대상 스키마 대조 후 해당 도구에서 기준선 등록. 자동 기준선 등록 없음
- SQLite `check`는 Node 22.13+ 권장. 테이블 옵션, 컬럼, PK, FK, 인덱스 대조. 트리거, CHECK 식 제외
- Wrangler는 Worker 루트에서 `--out migrations --database DB` 사용. 원격 적용은 Wrangler에서 별도 수행
- 내장 SQLite는 같은 네임스페이스의 생성 드라이버와 함께 컴파일. 최초 버전부터 순서대로 Apply 호출. 트랜잭션, 체크섬, 이력 내장

### 변경 범위

- 신규 테이블, 선택 또는 기본값 있는 컬럼 추가, 같은 번호의 컬럼 이름 변경, 인덱스 변경
- 테이블, 컬럼 삭제, 타입, 기본값, 키, FK 변경은 직접 작성 필요. 기존 적용 파일 수정 금지
- 이전 생성 파일의 스키마 해시와 `--from` 대조. 외부 작성 파일의 스키마는 별도 확인
- MySQL 8.0.13+ 기준. 인덱스 문자열은 MySQL VARCHAR(191), SQL Server NVARCHAR(450). 복합키 길이 확인 필요
- 전진 전용. dbmate down은 이력 삭제 전 중단. MySQL DDL 중간 실패 시 실제 상태 대조 필요

## DpSql 3.4.0 호환성 변경

- **재생성 필수** 패키지 업데이트 후 C# 프로젝트 재빌드. 기존 IDL 방식은 `deukpack gen` 재실행
- **파라미터 규칙 변경** C# `null` 직접 전달 시 `Bind(2001)`. SQL NULL은 `DBNull.Value` 또는 `SetNull()` 후 `ToParameter()`
- **결과 열 검사** 추론한 열과 실제 열 불일치 시 `SchemaMismatch(2007)`. 정상 0행과 구분
- **비동기 호출** 앱에서 [공용 어댑터](../../examples/csharp/DpAsyncAdapter.cs) 사용. 연결, 취소, 트랜잭션 정책은 앱에서 관리

## SQL을 한 번만 관리하기

게임에서 쓰는 JOIN 결과가 표 전체와 다르면 C# 프로퍼티에 SQL을 적는다.
`[DpQuery]`가 붙은 프로퍼티 이름이 공개 메서드 이름이 된다. 예를 들어 다음 쿼리는
`DpQueries.Monsters`와 `MonstersRow`를 만든다.

```csharp
using Dp.Queries;

static class MonsterQueries
{
    [DpQuery("many", "sqlite")]
    public static string Monsters => """
        SELECT m.cid, m.name, z.name AS zone_name
        FROM monster m LEFT JOIN zone z ON z.id = m.zone_id
        WHERE m.level >= @min
        ORDER BY m.cid LIMIT @take
        """;

    [DpQuery("one")]
    public static string CountMonsters { get; } = """
        -- dp: total int64
        SELECT COUNT(*) AS total FROM monster
        """;
}
```

열린 연결을 호출자가 관리한다. 파라미터 값은 드라이버에 별도로 바인딩한다.

```csharp
var rows = DpQueries.Monsters(db, new Dictionary<string, object?> {
    ["@min"] = 5, ["@take"] = 10
});
foreach (var row in rows)
    Console.WriteLine($"{row.Cid} {row.Name} {row.ZoneName ?? "미배치"}");
var total = DpQueries.CountMonsters(db)?.Total;
```

| 선언 | 생성되는 동작 |
|---|---|
| `[DpQuery]` 또는 `[DpQuery("many")]` | 전체 목록, 결과가 없으면 빈 목록 |
| `[DpQuery("one")]` | 첫 행 또는 null. 유일성을 검사하지 않으므로 필요하면 SQL에서 제한 |
| `[DpQuery("stream")]` | 열거 시 실행, ADO.NET에서 한 행씩 반환. 반복을 끝내면 리더와 명령 해제 |
| 두 번째 인자 | sqlite, mysql, postgres, mssql 중 현재 빌드 타깃에서만 등록 |

공통 SQL은 타깃을 생략한다. 방언별 SQL은 서로 다른 C# 클래스에 같은 이름의 프로퍼티로
두고 각각 타깃을 적는다. 한 번의 빌드는 한 DB를 선택한다. 같은 공개 이름의 활성 선언이
두 개면 실패한다. SQL 방언 변환이나 타깃 간 반환형 동일성 검사는 수행하지 않는다.

## 빌드

- DeukPack 3.3.0부터 지원. 소스 빌드 → `npm ci`, `npm run build`
- godot-enhanced 4.8.0 기준 → `Godot.NET.Sdk/4.8.0`, net11.0, Node 24.15.0, .NET 11 SDK
- SQLite 실행 예제 의존성 → `Microsoft.Data.Sqlite` 10.0.5

C# 프로젝트에 설치된 패키지의 상대 경로를 맞춰 아래 구문을 추가한다.

```xml
<PropertyGroup>
  <DpSqlSource>$(MSBuildProjectDirectory)/Queries</DpSqlSource>
  <DpSqlTarget>sqlite</DpSqlTarget>
  <DpSqliteFile>$(MSBuildProjectDirectory)/schema.db</DpSqliteFile>
  <DpSqlNamespace>dp.queries</DpSqlNamespace>
</PropertyGroup>
<Import Project="node_modules/deukpack/templates/sql-scan/DeukPack.Sql.targets" />
```

`dotnet build`는 CoreCompile 직전에 대상 소스를 스캔한다. 프로젝트에 포함한 Queries 디렉터리의
정적 문자열 프로퍼티에 표현식 본문 또는 읽기 전용 초기값을 쓴다. Roslyn으로 상수만 읽는다.
실행 중 문자열 조립, C# 실행, 호출부 추측은 하지 않는다. 스캔은 별도 구문 분석으로 수행되므로
프로젝트의 조건부 컴파일 기호나 외부 프로젝트 상수에 의존하지 않는다.
디자인 타임 빌드는 건너뛴다. 최초에 실제 빌드를 실행한다.

## 외부 연결 풀과 오류 추적

- 예시의 `connections` = 앱 소유 풀. Rent → 열린 IDbConnection 독점 대여, Ping → bool
- 기본 검사 = Open 상태. 유휴 연결 단절 검출은 드라이버별 validate 지정
- 정상, 조기 종료 → release, 검사, 쿼리, 정리 실패 → discard. 각각 생략 시 Dispose
- 드라이버 풀의 물리 연결 폐기는 discard에 직접 연결. 반환 콜백 실패 시 이중 반환 방지로 재호출 없음
- 트랜잭션은 동일한 연결과 함께 직접 전달. 자동 재시도 없음

```csharp
var pool = new DpSqlPool(rent: connections.Rent, release: connections.Return,
    discard: connections.Invalidate, validate: connections.Ping, commandTimeout: 10);
var result = DpTryQueries.CountMonsters(pool);
if (result.Error is { } e)
    Console.Error.WriteLine($"{e.TraceId} {e.Query} {(int)e.Code} {e.Stage} {e.ProviderCode}");
else
    Console.WriteLine(result.Value?.Total);
```

### DpSqlCode

- 0 Ok, 1001 Rent, 1002 Connection
- 2001 Bind, 2002 Execute, 2003 Read, 2004 Map
- 2005 Timeout, 2006 Cancelled, 2007 SchemaMismatch, 3001 Release

- Code = 오류 분류, Stage = 실패 지점. 실행 중 연결 닫힘 → Connection / Execute
- Timeout, Cancelled = TimeoutException, OperationCanceledException. 드라이버 고유 오류는 ProviderCode(DbException.ErrorCode)와 Cause 확인
- TraceId = 실패별 ID, Query = 프로퍼티명. Cause, CleanupErrors 원문에 민감 정보 포함 가능
- DpTryQueries 및 DpSql.TryReadOne/TryReadAll → 실패 시 Value 없음. 단건 0행은 Ok + null
- stream → DpTryQueries는 전체 목록으로 수집, DpQueries는 지연 열거. 원본 예외에서 DpSql.ErrorOf(ex) 조회

## PostgreSQL 장애 시뮬레이션

- 검증 환경 → PostgreSQL 17.11, Npgsql 10.0.2, Godot.NET.Sdk 4.8.0, 직접 연결
- 테스트 DB의 Npgsql 연결 문자열을 DPSQL_CONNECTION에 설정 → 빌드 후 `mise exec -- node scripts/verify-sql-postgres.cjs`
- 전용 풀 크기 1, 별도 제어 연결. pg_terminate_backend로 이번 실행의 유휴, 조회 중 세션만 종료
- 연결 재사용, 단절 복구, 대여, 명령 시간 초과, 실행, 열거 중 0 나누기 검사. 업무 테이블 접근 없음
- .NET 5 이상 → Error.SqlState로 22012(0 나누기), 57P01(관리자 종료) 확인. 내부 TimeoutException도 Timeout으로 분류

## MySQL과 SQL Server 장애 시뮬레이션

- Podman 및 DeukPack 빌드 필요. 루프백 임시 포트, 전용 컨테이너, 종료 시 해당 컨테이너 정리
- MySQL 8.4 → `mise exec -- npm install --prefix test-output --no-save mysql2@3` 후 `mise exec -- node scripts/verify-sql-server.cjs mysql`
- SQL Server 2022 Developer → 사용권 동의 후 해당 프로세스에 ACCEPT_EULA=Y 설정, `mise exec -- node scripts/verify-sql-server.cjs mssql`
- 검사 범위 → 프로퍼티 분석, 생성, one/many/stream, 외부 풀 재사용, 유휴, 실행 중 단절, SQL 오류, 시간 초과, 후속 조회
- DpSqlPool의 isTimeout에 드라이버 판별 함수 전달. 기본 분류는 .NET TimeoutException 및 내부 예외 기준

```csharp
// MySqlConnector
var mysqlPool = new DpSqlPool(rentMySql, isTimeout: ex =>
    ex is MySqlConnector.MySqlException { ErrorCode: MySqlConnector.MySqlErrorCode.CommandTimeoutExpired });
// Microsoft.Data.SqlClient
var sqlPool = new DpSqlPool(rentSqlServer, isTimeout: ex =>
    ex is Microsoft.Data.SqlClient.SqlException { Number: -2 });
```

## 사용자 정의 연결

- 생성된 IDpSqlPool 구현체 → DpQueries, DpTryQueries, DpSql 첫 인수로 전달. 별도 드라이버 상속 불필요
- Rent → 열린 IDbConnection 독점 대여, Validate → 상태 확인 후 실제 서버 응답 검사
- Release → 정상 반환, Discard → 실패 연결 폐기 및 동일 TraceId 기록. 대여 자체 실패 시 풀에서 정리
- CommandTimeout 기본값 null → 드라이버 설정 유지. IsTimeout 기본값 false → 드라이버별 판별 필요 시 재정의
- ADO.NET 외부 엔진의 위치 인수, 사전 행 → IDpSqlSource.Query 구현 후 DpQueries 사용

```csharp
using System;
using System.Data;
using Dp.Queries;

sealed class AppPool(Func<IDbConnection> rent, Action<IDbConnection> release,
    Action<IDbConnection, DpSqlError> invalidate) : IDpSqlPool
{
    public IDbConnection Rent() => rent();
    public int? CommandTimeout => 10;
    public bool Validate(IDbConnection db)
    {
        using var ping = db.CreateCommand();
        ping.CommandText = "SELECT 1";
        ping.CommandTimeout = 2;
        return Convert.ToInt32(ping.ExecuteScalar()) == 1;
    }
    public void Release(IDbConnection db) => release(db);
    public void Discard(IDbConnection db, DpSqlError error) => invalidate(db, error);
}
```

### 유휴 세션 장애

- PostgreSQL idle_session_timeout, MySQL wait_timeout 1초 만료, SQL Server KILL 후에도 클라이언트 상태 Open 관찰
- 검증 쿼리 실패 시 업무 SQL 전 폐기, 첫 호출 Connection(1002), 다음 호출 새 연결. 재시도 여부는 앱에서 결정
- stream 중단 시 foreach 또는 using으로 열거자 해제. 단일 트랜잭션은 직접 대여한 연결을 끝까지 유지

### 로컬 지연 시간 표본 (3.4.0)

- Windows, Podman 루프백, Godot.NET.Sdk 4.8.0 Debug, 결과 확인 후 20회 예열, 200회 순차 측정
- SQLite → 열린 연결에서 3행 COUNT. 서버 → 풀 대여, SELECT 1, 세션 ID 조회, 반환 포함
- DB별 검사 동시 실행 중 측정. 네트워크, 쿼리, 부하에 따라 변동. DB 간 순위 비교용 아님

| DB | p50 µs | p95 µs |
|---|---:|---:|
| SQLite | 12.2 | 18.0 |
| PostgreSQL 17.11 | 742.1 | 1046.8 |
| MySQL 8.4.13 | 661.4 | 932.3 |
| SQL Server 16.00.4335 | 930.0 | 1364.9 |

## C# 이후 언어별 확장 검토

- C# 프로퍼티와 Node.js, Python SQL 파일에서 SQLite 열 분석, 타입 추론, 별칭 검사 공유

| 언어 | 검증 범위 | 추가 구현과 검증 |
|---|---|---|
| Node.js | 3.5.2 SQLite JOIN, bigint, NULL, TS 별칭 검사 | Promise, AsyncIterable, 취소 시 풀 반환 |
| Python | DB 4종 동기 조회, SQLite 비동기 조회, 레코드 바인딩 | 서버 비동기 드라이버와 장애 복구 |
| Go | 결과 구조체 컴파일 | database/sql, Scan과 NULL 매핑, context 취소, Rows.Err 처리 |

- 공통 통과 조건 → 4종 DB에서 바인딩, JOIN, NULL, 중도 종료, 유휴 만료, 복구 검증 후 동일 조건의 p50, p95 측정

## godot-enhanced

- Godot SDK 유지, 쿼리 프로퍼티는 `Queries/`에 배치, Import 경로는 프로젝트 파일 기준
- Debug 생성 위치 → `.godot/mono/temp/obj/Debug/dp-sql/sqlite/`, 빌드 대상 자동 포함
- 분석기 임시 소스 `obj/deukpack-sql/` → 게임 컴파일에서 자동 제외
- DeukPack 빌드 후 `node scripts/verify-sql.cjs` → SQLite 실행 및 조회 열 변경 후 재빌드 검사

## CLI

직접 실행할 때는 생성 전용 디렉터리를 쓴다. 기존 IDL 출력 폴더와 섞으면 이전 생성물 정리 대상이 된다.

```sh
deukpack sql Queries --target sqlite --sqlite schema.db --out obj/sqlite
deukpack sql Queries --target postgres --out obj/postgres
deukpack sql Queries --target mysql --out obj/mysql
deukpack sql Queries --target mssql --out obj/mssql
```

## 분석기 경계

| 타깃 | 빌드 입력과 동작 |
|---|---|
| SQLite | Node 내장 sqlite가 읽기 전용 DB에 prepare 후 columns() 조회. 결과식 타입 정보가 없으면 주석 필요 |
| MySQL | 프로젝트에 `npm i -D mysql2` 설치. DPSQL_CONNECTION에 MySQL URL을 설정. mysql2의 prepare 응답에서 열을 읽으며 분석용 @name은 ?로 바꿈 |
| PostgreSQL | DPSQL_CONNECTION에 Npgsql 연결 문자열 설정. SchemaOnly로 열 정보 조회. 파라미터마다 `-- param: @min bigint`처럼 한 줄로 선언 |
| SQL Server | DPSQL_CONNECTION에 Microsoft.Data.SqlClient 연결 문자열 설정. sys.sp_describe_first_result_set으로 분석. 변수마다 `-- param: @min int`처럼 선언 |

대상 DB의 마이그레이션이 적용된 개발용 스키마와 최소 조회 권한의 빌드 계정을 쓴다.
연결 문자열은 환경 변수에만 제공한다. SQL 본문은 생성된 앱에 포함된다.
서버 분석에는 네트워크와 해당 DB가 필요하다. 앱이 실행할 ADO.NET 드라이버는 프로젝트에서 선택한다.
한 프로퍼티에는 결과 집합 하나인 SELECT 또는 WITH 조회만 적는다. 서버 파라미터 힌트는 단일 단어 타입에 한한다.
MySQL 사용자 변수와 @파라미터를 섞지 않는다.

## 무엇이 바뀌면 다시 생성되는가

1. 수집기가 이름, 대상, 모드, SQL, 소스 위치를 읽는다.
2. 선택한 분석기가 실제 결과 열 이름과 DB 타입을 반환한다. 결과가 비어도 동작한다.
3. 공통 규칙으로 임시 `queries.deuk`를 작성하고 기존 C# 생성기에 전달한다.
   LEFT JOIN을 고려해 추론한 필드는 모두 optional이다. 열 이름은 영문 식별자로 지정한다.
   중복되거나 식별자로 쓸 수 없는 열에는 AS를 붙인다. 정수는 int64, 실수는 double로 정규화한다.
   bool, string, binary도 지원한다. 날짜, 정밀 소수, 전용 타입은 SQL에서 명시적으로 변환한다.
   `-- dp: total int64`는 반환 타입을 지정한다. 실제 값의 형태를 바꾸지는 않는다.
4. `DpQueries.g.cs`에 SQL과 메서드를, `dp_sql.cs`에 매퍼를 출력한다.
   소스와 스키마는 매 빌드 검사하고 산출물이 같으면 다시 쓰지 않는다.
   WHERE, ORDER BY, LIMIT만 변경하면 결과형은 유지된다. 새 열은 다음 빌드에서 속성으로 나타난다.
   삭제한 열을 쓰는 호출부는 컴파일에서 검출된다. 임시 IDL의 번호는 열 순서이므로 영속 프로토콜에 재사용하지 않는다.

## 컬럼 상태와 SQL NULL

| 입력 | Column.State | IsNull() | ToParameter() |
|---|---|---|---|
| 새 행, Unset() | Unset | false | 바인딩 불가 |
| C# null | Null | false | 바인딩 불가 |
| DB NULL, SetNull() | DbNull | true | DBNull.Value |
| 0, 빈 문자열 등 | Value | false | 원래 값 |

```csharp
var row = new MonstersRow();
row.ZoneNameColumn.SetNull();
if (row.ZoneNameColumn.IsNull())
    parameter.Value = row.ZoneNameColumn.ToParameter(); // DBNull.Value
row.ZoneName = "field"; // Value
row.ZoneName = null;    // Null
row.ZoneNameColumn.Unset();
```

- 미지정, C# null 상태에서 `ToParameter()` 호출 시 `InvalidOperationException` 발생
- 필수 열의 SetNull() → DataException. 명시적 기본값이 있는 열은 초기값 유지, 상태는 Column.State로 확인
- 컬럼 접근자는 ref 반환. 직접 호출하거나 ref 지역 변수 사용. 이름 충돌 시 접근자 끝에 밑줄 추가
- 쿼리 추론 결과에서 누락, 추가, 중복 열 → SchemaMismatch(2007). 열 순서 변경 허용. 정상 단건 조회 0행 → Ok + null
- 열 이름과 존재 여부는 첫 행 전에 검사. 값 변환 오류는 Map 단계에서 판정

## 외부 비동기 어댑터

- [DpAsyncAdapter.cs](../../examples/csharp/DpAsyncAdapter.cs) → 애플리케이션 코드. 기본 네임스페이스 Dp.Queries, .NET 7 이상
- 생성 코드 → DpQueryText의 SQL과 DpSql.BindRow의 현재 행 매퍼 제공. 결과 집합마다 한 번 바인딩
- 호출자 → 연결, 명령, 파라미터, 트랜잭션 관리. 어댑터 → 드라이버 비동기 호출, 토큰 전달, 리더 정리, 쿼리별 시간 기록
- 시간 범위 → 열거 시작부터 종료까지, 소비자 처리 시간 포함. 드라이버 예외와 취소는 호출자에게 전달

```csharp
await using var command = db.CreateCommand();
command.CommandText = DpQueryText.CountMonsters;
await foreach (var row in DpAsyncAdapter.Read<CountMonstersRow>(
    command, nameof(DpQueryText.CountMonsters),
    (query, elapsed) => Console.WriteLine($"{query} {elapsed.TotalMilliseconds:F2} ms"),
    cancellationToken))
    Console.WriteLine(row.Total);
```

- 공용 검증 → 실제 연결 2개, 대기 요청 16개, 대여 대기 취소, NULL 왕복, 중복 키 실패 후 롤백 및 재조회
- PostgreSQL, MySQL과 SQL Server → 실행 도중 취소. SQLite → 실행 직전 취소만 검증

## 기존 IDL과 Godot

계약을 직접 관리할 경우 `deukpack gen models.deuk --lang csharp --database sql --out gen`으로
일반 record와 entity에 매퍼를 생성한다. 기존 `--database sqlite`는 표, 인덱스, CRUD용이다.
두 경로를 함께 쓰면 출력 폴더와 네임스페이스를 구분한다.

`DpSql.ReadAll<T>(db, sql, parameters)`, `ReadOne<T>`, `Read<T>`는 연결 또는 이미 연 리더를 받는다.
리더를 직접 넘기면 호출자가 닫는다. 리더 열 이름을 결과 집합당 한 번 바인딩하고 생성 코드가 속성에 쓴다.
필드 이름은 대소문자를 구분하지 않고 [column]을 따른다. 추가 열은 무시한다.
필수 열 누락과 NULL, 매핑 대상 중복, 정수 범위 초과, 소수의 정수 변환은 오류다.
일반 필드는 누락 또는 NULL이면 초기값을 유지한다. 선택 필드는 생성된 기본값을 따른다.
enum은 IDL 이름 또는 정수, binary는 byte[]를 받는다. 중첩 객체 자동 조립은 지원하지 않는다.

Godot SQLite처럼 사전 행을 반환하는 환경은 `DpSql.Map<T>(row)` 또는 `IDpSqlSource`를 사용한다.
`Query(string sql, IReadOnlyList<object?> bindings)`에서 기존 query_with_bindings를 실행하고 각 행의 키, 값 쌍을 반환한다.
이 경로는 기존 사전 생성 비용과 행별 이름 조회가 남는다. 중복 열이 사전에서 이미 덮인 경우 복구할 수 없다.
숫자의 빈 문자열은 NULL과 다르다. 기존 데이터가 이 규칙을 쓰면 해당 숫자 열에만
`NULLIF(hp, '') AS hp`와 `-- dp: hp int64`를 적용한다.
실행 시 열 목록이나 테이블 자체가 바뀌는 쿼리는 모양별로 분리하거나 기존 사전 경로에 둔다.

## 검증

`node scripts/verify-sql.cjs`가 새 SQLite DB에서 프로퍼티 등록, JOIN, NULL, 필터, 정렬, 페이징,
집계, 트랜잭션, 사전 입력, 오류 진단, 열 추가 후 재빌드를 검사한다.
서버 타깃은 연결 환경에서 `deukpack sql`을 별도로 실행하고 생성 IDL과 실제 호출 결과를 대조한다.
