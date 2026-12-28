<p align="center"><img src="docs/public/assets/deukpack-icon.png" alt="득팩 마스코트 득이" width="160"></p>

<p align="center"><a href="README.md">English</a> | <b>한국어</b></p>

<h1 align="center">DeukPack</h1>

<p align="center"><b>AI 코딩 에이전트용 코드 생성 CLI, 공유 DTO, 바이너리 직렬화, C# SQL 매핑</b><br>
Codex, Claude Code, Gemini CLI용 스킬 <a href="skills/deukpack/SKILL.md">deukpack</a>, <a href="skills/dptable/SKILL.md">dptable</a>, <a href="skills/dpsql/SKILL.md">dpsql</a></p>

## 상점 상품 100개, 아이템 조회는 한 번

상품 100개가 아이템 12종을 참조한다면? `ShopRow.item`에 `[fk:item.cid]`를 붙이면 DpTable이 C# 조회 메서드를 생성해요.

```csharp
var items = ItemRowReader.ForShopRowItem(source, offers);
```

- **SQL 1회**로 서로 다른 키 12개만 조회. 기본 페이지 크기는 500개. 결과는 상품 순서대로 100칸, 누락된 아이템은 해당 자리에 `null`.
- **키 사전이 있으면 SQL 0회**. 사전을 `source` 자리에 전달하면 중복 제거와 순서 복원 코드도 생략 가능.
- **판매량 집계도 타입으로**. DpSql이 `SUM(quantity) AS total`에 맞춰 결과 타입과 매핑 생성. 별칭 변경 후 다시 생성하면 이전 속성을 쓰는 곳을 C# 빌드에서 발견.

## DeukPack 3.5.7에서 DpTable과 DpSql은 어떻게 다를까?

- **DpTable**은 테이블 정의를 읽고, 저장된 행을 키로 찾거나 저장하는 코드를 만든다. 기본키 조회마다 SQL을 쓸 필요가 없다.
- **DpSql**은 직접 작성한 SQL과 DB 스키마를 읽고, 조회 메서드와 결과 타입을 만든다. 합계처럼 테이블에 없는 값도 결과에 담을 수 있다.

