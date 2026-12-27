# DpSql · C#과 Node.js

## Node.js · SQLite · 3.5.2

- Node.js 22.17.0에서 검증 · 파일명은 PascalCase · 파일당 SELECT 하나 · 위치 인자 `?`만 지원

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

## DpSql 3.5.0 · DDL과 마이그레이션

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
| flyway | sqlite, postgres, mysql, mssql | V0001__Init.sql | FLYWAY_URL · info/migrate/validate |
| liquibase | sqlite, postgres, mysql, mssql | changelog.xml + changes/0001_Init.sql | LIQUIBASE_COMMAND_URL · status/update/validate |
| dbmate | sqlite, postgres, mysql | 0001_Init.sql · up/down | DATABASE_URL · status/migrate --strict |
| wrangler | sqlite (D1) | 0001_Init.sql | --database DB · list/apply --local |
| native | sqlite | 0001_Init.cs | Migration0001.Apply(db) |

### 운영 조건

- DB·도구별 전용 폴더, 고정 자릿수 증가 버전, 도구 CLI는 PATH에 설치. 연결 정보는 도구별 환경 설정 사용
- 기존 DB는 관리 대상 스키마 대조 후 해당 도구에서 기준선 등록. 자동 기준선 등록 없음
- SQLite `check`는 Node 22.13+ 권장. 테이블 옵션·컬럼·PK·FK·인덱스 대조. 트리거·CHECK 식 제외
- Wrangler는 Worker 루트에서 `--out migrations --database DB` 사용. 원격 적용은 Wrangler에서 별도 수행
- 내장 SQLite는 같은 네임스페이스의 생성 드라이버와 함께 컴파일. 최초 버전부터 순서대로 Apply 호출. 트랜잭션·체크섬·이력 내장

### 변경 범위

- 신규 테이블, 선택 또는 기본값 있는 컬럼 추가, 같은 번호의 컬럼 이름 변경, 인덱스 변경
- 테이블·컬럼 삭제, 타입·기본값·키·FK 변경은 직접 작성 필요. 기존 적용 파일 수정 금지
- 이전 생성 파일의 스키마 해시와 `--from` 대조. 외부 작성 파일의 스키마는 별도 확인
- MySQL 8.0.13+ 기준. 인덱스 문자열은 MySQL VARCHAR(191), SQL Server NVARCHAR(450). 복합키 길이 확인 필요
- 전진 전용. dbmate down은 이력 삭제 전 중단. MySQL DDL 중간 실패 시 실제 상태 대조 필요

## DpSql 3.4.0 · 호환성 변경

- **재생성 필수** · 패키지 업데이트 후 C# 프로젝트 재빌드. 기존 IDL 방식은 `deukpack gen` 재실행
- **파라미터 규칙 변경** · C# `null` 직접 전달 시 `Bind(2001)`. SQL NULL은 `DBNull.Value` 또는 `SetNull()` 후 `ToParameter()`
- **결과 열 검사** · 추론한 열과 실제 열 불일치 시 `SchemaMismatch(2007)`. 정상 0행과 구분
- **비동기 호출** · 앱에서 [공용 어댑터](../../examples/csharp/DpAsyncAdapter.cs) 사용. 연결·취소·트랜잭션 정책은 앱에서 관리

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
- 정상·조기 종료 → release, 검사·쿼리·정리 실패 → discard. 각각 생략 시 Dispose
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

- 0 Ok · 1001 Rent · 1002 Connection
- 2001 Bind · 2002 Execute · 2003 Read · 2004 Map
- 2005 Timeout · 2006 Cancelled · 2007 SchemaMismatch · 3001 Release

- Code = 오류 분류, Stage = 실패 지점. 실행 중 연결 닫힘 → Connection / Execute
- Timeout·Cancelled = TimeoutException·OperationCanceledException. 드라이버 고유 오류는 ProviderCode(DbException.ErrorCode)와 Cause 확인
- TraceId = 실패별 ID, Query = 프로퍼티명. Cause·CleanupErrors 원문에 민감 정보 포함 가능
- DpTryQueries 및 DpSql.TryReadOne/TryReadAll → 실패 시 Value 없음. 단건 0행은 Ok + null
- stream → DpTryQueries는 전체 목록으로 수집, DpQueries는 지연 열거. 원본 예외에서 DpSql.ErrorOf(ex) 조회

