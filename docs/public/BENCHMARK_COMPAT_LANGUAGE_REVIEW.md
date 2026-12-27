# 언어별 호환 코덱 실측

2026-12-05 측정. 각 셀은 같은 언어, 모델에서 호환 코덱의 초당 처리량을 비교 대상의 처리량으로 나눈 배율이다. 인코딩 / 디코딩 순서이며 1 미만이면 비교 대상이 빠르다. 공개 하네스의 반올림된 처리량을 사용했다. 각 구현이 자기 인코더의 출력을 읽고, 출력 크기는 CSV에 기재했다. Go는 GOMAXPROCS=1에서 각 30회 ns/op 중앙값을 처리량으로 환산했다. 언어 간 모델과 힙 계측 방식은 다르다. Python은 생성 Pydantic 모델 경로다.

[처리량, 크기, 힙 할당 전체 CSV](assets/compat-language-review.csv)

## 변경과 남은 격차

C++ xpb는 IDL에서 결정할 수 있는 중첩 레코드와 레코드 리스트를 부모의 출력 버퍼에 직접 쓴다. Rust는 스칼라 메시지의 필드 구성을 이용해 출력 버퍼의 초기 용량을 확보한다. JavaScript, TypeScript는 짧은 태그의 정수 레코드를 입력 배열에서 바로 읽고, 필드 순서가 다르면 일반 리더로 돌아간다. C#은 순서가 맞는 스칼라, 중첩 메시지를 값 타입 커서로 읽는다. JavaScript, TypeScript, C#의 자식 레코드 디코더는 길이 접두사로 정한 범위 안에서만 성공을 반환한다. Python은 짧은 문자열, 바이너리의 길이를 한 바이트로 직접 기록한다.

조합 수는 언어와 모델을 기준으로 센다. 아래 수치는 직전 커밋 20d45fafa와 이번 실측의 비교다. Go는 직전 측정값을 유지했다.

| 코덱 | 조합 | 인코딩 미달 이전 → 현재 | 디코딩 미달 이전 → 현재 |
|---|---:|---:|---:|
| xpb | 21 | 7 → 5 | 12 → 9 |
| xtbinary | 27 | 0 → 0 | 0 → 0 |
| xtcompact | 27 | 0 → 0 | 0 → 0 |

| 언어 | 코덱 | 인코딩 미달 모델 | 디코딩 미달 모델 |
|---|---|---|---|
| javascript | xpb | — | Flat, Tree |
| typescript | xpb | — | Flat, Tree |
| python | xpb | Point, Flat, Tree | Point, Flat, Tree |
| rust | xpb | Point, Tree | Point, Tree |

## Python xpb 동일 입력 디코딩

아래 세 열은 같은 입력 바이트를 읽은 초당 처리 건수다. 반환 모델에 따라 처리량이 달라진다. 각 모델의 세 번째 행은 디코딩 후 모델의 모든 필드에 접근한 결과다.

| 모델 | 인코더 및 측정 조건 | 바이트 | 생성 Pydantic | 네이티브 Pydantic | upb 메시지 |
|---|---|---:|---:|---:|---:|
| Point | xpb | 17 | 417,668 | 2,344,327 | 4,474,783 |
| Point | upb | 17 | 405,258 | 2,219,686 | 4,211,142 |
| Point | upb + read all fields | 17 | 367,187 | 1,328,630 | 1,786,413 |
| Flat | xpb | 122 | 110,072 | 733,983 | 3,013,860 |
| Flat | upb | 122 | 109,923 | 732,971 | 3,025,118 |
| Flat | upb + read all fields | 122 | 88,824 | 330,887 | 466,633 |
| Tree | xpb | 2839 | 2,545 | 15,686 | 239,876 |
| Tree | upb | 2771 | 2,551 | 16,304 | 256,126 |
| Tree | upb + read all fields | 2771 | 2,115 | 7,028 | 4,647 |

## Python xpb 이전 커밋(e09eeb59) 측정

생성 Pydantic 모델의 스칼라 레코드는 루트 인코딩에서 프레임을 만들지 않는다. 디코딩은 스키마 순서로 읽다가 추가 필드를 만나면 같은 위치에서 범용 리더로 이어간다. 중첩 레코드는 컬렉션이나 일반 필드 처리가 필요할 때 프레임을 만든다.

