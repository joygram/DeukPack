# 스키마 기반 필드 입출력과 호환 코덱 성능

JS·TS·Python·C# 생성기는 스칼라 필드의 타입을 알고 있으므로 해당 타입의 읽기·쓰기 연산을 선택한다. Go 생성기는 Protobuf 태그 바이트와 Thrift Binary 필드 타입 번호를 미리 계산한다. C++와 Rust는 기존 템플릿·타입 태그를 통해 타입별 연산을 선택한다. 필드 생략, 필드 헤더, 중첩 메시지 경계와 알 수 없는 필드 처리는 각 프로토콜 규약을 따른다.

[전체 측정 CSV](assets/compat-schema-fields.csv)에는 호환 구현·외부 구현·dppack의 초당 연산 수를 각각 수록했다. 아래 각 셀은 **인코딩 / 디코딩** 순서다. 변경 전 대비와 외부 구현 대비는 1배, dppack 점수는 100점이 동률이다. 변경 전 대비는 같은 입력으로 구버전과 변경 버전을 교대로 실행한 라운드별 소요 시간 비율의 중앙값이다. Go 외부 비교는 30개 표본의 중앙값을 사용했다. C++·Rust의 처리량은 6e45afaf 시점에 기록된 값이다. 언어별 모델과 런타임이 다르므로 같은 언어·모델 안에서 비교한다.

## JavaScript

| 모델 | 코덱 | 외부 구현 | 변경 전 대비 | 외부 구현 대비 | dppack 점수 |
|---|---|---|---:|---:|---:|
| Point | xpb | protobufjs | 1.03 / 0.889 | 0.233 / 0.177 | 7.2 / 8.9 |
| Point | xtbinary | TBinaryProtocol (Apache Thrift) | 0.845 / 0.997 | 2.339 / 0.558 | 7.0 / 15.6 |
| Point | xtcompact | TCompactProtocol (Apache Thrift) | 1.168 / 1.004 | 2.594 / 1.502 | 7.6 / 5.3 |
| Flat | xpb | protobufjs | 1.185 / 1.109 | 0.464 / 0.253 | 23.2 / 19.4 |
| Flat | xtbinary | TBinaryProtocol (Apache Thrift) | 1.303 / 1.284 | 5.646 / 1.135 | 48.8 / 54.3 |
| Flat | xtcompact | TCompactProtocol (Apache Thrift) | 1.2 / 1.193 | 4.374 / 4.296 | 36.7 / 36.7 |
| Bundles | xtbinary | TBinaryProtocol (Apache Thrift) | — | 5.778 / 1.601 | 49.4 / 69.3 |
| Bundles | xtcompact | TCompactProtocol (Apache Thrift) | — | 2.342 / 2.561 | 14.1 / 19.1 |
| Tree | xpb | protobufjs | 1.165 / 0.992 | 0.804 / 0.388 | 32.8 / 32.4 |
| Tree | xtbinary | TBinaryProtocol (Apache Thrift) | 1.025 / 0.963 | 6.75 / 0.922 | 39.4 / 46.1 |
| Tree | xtcompact | TCompactProtocol (Apache Thrift) | 1.113 / 0.993 | 5.1 / 2.471 | 37.2 / 41.2 |

## TypeScript