## PostgreSQL 장애 시뮬레이션

- 검증 환경 → PostgreSQL 17.11, Npgsql 10.0.2, Godot.NET.Sdk 4.8.0, 직접 연결
- 테스트 DB의 Npgsql 연결 문자열을 DPSQL_CONNECTION에 설정 → 빌드 후 `mise exec -- node scripts/verify-sql-postgres.cjs`
- 전용 풀 크기 1, 별도 제어 연결. pg_terminate_backend로 이번 실행의 유휴·조회 중 세션만 종료
- 연결 재사용·단절 복구, 대여·명령 시간 초과, 실행·열거 중 0 나누기 검사. 업무 테이블 접근 없음
- .NET 5 이상 → Error.SqlState로 22012(0 나누기), 57P01(관리자 종료) 확인. 내부 TimeoutException도 Timeout으로 분류

## MySQL·SQL Server 장애 시뮬레이션

- Podman 및 DeukPack 빌드 필요. 루프백 임시 포트, 전용 컨테이너, 종료 시 해당 컨테이너 정리
- MySQL 8.4 → `mise exec -- npm install --prefix test-output --no-save mysql2@3` 후 `mise exec -- node scripts/verify-sql-server.cjs mysql`
- SQL Server 2022 Developer → 사용권 동의 후 해당 프로세스에 ACCEPT_EULA=Y 설정, `mise exec -- node scripts/verify-sql-server.cjs mssql`
- 검사 범위 → 프로퍼티 분석·생성, one/many/stream, 외부 풀 재사용, 유휴·실행 중 단절, SQL 오류, 시간 초과, 후속 조회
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
- ADO.NET 외부 엔진의 위치 인수·사전 행 → IDpSqlSource.Query 구현 후 DpQueries 사용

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

- PostgreSQL idle_session_timeout·MySQL wait_timeout 1초 만료, SQL Server KILL 후에도 클라이언트 상태 Open 관찰
- 검증 쿼리 실패 시 업무 SQL 전 폐기, 첫 호출 Connection(1002), 다음 호출 새 연결. 재시도 여부는 앱에서 결정
- stream 중단 시 foreach 또는 using으로 열거자 해제. 단일 트랜잭션은 직접 대여한 연결을 끝까지 유지

### 로컬 지연 시간 표본 · 3.4.0

- Windows·Podman 루프백, Godot.NET.Sdk 4.8.0 Debug, 결과 확인 후 20회 예열·200회 순차 측정
- SQLite → 열린 연결에서 3행 COUNT. 서버 → 풀 대여·SELECT 1·세션 ID 조회·반환 포함
- DB별 검사 동시 실행 중 측정. 네트워크·쿼리·부하에 따라 변동. DB 간 순위 비교용 아님

| DB | p50 µs | p95 µs |
|---|---:|---:|
| SQLite | 12.2 | 18.0 |
| PostgreSQL 17.11 | 742.1 | 1046.8 |
| MySQL 8.4.13 | 661.4 | 932.3 |
| SQL Server 16.00.4335 | 930.0 | 1364.9 |

## C# 이후 언어별 확장 검토

- C# 프로퍼티와 Node.js SQL 파일에서 SQLite 열 분석·타입 추론·별칭 검사 공유

| 언어 | 검증 범위 | 추가 구현과 검증 |
|---|---|---|
| Node.js | 3.5.2 SQLite JOIN·bigint·NULL·TS 별칭 검사 | Promise·AsyncIterable, 취소 시 풀 반환 |
| Python | Pydantic v2 객체 생성 | 동기·비동기 커서, 파라미터 표기 변환, 컨텍스트 종료 시 정리 |
| Go | 결과 구조체 컴파일 | database/sql, Scan과 NULL 매핑, context 취소·Rows.Err 처리 |

