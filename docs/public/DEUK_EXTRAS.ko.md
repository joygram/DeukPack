<p align="center"><a href="DEUK_EXTRAS.md">English</a> | <b>한국어</b></p>

# `.deuk` 추가 기능

- `.deuk` = 선택. 없이도 득팩 전부 사용 가능
- 시작점 = 지금 쓰는 `.proto` `.thrift`, 또는 `deukpack schema` (TS 타입, JSON Schema, JSON 샘플, pydantic)
- `.deuk` 로 넘어가는 때 = 아래 기능이 필요할 때

## `.proto` `.thrift` 에 없는 것

| 기능 | `.deuk` | proto3 | Thrift |
|---|---|---|---|
| 상속 `extends` | 있음 | 없음 | 없음 |
| `required` | 있음 | 없음 | 있음 |
| 필드 기본값 선언 | 있음 | 없음 | 있음 |
| 선택값 `optional` 와 implicit 구분 | 있음 | 일부 | 일부 |
| 8비트, 16비트 정수 | 있음 | 없음 | 일부 |
| 부호 없는 정수 | 있음 | 있음 | 없음 |
| `set<T>` | 있음 | 없음 | 있음 |
| 컬렉션 안 컬렉션 | 있음 | 없음 | 있음 |
| enum 을 map 키로 | 있음 | 없음 | 있음 |

## 기능별 예

| 기능 | 예 |
|---|---|
| 상속 | [`record Player extends Unit { ... }`](INHERITANCE.ko.md) |
| 필수 | `1> required string name` |
| 기본값 | `3> int32 count = 1` |
| enum 기본값 | `4> Grade grade = Grade.Silver` |
| 작은 정수 | `5> byte level`, `6> int16 hp` |
| 집합 | `7> required set<string> tags` |
| 중첩 컬렉션 | `8> required list<list<int64>> grid` |
| enum 키 맵 | `9> required map<Grade, int32> counts` |

## 쓰는 법

- 시작 = 지금 스키마를 그대로 쓰다가, 필요한 record 만 `.deuk` 로 옮김
- `deukpack schema` = 지금 타입에서 `.deuk` 초안 생성. `// infer:` 줄 검토
- 에이전트 = deukpack 스킬로 `.deuk` 작성, 수정
- 전체 문법 = [IDL.md](IDL.md)

## 포맷과의 관계

- `dppack` `xtbinary` `xtcompact` `dpjson` = `.deuk` 기능 전부 실음
- `xpb` = proto3 로 표현 가능한 record 만 (중첩 컬렉션, enum 키 불가)
- `dpcsv` = 평평한 record 만
