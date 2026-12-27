# Go 외 6개 언어의 호환 코덱 실측

2026-12-04. 최적화 이전 비교 기준은 ee89dc20이며, 아래의 적용 결과는 변경 후 생성한 코드를 측정했다. serializer.deuk의 Point, Flat, Bundles, Tree를 각 언어의 기존 공식 비교 벤치로 실행했다. 아래 속도는 **pack / unpack** 순서다. 공식 대비 배수는 같은 언어, 모델에서 호환 코덱 처리량을 대응 공식 구현 처리량으로 나눈 값이다. DP 대비 배수는 같은 모델의 기본 dppack 처리량을 분모로 사용한다. 1보다 크면 호환 코덱이 더 빠르다. K/M 단위로 반올림된 벤치 출력에서 계산하므로 특히 Python의 낮은 처리량에서는 배수가 근사값이다.

[전체 처리량, 와이어 크기, 메모리 CSV](assets/multilang-compat-current.csv)    [Go 측정](BENCHMARK_COMPAT.md)    [dppack 100점 기준 호환 코덱 실측](BENCHMARK_DP_SCORES.md)

## 6개 언어 리스트 최적화 적용 결과

같은 int32 1,024개가 들어 있는 Thrift Binary 바이트를 직전 코드와 변경 후 코드로 복원했다. 9회 교대 측정의 중앙값으로, 배수는 전 시간 / 후 시간이다. Bundles는 동일 언어 공식 비교 러너에서 측정한 전체 메시지 처리량이다. 두 측정은 입력과 측정 방법이 다르다.

| 언어 | 리스트 전 → 후 (ns/op) | 리스트 처리량 배수 | Bundles xtbinary unpack 전 → 후 (ops/s) |
|---|---:|---:|---:|
| JavaScript | 3,352 → 2,496 | 1.34× | 313K → 312K |
| TypeScript | 4,688 → 2,938 | 1.60× | 250K → 250K |
| Python | 306,942 → 11,240 | 27.31× | 14K → 16K |
| C# | 1,980 → 1,482 | 1.34× | 981K → 1.01M |
| C++ | 1,410 → 566 | 2.49× | 509K → 509K |
| Rust | 811 → 251 | 3.23× | 567K → 567K |

JS, TS는 상한 4,096개까지 배열을 미리 만들고 인덱스로 채운다. C#은 Thrift Binary에서만 새 리스트 또는 재사용 리스트의 용량을 늘린다. Python은 기본 정수, double 리스트를 struct.unpack으로 읽고, C++, Rust는 정수 리스트의 입력 구간을 한 번 확보해 디코딩한다. 사용자 정의 코덱과 enum은 기존 원소 검증을 사용한다.

실험은 언어별 전후 비교용이다. C++, Rust는 최적화 빌드의 별도 실행 파일, 스크립트 언어와 C#은 같은 프로세스에 두 구현을 로드했다. Rust는 입력 Vec 복사를 포함한다. 공식 비교는 각 언어 러너에서 별도로 수행한 값으로, 짧은 측정에서 생긴 작은 차이를 개선으로 판정하지 않는다. 기존 구현과의 비교에서 171개 행의 출력 크기가 같았다.

[리스트 측정 378개 표본](assets/multilang-list-implemented.csv)    [변경 후 공식 비교 171행](assets/multilang-compat-after-lists.csv)    [변경 전 공식 비교 171행](assets/multilang-compat-current.csv)

### 변경 후 Bundles 전체 메시지 비교

동일 모델을 디코딩한 초당 건수다. dppack은 자체 포맷, 나머지 두 열은 Thrift Binary다. 공식, 호환 와이어 크기가 다른 사례는 CSV에 따로 기록했다.

| 언어 | dppack | xtbinary | Apache Thrift Binary |
|---|---:|---:|---:|
| JavaScript | 541K | 312K | 238K |
| TypeScript | 567K | 250K | 234K |
| Python | 19K | 16K | 18K |
| C# | 1.31M | 1.01M | 186K |
| C++ | 622K | 509K | 343K |
| Rust | 746K | 567K | 481K |

검증은 7개 언어의 42개 방향에서 기존 5개 스키마와 숫자 리스트 스키마를 대상으로 수행했다. 추가로 변경한 6개 언어 각각에서 0, 1, 15, 16, 257, 4,097개 리스트의 파일 스트림 및 참조 구현 양방향 테스트가 통과했다.

## 변경 전 반복 필드 읽기 구현

