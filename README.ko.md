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

한 기기 한 실행. `npm run bench -- --write-doc` 가 씀.

<!-- bench:begin -->
**측정 도구**: 언어별 표준 벤치마크 도구, 이 실행이 쓴 버전

| language | harness | runtime | memory |
|---|---|---|---|
| typescript | [tinybench 6.2.5](https://github.com/tinylibs/tinybench) | Node.js v22.17.0 | heapUsed growth after gc |
| javascript | [tinybench 6.2.5](https://github.com/tinylibs/tinybench) | Node.js v22.17.0 | heapUsed growth after gc |
| python | [pyperf 2.11.0](https://github.com/psf/pyperf) | CPython 3.14.5 | tracemalloc peak |
| cpp | [Google Benchmark 1.9.1](https://github.com/google/benchmark) | MSVC 195136260 | operator new counter |
| csharp | [BenchmarkDotNet 0.15.8.0](https://github.com/dotnet/BenchmarkDotNet) | .NET 11.0.0 | MemoryDiagnoser |
| rust | [criterion 0.5.1](https://github.com/bheisler/criterion.rs) | rustc 1.96.0 (ac68faa20 2026-05-25) | GlobalAlloc counter |

**1. 속도**: dppack 초당 횟수, pack / unpack. 클수록 빠름

| dppack, ops/s (pack / unpack) | Point | Flat | Bundles | Tree |
|---|---:|---:|---:|---:|
| typescript | 2.36M / 6.07M | 540K / 775K | 154K / 236K | 16K / 26K |
| javascript | 2.81M / 11.5M | 697K / 1.30M | 183K / 301K | 19K / 38K |
| python | 604K / 374K | 103K / 65K | 26K / 17K | 4K / 2K |
| cpp | 16.4M / 20.1M | 7.15M / 2.53M | 2.46M / 462K | 357K / 133K |
| csharp | 24.4M / 18.2M | 4.77M / 2.77M | 1.19M / 623K | 167K / 76K |
| rust | 7.49M / 12.8M | 2.89M / 2.52M | 1.39M / 530K | 274K / 73K |

**2. 다른 포맷 대비 배수**: ×N = dppack 이 N배 빠름 (record 기하평균). ×1 미만 = 느림

| dppack speed vs (pack / unpack) | xpb | xtbinary | xtcompact | dpjson |
|---|---:|---:|---:|---:|
| typescript | ×2.3 / ×2.5 | ×1.0 / ×1.0 | ×1.3 / ×1.6 | ×4.8 / ×5.7 |
| javascript | ×2.7 / ×3.8 | ×1.0 / ×1.0 | ×1.3 / ×2.0 | ×5.4 / ×8.2 |
| python | ×1.7 / ×1.9 | ×1.2 / ×1.2 | ×1.4 / ×1.2 | ×2.4 / ×6.4 |
| cpp | ×1.5 / ×1.4 | ×1.2 / ×1.0 | ×1.3 / ×1.1 | ×3.2 / ×4.7 |
| csharp | ×1.5 / ×1.3 | ×1.2 / ×1.0 | ×1.3 / ×1.1 | ×4.0 / ×6.1 |
| rust | ×1.7 / ×1.4 | ×1.0 / ×1.0 | ×1.2 / ×1.1 | ×3.4 / ×6.2 |

**3. 인코딩 크기**: record 하나의 바이트. 작을수록 네트워크, 디스크 절약

| bytes | dppack | xpb | xtbinary | xtcompact | dpjson |
|---|---:|---:|---:|---:|---:|
| Point | 17 | 17 | 15 | 9 | 24 |
| Flat | 130 | 122 | 162 | 83 | 316 |
| Bundles | 596 |  | 722 | 483 | 1215 |
| Tree | 3462 | 2839 | 4849 | 2851 | 7038 |

**4. 메모리**: 호출당 힙 바이트 pack / unpack, 다른 포맷보다 몇 배 덜 쓰는지. 작을수록 GC 부담 적음. Python = 호출 중 최대 점유, 나머지 = 총 할당

| dppack heap bytes per call (pack / unpack) | Point | Flat | Bundles | Tree |
|---|---:|---:|---:|---:|
| typescript | 715 / 334 | 1K / 1K | 12K / 12K | 41K / 66K |
| javascript | 810 / 316 | 1K / 2K | 12K / 11K | 41K / 66K |
| python | 767 / 1K | 702 / 4K | 1K / 8K | 7K / 105K |
| cpp | 41 / 32 | 154 / 37 | 620 / 2K | 6K / 13K |
| csharp | 400 / 104 | 512 / 312 | 3K / 4K | 12K / 23K |
| rust | 72 / 41 | 520 / 180 | 2K / 3K | 8K / 15K |

| dppack uses N× less memory than (pack / unpack) | xpb | xtbinary | xtcompact | dpjson |
|---|---:|---:|---:|---:|
| typescript | ×3.2 / ×5.2 | ×1.1 / ×1.0 | ×1.4 / ×1.7 | ×5.1 / ×3.7 |
| javascript | ×3.1 / ×5.2 | ×1.0 / ×1.0 | ×1.4 / ×1.8 | ×1.8 / ×3.5 |
| python | ×0.9 / ×1.0 | ×1.1 / ×1.0 | ×0.9 / ×1.0 | ×1.6 / ×1.2 |
| cpp | ×8.3 / ×39 | ×1.3 / ×1.0 | ×2.2 / ×3.1 | ×7.4 / ×11 |
| csharp | ×1.2 / ×1.6 | ×1.2 / ×1.0 | ×0.9 / ×1.2 | ×6.4 / ×5.4 |
| rust | ×1.3 / ×3.3 | ×1.0 / ×1.1 | ×0.8 / ×1.1 | ×2.4 / ×3.7 |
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