| 모델 | 코덱 | 외부 구현 | 변경 전 대비 | 외부 구현 대비 | dppack 점수 |
|---|---|---|---:|---:|---:|
| Point | xpb | protobufjs | 1.053 / 0.993 | 0.226 / 0.147 | 6.2 / 6.1 |
| Point | xtbinary | TBinaryProtocol (Apache Thrift) | 1.062 / 1.153 | 2.214 / 0.376 | 6.8 / 9.5 |
| Point | xtcompact | TCompactProtocol (Apache Thrift) | 1.127 / 1.028 | 2.225 / 1.339 | 6.5 / 4.1 |
| Flat | xpb | protobufjs | 1.254 / 1.122 | 0.434 / 0.233 | 19.9 / 16.3 |
| Flat | xtbinary | TBinaryProtocol (Apache Thrift) | 1.343 / 1.368 | 5.455 / 0.834 | 46.3 / 38.5 |
| Flat | xtcompact | TCompactProtocol (Apache Thrift) | 1.309 / 1.226 | 4.198 / 3.408 | 34.4 / 27.8 |
| Bundles | xtbinary | TBinaryProtocol (Apache Thrift) | — | 5.63 / 1.288 | 44.6 / 51.4 |
| Bundles | xtcompact | TCompactProtocol (Apache Thrift) | — | 2.378 / 2.462 | 12.9 / 16.2 |
| Tree | xpb | protobufjs | 1.133 / 1.094 | 0.667 / 0.31 | 25.7 / 28.7 |
| Tree | xtbinary | TBinaryProtocol (Apache Thrift) | 1.129 / 1.071 | 5.5 / 0.68 | 29.7 / 36.2 |
| Tree | xtcompact | TCompactProtocol (Apache Thrift) | 1.266 / 1.079 | 4.3 / 1.824 | 29.1 / 33.0 |

## Python

| 모델 | 코덱 | 외부 구현 | 변경 전 대비 | 외부 구현 대비 | dppack 점수 |
|---|---|---|---:|---:|---:|
| Point | xpb | protobuf | 1.113 / 1.004 | 0.042 / 0.044 | 43.5 / 38.8 |
| Point | xtbinary | TBinaryProtocol (Apache Thrift) | 1.172 / 1.016 | 0.807 / 0.678 | 65.9 / 68.6 |
| Point | xtcompact | TCompactProtocol (Apache Thrift) | 1.137 / 1.029 | 1.233 / 1.256 | 41.5 / 63.7 |
| Flat | xpb | protobuf | 1.213 / 1.034 | 0.017 / 0.01 | 32.2 / 23.7 |
| Flat | xtbinary | TBinaryProtocol (Apache Thrift) | 1.222 / 1.033 | 0.78 / 0.839 | 37.6 / 38.5 |
| Flat | xtcompact | TCompactProtocol (Apache Thrift) | 1.243 / 1.05 | 1.492 / 1.356 | 34.5 / 45.2 |
| Bundles | xtbinary | TBinaryProtocol (Apache Thrift) | — | 0.611 / 0.842 | 71.0 / 88.9 |
| Bundles | xtcompact | TCompactProtocol (Apache Thrift) | — | 1.364 / 1.375 | 48.4 / 61.1 |
| Tree | xpb | protobuf | 1.072 / 1.004 | 0.007 / 0.004 | 27.3 / 33.3 |
| Tree | xtbinary | TBinaryProtocol (Apache Thrift) | 1.059 / 0.999 | 0.6 / 1.0 | 27.3 / 66.7 |
| Tree | xtcompact | TCompactProtocol (Apache Thrift) | 1.135 / 1.014 | 1.333 / 1.0 | 36.4 / 66.7 |

## C#