| 언어 | 생성 런타임의 일반 list 읽기 |
|---|---|
| JS, TS | listBegin의 원소 수만큼 반복하면서 빈 배열에 push한다. |
| Python | 범위 반복과 리스트 컴프리헨션을 사용한다. 대상이 튜플이면 추가 변환한다. |
| C# | 기존 List를 재사용하거나 빈 List를 만들고 Clear 후 Add한다. 재사용 시 기존 capacity가 남는다. |
| C++ | 일반 연속 컨테이너에 최대 4,096개를 먼저 reserve한다. |
| Rust | Vec에 min(count, 4096) 용량을 확보한 뒤 push한다. |

구현 점검은 원소 수가 헤더에 있는 Thrift list 기준이다. Protobuf packed 필드는 바이트 길이를 싣는다. Tree 표는 중첩 레코드 전체의 비용이고 숫자 리스트 단독 비용을 나타내지 않는다.

## 실행 조건

- JavaScript — Node.js v22.17.0, Thrift version 0.23.0 compiler, npm thrift 0.22.0, protobufjs 8.0.0, tinybench median, 150 ms per measurement
- TypeScript — Node.js v22.17.0, Thrift version 0.23.0 compiler, npm thrift 0.22.0, protobufjs 8.0.0, tinybench median, 150 ms per measurement
- Python — CPython 3.14.5, protobuf 7.36.2 (upb backend), thrift 0.25.0, median of 7 calibrated loops
- C# — .NET 11.0.0, Google.Protobuf 3.33.4.0, ApacheThrift 0.22.0.0, median of 7 calibrated loops
- C++ — MSVC (cmake Release), protobuf 6.33.4, thrift 0.23.0 (vcpkg prebuilt, x64-windows), median of 7 calibrated loops
- Rust — rustc 1.96.0 (ac68faa20 2026-05-25), prost 0.14.6 (libprotoc 33.4), thrift 0.17.0 (compiler: Thrift version 0.23.0), opt-level 2, median of 7 calibrated loops

각 러너는 같은 모델 값으로 자체 포맷과 공식 포맷을 측정한다. Bundles의 중첩 컬렉션은 xpb 비교에서 제외된다. 프로토콜별 필드 생략과 기본값 규칙 때문에 와이어 크기가 다를 수 있다. 메모리 단위와 계측 방식은 언어마다 다르며, Python의 tracemalloc에는 C 확장 내부 할당이 포함되지 않는다. Python의 기본 dppack 비교는 Python 객체 경로이며 Rust 네이티브 객체 경로는 CSV에 별도 기록했다.

## JavaScript

| 모델 | 호환 코덱 | 호환 ops/s | 공식 ops/s | 공식 대비 | DP 대비 |
|---|---|---:|---:|---:|---:|
| Point | xtbinary | 2.63M / 10.08M | 1.19M / 19.62M | 2.21 / 0.51 | 0.07 / 0.15 |
| Point | xtcompact | 2.42M / 3.66M | 1.02M / 2.53M | 2.37 / 1.45 | 0.07 / 0.05 |
| Point | xpb | 2.68M / 5.77M | 12.10M / 34.02M | 0.22 / 0.17 | 0.07 / 0.09 |
| Flat | xtbinary | 611K / 1.49M | 220K / 1.55M | 2.78 / 0.96 | 0.24 / 0.46 |
| Flat | xtcompact | 515K / 1.04M | 217K / 282K | 2.37 / 3.69 | 0.21 / 0.32 |
| Flat | xpb | 393K / 563K | 1.24M / 2.39M | 0.32 / 0.24 | 0.16 / 0.17 |
| Bundles | xtbinary | 168K / 313K | 53K / 244K | 3.17 / 1.28 | 0.26 / 0.55 |
| Bundles | xtcompact | 72K / 99K | 39K / 40K | 1.85 / 2.48 | 0.11 / 0.17 |
| Tree | xtbinary | 18K / 38K | 8K / 52K | 2.25 / 0.73 | 0.13 / 0.37 |
| Tree | xtcompact | 17K / 33K | 10K / 16K | 1.70 / 2.06 | 0.12 / 0.32 |
| Tree | xpb | 16K / 23K | 56K / 86K | 0.29 / 0.27 | 0.12 / 0.22 |

## TypeScript

