# 호환 코덱과 외부 프로토콜 구현의 성능 비교

[7개 언어 호환 코덱 재측정 — 공식 라이브러리 및 dppack 대비 인코딩과 디코딩](BENCHMARK_COMPAT_LANGUAGE_REVIEW.md)

[스키마 기반 필드 입출력 변경 전후 및 언어별 외부 구현 대비 성능](BENCHMARK_SCHEMA_FIELDS.md)

[호환 코덱 필드 입출력 개선 및 외부 구현 비교](BENCHMARK_COMPAT_ISSUE_3.md)

[3.2.1 릴리스의 7개 언어 호환성 검증과 외부 구현 대비 처리량](BENCHMARK_COMPAT_3_2_1.md)

[6개 언어의 최신 동일 모델 실측과 반복 필드 할당 실험](BENCHMARK_COMPAT_LANGUAGES.md)    [dppack 100점 기준 호환 코덱 실측](BENCHMARK_DP_SCORES.md)


각 행은 **같은 언어, 레코드, 와이어 포맷**에서 측정했다. 처리량 배수는 DeukPack 호환 코덱 / 외부 구현이다. 1보다 크면 DeukPack이 빠르다. 셀의 순서는 **인코딩 / 디코딩**이다. 언어별 실행 환경과 입력이 다르므로 배수는 같은 행 안에서 해석한다.

3.2.0 생성 코드, Windows x64, Intel Core i7-13700K. Node.js의 비교 라이브러리는 protobufjs, Rust는 prost이다. Go를 제외한 표의 배수는 실행기가 출력한 반올림된 ops/s에서 계산한 근삿값이다. 여러 실행이 일부 겹쳤으므로 작은 차이는 재측정이 필요하다.

## JavaScript

Node.js v22.17.0, Thrift version 0.23.0 compiler, npm thrift 0.22.0, protobufjs 8.0.0, tinybench median, 250 ms per measurement

| 호환 코덱 / 비교 구현 | Point | Flat | Bundles | Tree |
|---|---:|---:|---:|---:|
| `xpb` / protobufjs | 0.08× / 0.05× | 0.22× / 0.14× | — | 0.11× / 0.22× |
| `xtbinary` / TBinaryProtocol (Apache Thrift) | 2.02× / 0.46× | 2.63× / 0.91× | 3.19× / 1.40× | 1.86× / 0.93× |
| `xtcompact` / TCompactProtocol (Apache Thrift) | 2.53× / 1.53× | 2.27× / 3.93× | 1.89× / 2.58× | 1.25× / 1.56× |

## TypeScript

Node.js v22.17.0, Thrift version 0.23.0 compiler, npm thrift 0.22.0, protobufjs 8.0.0, tinybench median, 100 ms per measurement

| 호환 코덱 / 비교 구현 | Point | Flat | Bundles | Tree |
|---|---:|---:|---:|---:|
| `xpb` / protobufjs | 0.09× / 0.04× | 0.21× / 0.12× | — | 0.10× / 0.19× |
| `xtbinary` / TBinaryProtocol (Apache Thrift) | 2.19× / 0.48× | 2.50× / 0.61× | 2.51× / 1.00× | 2.00× / 0.49× |
| `xtcompact` / TCompactProtocol (Apache Thrift) | 2.56× / 1.23× | 2.03× / 2.65× | 2.06× / 2.60× | 1.67× / 1.25× |

## Python

CPython 3.14.5, protobuf 7.36.2 (upb backend), thrift 0.25.0, median of 7 calibrated loops

| 호환 코덱 / 비교 구현 | Point | Flat | Bundles | Tree |
|---|---:|---:|---:|---:|
| `xpb` / protobuf | 0.03× / 0.04× | 0.01× / 0.01× | — | 0.005× / 0.004× |
| `xtbinary` / TBinaryProtocol (Apache Thrift) | 0.66× / 0.69× | 0.62× / 0.84× | 0.60× / 0.78× | 0.60× / 1.00× |
| `xtcompact` / TCompactProtocol (Apache Thrift) | 1.12× / 1.07× | 1.22× / 1.30× | 1.36× / 1.38× | 1.00× / 1.00× |

## C#

