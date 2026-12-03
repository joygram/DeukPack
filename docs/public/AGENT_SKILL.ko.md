<p align="center"><a href="AGENT_SKILL.md">English</a> | <b>한국어</b></p>

# 득팩 에이전트 스킬

- 이름 = `deukpack`. 스킬 하나, 모든 에이전트에 같은 내용
- 에이전트가 IDL 작성, `deukpack gen` 실행, 생성 코덱 호출을 앎
- 원본 = [skills/deukpack/SKILL.md](../../skills/deukpack/SKILL.md)

## 설치

| 에이전트 | 위치 |
|---|---|
| Claude Code | `~/.claude/skills/deukpack/` |
| Codex | `~/.codex/skills/deukpack/` |
| Gemini CLI | `~/.gemini/skills/deukpack/` |

- `npm i deukpack` (전역, 프로젝트 모두) → 자동 등록
- 대상 = 홈에 있는 에이전트. 하나도 없으면 셋 모두
- 다시 등록 = `deukpack skill`
- 설치 때 건너뜀 = `DEUKPACK_NO_SKILL=1`

## 에이전트가 스킬을 알게 되는 곳

| 언제 | 출력 |
|---|---|
| `npm i deukpack` | 등록 위치, 이어서 `tell your agent: "use the deukpack skill"` |
| `deukpack --help` | AI agents 안내: 스킬 이름, 다루는 내용, SKILL.md 경로 |
| `deukpack gen` | 에이전트용 두 줄: 코덱 호출은 스킬로, 생성 파일 수정 금지 |

- 스킬을 못 읽는 에이전트 = `--help` 가 알려 주는 SKILL.md 경로를 읽음

## 스킬이 다루는 것

| 항목 | 내용 |
|---|---|
| 쓸 때 | 언어 간 공유 스키마, 작은 바이너리, protobuf 나 Thrift 바이트 |
| IDL | 필드 문법, `required` `optional`, 스칼라, list set map, enum |
| 생성 | `deukpack gen`, `deukpack.json`, `--no-serializer` |
| 코덱 호출 | 언어별 pack, unpack: TS, JS, Python, C#, C++, Rust, Go (dppack) |
| pydantic | `python.models`, `python.native` |
| 포맷 | `dppack` `xpb` `xtbinary` `xtcompact` `dpjson` `dpcsv` 중 선택 |
| 주의 규칙 | 필드 번호, 생성 파일, `xpb` 와 `dpcsv` 제약 |

## 에이전트에게 이렇게 말하기

- "deukpack 스킬로 Hero, Item 정의하고 TypeScript, C# 코드 생성해줘"
- "Hero 에 level 필드 추가하고 모든 언어 다시 생성해줘"
- "기존 schema.proto 로 deukpack Rust 코덱 만들어줘"
- "이 pydantic 모델을 JSON 말고 deukpack dppack 으로 직렬화해줘"
- "세이브 파일 포맷을 dpjson 에서 dppack 으로 바꿔줘"

## 에이전트의 작업 흐름

1. 요청 → 에이전트가 `.deuk` 수정 (또는 기존 `.proto` `.thrift` 사용)
2. `deukpack gen` → 모든 언어의 타입과 코덱 생성
3. 에이전트는 생성된 타입 위에 로직만 작성
4. 틀린 필드 이름, 타입 → 런타임 버그가 아니라 컴파일 에러

## 에이전트가 지키는 규칙

- 필드 번호 = 와이어 식별자. 재사용, 재번호 금지
- 생성 파일 = 산출물. IDL 을 고치고 다시 생성
- IDL 변경, 득팩 업데이트마다 재생성
- `xpb` = proto3 로 표현 가능한 record 만. enum 첫 값 0
- `dpcsv` = 평평한 record 만