- 공통 통과 조건 → 4종 DB에서 바인딩·JOIN·NULL·중도 종료·유휴 만료·복구 검증 후 동일 조건의 p50·p95 측정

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
   bool, string, binary도 지원한다. 날짜·정밀 소수·전용 타입은 SQL에서 명시적으로 변환한다.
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

- 미지정·C# null 상태에서 `ToParameter()` 호출 시 `InvalidOperationException` 발생
- 필수 열의 SetNull() → DataException. 명시적 기본값이 있는 열은 초기값 유지, 상태는 Column.State로 확인
- 컬럼 접근자는 ref 반환. 직접 호출하거나 ref 지역 변수 사용. 이름 충돌 시 접근자 끝에 밑줄 추가
- 쿼리 추론 결과에서 누락·추가·중복 열 → SchemaMismatch(2007). 열 순서 변경 허용. 정상 단건 조회 0행 → Ok + null
- 열 이름과 존재 여부는 첫 행 전에 검사. 값 변환 오류는 Map 단계에서 판정

## 외부 비동기 어댑터

- [DpAsyncAdapter.cs](../../examples/csharp/DpAsyncAdapter.cs) → 애플리케이션 코드. 기본 네임스페이스 Dp.Queries, .NET 7 이상
- 생성 코드 → DpQueryText의 SQL과 DpSql.BindRow의 현재 행 매퍼 제공. 결과 집합마다 한 번 바인딩
- 호출자 → 연결·명령·파라미터·트랜잭션 관리. 어댑터 → 드라이버 비동기 호출, 토큰 전달, 리더 정리, 쿼리별 시간 기록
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
- PostgreSQL·MySQL·SQL Server → 실행 도중 취소. SQLite → 실행 직전 취소만 검증

## 기존 IDL과 Godot

계약을 직접 관리할 경우 `deukpack gen models.deuk --lang csharp --database sql --out gen`으로
일반 record와 entity에 매퍼를 생성한다. 기존 `--database sqlite`는 표·인덱스·CRUD용이다.
두 경로를 함께 쓰면 출력 폴더와 네임스페이스를 구분한다.

`DpSql.ReadAll<T>(db, sql, parameters)`, `ReadOne<T>`, `Read<T>`는 연결 또는 이미 연 리더를 받는다.
리더를 직접 넘기면 호출자가 닫는다. 리더 열 이름을 결과 집합당 한 번 바인딩하고 생성 코드가 속성에 쓴다.
필드 이름은 대소문자를 구분하지 않고 [column]을 따른다. 추가 열은 무시한다.
필수 열 누락과 NULL, 매핑 대상 중복, 정수 범위 초과, 소수의 정수 변환은 오류다.
일반 필드는 누락 또는 NULL이면 초기값을 유지한다. 선택 필드는 생성된 기본값을 따른다.
enum은 IDL 이름 또는 정수, binary는 byte[]를 받는다. 중첩 객체 자동 조립은 지원하지 않는다.

Godot SQLite처럼 사전 행을 반환하는 환경은 `DpSql.Map<T>(row)` 또는 `IDpSqlSource`를 사용한다.
`Query(string sql, IReadOnlyList<object?> bindings)`에서 기존 query_with_bindings를 실행하고 각 행의 키·값 쌍을 반환한다.
이 경로는 기존 사전 생성 비용과 행별 이름 조회가 남는다. 중복 열이 사전에서 이미 덮인 경우 복구할 수 없다.
숫자의 빈 문자열은 NULL과 다르다. 기존 데이터가 이 규칙을 쓰면 해당 숫자 열에만
`NULLIF(hp, '') AS hp`와 `-- dp: hp int64`를 적용한다.
실행 시 열 목록이나 테이블 자체가 바뀌는 쿼리는 모양별로 분리하거나 기존 사전 경로에 둔다.

## 검증

`node scripts/verify-sql.cjs`가 새 SQLite DB에서 프로퍼티 등록, JOIN, NULL, 필터·정렬·페이징,
집계, 트랜잭션, 사전 입력, 오류 진단, 열 추가 후 재빌드를 검사한다.
서버 타깃은 연결 환경에서 `deukpack sql`을 별도로 실행하고 생성 IDL과 실제 호출 결과를 대조한다.
