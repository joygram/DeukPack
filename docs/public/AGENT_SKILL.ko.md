<p align="center"><a href="AGENT_SKILL.md">English</a> | <b>한국어</b></p>

# 득팩 에이전트 스킬

- [deukpack](../../skills/deukpack/SKILL.md) → IDL, DTO, codecs
- [dptable](../../skills/dptable/SKILL.md) → CSV, TSV, C# FK 일괄 조회
- [dpsql](../../skills/dpsql/SKILL.md) → SQL, JOIN, 집계 결과 매핑

Claude Code에서 `/dptable`, Codex에서 `$dptable`로 시작. SQL 집계는 `/dpsql`, `$dpsql` 사용.

## C# SQL 변경 요청 예시

> dpsql 스킬로 몬스터 조회에 지역명 추가해 줘. 지역 없는 몬스터도 남겨야 해. 기존 연결 풀 그대로 쓰고 테스트 DB에서 결과 확인해 줘.

1. SQL 프로퍼티에 LEFT JOIN과 열 별칭 추가 후 빌드. 생성된 C# 파일 직접 수정 금지.
2. 지역명 있는 행, DB NULL인 행, 검색 결과 0행 각각 확인. 추론한 열 누락 시 0행에서도 `SchemaMismatch(2007)` 확인.
3. 기존 풀은 `IDpSqlPool`로 연결. 비동기 실행과 취소는 [외부 어댑터 예제](../../examples/csharp/DpAsyncAdapter.cs) 참고.
4. [DpSql 가이드](DPSQL.ko.md)에 따라 테스트 DB 종류와 실행 결과 기록. 실패 시 오류 코드, 단계, 추적 ID 첨부.

## Python → Node.js 64비트 ID 검증

- 입력 → player.deuk, 출력 → py/ 및 js/ 전용 폴더
- Python 쪽 Pydantic v2, Node.js 쪽 ES 모듈 사용

```deuk
namespace Dto
record Player {
  1> required int64 id
}
```

```bash
npx deukpack gen player.deuk --lang python --out py
npx deukpack gen player.deuk --lang javascript --out js
```

```python
from pathlib import Path
from py.dto import Player
from py.dto_codec import PlayerCodec

Path("player.bin").write_bytes(PlayerCodec.pack(Player(id=9007199254740993), "dppack"))
```

```js
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { PlayerCodec } from './js/dto.codec.js';

const bytes = readFileSync('player.bin');
assert.equal(PlayerCodec.unpack(bytes, 'dppack').id, 9007199254740993n);
```

## 설치

| 에이전트 | 위치 |
|---|---|
| Claude Code | `~/.claude/skills/{deukpack,dptable,dpsql}/` |
| Codex | `~/.codex/skills/{deukpack,dptable,dpsql}/` |
| Gemini CLI | `~/.gemini/skills/{deukpack,dptable,dpsql}/` |

- `npm i deukpack` (전역, 프로젝트 모두) → 자동 등록
- 대상 = 홈에 있는 에이전트. 하나도 없으면 셋 모두
- 다시 등록 = `deukpack skill`
- 설치 때 건너뜀 = `DEUKPACK_NO_SKILL=1`

## 스킬 발견 경로

| 언제 | 출력 |
|---|---|
| `npm i deukpack` | 등록 위치, 이어서 `tell your agent: "use the deukpack skill"` |
| `deukpack --help` | AI agents 안내: 스킬 이름, 다루는 내용, SKILL.md 경로 |
| `deukpack gen` | 에이전트용 두 줄: 코덱 호출은 스킬로, 생성 파일 수정 금지 |

- 스킬 자동 인식 실패 시 `--help`에 표시된 SKILL.md 직접 확인

## 스킬이 다루는 것

| 항목 | 내용 |
|---|---|
| 쓸 때 | 언어 간 공유 스키마, 작은 바이너리, protobuf 나 Thrift 바이트 |
| IDL | 필드 문법, `required` `optional`, 스칼라, list set map, enum |
| 생성 | `deukpack gen`, `deukpack.json`, `--no-serializer` |
| 코덱 호출 | 언어별 pack, unpack: TS, JS, Python, C#, C++, Rust, Go |
| pydantic | `python.models`, `python.native` |
| 포맷 | `dppack` `xpb` `xtbinary` `xtcompact` `dpjson` `dpcsv` 중 선택 |
| 주의 규칙 | 필드 번호, 생성 파일, `xpb` 와 `dpcsv` 제약 |
| DpSql | [C# 조회 코드 생성](DPSQL.ko.md), SQLite, PostgreSQL, MySQL, SQL Server |

## 에이전트에게 이렇게 말하기

- "deukpack 스킬로 Hero, Item 정의하고 TypeScript, C# 코드 생성해줘"
- "Hero 에 level 필드 추가하고 모든 언어 다시 생성해줘"
- "기존 schema.proto 로 deukpack Rust 코덱 만들어줘"
- "기존 Pydantic 모델 그대로 dppack으로 직렬화해 줘."
- "세이브 파일 포맷, dpjson에서 dppack으로 바꿔 줘."
- "deukpack 스킬로 C# JOIN 결과 매핑해 줘. 기존 풀에 IDpSqlPool 구현 후 테스트 DB에서 NULL 처리와 세션 만료 검증해 줘."

## 에이전트의 작업 흐름

1. 요청 → 에이전트가 `.deuk` 수정 (또는 기존 `.proto` `.thrift` 사용)
2. `deukpack gen` → 모든 언어의 타입과 코덱 생성
3. 에이전트는 생성된 타입 위에 로직만 작성
4. 틀린 필드 이름, 타입 → 런타임 버그가 아니라 컴파일 에러

## 에이전트가 지키는 규칙

- 필드 번호 = 와이어 식별자. 재사용, 재번호 금지
- 생성 파일 수정 금지. IDL 수정 후 재생성
- IDL 변경, 득팩 업데이트마다 재생성
- `xpb` = proto3 로 표현 가능한 record 만. enum 첫 값 0
- `dpcsv` = 평평한 record 만