| 모델 | 호환 코덱 | 호환 ops/s | 공식 ops/s | 공식 대비 | DP 대비 |
|---|---|---:|---:|---:|---:|
| Point | xtbinary | 2.39M / 6.86M | 1.20M / 20.73M | 1.99 / 0.33 | 0.06 / 0.09 |
| Point | xtcompact | 2.23M / 2.89M | 1.03M / 2.45M | 2.17 / 1.18 | 0.06 / 0.04 |
| Point | xpb | 2.39M / 4.01M | 11.43M / 33.14M | 0.21 / 0.12 | 0.06 / 0.05 |
| Flat | xtbinary | 533K / 879K | 226K / 1.57M | 2.36 / 0.56 | 0.21 / 0.26 |
| Flat | xtcompact | 446K / 709K | 215K / 276K | 2.07 / 2.57 | 0.18 / 0.21 |
| Flat | xpb | 338K / 442K | 1.22M / 2.44M | 0.28 / 0.18 | 0.13 / 0.13 |
| Bundles | xtbinary | 156K / 250K | 54K / 240K | 2.89 / 1.04 | 0.22 / 0.43 |
| Bundles | xtcompact | 71K / 87K | 39K / 40K | 1.82 / 2.17 | 0.10 / 0.15 |
| Tree | xtbinary | 15K / 27K | 8K / 51K | 1.88 / 0.53 | 0.10 / 0.28 |
| Tree | xtcompact | 15K / 25K | 9K / 17K | 1.67 / 1.47 | 0.10 / 0.26 |
| Tree | xpb | 14K / 19K | 55K / 87K | 0.25 / 0.22 | 0.09 / 0.20 |

## Python

Tree에서 공식 upb의 단순 unpack은 261K ops/s, 이후 모든 필드를 읽는 경우는 5K ops/s였다. xpb는 Python 모델을 구성하며 약 1K ops/s였다. 객체 생성과 필드 접근을 포함하는 범위에 따라 결과가 크게 달라진다.

| 모델 | 호환 코덱 | 호환 ops/s | 공식 ops/s | 공식 대비 | DP 대비 |
|---|---|---:|---:|---:|---:|
| Point | xtbinary | 515K / 323K | 768K / 479K | 0.67 / 0.67 | 0.54 / 0.67 |
| Point | xtcompact | 393K / 307K | 350K / 276K | 1.12 / 1.11 | 0.42 / 0.63 |
| Point | xpb | 375K / 189K | 9.97M / 4.36M | 0.04 / 0.04 | 0.40 / 0.39 |
| Flat | xtbinary | 77K / 49K | 123K / 61K | 0.63 / 0.80 | 0.30 / 0.36 |
| Flat | xtcompact | 72K / 58K | 60K / 46K | 1.20 / 1.26 | 0.28 / 0.42 |
| Flat | xpb | 65K / 31K | 4.86M / 3.08M | 0.01 / 0.01 | 0.25 / 0.23 |
| Bundles | xtbinary | 21K / 14K | 35K / 18K | 0.60 / 0.78 | 0.66 / 0.74 |
| Bundles | xtcompact | 15K / 11K | 11K / 8K | 1.36 / 1.38 | 0.47 / 0.58 |
| Tree | xtbinary | 3K / 2K | 5K / 2K | 0.60 / 1.00 | 0.27 / 0.67 |
| Tree | xtcompact | 3K / 2K | 3K / 2K | 1.00 / 1.00 | 0.27 / 0.67 |
| Tree | xpb | 3K / 1K | 431K / 261K | 0.0070 / 0.0038 | 0.27 / 0.33 |

## C#

| 모델 | 호환 코덱 | 호환 ops/s | 공식 ops/s | 공식 대비 | DP 대비 |
|---|---|---:|---:|---:|---:|
| Point | xtbinary | 52.19M / 42.27M | 7.31M / 6.02M | 7.14 / 7.02 | 0.83 / 0.47 |
| Point | xtcompact | 23.78M / 18.28M | 6.79M / 4.15M | 3.50 / 4.40 | 0.38 / 0.20 |
| Point | xpb | 19.54M / 14.30M | 25.96M / 28.36M | 0.75 / 0.50 | 0.31 / 0.16 |
| Flat | xtbinary | 7.78M / 7.30M | 1.17M / 791K | 6.65 / 9.23 | 0.63 / 0.52 |
| Flat | xtcompact | 4.08M / 3.32M | 1.24M / 742K | 3.29 / 4.47 | 0.33 / 0.24 |
| Flat | xpb | 3.37M / 2.36M | 6.15M / 6.61M | 0.55 / 0.36 | 0.27 / 0.17 |
| Bundles | xtbinary | 1.86M / 981K | 339K / 193K | 5.49 / 5.08 | 0.79 / 0.69 |
| Bundles | xtcompact | 898K / 560K | 312K / 98K | 2.88 / 5.71 | 0.38 / 0.39 |
| Tree | xtbinary | 240K / 121K | 50K / 25K | 4.80 / 4.84 | 0.58 / 0.53 |
| Tree | xtcompact | 132K / 75K | 55K / 27K | 2.40 / 2.78 | 0.32 / 0.33 |
| Tree | xpb | 101K / 60K | 189K / 151K | 0.53 / 0.40 | 0.24 / 0.26 |