.NET 11.0.0, Google.Protobuf 3.35.1.0, ApacheThrift 0.22.0.0, median of 7 calibrated loops

| 호환 코덱 / 비교 구현 | Point | Flat | Bundles | Tree |
|---|---:|---:|---:|---:|
| `xpb` / Google.Protobuf | 0.67× / 0.42× | 0.64× / 0.29× | — | 0.44× / 0.32× |
| `xtbinary` / TBinaryProtocol (Apache Thrift) | 12.49× / 1.16× | 5.78× / 8.00× | 5.35× / 4.37× | 5.42× / 4.62× |
| `xtcompact` / TCompactProtocol (Apache Thrift) | 4.20× / 4.18× | 4.04× / 4.48× | 2.58× / 3.81× | 2.28× / 2.85× |

## C++

MSVC (cmake Release), protobuf 6.33.4, thrift 0.23.0 (vcpkg prebuilt, x64-windows), median of 7 calibrated loops

| 호환 코덱 / 비교 구현 | Point | Flat | Bundles | Tree |
|---|---:|---:|---:|---:|
| `xpb` / protobuf | 0.58× / 0.31× | 0.73× / 0.45× | — | 0.87× / 1.31× |
| `xtbinary` / TBinaryProtocol (Apache Thrift) | 3.25× / 3.43× | 2.83× / 2.07× | 2.09× / 1.59× | 1.96× / 1.61× |
| `xtcompact` / TCompactProtocol (Apache Thrift) | 4.43× / 5.10× | 1.33× / 1.88× | 1.98× / 1.32× | 1.69× / 1.48× |

## Rust

rustc 1.96.0 (ac68faa20 2026-05-25), prost 0.14.6 (libprotoc 35.1), thrift 0.17.0 (compiler: Thrift version 0.23.0), opt-level 2, median of 7 calibrated loops

| 호환 코덱 / 비교 구현 | Point | Flat | Bundles | Tree |
|---|---:|---:|---:|---:|
| `xpb` / prost | 0.24× / 0.12× | 0.24× / 0.41× | — | 0.19× / 0.62× |
| `xtbinary` / TBinaryProtocol (Apache Thrift) | 1.54× / 0.39× | 2.08× / 0.98× | 1.94× / 1.15× | 3.44× / 1.48× |
| `xtcompact` / TCompactProtocol (Apache Thrift) | 0.61× / 0.58× | 2.44× / 1.05× | 1.99× / 1.25× | 3.37× / 2.11× |

## Go

각 배수는 30회 짝지어 측정한 외부 구현 ns/op ÷ 호환 코덱 ns/op의 중앙값이다.

| 호환 코덱 / 비교 구현 | Point | Event | Batch |
|---|---:|---:|---:|
| `xpb` / protobuf | 0.43× / 0.44× | 0.28× / 0.22× | 0.24× / 0.21× |
| `xtbinary` / Thrift-binary | 0.53× / 0.34× | 0.47× / 0.34× | 0.56× / 0.33× |
| `xtcompact` / Thrift-compact | 0.66× / 0.22× | 0.54× / 0.26× | 0.68× / 0.25× |
| `dpjson` / JSON | 0.21× / 0.22× | 0.17× / 0.25× | 0.16× / 0.21× |

— 표시는 해당 레코드에서 비교하지 않은 포맷이다. CSV는 대응 라이브러리와 짝지은 측정이 없다. Python 행은 Python 호환 코덱 경로를 사용한다.

## 재현