| 모델 | 코덱 | 외부 구현 | 변경 전 대비 | 외부 구현 대비 | dppack 점수 |
|---|---|---|---:|---:|---:|
| Point | xpb | Google.Protobuf | 1.064 / 0.988 | 0.748 / 0.538 | 35.4 / 16.5 |
| Point | xtbinary | TBinaryProtocol (Apache Thrift) | 1.172 / 1.033 | 8.92 / 8.108 | 89.1 / 49.9 |
| Point | xtcompact | TCompactProtocol (Apache Thrift) | 1.12 / 0.979 | 3.524 / 3.832 | 40.2 / 17.9 |
| Flat | xpb | Google.Protobuf | 1.301 / 1.035 | 0.568 / 0.302 | 35.8 / 15.2 |
| Flat | xtbinary | TBinaryProtocol (Apache Thrift) | 1.289 / 1.348 | 6.816 / 8.994 | 74.9 / 50.4 |
| Flat | xtcompact | TCompactProtocol (Apache Thrift) | 1.361 / 1.177 | 3.552 / 4.682 | 42.8 / 24.1 |
| Bundles | xtbinary | TBinaryProtocol (Apache Thrift) | — | 5.185 / 5.466 | 74.3 / 79.5 |
| Bundles | xtcompact | TCompactProtocol (Apache Thrift) | — | 2.617 / 4.694 | 38.1 / 48.1 |
| Tree | xpb | Google.Protobuf | 1.12 / 1.157 | 0.535 / 0.438 | 26.5 / 25.8 |
| Tree | xtbinary | TBinaryProtocol (Apache Thrift) | 1.044 / 1.044 | 5.078 / 5.346 | 64.1 / 59.7 |
| Tree | xtcompact | TCompactProtocol (Apache Thrift) | 0.946 / 0.912 | 2.186 / 2.815 | 31.9 / 32.6 |

## C++

| 모델 | 코덱 | 외부 구현 | 변경 전 대비 | 외부 구현 대비 | dppack 점수 |
|---|---|---|---:|---:|---:|
| Point | xpb | protobuf | — | 0.585 / 0.301 | 46.9 / 21.7 |
| Point | xtbinary | TBinaryProtocol (Apache Thrift) | — | 3.396 / 3.349 | 50.5 / 31.2 |
| Point | xtcompact | TCompactProtocol (Apache Thrift) | — | 4.67 / 5.267 | 49.6 / 30.0 |
| Flat | xpb | protobuf | — | 0.743 / 0.468 | 26.9 / 21.1 |
| Flat | xtbinary | TBinaryProtocol (Apache Thrift) | — | 2.444 / 1.77 | 34.0 / 31.1 |
| Flat | xtcompact | TCompactProtocol (Apache Thrift) | — | 2.647 / 1.946 | 31.9 / 30.1 |
| Bundles | xtbinary | TBinaryProtocol (Apache Thrift) | — | 2.167 / 1.409 | 62.7 / 82.1 |
| Bundles | xtcompact | TCompactProtocol (Apache Thrift) | — | 2.184 / 1.324 | 55.0 / 73.0 |
| Tree | xpb | protobuf | — | 0.876 / 1.333 | 21.3 / 39.6 |
| Tree | xtbinary | TBinaryProtocol (Apache Thrift) | — | 1.976 / 1.592 | 30.4 / 53.3 |
| Tree | xtcompact | TCompactProtocol (Apache Thrift) | — | 1.689 / 1.552 | 27.6 / 49.1 |

## Rust

| 모델 | 코덱 | 외부 구현 | 변경 전 대비 | 외부 구현 대비 | dppack 점수 |
|---|---|---|---:|---:|---:|
| Point | xpb | prost | — | 0.228 / 0.118 | 16.7 / 7.5 |
| Point | xtbinary | TBinaryProtocol (Apache Thrift) | — | 1.537 / 0.383 | 28.6 / 11.3 |
| Point | xtcompact | TCompactProtocol (Apache Thrift) | — | 1.43 / 0.586 | 20.9 / 8.1 |
| Flat | xpb | prost | — | 0.252 / 0.423 | 16.8 / 28.2 |
| Flat | xtbinary | TBinaryProtocol (Apache Thrift) | — | 2.341 / 0.992 | 21.3 / 39.4 |
| Flat | xtcompact | TCompactProtocol (Apache Thrift) | — | 2.5 / 1.028 | 20.1 / 33.8 |
| Bundles | xtbinary | TBinaryProtocol (Apache Thrift) | — | 1.962 / 1.136 | 22.0 / 76.3 |
| Bundles | xtcompact | TCompactProtocol (Apache Thrift) | — | 1.823 / 1.206 | 16.4 / 58.3 |
| Tree | xpb | prost | — | 0.417 / 0.683 | 23.9 / 49.7 |
| Tree | xtbinary | TBinaryProtocol (Apache Thrift) | — | 3.828 / 1.538 | 26.1 / 55.9 |
| Tree | xtcompact | TCompactProtocol (Apache Thrift) | — | 3.444 / 1.625 | 21.8 / 54.5 |

