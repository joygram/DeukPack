# 공식 라이브러리 대비

- 대상 = 공식 컴파일러가 낸 코드 (protoc, Apache Thrift compiler)
- 값 = 같은 레코드. 공식 객체는 우리 코덱이 그 포맷으로 쓴 바이트를 읽어 만듦
- 배수 = dppack 초당 호출 ÷ 공식 초당 호출. 1 초과 = dppack 이 빠름
- 측정 = Windows 11, 한 대, 2026-11-29. 빈 컬렉션, 빈 문자열 미기록 규칙 반영

## 실행

| 언어 | 명령 |
|---|---|
| Node | `npx tsx scripts/bench/official-node.ts` |
| Python | `npx tsx scripts/bench/official-python.ts` |
| C# | `npx tsx scripts/bench/official-csharp.ts` |
| Rust | `npx tsx scripts/bench/official-rust.ts` |
| C++ | `npx tsx scripts/bench/official-cpp.ts` |

- 선행 = `npm run bench -- --lang <언어>` (스테이지 생성)

## protobuf 대비 (pack / unpack)

| 언어, 공식 라이브러리 | Point | Flat | Tree |
|---|---:|---:|---:|
| JavaScript, protobufjs 8.0.0 | ×3.0 / ×2.0 | ×2.2 / ×1.3 | ×2.7 / ×1.2 |
| C#, Google.Protobuf 3.35.1 | ×2.36 / ×2.89 | ×1.77 / ×1.74 | ×2.19 / ×1.54 |
| C++, protobuf 6.33.4 | ×1.27 / ×1.45 | ×2.85 / ×2.15 | ×4.16 / ×3.61 |
| Rust, prost 0.14.6 | ×1.37 / ×1.78 | ×1.40 / ×1.44 | ×1.68 / ×1.17 |
| Python native 객체, protobuf 7.36.2 (upb) | ×1.96 / ×2.14 | ×2.31 / ×1.60 | ×1.56 / ×1.37 |
| Python 순수 코덱, protobuf 7.36.2 (upb) | ×0.10 / ×0.11 | ×0.06 / ×0.05 | ×0.03 / ×0.01 |

- Python native 객체, 전 필드 읽기 포함 unpack: ×1.38, ×1.16, ×2.16
- Python native 객체 dppack 읽기 = 아레나
- Rust 행 = 리스트 record 제자리 읽기 반영 전 수치
- Python 순수 코덱 = 인터프리터 코드, 상대 = C 확장
- Tree 바이트: dppack 2780, protobuf 2771

## Apache Thrift 대비

- 전 언어, 전 레코드에서 dppack 이 앞섬
- 배수 = 각 스크립트 출력의 Thrift 행

## 메모리 (Tree unpack, 바이트)

| 언어 | dppack | 공식 |
|---|---:|---:|
| JavaScript, 호출당 할당 | 24876 | 25665 |
| Rust, 호출당 할당 | 12375 | 28893 |
| Python native 객체, 결과 하나가 붙잡는 양 | 14554 | 23139 |

- Python native 객체 붙잡는 양: Point 70 대 572, Flat 386 대 638

## 메모리 계수

| 언어 | 방법 |
|---|---|
| Node | V8 샘플링 힙 프로파일러, 수거된 객체 포함 |
| C# | 스레드 할당 바이트 |
| Rust | GlobalAlloc 카운터 |
| C++ | operator new + 로드된 DLL 의 malloc, calloc, realloc |
| Python | tracemalloc (C 확장 내부 힙 제외) + 프로세스 private 메모리 증가분 (포함) |
