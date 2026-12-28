# .deuk IDL 문법

`.deuk` 파일 하나 = 스키마 하나. `.proto`, `.thrift` 도 같은 스키마로 읽음.

## 예

```deuk
namespace shop

enum Grade {
  Bronze = 0
  Silver = 1
  Gold = 2
}

record Point {
  1> required int32 x
  2> required int32 y
}

record Item {
  1> required string name
  2> optional Point at
  3> int32 count = 1
  4> Grade grade = Grade.Silver
  5> required list<string> tags
  6> required map<string, Point> places
}

record Node {
  1> required string label
  2> required list<Node> children
}
```

## 선언

| 문법 | 뜻 |
|---|---|
| `namespace a.b` | 파일의 이름공간. 없으면 파일 이름 |
| `record Name { ... }` | record. 기본 표기 |
| `struct Name { ... }` | `record` 와 같음. 호환 표기 |
| `record Child extends Base { ... }` | Base 필드 + 자기 필드 |
| `enum Name { A = 0 ... }` | 멤버마다 정수 값 |
| `message<N> Name { ... }` | 메시지 번호 N 을 가진 record |
| `message Name { ... }` | 번호 없는 메시지. record 와 같음 |
| `messageHeader ns.Header` | 그 namespace 의 모든 message 에 헤더 필드 추가 |
| `entity Name [table:name] { ... }` | DB 표가 되는 record. 바이트는 record 와 같음 |
| `include "other.deuk"` | 다른 파일의 선언을 씀 |
| `//`, `/* */`, `#` | 주석 |

## 메시지

- 본문 바이트 = 같은 필드의 record 와 같음
- namespace 마다 enum `MsgId` 생성: 멤버 = 메시지 이름, 값 = N
- 한 namespace 안에서 번호 중복 = 오류. 직접 선언한 `MsgId` 와 겹침 = 오류
- `messageHeader` 선언 → message 마다 `31000> optional Header msgInfo`. 선언 없음 = 필드 없음
- 한 namespace 에 서로 다른 `messageHeader` 둘 = 오류
- 디스패처, 핸들러, 입출력은 생성하지 않음

## DB 표

```deuk
entity Owner [table:owners] {
  1> [key] required int64 id
}

entity Item [table:items] {
  1> [key] [fk:owners.id] required int64 owner
  2> [key] int16 slot
  3> [index] required string kind
  4> [index:by_shelf] required int32 shelf
  5> [index:by_shelf] required bool open
  6> optional string memo
}
```

| 태그 | 뜻 |
|---|---|
| `[table:name]` | 표 이름. 없으면 entity 이름 |
| `[column:name]`, `[column:"items#2"]` | 칸 이름. 없으면 필드 이름 |
| `[key]` | 기본 키, 하나 이상 필수. 여러 필드 = 묶음 키 |
| `[index]`, `[index:name]` | 인덱스. 같은 이름 = 묶음 인덱스 |
| `[unique]`, `[unique:name]` | 중복 없는 인덱스 |
| `[fk:table.field]` | 같은 namespace의 등록된 표 이름과 단일 키 또는 `[unique]` 필드를 지정한다. `[fk:namespace.table.field]`도 허용한다. |

- 태그 자리 = 필드 번호 뒤, entity 이름 뒤
- 생성 = `--database sqlite` 또는 `deukpack.json` 의 `"database": "sqlite"`
- 옵션 없음 = record 와 같은 산출물
- `optional` = NULL 가능, 그 밖 = NOT NULL
- 칸이 될 수 없는 타입 = 컬렉션, record, `uint64` (생성 오류)
- 키 타입 = 정수, 불, enum, 문자열 (`optional` 불가)
- 참조 검사 = 앱이 연결마다 `PRAGMA foreign_keys = ON` 실행

| 필드 타입 | SQLite 칸 |
|---|---|
| 정수, 불, enum, `timestamp` | INTEGER |
| 실수 | REAL |
| 문자열 | TEXT |
| `binary` | BLOB |

## 필드