## Go

| 모델 | 코덱 | 외부 구현 | 변경 전 대비 | 외부 구현 대비 | dppack 점수 |
|---|---|---|---:|---:|---:|
| Point | xpb | protobuf | 0.998 / 0.996 | 1.178 / 1.222 | 44.7 / 47.7 |
| Point | xtbinary | Thrift-binary | 1.006 / 0.962 | 1.102 / 1.075 | 40.2 / 48.4 |
| Point | xtcompact | Thrift-compact | 0.996 / 1.0 | 1.238 / 0.669 | 41.3 / 47.2 |
| Event | xpb | protobuf | 1.189 / 1.068 | 1.164 / 0.847 | 68.5 / 70.2 |
| Event | xtbinary | Thrift-binary | 0.909 / 1.066 | 1.366 / 1.442 | 56.7 / 76.4 |
| Event | xtcompact | Thrift-compact | 1.087 / 1.135 | 1.564 / 0.992 | 60.5 / 72.9 |
| Batch | xpb | protobuf | 1.276 / 1.036 | 1.189 / 0.737 | 85.5 / 63.5 |
| Batch | xtbinary | Thrift-binary | 1.034 / 0.999 | 1.396 / 1.599 | 66.6 / 87.4 |
| Batch | xtcompact | Thrift-compact | 1.01 / 0.923 | 1.676 / 1.076 | 75.0 / 80.5 |

### Go Event의 xtbinary 인코딩 재검증

표의 최초 측정은 변경 전 대비 0.909배였다. 짧은 측정을 반복하자 일부 Point 표본에서 0 ns/op가 기록되어 시간 분해능 문제를 확인했다. Event의 xtbinary 인코딩을 따로 떼어 라운드당 버전별 200만 건으로 늘리고 구·신버전 순서를 교대했다. 15라운드씩 세 번 실행한 결과, 실행별 중앙값은 **1.054 / 1.047 / 1.068배**였다. 최초 수치는 단일 실행의 관측치이며, 9%의 고정 회귀로 해석하기 어렵다. 이 재측정은 변경 전후 비교에 한정한다.

## 호환 프로토콜의 스키마 순서 디코딩

생성된 필드 순서와 입력 헤더가 일치하면 그 필드의 읽기 연산으로 진행한다. 일치하지 않은 필드는 입력을 소비하지 않고, 일반 필드 번호 분기에서 순서가 바뀐 필드와 알 수 없는 필드를 처리한다.

| 프로토콜 | 적용 범위 |
|---|---|
| Thrift Binary | 7개 언어에서 타입과 16비트 필드 번호를 확인한다. |
| Thrift Compact | 7개 언어에서 짧은 필드 번호 차이와 타입을 확인한다. 헤더에 들어가는 참·거짓 값을 복원하고 긴 헤더는 일반 경로에서 처리한다. |
| Protobuf | 7개 언어에서 한 바이트 태그의 스칼라 필드를 바로 읽는다. 7개 언어 모두 중첩 메시지의 경계 안에서도 적용한다. 반복 필드와 중첩 메시지는 기존 누적·병합 규칙을 따른다. |

아래 값은 위 변경 직전 대비 디코딩 처리량 배수다. 같은 언어의 생성 코드로 같은 입력을 읽었고, 두 버전의 실행 순서를 교대했다. 한 라운드에 Point·Flat은 버전별 40,000회, Tree는 2,000회 실행했다. 15라운드 비율의 중앙값이며 1보다 작으면 느려졌다. 이 측정에서는 인코딩과 나머지 언어를 비교하지 않았다.