| 모델 | xpb 인코딩 이전 → 현재 (건/초) | xpb 디코딩 이전 → 현재 (건/초) | 같은 실행 upb 인코딩 / 디코딩 (건/초) |
|---|---:|---:|---:|
| Point | 598,000 → 922,000 | 320,000 → 424,000 | 9,890,000 / 4,190,000 |
| Flat | 144,000 → 179,000 | 90,000 → 114,000 | 4,790,000 / 2,970,000 |
| Tree | 3,000 → 3,000 | 2,000 → 3,000 | 422,000 / 256,000 |

공식 upb 인코더의 동일 바이트를 읽었을 때의 초당 디코딩 건수다.

| 모델 | 바이트 | 생성 Pydantic 이전 → 현재 | 현재 upb |
|---|---:|---:|---:|
| Point | 17 | 322,255 → 425,069 | 4,440,161 |
| Flat | 122 | 91,226 → 113,800 | 2,972,201 |
| Tree | 2,771 | 2,269 → 2,529 | 253,483 |

## Go 동일 입력 디코딩

공식 Protobuf 인코더가 만든 바이트를 두 디코더에 전달했다. Windows amd64, i7-13700K에서 Go benchmark 1초씩 5회 중앙값이다.

| 모델 | 공식 ns/op | xpb ns/op | xpb 처리량 / 공식 | 공식 → xpb B/op | 공식 → xpb 할당 횟수 |
|---|---:|---:|---:|---:|---:|
| Event | 187.3 | 161.6 | 1.16× | 248 → 200 | 5 → 5 |
| Batch | 2,855 | 4,092 | 0.70× | 4,296 → 3,496 | 79 → 79 |

위 동일 입력 표는 a1f114a1 시점의 기준값이다. 이후 Go CPU 프로파일에서 varint를 읽은 뒤 입력 슬라이스의 시작 포인터를 갱신하는 두 줄에 총 600ms(5초 샘플)가 집계됐다. 입력 버퍼를 유지하고 정수 위치를 전진시키도록 생성 리더를 변경했다. packed 필드는 로컬 슬라이스에 누적한 뒤 모델에 한 번 대입한다.

변경 후 같은 공식 입력으로 Batch를 다시 측정한 5회 중앙값은 공식 **3,186 ns/op**, xpb **2,635 ns/op**였다. xpb 처리량은 공식의 **1.21배**였다. 할당 횟수와 바이트 수는 위 표와 같았다.

## javascript

| 모델 | 호환 코덱 | 비교 라이브러리 | 라이브러리 대비 | dppack 대비 |
|---|---|---|---:|---:|
| Point | xpb | protobufjs | 2.29 / 1.86 | 0.67 / 0.97 |
| Point | xtbinary | TBinaryProtocol (Apache Thrift) | 20.50 / 2.16 | 0.65 / 0.65 |
| Point | xtcompact | TCompactProtocol (Apache Thrift) | 15.43 / 2.01 | 0.41 / 0.08 |
| Flat | xpb | protobufjs | 1.35 / 0.78 | 0.67 / 0.57 |
| Flat | xtbinary | TBinaryProtocol (Apache Thrift) | 8.44 / 1.42 | 0.77 / 0.67 |
| Flat | xtcompact | TCompactProtocol (Apache Thrift) | 6.97 / 5.76 | 0.64 / 0.46 |
| Bundles | xtbinary | TBinaryProtocol (Apache Thrift) | 9.67 / 1.95 | 0.83 / 0.80 |
| Bundles | xtcompact | TCompactProtocol (Apache Thrift) | 7.87 / 4.83 | 0.47 / 0.34 |
| Tree | xpb | protobufjs | 1.16 / 0.83 | 0.50 / 0.70 |
| Tree | xtbinary | TBinaryProtocol (Apache Thrift) | 9.88 / 1.27 | 0.59 / 0.64 |
| Tree | xtcompact | TCompactProtocol (Apache Thrift) | 6.80 / 3.27 | 0.50 / 0.49 |

## typescript