- 꼴 = `<번호>> [required | optional] <타입> <이름> [= 기본값]`
- 번호 = 와이어 식별자. record 안에서 하나뿐. 바꾸면 호환 깨짐
- 이름 = record 안에서 하나뿐
- 쉼표, 세미콜론은 붙여도 되고 빼도 됨

## 존재 (cardinality)

| 표기 | 뜻 |
|---|---|
| `required` | 늘 있어야 함. 빠지면 오류 |
| `optional` | 없음을 따로 표현 (언어의 optional 값) |
| 없음 | implicit. 선언 기본값이 곧 없음 |

- 컬렉션 = 존재 표시 없음. 빈 컬렉션 = 초기 상태

## enum

- 멤버 이름은 한 번만 적음. 표기는 자유 (`Gold`, `GOLD`, `gold_medal`)
- 생성물의 멤버 이름 = 각 언어 관례 (TS, JS, C#, C++, Rust = `GoldMedal`, Python = `GOLD_MEDAL`, Go = enum 타입 이름 + `GoldMedal`)
- json 글 = 멤버 이름의 snake_case (`GoldMedal`, `GOLD_MEDAL` → `"gold_medal"`)
- 다른 규칙 = `deukpack.json` 의 `"enumText"` 또는 `--enum-text`. 스키마 전체에 적용
- 규칙: `snake_case` (기본), `name` (적힌 그대로), `camelCase`, `PascalCase`, `SCREAMING_SNAKE_CASE`, `kebab-case`, `lowercase`, `UPPERCASE`
- 멤버 = 이름과 값뿐. 값 뒤 문자열 = 파싱 오류
- 멤버의 설명 = 멤버 위 주석, 같은 줄 끝 주석 (`Gold = 2 // 1등`). 둘 다 있으면 위, 끝 순서
- 설명은 생성물의 멤버 주석으로 나옴. 어떤 형식의 바이트에도 들어가지 않음
- 설명 조회: TS, JS `<Enum>Docs` (값, 설명), Python `<Enum>_DOCS`, Rust `member.doc()`
- 화면에 보일 글, 별칭 = 설명 주석으로 적거나 앱이 가짐
- 숫자 뒤 한 글자는 같은 단어 (`THICK_3D` → `"thick_3d"`)
- 서로 json 을 주고받는 쪽은 같은 규칙으로 생성
- 규칙을 적용한 글이 한 enum 안에서 겹치면 생성 실패
- json 글이 나오는 곳 = `json`, `json-sparse`, plain 객체. `dpjson` 과 바이너리 형식 = 정수

## 기본값

- 정수, 실수, 문자열(`"..."`), `true` / `false`
- enum = `Enum.Member`
- 기본값 없는 enum 필드 = 정의의 첫 멤버

## 타입

| 분류 | 타입 |
|---|---|
| 불 | `bool` |
| 부호 정수 | `sbyte`, `int16`, `int32`, `int64` |
| 부호 정수 다른 이름 | `int8`, `i16`, `i32`, `i64` |
| 부호 없는 정수 | `byte` (`uint8`), `uint16`, `uint32`, `uint64` |
| 실수 | `float`, `double` |
| 문자열, 바이트 | `string`, `binary` |
| 컬렉션 | `list<T>`, `set<T>`, `map<K, V>` |
| 참조 | 다른 record, enum 이름 |

- 컬렉션 안 컬렉션 가능 (`list<list<int64>>`, `map<string, list<bool>>`)
- map 키 = 정수, 문자열, enum
- 자기 참조 = 컬렉션을 거쳐 가능 (`list<Node>`)
- 포맷별 표현 제한 = 포맷 스펙 (`xpb` = proto3 로 표현 가능한 record 만)

## 게이트 밖

- 파서가 읽지만 지원 표 밖: `service`, `typedef`, `const`, `union`, `exception`, `table`, `tablelink`
- 논리 타입 `datetime`, `timestamp`, `date`, `time`, `decimal`, `numeric` = 문자열, 정수로 실림. 게이트 미검증