| 언어 | 모델 | xpb | xtbinary | xtcompact |
|---|---|---:|---:|---:|
| javascript | Point | 1.242 | 1.179 | 1.121 |
| javascript | Flat | 1.059 | 1.117 | 1.043 |
| javascript | Tree | 1.056 | 1.264 | 1.164 |
| typescript | Point | 1.088 | 1.270 | 1.005 |
| typescript | Flat | 1.043 | 1.114 | 1.005 |
| typescript | Tree | 0.912 | 1.167 | 1.064 |

TypeScript xpb 후속 측정에서는 중첩 메시지의 끝을 확인한 뒤 그 안의 스칼라 태그도 직접 읽도록 변경했다. 이 변경 직전 대비 디코딩 처리량을 위 조건으로 세 번 측정했다. Tree는 1.155 / 1.002 / 1.149배, Point는 1.119 / 0.852 / 1.143배, Flat은 1.009 / 0.986 / 1.040배였다.

C# xpb 후속 측정에서는 생성기가 한 바이트 스칼라 태그를 계산하고, 리더가 메시지 끝을 레코드당 한 번 읽은 뒤 입력 버퍼에서 태그를 대조하도록 변경했다. 직전 구현 대비 디코딩 처리량은 세 번 실행한 결과 Point 1.116 / 1.145 / 1.155배, Flat 1.313 / 1.330 / 1.235배, Tree 1.125 / 1.077 / 1.041배였다. 같은 바이트를 사용해 버전별 실행 순서를 교대했고, 실행별 15라운드 중앙값을 사용했다. 라운드당 버전별 반복 횟수는 Point·Flat 40,000회, Tree 3,000회였다.

## 호환 코덱의 직접 입출력과 중간 할당

생성기는 Thrift Binary·Compact의 필드 타입과 한 바이트 Protobuf 스칼라 태그를 계산한다. Compact의 실제 필드 번호 차이와 불리언 값은 입력이나 출력 시점에 결정한다. 큰 Protobuf 태그, 알 수 없는 필드, 순서가 달라진 필드는 포맷 리더가 처리한다.

JS·TS의 생성된 Protobuf 스칼라 쓰기는 레코드의 출력 버퍼에 태그와 값을 직접 쓴다. 스칼라 리스트·셋은 원소 타입과 packed 설정에 따라 생성한 루프로 쓴다. 세 바이너리 호환 코덱의 동기 pack 호출은 출력 버퍼를 재사용한다. 반환 배열은 호출자가 소유하며, 중첩 호출은 별도 버퍼를 사용한다. Python도 스칼라 필드의 Protobuf 태그와 값을 출력 버퍼에 직접 쓴다. 세 언어 모두 예상한 스칼라 태그를 읽을 때 메시지 끝을 레코드당 한 번 구한다.

Protobuf의 동일 리스트가 여러 구간으로 나뉜 경우 JS·TS·Python(가변 리스트)·C#·Rust는 이미 읽은 리스트에 다음 원소를 추가한다. 해당 구간이 잘못됐으면 추가 전 길이로 복구한다. C++와 Go는 기존에도 대상 컬렉션에 직접 추가했다. 맵·셋의 병합, 사용자 모델 변환과 포맷별 프레이밍은 별도 비용으로 남는다.

### xpb 변경 전후 측정

같은 입력에서 변경 직전(818b2779)과 변경 후 처리량을 비교했다. 각 실행은 두 버전의 순서를 교대하는 15라운드로 구성했다. 셀은 세 실행 중앙값의 범위이며 1배가 동률이다. JS·TS는 Point·Flat을 라운드당 20,000회, Tree를 1,000회 실행했다. Python은 각각 5,000회와 500회 실행했다.

