# DeukPack

IDL 하나에서 타입 객체와 serializer를 생성하는 코드 생성기.

**언어 / Languages:** [English](README.md) · [한국어](README.ko.md)

제작 = deuklab. 홈페이지와 매뉴얼 = [deuklab.com/deukpack](https://deuklab.com/deukpack). npm = `deukpack`.

## 범위

- 입력 IDL: `.deuk` · `.proto` · `.thrift`
- 출력 언어: C# · Python · JavaScript · TypeScript · C++
- 출력 언어: Rust
- 포맷: DeukPack 고유(`dppack`) · protobuf 호환(`xpb`) · Thrift 호환(`xtbinary` `xtcompact`) · JSON(`dpjson`) · CSV(`dpcsv`)
- 입출력: 바이트 · 스트림 · 파일
- 정본: [docs/public/architecture/TARGET_SCOPE.md](docs/public/architecture/TARGET_SCOPE.md)

## 지원 표

게이트(`npm run verify`)가 통과한 칸만 싣는다. 빈 칸 = 미지원.

<!-- support-matrix:begin -->
| 포맷 | TypeScript | JavaScript | Python | C++ | C# | Rust |
|---|:---:|:---:|:---:|:---:|:---:|:---:|
| `dppack` | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ |
| `xpb` | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ |
| `xtbinary` | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ |
| `xtcompact` | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ |
| `dpjson` | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ |
| `dpcsv` | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ |
<!-- support-matrix:end -->

- 각 칸 = 바이트 / 스트림 / 파일. `xpb` 만 입력 하나에 record 하나, proto3로 표현 가능한 record 대상
- 판정 1 = 공식 구현과 양방향 대조: Apache Thrift, protobufjs, `JSON.parse`, `csv-parse`, 스펙에서 따로 짠 dppack 디코더
- 판정 2 = 언어 간 교차: 한 언어가 pack 한 바이트를 다른 다섯 언어가 unpack 해 원래 값과 대조 (30방향 × 6포맷)
- 입력 스키마 = 픽스처 + proto / thrift 변환본 + 시드 생성 스키마
- 확인된 플랫폼: Windows x64 (C++ = MSVC), Linux x64 (C++ = GCC). Clang, macOS 미확인
- Rust = Windows x64, Linux x64 (linux 빌드 에이전트의 cargo 1.75) 에서 확인
- 성능 실측 = [docs/public/BENCHMARK.md](docs/public/BENCHMARK.md)

## 성능

초당 횟수, `dppack`, 한 기기 한 실행. `npm run bench -- --write-doc` 가 씀.

<!-- bench:begin -->
| record (dppack) | typescript pack/s, unpack/s | javascript pack/s, unpack/s | python pack/s, unpack/s | cpp pack/s, unpack/s | csharp pack/s, unpack/s | rust pack/s, unpack/s |
|---|---:|---:|---:|---:|---:|---:|
| Point | 2,900,570, 12,094,815 | 3,076,096, 11,346,347 | 581,832, 358,514 | 16,904,258, 17,811,330 | 42,637,398, 37,891,040 | 8,049,381, 13,020,151 |
| Flat | 642,701, 1,196,477 | 648,626, 1,259,262 | 100,654, 61,797 | 7,176,730, 3,562,937 | 8,438,523, 5,728,743 | 2,780,720, 2,363,508 |
| Bundles | 162,331, 237,697 | 167,072, 237,013 | 25,455, 16,519 | 2,457,487, 417,103 | 1,735,306, 866,162 | 1,357,595, 529,725 |
| Tree | 19,809, 31,458 | 19,734, 30,882 | 4,405, 2,110 | 359,384, 112,031 | 277,679, 115,208 | 277,322, 69,451 |
<!-- bench:end -->

- 기기, 방법, 전 포맷 = [docs/public/BENCHMARK.md](docs/public/BENCHMARK.md)

## AI 에이전트

- `npm i -g deukpack` = 득팩 스킬을 `~/.claude/skills/deukpack/` 에 등록
- Agent Skills 를 읽는 에이전트(Claude Code 등) = IDL 쓰기, 생성, 코덱 호출법을 앎
- 다시 등록 = `deukpack skill`. 설치 때 건너뜀 = `DEUKPACK_NO_SKILL=1`
- 스킬 원본 = [skills/deukpack/SKILL.md](skills/deukpack/SKILL.md)

## IDL 예

```deuk
namespace Dto

struct Hero {
  1> required int32 id
  2> required string name
  3> optional float hp
}
```

- 전체 문법 = [docs/public/IDL.md](docs/public/IDL.md)

## 설치

```bash
npm i -g deukpack                  # PATH 에 deukpack 명령
npx deukpack --version             # 설치 없이 실행
```

- Node.js 18 이상
- 생성 코드에는 DeukPack 패키지 불필요. 산출마다 런타임 포함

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
| C++ | `Dto::DpPack(hero, "dppack")` | `Dto::DpUnpack(hero, bytes, "dppack")` |
| Rust | `hero.dp_pack("dppack")?` | `Hero::dp_unpack(bytes, "dppack")?` |

- 파일 = `<idl>.codec.*` 코덱, `<idl>.*` 객체
- Python = `<idl>_codec.py`, `<idl>.py`
- C# 이름공간 = PascalCase (`namespace Dto` → `Dto`)
- C++ = `dp_serializer.cpp`, `<idl>.codec.cpp` 를 함께 빌드
- Rust = 크레이트 루트에 `mod dp_serializer; mod dp_model; mod dp_codec;`

### 프로젝트 설정으로 쓰기

```bash
deukpack init --idl schema/hero.deuk --lang typescript=gen/ts --lang python=gen/py --lang rust=gen/rs
deukpack gen                       # deukpack.json 대로 언어마다 생성
deukpack gen --config <파일>       # 다른 설정 파일
```

- `init` = 현재 폴더에 `deukpack.json` 작성 (IDL, 언어별 출력 폴더, `--cpp-allocator`, `--no-serializer`)
- 이미 있으면 오류. `--force` = 덮어씀
- 경로 = `deukpack.json` 위치 기준. 모르는 키, 모르는 언어, 빈 `languages` = 오류
- 언어별 산출에 포맷 런타임 포함 → 언어별 DeukPack 패키지 설치 불필요


### 공통

- 입력 = `.deuk` · `.proto` · `.thrift` 파일 하나
- `--lang` = `typescript` `javascript` `python` `cpp` `csharp` `rust`. 여럿이면 `<out>/<언어>/`
- 산출 = 객체 + 코덱 + 포맷 런타임. `--no-serializer` = 객체만
- C++ 아레나 = `--cpp-allocator pmr`. 생성 객체가 `std::pmr` 컨테이너를 쓰고 넘긴 메모리 자원이 중첩 전체로 전파. 기본값은 표준 컨테이너 그대로. 아레나는 스레드나 메시지마다 따로 둠
- C# 생성물 = netstandard2.1 과 설치된 .NET 런타임 양쪽으로 빌드, C# 9 문법
- Python 객체 = pydantic v2 모델 (`pip install "pydantic>=2"`). strict, 대입 시 검증, 정수 폭 범위 검사
- `deukpack.json` `python.models` = 사용자 pydantic 모델을 코덱이 바로 읽고 씀. 객체 모듈 생성 없음
- `python.scalarChoice` = `bool | int | float | str` 필드 ↔ record 하나
- `python.native: true` = pyo3 크레이트(`native/`) + `dp_native.py`. 같은 스키마 Rust 코덱이 모델을 바로 읽고 씀
- `python.native` 빌드 = Python 이 도는 머신에서 cargo

## 개발

```bash
mise install
npm ci
npm run verify                     # 전체 게이트
npm run build                      # dist/
npm run dev:install                # 이 저장소: 빌드, pack, 전역 설치
npm run bench -- --idl <파일>      # 여섯 언어의 포맷별 pack / unpack 측정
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

- Excel 연동 · Unity(UPM) · VS Code 확장 · DB · MCP
- 언어: Java, Elixir

## 라이선스

Apache License 2.0 — [LICENSE](LICENSE) · [NOTICE](NOTICE). Apache Thrift의 서브프로젝트가 아님.

---

deuklab 이 만들고, AI(Claude Code)와 함께 만듦.