[빠른 시작](#빠른-시작)    [DpSql 코드 예제](#c-sql-조회)    [에이전트 작업 가이드](docs/public/AGENT_SKILL.ko.md)

**Python과 C#** [가변 목록을 JSON 칼럼 하나에 저장하고 레코드로 조회하기](docs/public/DPSQL.ko.md)

**Node.js SQLite** [JS 조회 함수와 TS 타입 생성](docs/public/DPSQL.ko.md)

**[3.5.0 Entity 기반 DDL과 마이그레이션](docs/public/DPSQL.ko.md)** Flyway, Liquibase, dbmate, Wrangler D1, C# SQLite

## 왜 득팩인가?

### 물약이 어느 칸에 있나? 전부 몇 개인가?

7번 플레이어가 2번 칸에 물약 3개, 5번 칸에 물약 4개를 보관 중이다.

| 질문 | 도구와 입력 | 결과 |
|---|---|---|
| 2번 칸에 뭐가 있지? | DpTable 복합키 `slot, owner`로 `Find(db, 2, 7)` 호출 | 2번 칸의 물약 3개 |
| 이 플레이어의 슬롯을 모두 보여줄래? | DpTable의 `owner` 인덱스로 생성한 `By…` 호출 | 2번 칸과 5번 칸, 두 행 |
| 물약이 총 몇 개지? | DpSql로 해당 플레이어의 물약만 골라 `SUM(quantity) AS total` 계산 | 합계 한 행, `total = 7` |

**선택 기준은 결과의 모양이다.** 저장된 행을 그대로 다루면 DpTable이 편하다. 슬롯 저장에는 SQLite 관리자의 `Insert`, `Upsert`를 쓴다. 한 테이블에서 합계를 구하거나 다른 테이블의 아이템 이름을 JOIN으로 붙일 때는 DpSql이 결과에 맞춰 C# 타입과 매퍼를 만든다.

- **CSV에서 시작** → `owner:int64`처럼 타입을 지정하고 나머지 열만 추론. 앞자리 0을 보존할 코드는 `string`으로 지정
- **기존 DpSql 프로젝트에 추가** → `--table-readers entries`로 읽기 전용 리더 생성. 기존 행 타입, 매퍼, `IDpSqlSource` 재사용

### AI가 수정한 코드를 어떻게 검증할까?

- **작업 전** → 검토한 `.deuk`에서 열 타입과 키 순서 확인. CSV에서 `owner`가 첫 열이어도 조회 인자 순서는 선언한 `slot, owner`
- **빌드** → SQL 별칭 변경 후 재생성. 이전 속성을 읽는 C# 호출부는 [컴파일 오류로 확인](#ai-에이전트용-도구-선택-기준)
- **실제 DB** → 타입이 같은 두 키를 뒤집어도 컴파일 가능. `(2, 7)`과 `(7, 2)`에 서로 다른 아이템을 넣고 조회 결과 대조

[CSV 타입 행 도입과 JSON, SQL 입력별 스키마 선택](docs/public/DPSQL.ko.md#입력에-따라-스키마-경로-선택하기)

[DpTable과 DpSql 사용법](docs/public/DPSQL.ko.md#dptable과-dpsql-테이블-관리)

### 정의 상속으로 게임 아이템을 그대로 저장하기

**가방 아이템을 그대로 `pack`하고 저장 행 코덱으로 `unpack`한다.** `BagItem extends StoreItem`으로 정의하면 ID, 수량, 강화, 잠금, 소유자를 따로 골라 저장 객체에 대입할 필요가 없다.

```js
const row = StoreItemCodec.unpack(BagItemCodec.pack(bag, 'dppack'), 'dppack');
const saved = StoreItemCodec.pack(row, 'dppack');
```

첫 줄에서 저장 행이 완성된다. 두 번째 줄은 저장 행만 바이트로 남길 때 쓴다. 가방 전용 표시명은 저장되지 않는다.

**[실습 → JS에서 저장하고 C#에서 복원하기](docs/public/INHERITANCE.ko.md)** 전체 정의, 우편 분기, 번호 충돌, 저장 범위

### 언어가 바뀌어도 64비트 ID를 그대로

> 플레이어 ID, 64비트로 바꿔 줘. Python에서 보낸 값과 Node.js에서 받은 값이 정확히 같아야 해.

**오류 없이 실행됐는데 ID 끝자리가 달라졌다.**

```text
Python에서 보낸 ID                         9007199254740993
Node.js  JSON.parse("9007199254740993")    9007199254740992
Node.js  dppack → bigint                   9007199254740993n
```

JavaScript `Number`의 안전한 정수 범위 초과. 득팩 스키마에 `int64 id` 한 줄 추가하면 Python `int`와 JavaScript `bigint` 간 변환 코드 자동 생성. [전송 전후 값 비교](docs/public/AGENT_SKILL.ko.md)

## AI 에이전트용 도구 선택 기준

| 맡긴 작업 | 입력과 도구 | 완료 기준 |
|---|---|---|
| 여러 언어의 DTO 동기화 | TypeScript 타입, JSON Schema, Pydantic → `deukpack schema` | 필드 번호, 타입, 선택 여부 검토 |
| 서버와 클라이언트 간 바이너리 통신 | 공유 IDL → `deukpack gen` | 송신 측 인코딩 → 수신 측 디코딩 → 원본 대조 |
| CSV/TSV 스키마와 복합키 테이블 관리자 | 헤더 타입, 검토한 `.deuk` → DpTable | 실제 DB의 키 순서, 중복 처리, 행 순서 대조 |
| C# JOIN 결과 매핑 | SQL 프로퍼티와 DB 스키마 → [DpSql](docs/public/DPSQL.ko.md) | 빌드 후 실제 DB에서 NULL, 별칭, 바인딩 확인 |

**SQL 별칭 하나 바꾸면 C#에서 어디까지 고쳐야 할까?**

```diff
- SELECT m.name, z.name AS zone_name
+ SELECT m.name, z.name AS region_name
```

빌드 시 DpSql이 `MonstersRow` 재생성. 기존 `row.ZoneName` 참조 지점에서 `CS1061` 발생 → `row.RegionName`으로 수정 후 조회 성공. [실행 예제](#c-sql-조회)

### 에이전트에게 그대로 맡겨 보기

```bash
npm i -D deukpack
```

> deukpack 스킬로 player.deuk에 Player 정의해 줘. id는 필수 int64. Python, JavaScript 코드 생성 후 Python에서 id=9007199254740993으로 dppack 파일 만들어 줘. Node.js에서 읽어도 같은 값인지 확인해 줘.

[빠른 시작](#빠른-시작)    [에이전트 실행 절차](docs/public/AGENT_SKILL.ko.md)    [7개 언어 지원 표](#지원-표)    [직렬화 성능](#성능)

[![DeukPack 스킬의 타입과 코덱 생성, 스키마 입력, 포맷 호환성과 dppack 성능](https://deuklab.com/assets/deuki-deukpack.png)](https://deuklab.com/deukpack/)

## 연구와 트렌드가 가리키는 방향

| 연구 | 발견 | 득팩과의 연결 |
|---|---|---|
| [Mündler 외, PLDI 2025][r1] | LLM 컴파일 오류의 94% = 타입 검사 실패 | 타입은 스키마에서 생성. 추측할 타입이 없음 |
| 〃 | 타입 제약만으로 컴파일 오류 절반 이상 감소 | 생성된 타입 = 에이전트의 제약 |
| [Zhang 외, ISSTA 2025][r2] | 실무 코드 환각 = API 지식, 프로젝트 맥락 충돌 | 필드와 타입의 정답지 = 스키마 파일 |
| [Spracklen 외, USENIX Sec 2025][r3] | AI 추천 패키지 5.2%~21.7% 가 존재하지 않음 | 런타임 내장. 설치할 직렬화 패키지 없음 |
| [JSONSchemaBench, 2025][r4] | 스키마로 출력 제약 → 생성 빨라지고 품질 개선 | 스키마 우선 = 업계가 가는 길 |

[r1]: https://arxiv.org/abs/2504.09246
[r2]: https://arxiv.org/abs/2409.20550
[r3]: https://www.usenix.org/conference/usenixsecurity25/presentation/spracklen
[r4]: https://arxiv.org/abs/2501.10868

- 주요 LLM API = JSON Schema 기반 structured output 지원 → 스키마가 AI 출력의 계약이 됨
- Agent Skills 표준 지원 → 득팩 스킬에 IDL 작성법과 CLI 사용 예제 포함
- 에이전트 간 공유 기준 → 저장소의 스키마와 생성 설정

## 만들고 나서 터지는 기술 부채, 미리 막는다

| 나중에 터지는 부채 | 득팩에서는 |
|---|---|
| 최적화: 처음엔 JSON, 트래픽 늘면 바이너리로 재작성 | 포맷 = 인자 하나. `'dpjson'` → `'dppack'`, 호출 코드 그대로 |
| 언어 추가: 새 클라이언트마다 손 포팅 | `--lang` 에 하나 더 |
| 정합성: 손으로 맞춘 DTO 가 서서히 어긋남 | 스키마 수정 + 재생성이 유일한 경로 |
| 의존성: 언어별 직렬화 라이브러리 버전 지옥 | 런타임이 생성물 안에. 맞출 버전 없음 |
| AI 코드: 에이전트가 짠 직렬화가 쌓임 | 직렬화는 생성기 몫. AI 코드엔 로직만 |
| 빌드 도구 종속 | 생성물은 일반 소스 코드. 득팩 없이도 빌드 가능 |

## 레거시에도, AI 네이티브에도

| | 레거시 시스템 | AI 네이티브 프로젝트 |
|---|---|---|
| 출발점 | 지금 쓰는 `.proto` `.thrift` 그대로 | 지금 타입 그대로. `.deuk` 는 선택 |
| 기존 상대 | protobuf, Thrift 바이트와 그대로 호환 | 처음부터 `dppack` 최고 속도 |
| 도입 단위 | 메시지 하나, 서비스 하나부터 | 에이전트가 스키마 수정 → 재생성 |
| 기존 코드 | `--no-serializer` 로 객체만 교체 가능 | 생성 타입이 곧 계약 |
| 얻는 것 | 재작성 없이 새 언어, 더 빠른 포맷 | 추측 없는 타입, 재현되는 생성 |

- Python → 기존 Pydantic 모델 그대로 직렬화 (`python.models`)
- 생성 코드에 런타임 포함 → 앱에 추가 패키지 없음, 버전 맞출 일 없음
- AI 네이티브도 `.deuk` 불필요: `.proto`, 또는 TS 타입, JSON Schema, pydantic 에서 `deukpack schema` 로 시작
- `.deuk` = 추가 기능이 필요할 때만: 상속, 필수와 기본값, 작은 정수, set 등. [`.deuk` 추가 기능](docs/public/DEUK_EXTRAS.ko.md)

## 속도: 포맷만 바꿔도 빨라진다

- `dppack` vs protobuf 호환: pack **×3.3~×21**, unpack **×3.2~×14** 빠름
- `dppack` vs JSON: pack **×4.8~×37**, unpack **×9.8~×26** 빠름
- 크기: 큰 트리 record 기준 JSON 7,038 바이트 → `dppack` 2,780 바이트
- 측정 = 언어별 표준 도구 (tinybench, pyperf, Google Benchmark, BenchmarkDotNet, criterion)
- 전체 표 = [성능](#성능)

## 호환성: 말이 아니라 대조로

- 공식 구현과 양방향 대조: Apache Thrift, protobufjs, `JSON.parse`, `csv-parse`
- 7개 언어 교차 검증 → 한 언어에서 인코딩, 나머지 여섯 언어에서 디코딩 후 원본 대조
- 42방향, 스키마별 지원 포맷 전부 통과한 칸만 ✅. [지원 표](#지원-표)

## 언어 간 호환성 문제

| 늘 터지던 곳 | 득팩의 답 |
|---|---|
| 언어마다 따로 쓴 타입 | 스키마 하나에서 전부 생성 |
| 빠진 필드, 빈 값 | `required` `optional` 이 스키마에 명시 |
| 정수 폭, 부호 | 스키마의 폭 그대로. Python 은 범위 검사 |
| 직렬화 라이브러리 버전 | 런타임이 생성물에 포함 |
| 언어 추가 | `--lang` 에 하나 더 |

## 어디에 쓰나

- 게임 서버와 클라이언트(Unity C#, 웹 TS) 사이 패킷
- 언어가 다른 서비스 사이 메시지 (큐, RPC, 소켓)
- 저장 파일, 캐시, 로그처럼 바이트로 남기는 데이터
- 프론트와 백엔드가 손으로 맞추던 DTO

제작 = deuklab. 홈페이지와 매뉴얼 = [deuklab.com/deukpack](https://deuklab.com/deukpack). npm = `deukpack`.

## 빠른 시작

```bash
npm i -D deukpack                  # 프로젝트별 (전역 CLI = npm i -g deukpack)
npx deukpack gen hero.deuk --lang typescript --out generated
```

`hero.deuk`:

```deuk
namespace Dto

record Hero {
  1> required int32 id
  2> required string name
  3> optional float hp
}
```

`main.ts`:

```ts
import { Hero } from './generated/dto';              // 파일 = namespace (Dto → dto)
import { HeroCodec } from './generated/dto.codec';

const hero = new Hero();
hero.id = 1;
hero.name = 'Deuki';
const bytes = HeroCodec.pack(hero, 'dppack');      // Uint8Array
const back = HeroCodec.unpack(bytes, 'dppack');    // Hero
```

Python = `npx deukpack gen hero.deuk --lang python --out generated` (`pip install "pydantic>=2"`)

```python
from generated.dto import Hero
from generated.dto_codec import HeroCodec

hero = Hero(id=1, name="Deuki")
data = HeroCodec.pack(hero, "dppack")         # bytes
back = HeroCodec.unpack(data, "dppack")       # Hero
```

다른 언어 안내:

- [JavaScript](docs/public/languages/javascript.md)
- [C# (Unity)](docs/public/languages/csharp.md)
- [C++](docs/public/languages/cpp.md)
- [Rust](docs/public/languages/rust.md)
- [Go](docs/public/languages/go.md)

- AI 에이전트 스킬 = 설치 때 Claude Code, Codex, Gemini CLI 에 자동 등록. [AI 에이전트](#ai-에이전트)
- Node.js 18 이상. CLI 에만 필요
- `generated/` = 객체 + 코덱 + 런타임. 앱에 따로 설치할 것 없음
- 언어별 호출 = [생성 코드 쓰기](#생성-코드-쓰기)

## C# SQL 조회

**[3.4.0 호환성 변경](docs/public/DPSQL.ko.md)** C# 코드 재생성 필요. SQL NULL은 `DBNull.Value`로 명시. C# `null` 직접 전달 시 바인딩 실패.

- [DpSql 빌드 플러그인 연결](docs/public/DPSQL.ko.md) → 대상 DB 스키마와 ADO.NET 드라이버 준비
- 아래 SQL 프로퍼티 하나에서 `MonstersRow`, `DpQueries.Monsters`, `DpTryQueries.Monsters` 생성

```csharp
using Dp.Queries;

static class World
{
    [DpQuery("many")]
    public static string Monsters => """
        SELECT m.name, z.name AS zone_name
        FROM monster m LEFT JOIN zone z ON z.id = m.zone_id
        """;

    public static void Show(IDpSqlPool pool)
    {
        foreach (var row in DpQueries.Monsters(pool))
            System.Console.WriteLine($"{row.Name}, {row.ZoneName ?? "—"}");
    }
}
```

- `one` 단건, `many` 목록, `stream` 지연 열거. 기존 IDL에 매핑할 때는 `--database sql`
- `DpQueries` → 원본 예외 유지. `DpTryQueries` → 오류 코드, 단계, 추적 ID 반환, 스트림은 목록으로 수집
- 만료 세션도 Open으로 보일 수 있음. `Validate`에서 서버 응답 검사 → 실패 시 업무 SQL 실행 전 `Discard`
- [외부 풀 예제, 4종 DB 장애 재현, 지연 시간](docs/public/DPSQL.ko.md), npm 설치 시 deukpack 스킬 등록

### DpSql 언어별 지원 현황 (3.5.3)

| 대상 | 결과 모델¹ | SQL → 조회 API | 외부 풀, 오류 추적 | 지연 시간 | 장애 복구 |
|---|:---:|:---:|:---:|---|---|
| C# | ✅ | ✅ | ✅ | 4종 DB 실측 | ✅ 검증 |
| Node.js (TS, JS) | ✅ | SQLite | — | 미측정 | 미검증 |
| Python | ✅ | SQLite, PostgreSQL, MySQL, SQL Server | — | 미측정 | 미검증 |
| Go | ✅ | — | — | 미측정 | 미검증 |

¹ 같은 조회에서 추론한 IDL로 모델 생성 확인. **Node.js는 SQLite 동기 조회 지원**. — = 현재 미지원.

### C# 조회 지연과 장애 복구

| DB | p50 / p95 (µs) | 연결 장애 재현 | 폐기 후 다음 조회 |
|---|---:|---|:---:|
| SQLite | 12.2 / 18.0 | 닫힌 연결 대여 | ✅ |
| PostgreSQL | 742.1 / 1046.8 | 유휴 만료, 실행 중 단절 | ✅ |
| MySQL | 661.4 / 932.3 | 유휴 만료, 실행 중 단절 | ✅ |
| SQL Server | 930.0 / 1364.9 | 유휴, 실행 중 강제 종료 | ✅ |

3.4.0 로컬 측정, DB별 200회. SQLite는 열린 연결의 COUNT, 서버는 풀 대여, 응답 검사, 세션 ID 조회, 반환 포함. [측정 조건과 언어별 확장 검토](docs/public/DPSQL.ko.md)

## 업데이트

```bash
npm i -D deukpack@latest           # 프로젝트별 (전역 = npm i -g deukpack@latest)
npx deukpack --version
npx deukpack gen                   # 재생성: deukpack.json, 또는 이전과 같은 gen 인자
```

- 업데이트마다 코드 재생성 → 생성기와 런타임 버전 일치
- 버전 변경과 재생성 결과 함께 커밋
- 릴리스와 변경 = [GitHub 릴리스](https://github.com/joygram/DeukPack/releases)

## 범위

- 입력 IDL: `.deuk`, `.proto`, `.thrift`
- 출력 언어: C#, Python, JavaScript, TypeScript, C++
- 출력 언어: Rust, Go (바이트 슬라이스)
- 포맷: DeukPack 고유(`dppack`), protobuf 호환(`xpb`), Thrift 호환(`xtbinary` `xtcompact`), JSON(`dpjson`), CSV(`dpcsv`)
- 입출력: 바이트, 스트림, 파일
- 정본: [docs/public/architecture/TARGET_SCOPE.md](docs/public/architecture/TARGET_SCOPE.md)

## 지원 표

게이트(`npm run verify`)가 통과한 칸만 싣는다. 빈 칸 = 미지원.

<!-- support-matrix:begin -->
| 포맷 | TypeScript | JavaScript | Python | C++ | C# | Rust | Go |
|---|:---:|:---:|:---:|:---:|:---:|:---:|:---:|
| `dppack` | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ |
| `xpb` | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ |
| `xtbinary` | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ |
| `xtcompact` | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ |
| `dpjson` | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ |
| `dpcsv` | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ |
<!-- support-matrix:end -->

### 정의 상속 지원 표

| 검증 항목 | TypeScript | JavaScript | Python | C++ | C# | Rust | Go |
|---|:---:|:---:|:---:|:---:|:---:|:---:|:---:|
| 다단계 상속 모델, 코덱 생성 | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ |
| 예제의 가방 → 저장 행 변환 실행 | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ |
| 저장 행 → 가방 복원 실행 | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ |

[실습 스키마](docs/public/INHERITANCE.ko.md)로 dppack 왕복을 검증했다. 공통 필드 5개가 유지되고 가방 전용 표시명은 제외됐다.


Go에서 6개 포맷 모두 읽기와 쓰기 지원. 교차 검증은 각 스키마로 표현 가능한 포맷에 적용.

- Go = 바이트 슬라이스. 나머지 6언어 = 바이트 / 스트림 / 파일. `xpb` 만 입력 하나에 record 하나, proto3로 표현 가능한 record 대상
- 판정 1 = 공식 구현과 양방향 대조: Apache Thrift, protobufjs, `JSON.parse`, `csv-parse`, 스펙에서 따로 짠 dppack 디코더
- 판정 2 = 언어 간 교차 검증. 한 언어에서 pack → 나머지 여섯 언어에서 unpack → 원본 대조 (42방향, 스키마별 지원 포맷)
- 입력 스키마 = 픽스처 + proto / thrift 변환본 + 시드 생성 스키마
- 확인된 플랫폼: Windows x64 (C++ = MSVC), Linux x64 (C++ = GCC). Clang, macOS 미확인
- Rust = Windows x64, Linux x64 (linux 빌드 에이전트의 cargo 1.75) 에서 확인
- 성능 실측 = [docs/public/BENCHMARK.md](docs/public/BENCHMARK.md)

## 7언어 dppack 스트레스 테스트

Windows x64, i7-13700K, 단일 작업자. Point(x = −1, y = 256) 10만 회 예열 후 배치당 10만 회씩 5회 측정. 매회 두 필드 검증. 시간은 배치 단위, 처리량은 중앙 배치 기준.

| 언어 | 최소 ms | 중앙 ms | 최대 ms | 왕복/초 | 오류 / 왕복 |
|---|---|---|---|---|---|
| TypeScript | 4.171 | 4.186 | 6.304 | 23,891,437 | 0 / 500,000 |
| JavaScript | 4.521 | 4.715 | 7.147 | 21,207,558 | 0 / 500,000 |
| Python | 327.320 | 331.455 | 335.042 | 301,700 | 0 / 500,000 |
| C++ | 4.497 | 4.548 | 4.630 | 21,985,270 | 0 / 500,000 |
| C# | 6.051 | 6.290 | 7.913 | 15,897,746 | 0 / 500,000 |
| Rust | 3.051 | 3.068 | 3.149 | 32,597,712 | 0 / 500,000 |
| Go | 3.566 | 4.099 | 5.112 | 24,396,194 | 0 / 500,000 |

### Go 프로토콜별 성능

[언어별 호환 코덱과 공식 구현의 동일 포맷 성능 비교](docs/public/BENCHMARK_COMPAT.md)    [Go 외 6개 언어의 dppack, 호환 코덱, 공식 구현 실측](docs/public/BENCHMARK_COMPAT_LANGUAGES.md)    [dppack 100점 기준 호환 코덱 실측](docs/public/BENCHMARK_DP_SCORES.md)    [7개 언어 호환 코덱 개선 전후 처리량과 힙 할당](docs/public/BENCHMARK_SCHEMA_FIELDS.md)    [7개 언어 호환 코덱의 공식 구현, dppack 대비 최신 실측](docs/public/BENCHMARK_COMPAT_LANGUAGE_REVIEW.md)

7개 언어 측정 결과, xtbinary와 xtcompact 각각 27개 언어, 모델 조합 모두 인코딩과 디코딩 처리량이 비교 구현 이상. xpb는 21개 조합 중 인코딩 5개, 디코딩 9개에서 비교 구현보다 느림. Go는 직전 측정값 사용.

Go 코덱과 공식 구현 비교 → `npm run bench:go:compare`. [3.2.0 호환 코덱 성능표와 원시 측정값](docs/public/languages/go.md#go-benchmarks)

같은 두 int32 값으로 비교. 쌍으로 표시한 값의 순서는 pack / unpack. 지연, 힙 할당은 별도 Go benchmark로 측정함. protobuf, Thrift, JSON은 비교용 외부 구현이며 이 표의 측정 대상은 3.1.1의 dppack 코덱.

| Go 구현 | 바이트 | 왕복/초 | ns/op | 할당 B/op | 할당 횟수/op |
|---|---|---|---|---|---|
| dppack | 17 | 24,396,194 | 27.52 / 19.91 | 32 / 8 | 2 / 1 |
| JSON | 16 | 2,372,704 | 149.1 / 232.6 | 32 / 8 | 3 / 1 |
| protobuf | 14 | 6,052,902 | 106.2 / 115.2 | 104 / 88 | 3 / 3 |
| Thrift-binary | 15 | 4,528,370 | 182.3 / 244.0 | 240 / 240 | 4 / 4 |
| Thrift-compact | 6 | 4,110,997 | 360.5 / 305.3 | 296 / 296 | 5 / 5 |

### 공식 Go 구현과 반복 비교

각 칸은 대조 구현 시간 ÷ dppack 시간의 중앙값(인코딩 / 디코딩). 1보다 크면 dppack이 빠름. 동일한 필드 값으로 3회 × 10배치 측정.

| 대조 구현 | Point | Event | Batch (16 events) |
|---|---|---|---|
| protobuf | 2.77× / 2.35× | 1.68× / 1.18× | 1.43× / 1.18× |
| Thrift-binary | 2.78× / 1.96× | 2.37× / 1.87× | 2.34× / 1.85× |
| Thrift-compact | 2.99× / 1.33× | 2.62× / 1.36× | 2.39× / 1.36× |
| JSON | 6.12× / 7.98× | 6.10× / 6.53× | 5.99× / 6.50× |

판정 24/24 통과. 모든 비교에서 3회 각각의 중앙값과 30개 배율의 하위 사분위가 1 초과. 가장 작은 하위 사분위는 Batch의 protobuf 디코딩 1.12배.

Go 작업자 8개, 중첩 Bundles 100,000회 왕복 및 잘린 입력 100,000건 거부, 총 114.6368ms. [측정 방법과 Go 구현 진단](docs/public/POINT_STRESS.md)

## 성능

한 기기 한 실행. `npm run bench -- --write-doc` 가 씀.

<!-- bench:begin -->
**측정 도구**: 언어별 표준 벤치마크 도구, 이 실행이 쓴 버전

| language | harness | runtime | memory |
|---|---|---|---|
| typescript | [tinybench 6.2.5](https://github.com/tinylibs/tinybench) | Node.js v22.17.0 | V8 sampling heap profiler |
| javascript | [tinybench 6.2.5](https://github.com/tinylibs/tinybench) | Node.js v22.17.0 | V8 sampling heap profiler |
| python | [pyperf 2.11.0](https://github.com/psf/pyperf) | CPython 3.14.5 | tracemalloc peak |
| cpp | [Google Benchmark 1.9.1](https://github.com/google/benchmark) | MSVC 195136260 | operator new counter |
| csharp | [BenchmarkDotNet 0.15.8.0](https://github.com/dotnet/BenchmarkDotNet) | .NET 11.0.0 | MemoryDiagnoser |
| rust | [criterion 0.5.1](https://github.com/bheisler/criterion.rs) | rustc 1.96.0 (ac68faa20 2026-05-25) | GlobalAlloc counter |
| go | [Go testing.Benchmark](https://pkg.go.dev/testing#Benchmark) | go1.27.3 | testing.BenchmarkResult.AllocedBytesPerOp |

**1. 속도**: dppack 초당 횟수, pack / unpack. 클수록 빠름

| dppack, ops/s (pack / unpack) | Point | Flat | Bundles | Tree |
|---|---:|---:|---:|---:|
| typescript | 42.7M / 79.4M | 2.63M / 2.50M | 698K / 556K | 150K / 94K |
| javascript | 41.6M / 78.2M | 2.62M / 2.50M | 704K / 588K | 147K / 103K |
| python | 1.01M / 569K | 272K / 142K | 32K / 20K | 11K / 3K |
| cpp | 32.3M / 54.3M | 16.4M / 9.61M | 3.17M / 540K | 831K / 208K |
| csharp | 57.3M / 82.9M | 12.4M / 13.8M | 2.67M / 1.36M | 431K / 233K |
| rust | 37.0M / 121.8M | 16.2M / 6.37M | 5.70M / 712K | 1.06M / 135K |
| go | 38.4M / 43.1M | 4.63M / 3.95M | 1.47M / 776K | 181K / 106K |

**2. 다른 포맷 대비 배수**: ×N = dppack 이 N배 빠름 (record 기하평균). ×1 미만 = 느림

| dppack speed vs (pack / unpack) | xpb | xtbinary | xtcompact | dpjson |
|---|---:|---:|---:|---:|
| typescript | ×22 / ×14 | ×7.9 / ×4.1 | ×9.8 / ×6.7 | ×11 / ×15 |
| javascript | ×21 / ×12 | ×6.9 / ×2.9 | ×8.9 / ×5.5 | ×9.3 / ×15 |
| python | ×4.0 / ×3.2 | ×2.4 / ×1.9 | ×2.9 / ×1.9 | ×4.9 / ×10 |
| cpp | ×3.7 / ×4.0 | ×2.5 / ×2.2 | ×2.8 / ×2.3 | ×6.4 / ×10.0 |
| csharp | ×3.8 / ×5.4 | ×2.7 / ×3.4 | ×3.2 / ×4.0 | ×9.9 / ×20 |
| rust | ×8.0 / ×5.0 | ×4.6 / ×2.7 | ×5.5 / ×3.3 | ×12 / ×8.6 |
| go | ×4.8 / ×4.9 | ×3.8 / ×6.6 | ×3.3 / ×6.7 | ×28 / ×37 |

**3. 인코딩 크기**: record 하나의 바이트. 작을수록 네트워크, 디스크 절약

| bytes | dppack | xpb | xtbinary | xtcompact | dpjson |
|---|---:|---:|---:|---:|---:|
| Point | 17 | 17 | 15 | 9 | 24 |
| Flat | 130 | 122 | 162 | 83 | 316 |
| Bundles | 596 |  | 722 | 483 | 1215 |
| Tree | 2780 | 2839 | 4849 | 2851 | 7038 |

**4. 메모리**: 호출당 힙 바이트 pack / unpack, 다른 포맷보다 몇 배 덜 쓰는지. 작을수록 GC 부담 적음. Python = 호출 중 최대 점유, 나머지 = 총 할당

| dppack heap bytes per call (pack / unpack) | Point | Flat | Bundles | Tree |
|---|---:|---:|---:|---:|
| typescript | 223 / 40 | 259 / 599 | 7K / 6K | 5K / 25K |
| javascript | 226 / 40 | 269 / 797 | 8K / 6K | 5K / 24K |
| python | 736 / 1K | 685 / 4K | 1K / 8K | 6K / 104K |
| cpp | 17 / 0 | 130 / 5 | 596 / 2K | 3K / 13K |
| csharp | 48 / 72 | 160 / 280 | 624 / 3K | 3K / 21K |
| rust | 17 / 0 | 130 / 26 | 596 / 2K | 3K / 12K |
| go | 24 / 8 | 160 / 192 | 1K / 2K | 6K / 12K |

| dppack uses N× less memory than (pack / unpack) | xpb | xtbinary | xtcompact | dpjson |
|---|---:|---:|---:|---:|
| typescript | ×16 / ×18 | ×2.9 / ×3.1 | ×4.3 / ×5.0 | ×8.8 / ×9.6 |
| javascript | ×16 / ×17 | ×2.7 / ×3.1 | ×4.1 / ×4.9 | ×8.3 / ×9.1 |
| python | ×1.0 / ×1.0 | ×1.2 / ×1.0 | ×1.0 / ×1.0 | ×1.7 / ×1.2 |
| cpp | ×15 / ×46 | ×2.1 / ×2.0 | ×3.5 / ×4.1 | ×12 / ×12 |
| csharp | ×2.2 / ×2.0 | ×1.5 / ×1.2 | ×1.5 / ×1.5 | ×23 / ×6.6 |
| rust | ×4.9 / ×5.4 | ×3.7 / ×2.5 | ×2.8 / ×2.2 | ×8.0 / ×4.6 |
| go | ×2.8 / ×2.3 | ×2.3 / ×3.3 | ×1.5 / ×3.3 | ×15 / ×24 |
<!-- bench:end -->

- 기기, 방법, 전 포맷 = [docs/public/BENCHMARK.md](docs/public/BENCHMARK.md)

## AI 에이전트

- `npm i deukpack` → 프로젝트, 전역 설치 시 스킬 3종 자동 등록
- Claude Code `~/.claude/skills/`, Codex `~/.codex/skills/`, Gemini CLI `~/.gemini/skills/`
- 대상 = 홈에 있는 에이전트. 하나도 없으면 셋 모두
- 스킬 내용 → IDL 작성, 타입 생성, 언어별 코덱 호출법
- 다시 등록 = `deukpack skill`. 설치 때 건너뜀 = `DEUKPACK_NO_SKILL=1`
- 스킬 원본 = [skills/deukpack/SKILL.md](skills/deukpack/SKILL.md)
- CLI 가 에이전트에게 알림 = `npm i` 로그, `deukpack --help`, 매 `deukpack gen`
- 요청 예 = "deukpack 스킬로 Hero 정의하고 TypeScript, C# 코드 생성해줘"
- 요청 예 = "Hero 에 level 필드 추가하고 모든 언어 다시 생성해줘"
- 상세 가이드 = [docs/public/AGENT_SKILL.ko.md](docs/public/AGENT_SKILL.ko.md)

## IDL 예

```deuk
namespace Dto

record Hero {
  1> required int32 id
  2> required string name
  3> optional float hp
}
```

- 전체 문법 = [docs/public/IDL.md](docs/public/IDL.md)

## 쓰기

```bash
deukpack gen hero.deuk --lang csharp,python --out generated
```

- PowerShell = 목록에 따옴표, `--lang "csharp,python"`

### 생성 코드 쓰기

record 마다 코덱 하나. `format` = `dppack` `xpb` `xtbinary` `xtcompact` `dpjson` `dpcsv`.

| 언어 | pack | unpack |
|---|---|---|
| TypeScript, JavaScript | `HeroCodec.pack(hero, 'dppack')` | `HeroCodec.unpack(bytes, 'dppack')` |
| Python | `HeroCodec.pack(hero, 'dppack')` | `HeroCodec.unpack(data, 'dppack')` |
| C# | `HeroCodec.Pack(hero, "dppack")` | `HeroCodec.Unpack(bytes, "dppack")` |
| C++ | `dto::DpPack(hero, "dppack")` | `dto::DpUnpack(hero, bytes, "dppack")` |
| Rust | `hero.dp_pack("dppack")?` | `Hero::dp_unpack(bytes, "dppack")?` |
| Go | `data, err := deukpack.Pack(hero)` | `err := deukpack.Unpack(data, &hero)` |

- 파일 이름 = namespace 기준, IDL 파일 이름과 무관: `MyGame.Dto` → `my_game_dto`
- `<ns>.codec.*` 코덱, `<ns>.*` 객체. Python = `<ns>_codec.py`, `<ns>.py`
- 같은 namespace 의 IDL 파일 여럿 = 생성물 한 벌
- C# 이름공간 = PascalCase (`namespace Dto` → `Dto`)
- C++ → `dp_serializer.cpp`, `<ns>.codec.cpp` 함께 빌드
- Rust = 크레이트 루트에 `mod dp_serializer; mod dp_model; mod dp_codec;`

### 기존 타입, 데이터에서 스키마 만들기

```bash
deukpack schema src/types.ts --out schema/app.deuk --namespace app        # TS interface, type, enum
deukpack schema api.schema.json --out schema/api.deuk                       # JSON Schema
deukpack schema samples/*.json events.jsonl --out schema/events.deuk        # JSON 샘플
deukpack schema app.models:Order --out schema/order.deuk                    # pydantic v2 모델
```

- 소스 여럿 → `.deuk` 하나. 필드 번호 = 선언 순서
- `// infer:` 줄 = 검토할 판단: 정수 폭, TS `number`, 문자열 유니온, 바뀐 키 이름
- `.deuk` 로 못 담는 것(유니온, 샘플마다 다른 타입) = 멈춤
- 문자열 JSON enum = `string` 유지. dpjson enum = 정수
- C#, C++, Rust 등 코드 = 에이전트 스킬이 `.deuk` 작성, `deukpack gen` 으로 확인
- `.ts` = 프로젝트에 `typescript` 필요. pydantic = `--python <실행파일>` 로 인터프리터 지정

### 프로젝트 설정으로 쓰기

```bash
deukpack init --idl schema/hero.deuk --lang typescript=gen/ts --lang python=gen/py --lang rust=gen/rs
deukpack gen                       # deukpack.json 대로 언어마다 생성
deukpack gen --config <파일>       # 다른 설정 파일
```

- `init` = 현재 폴더에 `deukpack.json` 작성 (IDL, 언어별 출력 폴더, `--cpp-allocator`, `--enum-text`, `--no-serializer`)
- `"enumText"` = enum 멤버의 json 글 규칙. 기본 `snake_case`, `name` = 적힌 그대로 (IDL.md)
- 이미 있으면 오류. `--force` = 덮어씀
- 경로 = `deukpack.json` 위치 기준. 모르는 키, 모르는 언어, 빈 `languages` = 오류
- 언어별 산출에 포맷 런타임 포함 → 언어별 DeukPack 패키지 설치 불필요


### 공통

- 입력 = `.deuk`, `.proto`, `.thrift` 파일 하나
- `--lang` = `typescript` `javascript` `python` `cpp` `csharp` `rust` `go`. 여럿이면 `<out>/<언어>/`
- Go 생성 패키지 = `deukpack`. 스키마 기본값 초기화는 `New<레코드>()`, dppack 인코딩은 `Pack(record)`, 디코딩은 `Unpack(data, &record)`. 포맷 선택은 `PackFormat(record, "xpb")`와 `UnpackFormat(data, &record, "xpb")`. 6개 포맷 모두 Go 표준 라이브러리 사용.
- 산출 = 객체 + 코덱 + 포맷 런타임. `--no-serializer` = 객체만
- C++ 아레나 → `--cpp-allocator pmr`. 생성 객체에 `std::pmr` 컨테이너 사용, 중첩 객체까지 동일한 메모리 자원 전달. 기본값은 표준 컨테이너. 아레나는 스레드, 메시지별로 분리
- C# 생성물 = netstandard2.1 과 설치된 .NET 런타임 양쪽으로 빌드, C# 9 문법
- Python 객체 = pydantic v2 모델 (`pip install "pydantic>=2"`). strict, 대입 시 검증, 정수 폭 범위 검사
- `deukpack.json`의 `python.models` → 기존 Pydantic 모델 직접 읽기와 쓰기. 별도 객체 모듈 생성 없음
- `python.scalarChoice` = `bool | int | float | str` 필드 ↔ record 하나
- `python.native: true` → pyo3 크레이트(`native/`) + `dp_native.py`. 같은 스키마 기반 Rust 코덱으로 모델 직접 읽기와 쓰기
- `python.models` 없이 `python.native: true` → pyo3 크레이트만 출력 (모듈 `dp_native_obj`). Rust 레코드 기반 클래스 → `Point(x=1)`, `p.x`, `p.pack()`, `Point.unpack(data)`. Pydantic, Python 코덱 없음
- `python.native` 빌드 = Python 이 도는 머신에서 cargo

## 개발

```bash
mise install
npm ci
npm run verify                     # 전체 게이트
npm run build                      # dist/
npm run dev:install                # 이 저장소: 빌드, pack, 전역 설치
npm run bench -- --idl <파일>      # 일곱 언어의 포맷별 pack / unpack 측정
npx tsx scripts/compile-gate/serializer-cross.ts   # 언어 간 교차 정합성
npx tsx scripts/compile-gate/serializer-gate.ts <언어> [--idl <파일>] [--fuzz <시드>]
```

- 도구 버전: `.tool-versions`
- 게이트 입력 = 픽스처 스키마 + 그 proto / thrift 변환본 + 시드 생성 스키마. `--idl` 로 임의 스키마 검증

## 문서

| 종류 | 위치 |
|---|---|
| IDL 문법 | [docs/public/IDL.md](docs/public/IDL.md) |
| 대상 범위 | [docs/public/architecture/TARGET_SCOPE.md](docs/public/architecture/TARGET_SCOPE.md) |
| serializer 계약 | [docs/public/architecture/SERIALIZER_CONTRACT.md](docs/public/architecture/SERIALIZER_CONTRACT.md) |
| 생성 객체 계약 | [docs/public/architecture/GENERATED_OBJECT_CONTRACT.md](docs/public/architecture/GENERATED_OBJECT_CONTRACT.md) |
| 포맷 스펙 | [docs/public/protocol/specs/](docs/public/protocol/specs/) |
| 릴리스 | [GitHub 릴리스](https://github.com/joygram/DeukPack/releases) |
| 릴리스 | [RELEASING.md](RELEASING.md) |
| 문서 배치 | [docs/README.md](docs/README.md) |
| 성능 실측 | [docs/public/BENCHMARK.md](docs/public/BENCHMARK.md) |
| 표기 기준 | [docs/public/IDENTITY.md](docs/public/IDENTITY.md) |
| 지원 | [SUPPORT.ko.md](SUPPORT.ko.md) |

## 보류

- Excel 연동, Unity(UPM), VS Code 확장
- 언어: Java, Elixir

## 작업별 검색 키워드와 에이전트 실행 가이드

| 찾는 기능 | 득팩으로 시작할 곳 | 검증할 결과 |
|---|---|---|
| Python → Node.js 64비트 정수 정밀도 손실 | [int64와 BigInt 실습](docs/public/AGENT_SKILL.ko.md) | `9007199254740993n` 일치 |
| TypeScript, JSON Schema, Pydantic DTO 자동 생성 | [기존 타입에서 IDL 추출](#쓰기) | 필드 번호, 선택 필드 확인 후 대상 언어 빌드 |
| 게임 서버 패킷 바이너리 직렬화 | [7개 언어 호환 표](#지원-표) | 송신 언어와 수신 언어 간 값 대조 |
| Protobuf, Apache Thrift 호환 코덱 | [포맷별 검증](#지원-표) | 상대 구현에서 같은 바이트 해석 |
| C# SQL 코드 생성, JOIN 결과 매핑 | [DpSql 예제](#c-sql-조회) | 별칭 변경 후 이전 속성 참조 검출 |
| DB 커넥션 풀 유휴 세션 만료 | [IDpSqlPool 장애 재현](docs/public/DPSQL.ko.md) | 연결 폐기와 호출 오류의 TraceId 일치 |

**Codex, Claude Code, Gemini CLI에 맡길 때**

`npm i -D deukpack` 설치 후 [deukpack 스킬](skills/deukpack/SKILL.md) 지정. 설치 스크립트 생략 시 `npx deukpack skill`로 등록.

> deukpack 스킬로 저장소의 스키마와 생성 설정부터 찾아줘. 기존 필드 번호는 그대로 두고 원본과 생성 파일 구분해 줘. 재생성 후 송신 쪽 데이터가 수신 쪽에서도 같은지 확인해 줘.

## 라이선스

Apache License 2.0 — [LICENSE](LICENSE)    [NOTICE](NOTICE). Apache Thrift의 서브프로젝트가 아님.

---

deuklab 이 만들고, AI 와 함께 만듦.