## C++

| 모델 | 호환 코덱 | 호환 ops/s | 공식 ops/s | 공식 대비 | DP 대비 |
|---|---|---:|---:|---:|---:|
| Point | xtbinary | 15.81M / 20.02M | 4.85M / 5.87M | 3.26 / 3.41 | 0.48 / 0.35 |
| Point | xtcompact | 15.31M / 17.89M | 3.46M / 3.55M | 4.42 / 5.04 | 0.47 / 0.31 |
| Point | xpb | 14.77M / 13.31M | 25.66M / 42.43M | 0.58 / 0.31 | 0.45 / 0.23 |
| Flat | xtbinary | 5.30M / 3.39M | 2.34M / 1.91M | 2.26 / 1.77 | 0.31 / 0.31 |
| Flat | xtcompact | 5.10M / 3.13M | 2.03M / 1.64M | 2.51 / 1.91 | 0.30 / 0.29 |
| Flat | xpb | 4.50M / 2.17M | 6.09M / 4.75M | 0.74 / 0.46 | 0.27 / 0.20 |
| Bundles | xtbinary | 1.88M / 509K | 901K / 314K | 2.09 / 1.62 | 0.58 / 0.82 |
| Bundles | xtcompact | 1.63M / 416K | 799K / 310K | 2.04 / 1.34 | 0.50 / 0.67 |
| Tree | xtbinary | 249K / 109K | 129K / 69K | 1.93 / 1.58 | 0.29 / 0.53 |
| Tree | xtcompact | 234K / 100K | 137K / 70K | 1.71 / 1.43 | 0.28 / 0.49 |
| Tree | xpb | 179K / 84K | 203K / 65K | 0.88 / 1.29 | 0.21 / 0.41 |

## Rust

| 모델 | 호환 코덱 | 호환 ops/s | 공식 ops/s | 공식 대비 | DP 대비 |
|---|---|---:|---:|---:|---:|
| Point | xtbinary | 10.56M / 12.70M | 6.84M / 32.93M | 1.54 / 0.39 | 0.27 / 0.11 |
| Point | xtcompact | 3.53M / 9.13M | 5.41M / 15.30M | 0.65 / 0.60 | 0.09 / 0.08 |
| Point | xpb | 6.25M / 8.45M | 28.11M / 71.28M | 0.22 / 0.12 | 0.16 / 0.08 |
| Flat | xtbinary | 2.77M / 2.44M | 1.26M / 2.52M | 2.20 / 0.97 | 0.20 / 0.39 |
| Flat | xtcompact | 2.66M / 2.14M | 1.10M / 2.08M | 2.42 / 1.03 | 0.19 / 0.34 |
| Flat | xpb | 2.25M / 1.75M | 9.46M / 4.08M | 0.24 / 0.43 | 0.16 / 0.28 |
| Bundles | xtbinary | 1.34M / 567K | 666K / 490K | 2.01 / 1.16 | 0.23 / 0.72 |
| Bundles | xtcompact | 1.06M / 440K | 533K / 357K | 1.99 / 1.23 | 0.18 / 0.56 |
| Tree | xtbinary | 208K / 75K | 58K / 50K | 3.59 / 1.50 | 0.24 / 0.58 |
| Tree | xtcompact | 186K / 78K | 55K / 47K | 3.38 / 1.66 | 0.21 / 0.60 |
| Tree | xpb | 93K / 68K | 479K / 110K | 0.19 / 0.62 | 0.11 / 0.53 |

## 원소 수를 이용한 배열 할당 실험

생성된 int32 list 리더에 같은 바이트를 전달했다. JS, TS는 push와 미리 만든 배열에 인덱스로 쓰기를, C#은 새 List와 초기 용량을 지정한 List를 비교했다. 매번 새 결과를 만들고 9회 순서를 교대했다. 아래 수치는 기존 시간 중앙값 / 후보 시간 중앙값으로, 1보다 크면 미리 확보한 쪽이 빠르다. [324개 측정값](assets/multilang-list-probe.csv)

| 언어 | 포맷 | 4개 | 64개 | 1,024개 |
|---|---|---:|---:|---:|
| JavaScript | Binary | 1.06× | 1.09× | 1.35× |
| JavaScript | Compact | 1.03× | 1.12× | 1.13× |
| TypeScript | Binary | 1.03× | 1.15× | 1.38× |
| TypeScript | Compact | 1.00× | 1.12× | 1.11× |
| C# | Binary | 1.10× | 1.03× | 1.27× |
| C# | Compact | 0.95× | 1.02× | 0.95× |
