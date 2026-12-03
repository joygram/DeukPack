# json, json-sparse — 프로토콜 구조

표준 JSON(RFC 8259) 텍스트. 다른 JSON 라이브러리(pydantic, serde_json)가 쓰고 읽는 꼴과 호환.

## dpjson 과 다른 점

| 항목 | json | dpjson |
|---|---|---|
| enum | 멤버의 글 (string) | 정수 |
| int64, uint64 | number | 10진 string |

- 그 밖 = dpjson 과 동일

## 두 형식

| 형식 | 기본값과 같은 값 | 읽는 쪽 |
|---|---|---|
| `json` | 기록 | 아무 소프트웨어 (내보내기) |
| `json-sparse` | 미기록 | 빠진 필드를 자기 기본값으로 채우는 모델 |

- 생략 대상, 비교 = SERIALIZER_CONTRACT.md presence 절
- read = 두 형식 같음

## enum 멤버의 글

- 글 = 멤버 이름의 snake_case (`GoldMedal`, `GOLD_MEDAL` → `"gold_medal"`)
- 규칙 바꿈 = `deukpack.json` 의 `"enumText"` 또는 `--enum-text` (IDL.md enum 절). serde 기본 꼴 = `name`
- IDL 은 멤버별 글을 받지 않음. 글은 이름과 규칙에서만 나옴
- 글은 `json`, `json-sparse` 와 plain 객체에만 나옴. `dpjson` 과 바이너리 형식 = 정수
- 한 enum 안 같은 글 둘 = 생성 실패

## read

- enum = 글, 정수 둘 다 수용
- 키 = 스키마 이름. 예약어는 필드 이름으로 못 씀 (.deuk 파싱 오류)
- 그 밖 = dpjson read 와 동일

## 지원 언어

- Rust, Python native (Rust 코덱 경유), TypeScript, JavaScript
- 같은 값 = 언어가 달라도 같은 바이트

## 검증 기준

- 게이트 오라클 (JSON.parse, JSON.stringify): Rust, TypeScript, JavaScript 언어 게이트와 세 언어 교차
- pydantic `model_dump_json` 출력 → read → 값 대조
- write 결과 → pydantic `model_validate_json` → 값 대조
- write 결과 → serde_json 역직렬화 → 값 대조