| 언어 | 모델 | 인코딩 처리량 배수 | 디코딩 처리량 배수 |
|---|---|---:|---:|
| javascript | Point | 2.968–3.615 | 0.870–1.054 |
| javascript | Flat | 1.296–1.300 | 1.066–1.090 |
| javascript | Tree | 1.024–1.190 | 0.885–1.004 |
| typescript | Point | 3.053–3.159 | 1.015–1.052 |
| typescript | Flat | 1.283–1.327 | 1.108–1.153 |
| typescript | Tree | 1.103–1.180 | 0.948–1.029 |
| python | Point | 1.126–1.140 | 1.161–1.215 |
| python | Flat | 1.533–1.558 | 1.174–1.237 |
| python | Tree | 1.077–1.102 | 1.187–1.213 |

64개 문자열을 알 수 없는 필드와 번갈아 배치한 동일 리스트에서, 기존 임시 리스트 병합 경로 대비 직접 추가 경로의 디코딩 처리량은 JS 1.084배, TS 1.084배, Python 1.063배였다. 이 실험은 다른 인코딩 변경의 효과를 포함하지 않는다.

[7개 언어의 필드 헤더 상수화 단계 실측 CSV](assets/compat-generated-headers.csv)는 직접 버퍼 쓰기와 분할 리스트 개선 전의 중간 측정이다. Go는 Event, C++·Rust는 Tree를 사용했다.

### 공식 구현과의 비교

[7개 언어 공식 구현 비교 CSV](assets/compat-direct-official.csv)에 세 호환 코덱의 크기, 처리량과 힙 측정을 함께 수록했다. 아래는 xpb 결과이며 각 셀은 인코딩 / 디코딩 순서다. 공식 하네스 출력은 K·M 단위로 반올림되어 비율도 근사치다. Python은 생성된 Pydantic 모델 경로와 protobuf의 메시지 API를 각각 사용한다.

| 언어 | 모델 | xpb 초당 처리량 | 공식 Protobuf 대비 | dppack 대비 |
|---|---|---:|---:|---:|
| javascript | Point | 13,490,000 / 7,940,000 | 1.183 / 0.242 | 0.360 / 0.119 |
| javascript | Flat | 766,000 / 683,000 | 0.638 / 0.283 | 0.327 / 0.210 |
| javascript | Tree | 60,000 / 41,000 | 1.071 / 0.471 | 0.441 / 0.402 |
| typescript | Point | 7,550,000 / 5,160,000 | 0.702 / 0.155 | 0.187 / 0.066 |
| typescript | Flat | 735,000 / 587,000 | 0.618 / 0.241 | 0.309 / 0.180 |
| typescript | Tree | 41,000 / 26,000 | 0.854 / 0.306 | 0.299 / 0.286 |
| python | Point | 463,000 / 187,000 | 0.060 / 0.047 | 0.489 / 0.388 |
| python | Flat | 121,000 / 42,000 | 0.026 / 0.016 | 0.465 / 0.311 |
| python | Tree | 3,000 / 2,000 | 0.007 / 0.009 | 0.300 / 0.667 |
| cpp | Point | 21,170,000 / 25,470,000 | 0.867 / 0.621 | 0.663 / 0.502 |
| cpp | Flat | 4,850,000 / 3,130,000 | 0.794 / 0.656 | 0.291 / 0.366 |
| cpp | Tree | 180,000 / 101,000 | 0.914 / 1.683 | 0.223 / 0.521 |
| rust | Point | 7,540,000 / 16,500,000 | 0.263 / 0.251 | 0.202 / 0.161 |
| rust | Flat | 2,550,000 / 2,450,000 | 0.274 / 0.617 | 0.182 / 0.382 |
| rust | Tree | 206,000 / 74,000 | 0.441 / 0.733 | 0.244 / 0.514 |
| csharp | Point | 19,180,000 / 15,510,000 | 0.743 / 0.649 | 0.295 / 0.181 |
| csharp | Flat | 3,810,000 / 3,620,000 | 0.583 / 0.535 | 0.358 / 0.254 |
| csharp | Tree | 103,000 / 67,000 | 0.536 / 0.406 | 0.253 / 0.299 |
| go | Point | 20,673,971 / 18,679,369 | 1.172 / 1.340 | 0.484 / 0.472 |
| go | Event | 7,888,426 / 3,965,036 | 1.137 / 0.883 | 0.684 / 0.723 |
| go | Batch | 596,890 / 221,441 | 1.135 / 0.765 | 0.838 / 0.623 |