| 모델 | 호환 코덱 | 비교 라이브러리 | 라이브러리 대비 | dppack 대비 |
|---|---|---|---:|---:|
| Point | xpb | protobufjs | 2.15 / 1.81 | 0.57 / 0.86 |
| Point | xtbinary | TBinaryProtocol (Apache Thrift) | 14.92 / 1.90 | 0.43 / 0.47 |
| Point | xtcompact | TCompactProtocol (Apache Thrift) | 14.08 / 1.99 | 0.33 / 0.07 |
| Flat | xpb | protobufjs | 1.34 / 0.77 | 0.67 / 0.56 |
| Flat | xtbinary | TBinaryProtocol (Apache Thrift) | 7.76 / 1.32 | 0.72 / 0.62 |
| Flat | xtcompact | TCompactProtocol (Apache Thrift) | 7.22 / 5.29 | 0.64 / 0.43 |
| Bundles | xtbinary | TBinaryProtocol (Apache Thrift) | 9.65 / 1.74 | 0.76 / 0.73 |
| Bundles | xtcompact | TCompactProtocol (Apache Thrift) | 7.56 / 4.58 | 0.43 / 0.32 |
| Tree | xpb | protobufjs | 1.25 / 0.80 | 0.48 / 0.74 |
| Tree | xtbinary | TBinaryProtocol (Apache Thrift) | 8.62 / 1.02 | 0.47 / 0.55 |
| Tree | xtcompact | TCompactProtocol (Apache Thrift) | 5.60 / 2.50 | 0.38 / 0.43 |

## python

| 모델 | 호환 코덱 | 비교 라이브러리 | 라이브러리 대비 | dppack 대비 |
|---|---|---|---:|---:|
| Point | xpb | protobuf | 0.10 / 0.10 | 0.96 / 0.76 |
| Point | xtbinary | TBinaryProtocol (Apache Thrift) | 1.45 / 1.49 | 1.18 / 1.13 |
| Point | xtcompact | TCompactProtocol (Apache Thrift) | 1.18 / 1.99 | 0.42 / 0.63 |
| Flat | xpb | protobuf | 0.04 / 0.04 | 0.69 / 0.68 |
| Flat | xtbinary | TBinaryProtocol (Apache Thrift) | 2.17 / 2.23 | 1.01 / 0.82 |
| Flat | xtcompact | TCompactProtocol (Apache Thrift) | 1.52 / 1.73 | 0.34 / 0.47 |
| Bundles | xtbinary | TBinaryProtocol (Apache Thrift) | 1.47 / 1.22 | 1.61 / 1.10 |
| Bundles | xtcompact | TCompactProtocol (Apache Thrift) | 1.27 / 1.75 | 0.45 / 0.70 |
| Tree | xpb | protobuf | 0.03 / 0.01 | 1.10 / 0.75 |
| Tree | xtbinary | TBinaryProtocol (Apache Thrift) | 1.40 / 1.00 | 0.70 / 0.50 |
| Tree | xtcompact | TCompactProtocol (Apache Thrift) | 1.50 / 1.00 | 0.30 / 0.50 |

## csharp

| 모델 | 호환 코덱 | 비교 라이브러리 | 라이브러리 대비 | dppack 대비 |
|---|---|---|---:|---:|
| Point | xpb | Google.Protobuf | 1.92 / 4.32 | 0.82 / 1.20 |
| Point | xtbinary | TBinaryProtocol (Apache Thrift) | 5.98 / 6.04 | 0.65 / 0.40 |
| Point | xtcompact | TCompactProtocol (Apache Thrift) | 3.74 / 4.98 | 0.38 / 0.22 |
| Flat | xpb | Google.Protobuf | 1.76 / 1.79 | 1.07 / 1.02 |
| Flat | xtbinary | TBinaryProtocol (Apache Thrift) | 9.89 / 6.52 | 0.83 / 0.40 |
| Flat | xtcompact | TCompactProtocol (Apache Thrift) | 4.14 / 5.62 | 0.46 / 0.31 |
| Bundles | xtbinary | TBinaryProtocol (Apache Thrift) | 5.58 / 4.95 | 0.73 / 0.68 |
| Bundles | xtcompact | TCompactProtocol (Apache Thrift) | 3.13 / 5.60 | 0.39 / 0.45 |
| Tree | xpb | Google.Protobuf | 1.89 / 1.01 | 0.90 / 0.95 |
| Tree | xtbinary | TBinaryProtocol (Apache Thrift) | 5.31 / 4.19 | 0.64 / 0.65 |
| Tree | xtcompact | TCompactProtocol (Apache Thrift) | 2.44 / 3.15 | 0.34 / 0.49 |

## cpp

