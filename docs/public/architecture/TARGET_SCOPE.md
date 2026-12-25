# DeukPack 대상 범위

지원 범위의 단일 정본. README 표·게이트 격자·백엔드 등록은 이 문서를 따름.

## 흐름

- IDL(`.deuk` / `.proto` / `.thrift`) → canonical schema → 언어별 객체 + serializer
- IDL 앞단 `deukpack schema` = 기존 자산 → `.deuk` 작성: `.ts`, JSON Schema, JSON 샘플, pydantic v2
- 그 밖 언어 코드 → `.deuk` = 스킬 안내로 에이전트가 작성, `gen` 통과로 확정
- 생성 단위, 모듈 이름 = namespace (`SERIALIZER_CONTRACT.md` 생성 단위)
- serializer 출력 = 바이트 · 스트림 · 파일
- `entity` 선언 → DB 표 정의 + 형 있는 행 읽기, 쓰기 (요청한 경우만, 아래 DB)
- 그 밖(Excel·UPM·VSCode·MCP)은 ext → 보류

## 언어

| 키 | 대상 |
|---|---|
| `csharp` | C#. netstandard2.1 + 설치된 .NET 런타임, C# 9 문법 |
| `python` | Python. 객체 = pydantic v2 모델 |
| `javascript` | JS |
| `typescript` | TS |
| `cpp` | C++20. 할당 = 표준 컨테이너(기본) 또는 `std::pmr` 아레나(선택) |
| `rust` | Rust 2021, 외부 크레이트 없음, 읽기 오류 = `Result` |
| `go` | Go 구조체 · enum · 6포맷 바이트 슬라이스. 표준 라이브러리 사용 |

- JS·TS = 한 언어 축, 백엔드 둘
- 그 밖 언어 백엔드 없음

## 포맷

| 키 | 성격 | 정본 |
|---|---|---|
| `dppack` | DeukPack 고유 바이너리 | `../protocol/specs/dppack.md` |
| `xpb` | protobuf proto3 호환 | `../protocol/specs/xpb.md` |
| `xtbinary` | Thrift TBinaryProtocol 호환 | `../protocol/specs/xtbinary.md` |
| `xtcompact` | Thrift TCompactProtocol 호환 | `../protocol/specs/xtcompact.md` |
| `dpjson` | 표준 JSON (RFC 8259) | `../protocol/specs/dpjson.md` |
| `dpcsv` | 표준 CSV (RFC 4180) | `../protocol/specs/dpcsv.md` |

- `dpzero` = 보류 (스펙만 유지)
- `xpb` = proto3로 표현 가능한 record 대상
- yaml·thrift json = 범위 밖

## 입출력

- 바이트: 메모리 버퍼 왕복
- 스트림: 언어 표준 스트림에 레코드 연속 기록·소비
- 파일: 스트림의 파일 바인딩
- 계약 = `SERIALIZER_CONTRACT.md`

## DB

| 키 | 대상 | 언어 |
|---|---|---|
| `sqlite` | SQLite 3.37 이상 (`STRICT` 표) | `csharp` |

- 표 하나 = `entity` 하나. 문법, 태그 = [IDL.md](../IDL.md) DB 표
- 생성물 = 표와 인덱스 정의, 키 조회, 인덱스 조회, 조건 조회, 추가, 갱신, 삭제
- 드라이버 = 생성물에 포함. SQLite 네이티브 라이브러리는 앱이 준비
- 범위 밖 = 표 구조 변경(마이그레이션), 조인, 객체 추적
- 칸 완료 = 실제 DB 파일에 쓰고 읽어 필드별로 대조하는 게이트 exit 0 (`verify` 의 `sqlite`)

## 완료 판정

- 칸 = 언어 × 포맷
- 칸 완료 = 그 칸의 게이트 exit 0
- 오라클 게이트 = 공식 구현과 양방향 대조 (protobufjs · Apache Thrift · `JSON.parse` · `csv-parse` · 스펙 독립 dppack 디코더)
- 교차 게이트 = 한 언어가 pack 한 바이트를 다른 언어 전부가 unpack, 원래 값과 대조
- read 판정 = 읽은 객체를 메모리에서 필드별로 직접 대조 (생성 비교 코드). 다시 직렬화해 비교하지 않음
- 시험 객체의 시드 = `dppack`. 텍스트 포맷 경유 없음
- 대조 검사 = 일부러 다른 두 객체를 비교시켜 "다름"이 보고되는지 매 실행 확인
- Go 포함 7언어 부하 측정 = `scripts/bench/stress/run.py`, 실측 및 비교 조건 = [Point 스트레스 결과](../POINT_STRESS.md)
- 기존 포맷별 성능 수치 = `npm run bench -- --write-doc` 실측만. 손으로 적은 수치 없음
- 게이트 입력 = 픽스처 스키마 + 그 스키마를 proto · thrift 문법으로 변환한 것 + 시드 생성 스키마. 한 스키마 전용 검증 금지
- 픽스처 = `catalog.deuk`(proto 표현 가능) · `serializer.deuk`(전 타입) · `tri.*`(세 문법 병합). 손으로 맞춘 사본 없음
- 기대값 = 스키마에서 도출. 손으로 적은 기대값 없음
- `xpb` 대상 = proto3로 표현 가능한 record (컬렉션 안 컬렉션 없음, enum 첫 멤버 = 0). 그 밖 record는 `xpb` 제외
- 게이트 없는 칸 = 미지원. README에 싣지 않음

## 플랫폼

- 대상 = Windows · Linux · macOS
- 게이트 = 실행 머신에서 닿는 플랫폼 전부에서 빌드·실행·오라클 대조
- Windows 호스트 = 자체 + WSL Linux
- C++ = CMake 한 벌. 툴체인별(MSVC · GCC · Clang) 빌드
- 닿지 않은 플랫폼 = 미검증. 게이트 출력에 돈 플랫폼 이름 기록

## 보류

- 위치 = `pending/`. 빌드 · 게이트 · 배포 · 공개 미러 대상 아님
- `pending/feature` (Excel)
- `pending/plugin` (UPM · VSCode)
- `pending/idl` (메시지 · 테이블용 코어 IDL)
- SQLite 밖의 DB, MCP 연동
- 언어 Java, Elixir