Go는 GOMAXPROCS=1에서 30회 측정한 ns/op 중앙값을 처리량으로 환산했다. Go 하네스는 힙 할당을 측정하지 않는다. 모델이 다른 언어 사이의 절대 처리량은 직접 비교할 수 없다.

C++ 단일 레코드 경로는 구체 reader와 writer를 스택에 생성한다. Point xpb의 인코딩 / 디코딩 처리량은 변경 전 초당 1,502만 / 1,627만 건에서 변경 후 2,117만 / 2,547만 건으로 증가했고 힙 할당은 건당 1,633 / 6,904바이트에서 17 / 0바이트로 줄었다. Rust는 슬라이스 입력을 직접 읽으며 공식 비교에서도 입력 복사를 제거했다. Rust Point xpb 디코딩에는 여전히 건당 384바이트의 힙 할당이 있다.

## 남은 성능 이슈

공식 구현보다 처리량이 낮았던 모델을 언어와 코덱별로 표시했다. 같은 행에서 인코딩과 디코딩을 각각 비교했다. 표의 —는 해당 방향에서 낮게 측정된 모델이 없다는 뜻이다. 근소한 차이의 재현성을 판단하려면 반복 측정의 분산이 필요하다.

| 언어 | 코덱 | 인코딩이 느린 모델 | 디코딩이 느린 모델 |
|---|---|---|---|
| javascript | xpb | Flat | Point, Flat, Tree |
| typescript | xpb | Point, Flat, Tree | Point, Flat, Tree |
| typescript | xtbinary | — | Point, Flat, Tree |
| python | xpb | Point, Flat, Tree | Point, Flat, Tree |
| python | xtbinary | Point, Flat, Bundles, Tree | Point, Flat, Bundles |
| cpp | xpb | Point, Flat, Tree | Point, Flat |
| rust | xpb | Point, Flat, Tree | Point, Flat, Tree |
| csharp | xpb | Point, Flat, Tree | Point, Flat, Tree |
| go | xpb | — | Event, Batch |
| go | xtcompact | — | Point, Event |

### 원인 확인이 필요한 경로

- C++ Point xpb 디코딩은 힙 할당이 0바이트여도 dppack 처리량의 약 절반이다. 같은 입력에서 필드 태그 판독, 값 읽기, 모델 대입에 걸리는 시간을 나눠 측정해야 남은 차이를 설명할 수 있다.
- Rust Point xpb 디코딩은 입력 복사를 제거한 뒤에도 건당 384바이트를 할당한다. 할당 호출 지점과 횟수를 확인해야 추가로 제거할 수 있는 할당을 식별할 수 있다.
- Python은 생성된 Pydantic 모델과 공식 Protobuf 메시지를 비교한다. 필드 읽기와 객체 생성 비용을 따로 측정해야 각 단계가 전체 격차에서 차지하는 비중을 알 수 있다.
- Go xpb 디코딩은 공식 구현 대비 Point 1.34배, Event 0.88배, Batch 0.77배다. 세 모델의 할당 횟수와 바이트를 같은 하네스에서 측정해 입력 구조에 따른 차이를 확인할 필요가 있다.
- JS·TS Tree xpb 디코딩은 변경 전후 반복 측정에서 개선이 일관되지 않았다. 중첩 레코드와 반복 필드 비용을 분리해 측정하고, 수정 전후 처리량과 분산을 함께 확인해야 한다.