| 모델 | 호환 코덱 | 비교 라이브러리 | 라이브러리 대비 | dppack 대비 |
|---|---|---|---:|---:|
| Point | xpb | protobuf | 1.80 / 2.00 | 1.01 / 1.42 |
| Point | xtbinary | TBinaryProtocol (Apache Thrift) | 5.53 / 7.85 | 0.78 / 0.95 |
| Point | xtcompact | TCompactProtocol (Apache Thrift) | 6.84 / 10.29 | 0.72 / 0.78 |
| Flat | xpb | protobuf | 2.05 / 1.39 | 0.77 / 0.88 |
| Flat | xtbinary | TBinaryProtocol (Apache Thrift) | 3.65 / 3.36 | 0.53 / 0.81 |
| Flat | xtcompact | TCompactProtocol (Apache Thrift) | 3.60 / 3.09 | 0.45 / 0.62 |
| Bundles | xtbinary | TBinaryProtocol (Apache Thrift) | 2.51 / 1.58 | 0.69 / 0.92 |
| Bundles | xtcompact | TCompactProtocol (Apache Thrift) | 2.43 / 1.30 | 0.59 / 0.69 |
| Tree | xpb | protobuf | 3.37 / 1.45 | 0.80 / 0.54 |
| Tree | xtbinary | TBinaryProtocol (Apache Thrift) | 2.61 / 2.47 | 0.38 / 0.85 |
| Tree | xtcompact | TCompactProtocol (Apache Thrift) | 2.22 / 2.10 | 0.35 / 0.78 |

## rust

| 모델 | 호환 코덱 | 비교 라이브러리 | 라이브러리 대비 | dppack 대비 |
|---|---|---|---:|---:|
| Point | xpb | prost | 0.87 / 0.99 | 0.65 / 0.60 |
| Point | xtbinary | TBinaryProtocol (Apache Thrift) | 2.06 / 2.16 | 0.40 / 0.67 |
| Point | xtcompact | TCompactProtocol (Apache Thrift) | 1.93 / 1.49 | 0.29 / 0.21 |
| Flat | xpb | prost | 1.40 / 1.06 | 0.94 / 0.70 |
| Flat | xtbinary | TBinaryProtocol (Apache Thrift) | 3.10 / 1.64 | 0.30 / 0.66 |
| Flat | xtcompact | TCompactProtocol (Apache Thrift) | 3.20 / 1.56 | 0.27 / 0.52 |
| Bundles | xtbinary | TBinaryProtocol (Apache Thrift) | 1.97 / 1.29 | 0.23 / 0.82 |
| Bundles | xtcompact | TCompactProtocol (Apache Thrift) | 2.17 / 1.40 | 0.20 / 0.65 |
| Tree | xpb | prost | 0.89 / 0.71 | 0.50 / 0.50 |
| Tree | xtbinary | TBinaryProtocol (Apache Thrift) | 4.16 / 1.68 | 0.29 / 0.60 |
| Tree | xtcompact | TCompactProtocol (Apache Thrift) | 3.68 / 1.77 | 0.24 / 0.61 |

## go

| 모델 | 호환 코덱 | 비교 라이브러리 | 라이브러리 대비 | dppack 대비 |
|---|---|---|---:|---:|
| Point | xpb | protobuf | 1.19 / 2.30 | 0.44 / 0.89 |
| Point | xtbinary | Thrift-binary | 1.12 / 1.90 | 0.39 / 0.92 |
| Point | xtcompact | Thrift-compact | 1.25 / 1.24 | 0.42 / 0.87 |
| Event | xpb | protobuf | 1.14 / 1.23 | 0.71 / 1.00 |
| Event | xtbinary | Thrift-binary | 1.37 / 1.86 | 0.59 / 1.04 |
| Event | xtcompact | Thrift-compact | 1.63 / 1.35 | 0.64 / 1.01 |
| Batch | xpb | protobuf | 1.15 / 1.11 | 0.87 / 0.94 |
| Batch | xtbinary | Thrift-binary | 1.50 / 2.22 | 0.71 / 1.23 |
| Batch | xtcompact | Thrift-compact | 1.72 / 1.59 | 0.81 / 1.16 |

## 재현

저장소 루트에서 빌드한 뒤 같은 IDL로 각 언어의 벤치마크 모델을 생성한다. 처리량 측정은 한 번에 한 하네스씩 실행한다. 언어별 컴파일러와 공식 라이브러리 준비 사항은 각 하네스 파일 상단에 있다.

```sh
npm run build
node --import tsx scripts/bench/serializer-bench.ts --lang javascript,typescript,python,csharp,cpp,rust
node --expose-gc --import tsx scripts/bench/official-node.ts
node --expose-gc --import tsx scripts/bench/official-node.ts --typescript
node --import tsx scripts/bench/official-python.ts
node --import tsx scripts/bench/official-csharp.ts
node --import tsx scripts/bench/official-cpp.ts
node --import tsx scripts/bench/official-rust.ts
python scripts/bench/stress/legacy/run.py
```