저장소에서 `npm run bench`로 언어별 생성물을 준비한 뒤 아래 비교 실행기를 사용한다. Go는 CLI 빌드와 [Go 비교 도구](languages/go.md#go-benchmarks)가 필요하다.

| 언어 | 명령 |
|---|---|
| JavaScript | `npx tsx scripts/bench/official-node.ts` |
| TypeScript | `npx tsx scripts/bench/official-node.ts --typescript` |
| Python | `npx tsx scripts/bench/official-python.ts` |
| C# | `npx tsx scripts/bench/official-csharp.ts` |
| C++ | `npx tsx scripts/bench/official-cpp.ts` |
| Rust | `npx tsx scripts/bench/official-rust.ts` |
| Go | `npm run bench:go:compare` |

[Go 원시 측정값](assets/go-3.2.0-codecs.csv)    [네이티브 dppack과 외부 구현 비교](BENCHMARK_OFFICIAL.md)

[언어별 실행기 출력값 CSV](assets/compat-3.2.0.csv). Node의 Thrift 0.23 생성물이 요구하는 uuid는 비교용 경로에 `npm install --prefix test-output/bench/serializer-deuk/official --no-save uuid@9`로 설치했다.

## 호환 코덱 최적화 후 측정

개발 트리에서 생성한 코드로 다시 측정했다. 아래 표는 같은 언어의 같은 입력에 대해 인코딩 / 디코딩 처리량을 비교한다. 1보다 큰 값이 빠르다. C#, C++, Rust 행은 채택하지 않은 실험의 결과다. 세 언어의 varint 변경은 일관된 이득이 없어 되돌렸다. 3.2.0과 개발 트리 측정은 별도 실행이며 일부 측정은 교차 검증과 시간이 겹쳤다. 작은 차이는 개선 또는 회귀로 단정하기 어렵다.

| 언어 | 레코드 | xpb 처리량 / 3.2.0 xpb | xpb 처리량 / 외부 Protobuf 구현 |
|---|---|---:|---:|
| JavaScript | Point | 2.58× / 3.36× | 0.21× / 0.16× |
| JavaScript | Flat | 1.37× / 0.97× | 0.57× / 0.14× |
| JavaScript | Tree | 1.17× / 1.16× | 0.13× / 0.26× |
| TypeScript | Point | 2.12× / 2.88× | 0.19× / 0.14× |
| TypeScript | Flat | 0.78× / 0.94× | 0.27× / 0.24× |
| TypeScript | Tree | 1.17× / 1.00× | 0.22× / 0.19× |
| Python | Point | 1.10× / 1.00× | 0.04× / 0.04× |
| Python | Flat | 1.14× / 1.03× | 0.01× / 0.01× |
| Python | Tree | 1.00× / 1.00× | 0.007× / 0.006× |
| C# | Point | 0.68× / 0.67× | 0.52× / 0.47× |
| C# | Flat | 0.63× / 1.01× | 0.40× / 0.32× |
| C# | Tree | 1.02× / 0.93× | 0.46× / 0.38× |
| C++ | Point | 0.99× / 0.94× | 0.63× / 0.29× |
| C++ | Flat | 0.74× / 0.85× | 0.59× / 0.38× |
| C++ | Tree | 0.88× / 0.88× | 0.80× / 1.19× |
| Rust | Point | 0.59× / 0.64× | 0.18× / 0.11× |
| Rust | Flat | 0.94× / 1.01× | 0.21× / 0.41× |
| Rust | Tree | 0.80× / 0.70× | 0.18× / 0.51× |

### Go

30개 표본의 중앙값, 단위는 ns/op. 작은 값이 빠르다. 모든 레코드는 IDL에서 생성한 공용 필드 표를 사용한다. Protobuf의 누락 필드 초기화 계획은 reader 전용 캐시에 둔다. 이전 정수 레코드 전용 실험 경로는 제거했다.

| 레코드 | 포맷 | 3.2.0 인코딩 / 디코딩 | 변경 후 인코딩 / 디코딩 |
|---|---|---:|---:|
| Point | xpb | 134 / 162 | 114 / 136 |
| Point | xtbinary | 120 / 175 | 115 / 169 |
| Point | xtcompact | 104 / 173 | 98 / 162 |
| Point | dpjson | 655 / 1,095 | 470 / 958 |
| Event | xpb | 514 / 963 | 380 / 882 |
| Event | xtbinary | 464 / 949 | 433 / 934 |
| Event | xtcompact | 417 / 939 | 396 / 927 |
| Event | dpjson | 3,062 / 4,649 | 2,334 / 4,111 |
| Batch | xpb | 7,980 / 15,899 | 7,002 / 15,133 |
| Batch | xtbinary | 5,455 / 15,229 | 6,095 / 15,736 |
| Batch | xtcompact | 4,861 / 14,944 | 5,500 / 15,387 |
| Batch | dpjson | 49,837 / 88,862 | 39,568 / 80,144 |

[언어별 변경 후 측정 CSV](assets/compat-improved.csv)    [Go 변경 후 원시 표본](assets/go-compat-improved.csv)

## Go 바이너리 호환 코덱

같은 IDL에서 생성한 필드 접근 코드를 적용하기 전후의 비교. 단위는 ns/op이며 각 셀은 인코딩 / 디코딩 중앙값이다. 외부 구현 대비 처리량은 동일 실행에서 짝지은 30개 비율의 중앙값이다. 1보다 크면 호환 코덱이 빠르다. 이전 측정과 이번 측정은 별도 실행이며 일부 측정은 교차 검증과 시간이 겹쳤다.

| 레코드 | 포맷 | 이전 | 현재 | 현재 / 외부 처리량 |
|---|---|---:|---:|---:|
| Point | xpb | 114 / 136 | 86 / 67 | 0.66× / 1.06× |
| Point | xtbinary | 115 / 169 | 89 / 75 | 0.70× / 0.77× |
| Point | xtcompact | 98 / 162 | 89 / 69 | 0.75× / 0.57× |
| Event | xpb | 380 / 882 | 328 / 529 | 0.44× / 0.43× |
| Event | xtbinary | 433 / 934 | 327 / 488 | 0.67× / 0.68× |
| Event | xtcompact | 396 / 927 | 319 / 467 | 0.71× / 0.53× |
| Batch | xpb | 7,002 / 15,133 | 6,684 / 9,100 | 0.29× / 0.37× |
| Batch | xtbinary | 6,095 / 15,736 | 5,046 / 7,950 | 0.65× / 0.65× |
| Batch | xtcompact | 5,500 / 15,387 | 4,886 / 7,562 | 0.67× / 0.51× |

[현재 Go 원시 표본](assets/go-typed-binary.csv)    [변경 전 표본](assets/go-compat-improved.csv)

## 수정 전 다른 언어의 중첩 메시지 비용 점검

Go와 같은 비용이 발생하는지 확인하기 위해 각 생성 런타임의 중첩 메시지 쓰기와 반복 필드 읽기를 확인했다. 아래 값은 기존 Tree 벤치마크의 동일 언어, 동일 포맷에서 DeukPack / 외부 구현의 힙 바이트 비율이다. 순서는 pack / unpack이다. 1보다 크면 DeukPack 쪽 측정값이 크다. 이번 점검에서 새 벤치마크는 실행하지 않았다.

| 생성 런타임 | xpb 자식 메시지 쓰기 | xpb 힙 비율 | Thrift Binary 힙 비율 | Thrift Compact 힙 비율 |
|---|---|---:|---:|---:|
| TypeScript | 자식 DpOutput을 만들고 결과를 부모에 복사 | 2.47× / 4.34× | 0.08× / 1.25× | 0.11× / 0.39× |
| JavaScript | 자식 DpOutput을 만들고 결과를 부모에 복사 | 2.46× / 4.42× | 0.09× / 1.25× | 0.12× / 0.39× |
| Python | 자식 DpOutput → bytes → 부모 버퍼 | 2.18× / 937.25× | 1.78× / 2.98× | 1.68× / 2.94× |
| C# | 자식 DpOutput을 풀에서 재사용하고 부모에 복사 | 1.06× / 1.12× | 0.18× / 0.85× | 0.26× / 0.92× |
| C++ | 출력 버퍼에 길이 자리를 예약하고 나중에 길이를 기록 | 2.81× / 1.00× | 2.87× / 0.56× | 2.10× / 0.57× |
| Rust | 출력 버퍼에 길이 자리를 예약하고 나중에 길이를 기록 | 3.61× / 0.57× | 0.85× / 1.26× | 0.74× / 1.12× |

TS/JS는 생성 배열에 원소를 추가한다. Python 생성 코덱은 리스트를 만들고 대상이 튜플이면 변환한다. C#, C++, Rust의 일반 리스트 경로는 타입이 정해진 컬렉션을 채운다. 이 코드 검토만으로 원소 처리의 CPU 점유율이나 언어별 할당 횟수는 확정할 수 없다. C++와 Rust에서는 길이 예약 폭이 실제와 다르면 같은 버퍼 안에서 본문이 이동할 수 있다.

Python 값은 tracemalloc 최대 점유량이다. 공식 protobuf의 C 확장 내부 할당을 포함하지 않아 특히 unpack 비율을 전체 메모리 격차로 해석할 수 없다. Python native 객체의 동일 포맷 비교 수치는 이 표에 없다. Node 값은 V8 힙 표본 추정치다. 언어 간 비율 비교나 Go의 호출당 할당 횟수와의 직접 비교는 적절하지 않다. Thrift serializer/transport를 호출 사이에 재사용하는지도 각 언어의 벤치마크에 따라 다르다.

C#, C++, Rust는 미채택 실험을 제외한 [3.2.0 원시값](assets/compat-3.2.0.csv), 나머지는 [변경 후 측정값](assets/compat-improved.csv)을 사용했다.

## 중첩 xpb 인코딩 수정 결과

같은 호스트에서 중첩 Tree를 인코딩한 결과다. Go는 5회 측정한 중앙 시간의 역수, TypeScript, JavaScript는 전후 교대 9회, Python은 교대 7회의 처리량 중앙값이다. C#은 스트레스 벤치가 출력한 반올림 값이다. [측정값 CSV](assets/xpb-nested-tree.csv)

| 언어 | 수정 전 pack/s | 수정 후 pack/s | 처리량 배수 | 메모리 지표 | 수정 전 → 후 |
|---|---:|---:|---:|---|---:|
| Go | 47,452 | 67,930 | 1.43× | B/op | 29,504 → 18,112 |
| TypeScript | 7,349 | 13,888 | 1.89× | V8 sampled B/op | 156,135 → 57,842 |
| JavaScript | 6,978 | 15,724 | 2.25× | V8 sampled B/op | 160,489 → 58,261 |
| Python | 2,264 | 2,574 | 1.14× | tracemalloc peak B | 6,111 → 6,010 |
| C# | 78,000 | 104,000 | 1.33× | managed B/op | 3,048 → 3,040 |

중첩 레코드, packed 필드와 맵 항목은 부모 출력 버퍼에 쓰고 길이를 채운다. 길이 접두사가 넓어지면 같은 버퍼 안에서 본문을 이동한다. Go Tree 할당은 532회에서 189회로 줄었다. Go Batch pack은 130회에서 18회로 줄었고 공식 protobuf 대비 처리량은 0.43배였다. C++, Rust는 기존에도 부모 버퍼에 직접 기록했다.

7개 언어 교차 검증은 42개 방향에서 통과했다. Go는 자식 본문 길이 127, 128, 16383, 16384바이트에서 공식 protowire로 생성한 바이트열과 일치했다.

### Go 중첩 레코드의 타입 직접 호출

부모 버퍼를 공유한 뒤에도 Go xpb는 자식 레코드마다 reflect.Value를 통해 타입을 다시 찾고 writer를 만들었다. 생성기는 이제 레코드 필드와 레코드 list/set의 요소에 부모 writer를 전달해 생성된 필드 쓰기 메서드를 호출한다. 동일 Tree 입력에서 출력 SHA-256이 일치했다. 5회 측정 중앙값은 14,706 → 6,754 ns/op(2.18배), 18,112 → 6,208 B/op, 189 → 3 allocs/op였다. 이 수치는 인코딩에 해당한다. [5회 원시 측정값](assets/go-xpb-typed-tree.csv)

### Go xpb 생성 필드 경로

스칼라, enum, 선택 필드, 반복 필드, 맵과 자식 메시지의 인코딩과 디코딩을 IDL 타입으로 생성한다. 아래 값은 형상별 30회 중앙값이다. 공식 대비 배수는 각 표본에서 공식 처리 시간 / xpb 처리 시간을 구한 뒤 중앙값을 취했다. [전후 표본 CSV](assets/go-xpb-generated-fields.csv)

| 형상 | 연산 | 수정 전 ns/op | 수정 후 ns/op | 공식 대비 처리량 |
|---|---|---:|---:|---:|
| Point | pack | 83 | 52 | 1.11× |
| Point | unpack | 67 | 62 | 1.20× |
| Event | pack | 306 | 141 | 1.03× |
| Event | unpack | 548 | 298 | 0.72× |
| Batch | pack | 3,997 | 2,199 | 0.90× |
| Batch | unpack | 9,400 | 5,013 | 0.66× |

### Go xtbinary와 xtcompact 생성 필드 경로

같은 Go 모델을 Apache Thrift와 양방향 검증한 뒤 각 형상을 30회 측정했다. 시간은 ns/op 중앙값이고, 공식 대비 처리량은 같은 회차의 시간 비율 중앙값이다. [전후 측정값 CSV](assets/go-xt-generated-fields.csv)

| 형상 | 코덱 | pack 전 → 후 | unpack 전 → 후 | 공식 대비 pack / unpack |
|---|---|---:|---:|---:|
| Point | xtbinary | 90 → 56 | 74 → 71 | 1.17× / 0.87× |
| Point | xtcompact | 87 → 55 | 69 → 66 | 1.21× / 0.60× |
| Event | xtbinary | 321 → 160 | 493 → 303 | 1.36× / 1.08× |
| Event | xtcompact | 314 → 154 | 467 → 281 | 1.49× / 0.88× |
| Batch | xtbinary | 4,911 → 2,205 | 8,076 → 4,936 | 1.46× / 1.05× |
| Batch | xtcompact | 4,715 → 2,013 | 7,719 → 4,377 | 1.65× / 0.87× |

### Go XT 필드 순서와 고정폭 배열 디코딩

같은 실행 파일에 직전 커밋 f5262674와 수정 후 생성 코드를 넣고 동일한 바이트를 매번 새 객체에 디코딩했다. GOMAXPROCS=1, Go benchmark 250ms × 5회 중앙값이며 단위는 ns/op이다. dppack은 같은 모델을 자기 포맷으로 디코딩했다. [75개 측정값](assets/go-xt-ordered-decode.csv)

| 형상 | xtbinary 전 → 후 | xtcompact 전 → 후 | dppack |
|---|---:|---:|---:|
| Point | 71.39 → 59.14 | 66.28 → 61.95 | 27 |
| Event | 309.6 → 239.3 | 273.1 → 257.4 | 179 |
| Batch | 4,764 → 3,528 | 4,336 → 3,990 | 2,787 |

### Go XT 레코드 컬렉션 할당

16개 Event가 든 Batch를 새 객체에 디코딩했다. 같은 실행 파일에서 직전 생성 코드와 변경 후 코드를 비교한 9회 중앙값이다. 레코드 배열을 최대 256개씩 할당하며 한 바이트 varint는 첫 바이트에서 바로 읽는다. [측정 원본](assets/go-xt-record-blocks.csv)

| 코덱 | ns/op 전 → 후 | 할당 횟수 전 → 후 | B/op 전 → 후 |
|---|---:|---:|---:|
| xtbinary | 3,570 → 3,390 | 76 → 61 | 3440 → 3696 |
| xtcompact | 3,982 → 3,598 | 76 → 61 | 3440 → 3696 |

### Go XT 필드 검증 비용

Batch를 새 객체에 20,000회씩 디코딩하고 같은 프로세스에서 전후 순서를 교대로 바꿨다. 21회 중앙값(ns/op)은 xtbinary 3,438.8 → 3,311.5, xtcompact 3,627.8 → 3,666.5, dppack 2,776.6 → 2,784.7이었다. 스키마 순서에서 헤더 타입 재검사를 제거하고 필수 필드 추적을 일반 경로로 옮겼다. 이 측정에서 xtcompact 개선은 확인되지 않았다. [교대 측정 원본](assets/go-xt-field-check.csv)

### Go xtcompact 숫자 컬렉션

숫자 list/set은 원소 수만큼 슬라이스를 할당하고 인덱스로 채운다. 가변 길이 정수는 ZigZag로, 1바이트 정수와 부동소수점은 고정폭으로 읽는다. Batch(16 Event)의 디코딩은 동일 프로세스에서 20,000회씩 전후 순서를 교대한 21회 중앙값으로 2,348.2 → 2,248.4 ns/op였다. 같은 측정의 dppack은 변경 후 1,708.6 ns/op였다. [교대 측정값](assets/go-xt-compact-index.csv)
