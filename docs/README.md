# 문서 배치

문서 위치의 단일 정본. 새 문서는 아래 둘 중 한 곳에만 둠.

## 두 갈래

| 위치 | 성격 | OSS 미러 |
|---|---|---|
| `docs/public/` | 사용자용. 범위 · 계약 · 포맷 스펙 | 통째로 나감 |
| `docs/internal/` | 개발용. 생성기 설계 · 리서치 · 자산 | 안 나감 |

- `docs/` 바로 아래 = 이 파일만
- 골라내기 없음. 폴더가 곧 판정

## public

- [DpSql](public/DPSQL.ko.md) · [English](public/DPSQL.md) — C# 컬럼 상태, 외부 풀, 비동기 어댑터, 장애 검증
- [에이전트 스킬](public/AGENT_SKILL.ko.md) · [English](public/AGENT_SKILL.md) — 설치와 언어 간 검증

- `architecture/TARGET_SCOPE.md` — 언어 · 포맷 · 플랫폼 · 완료 판정
- `architecture/SERIALIZER_CONTRACT.md` — 객체 · 코덱 · 포맷, 입출력
- `architecture/GENERATED_OBJECT_CONTRACT.md` — 생성 객체 표면
- `protocol/specs/` — 포맷별 wire 스펙
- `IDL.md` — .deuk IDL 문법
- `IDENTITY.md` — 제작자 · 패키지 · 주소 표기 기준
- `languages/go.md` — Go 모델 생성 · 바이트 코덱 호출
- `POINT_STRESS.md` — 7언어 부하 · Go 프로토콜별 비용 · 재현 조건
- `BENCHMARK.md` — 성능 실측. `npm run bench -- --write-doc` 산출물

## internal

- `architecture/` — 백엔드 계약 · 픽스처 계약 · 스키마 확산
- `research/` — 리서치 자료
- `assets/` — 글 표지 이미지

## 경계 규칙

- public 문서는 internal 을 가리키지 않음
- 루트 `README`, `SUPPORT`, `RELEASING` = 공개
- 검사 = `scripts/checks/docs-boundary.js`
