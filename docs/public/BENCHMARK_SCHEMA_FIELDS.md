# 스키마 기반 필드 입출력과 호환 코덱 성능

JS, TS, Python, C# 생성기는 스칼라 필드의 타입을 알고 있으므로 해당 타입의 읽기와 쓰기 연산을 선택한다. Go 생성기는 Protobuf 태그 바이트와 Thrift Binary 필드 타입 번호를 미리 계산한다. C++와 Rust는 기존 템플릿, 타입 태그를 통해 타입별 연산을 선택한다. 필드 생략, 필드 헤더, 중첩 메시지 경계와 알 수 없는 필드 처리는 각 프로토콜 규약을 따른다.

[전체 측정 CSV](assets/compat-schema-fields.csv)에는 호환 구현, 외부 구현, dppack의 초당 연산 수를 각각 수록했다. 아래 각 셀은 **인코딩 / 디코딩** 순서다. 변경 전 대비와 외부 구현 대비는 1배, dppack 점수는 100점이 동률이다. 변경 전 대비는 같은 입력으로 구버전과 변경 버전을 교대로 실행한 라운드별 소요 시간 비율의 중앙값이다. Go 외부 비교는 30개 표본의 중앙값을 사용했다. C++, Rust의 처리량은 6e45afaf 시점에 기록된 값이다. 언어별 모델과 런타임이 다르므로 같은 언어, 모델 안에서 비교한다.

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

표의 최초 측정은 변경 전 대비 0.909배였다. 짧은 측정을 반복하자 일부 Point 표본에서 0 ns/op가 기록되어 시간 분해능 문제를 확인했다. Event의 xtbinary 인코딩을 따로 떼어 라운드당 버전별 200만 건으로 늘리고 구, 신버전 순서를 교대했다. 15라운드씩 세 번 실행한 결과, 실행별 중앙값은 **1.054 / 1.047 / 1.068배**였다. 최초 수치는 단일 실행의 관측치이며, 9%의 고정 회귀로 해석하기 어렵다. 이 재측정은 변경 전후 비교에 한정한다.

## 호환 프로토콜의 스키마 순서 디코딩

생성된 필드 순서와 입력 헤더가 일치하면 그 필드의 읽기 연산으로 진행한다. 일치하지 않은 필드는 입력을 소비하지 않고, 일반 필드 번호 분기에서 순서가 바뀐 필드와 알 수 없는 필드를 처리한다.

| 프로토콜 | 적용 범위 |
|---|---|
| Thrift Binary | 7개 언어에서 타입과 16비트 필드 번호를 확인한다. |
| Thrift Compact | 7개 언어에서 짧은 필드 번호 차이와 타입을 확인한다. 헤더에 들어가는 참, 거짓 값을 복원하고 긴 헤더는 일반 경로에서 처리한다. |
| Protobuf | 7개 언어에서 한 바이트 태그의 스칼라 필드를 바로 읽는다. 7개 언어 모두 중첩 메시지의 경계 안에서도 적용한다. 반복 필드와 중첩 메시지는 기존 누적, 병합 규칙을 따른다. |

아래 값은 위 변경 직전 대비 디코딩 처리량 배수다. 같은 언어의 생성 코드로 같은 입력을 읽었고, 두 버전의 실행 순서를 교대했다. 한 라운드에 Point, Flat은 버전별 40,000회, Tree는 2,000회 실행했다. 15라운드 비율의 중앙값이며 1보다 작으면 느려졌다. 이 측정에서는 인코딩과 나머지 언어를 비교하지 않았다.

| 언어 | 모델 | xpb | xtbinary | xtcompact |
|---|---|---:|---:|---:|
| javascript | Point | 1.242 | 1.179 | 1.121 |
| javascript | Flat | 1.059 | 1.117 | 1.043 |
| javascript | Tree | 1.056 | 1.264 | 1.164 |
| typescript | Point | 1.088 | 1.270 | 1.005 |
| typescript | Flat | 1.043 | 1.114 | 1.005 |
| typescript | Tree | 0.912 | 1.167 | 1.064 |

TypeScript xpb 후속 측정에서는 중첩 메시지의 끝을 확인한 뒤 그 안의 스칼라 태그도 직접 읽도록 변경했다. 이 변경 직전 대비 디코딩 처리량을 위 조건으로 세 번 측정했다. Tree는 1.155 / 1.002 / 1.149배, Point는 1.119 / 0.852 / 1.143배, Flat은 1.009 / 0.986 / 1.040배였다.

C# xpb 후속 측정에서는 생성기가 한 바이트 스칼라 태그를 계산하고, 리더가 메시지 끝을 레코드당 한 번 읽은 뒤 입력 버퍼에서 태그를 대조하도록 변경했다. 직전 구현 대비 디코딩 처리량은 세 번 실행한 결과 Point 1.116 / 1.145 / 1.155배, Flat 1.313 / 1.330 / 1.235배, Tree 1.125 / 1.077 / 1.041배였다. 같은 바이트를 사용해 버전별 실행 순서를 교대했고, 실행별 15라운드 중앙값을 사용했다. 라운드당 버전별 반복 횟수는 Point, Flat 40,000회, Tree 3,000회였다.

## 호환 코덱의 직접 입출력과 중간 할당

생성기는 Thrift Binary, Compact의 필드 타입과 한 바이트 Protobuf 스칼라 태그를 계산한다. Compact의 실제 필드 번호 차이와 불리언 값은 입력이나 출력 시점에 결정한다. 큰 Protobuf 태그, 알 수 없는 필드, 순서가 달라진 필드는 포맷 리더가 처리한다.

JS, TS의 생성된 Protobuf 스칼라 쓰기는 레코드의 출력 버퍼에 태그와 값을 직접 쓴다. 스칼라 리스트, 셋은 원소 타입과 packed 설정에 따라 생성한 루프로 쓴다. 세 바이너리 호환 코덱의 동기 pack 호출은 출력 버퍼를 재사용한다. 반환 배열은 호출자가 소유하며, 중첩 호출은 별도 버퍼를 사용한다. Python도 스칼라 필드의 Protobuf 태그와 값을 출력 버퍼에 직접 쓴다. 세 언어 모두 예상한 스칼라 태그를 읽을 때 메시지 끝을 레코드당 한 번 구한다.

Protobuf의 동일 리스트가 여러 구간으로 나뉜 경우 JS, TS, Python(가변 리스트), C#, Rust는 이미 읽은 리스트에 다음 원소를 추가한다. 해당 구간이 잘못됐으면 추가 전 길이로 복구한다. C++와 Go는 기존에도 대상 컬렉션에 직접 추가했다. 맵, 셋의 병합, 사용자 모델 변환과 포맷별 프레이밍은 별도 비용으로 남는다.

### xpb 변경 전후 측정

같은 입력에서 변경 직전(818b2779)과 변경 후 처리량을 비교했다. 각 실행은 두 버전의 순서를 교대하는 15라운드로 구성했다. 셀은 세 실행 중앙값의 범위이며 1배가 동률이다. JS, TS는 Point, Flat을 라운드당 20,000회, Tree를 1,000회 실행했다. Python은 각각 5,000회와 500회 실행했다.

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

[7개 언어의 필드 헤더 상수화 단계 실측 CSV](assets/compat-generated-headers.csv)는 직접 버퍼 쓰기와 분할 리스트 개선 전의 중간 측정이다. Go는 Event, C++, Rust는 Tree를 사용했다.

### 공식 구현과의 비교

[7개 언어 공식 구현 비교 CSV](assets/compat-direct-official.csv)에 세 호환 코덱의 크기, 처리량과 힙 측정을 함께 수록했다. 아래는 xpb 결과이며 각 셀은 인코딩 / 디코딩 순서다. 공식 하네스 출력은 K, M 단위로 반올림되어 비율도 근사치다. Python은 생성된 Pydantic 모델 경로와 protobuf의 메시지 API를 각각 사용한다.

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
- Go xpb 디코딩은 공식 구현 대비 Point 1.34배, Event 0.88배, Batch 0.77배다. 이 수치는 v3.2.3의 서로 다른 인코더 출력 기준이다. 이후 동일 입력에서 확인한 할당과 시간은 아래 표에 수록했다.
- JS, TS Tree xpb 디코딩은 변경 전후 반복 측정에서 개선이 일관되지 않았다. 중첩 레코드와 반복 필드 비용을 분리해 측정하고, 수정 전후 처리량과 분산을 함께 확인해야 한다.

### Go Protobuf 동일 입력 디코딩

동일 모델을 공식 Protobuf와 xpb로 각각 인코딩하고, 각 바이트열을 두 디코더에 그대로 전달했다. 매번 새 대상 모델을 사용했고, 측정 전에 결과의 필드 동등성을 검사했다. GOMAXPROCS=1, 200ms × 5회 중앙값이다. 공식 열은 변경 후 실행에서 측정했다. 시간은 ns/op, 메모리는 B/op 및 allocs/op다.

| 모델 | 입력 생성기 | xpb 시간 전 → 후 | 공식 시간 | xpb 할당 바이트 전 → 후 | xpb 할당 횟수 전 → 후 | 공식 할당 바이트 / 횟수 |
|---|---|---:|---:|---:|---:|---:|
| Point | protobuf | 44.36 → 35.67 | 60.94 | 72 → 8 | 2 → 1 | 48 / 1 |
| Point | xpb | 51.35 → 35.71 | 70.81 | 72 → 8 | 2 → 1 | 48 / 1 |
| Event | protobuf | 241.1 → 220.4 | 210.8 | 304 → 200 | 6 → 5 | 248 / 5 |
| Event | xpb | 237.7 → 224.9 | 211.3 | 304 → 200 | 6 → 5 | 248 / 5 |
| Batch | protobuf | 4256 → 2906 | 3277 | 4200 → 3496 | 80 → 79 | 4296 / 79 |
| Batch | xpb | 4457 → 4385 | 3250 | 4200 → 3496 | 80 → 79 | 4296 / 79 |

packed varint의 슬라이스 용량은 최대 256바이트에서 종결 바이트를 세어 추정하고, 바이너리 reader는 값으로 전달한다. 긴 varint가 섞인 반복 필드의 과다 예약과 레코드당 reader 할당을 줄였다.

Batch 재측정(1초 × 5회)에서 protobuf 입력의 중앙값은 xpb 4148 ns/op, 공식 2847 ns/op였다. 공식 대비 xpb 처리량은 0.69배였다.

Batch 재측정(1초 × 5회)에서 xpb 입력의 중앙값은 xpb 4262 ns/op, 공식 2926 ns/op였다. 공식 대비 xpb 처리량은 0.69배였다.

### Python 생성 Pydantic 모델 직접 복원

생성된 레코드 코덱은 선언 순서로 준비한 기본값 딕셔너리를 복사해 최종 필드 저장소로 사용한다. 필드를 읽으면서 값을 이 저장소에 쓰고, 누락된 필드의 기본값 팩토리만 호출한다. 중첩 레코드에도 같은 경로를 사용한다. 외부에서 바인딩한 Pydantic 모델은 사용자 기본값 팩토리의 호출 시점과 횟수를 유지한다.

CPython 3.12.10에서 동일한 filled 입력을 이전 코드와 새 코드로 번갈아 디코딩했다. 15쌍의 처리량 비율 중앙값이며 1.00이 변경 전이다.

| 모델 | xpb | xtbinary | xtcompact |
|---|---:|---:|---:|
| Point | 1.078 | 1.080 | 1.096 |
| Flat | 1.082 | 1.081 | 1.095 |
| Tree | 1.096 | 1.097 | 1.113 |

공식 하네스(CPython 3.14.5, protobuf 7.36.2 upb, 7회 중앙값)에서 측정한 변경 후 디코딩 처리량이다. 각 구현이 자기 인코더의 출력을 읽는다.

| 모델 | xpb 건/초 | 공식 Protobuf 건/초 | 입력 바이트 xpb / 공식 |
|---|---:|---:|---:|
| Point | 256,000 | 4,210,000 | 17 / 17 |
| Flat | 46,000 | 3,020,000 | 122 / 122 |
| Tree | 약 2,000 | 223,000 | 2,839 / 2,771 |

### Python 생성 모델의 기본값 딕셔너리 복사 제거

3ab9d553 이후 생성 모델은 필드 값을 로컬 변수에 읽고, 선언 순서의 최종 딕셔너리를 한 번 생성한다. 기존 객체에 메시지를 병합할 때는 바뀐 필드만 해당 객체에 쓴다. 위와 같은 CPython 3.12.10 입력, 15쌍 측정에서 직전 구현 대비 처리량은 다음과 같았다. 복사를 제거했지만 전체 디코딩 처리량의 일관된 향상은 관측되지 않았다.

| 모델 | xpb | xtbinary | xtcompact |
|---|---:|---:|---:|
| Point | 1.008 | 0.990 | 1.011 |
| Flat | 1.012 | 0.983 | 0.979 |
| Tree | 1.003 | 0.981 | 0.999 |

### Python xpb 와이어 디코딩과 dppack 비교

dppack은 고정 폭 정수를 생성된 구조체 포맷으로 버퍼에서 읽는다. xpb는 가변 길이 정수를 해석하고 중첩 메시지의 길이 경계를 검사한다. xpb의 버퍼 입력 경로에서 varint의 바이트별 메서드 호출을 제거하고, 반복 태그가 한 바이트이면 직접 비교한다. 생성 코드가 작은 태그의 스칼라 필드만으로 구성된 메시지를 경계까지 읽으면 별도 구조체 프레임을 만들지 않는다. 미처리 필드가 있으면 정상 디스패치로 이어진다.

CPython 3.12.10, 같은 filled 모델, 각 포맷에서 변경 전후 동일 바이트열을 사용했다. 15쌍 교대 측정의 디코딩 중앙값(ns/건)과 쌍별 처리량 배율이다.

| 모델 | dppack 변경 전 → 후 | xpb 변경 전 → 후 | xpb 처리량 개선 |
|---|---:|---:|---:|
| Point | 1,845 → 1,882 | 3,840 → 3,073 | 1.245배 |
| Flat | 6,542 → 6,573 | 21,494 → 18,855 | 1.143배 |
| Tree | 342,264 → 345,934 | 617,918 → 549,466 | 1.134배 |

### Python xpb의 enum과 다중 바이트 태그

기존 생성 경로는 1바이트 태그의 스칼라만 예측했다. 따라서 Flat에서 enum(필드 14)을 만난 뒤에는 뒤따르는 알려진 필드도 일반 디스패치로 넘어갔다. 생성기는 이제 enum의 검증된 변환 함수와 유효한 필드 번호의 전체 태그 바이트를 사용한다. Flat filled 입력에서 일반 field_begin 호출은 8회에서 0회로 줄었다.

직전 커밋 6bfbadad 대비 CPython 3.12.10 동일 입력 15쌍 교대 측정이다. Flat xpb 디코딩 중앙값은 19.03 → 13.13 µs/건(쌍별 처리량 1.464배), 같은 실행의 dppack은 6.61 µs/건이었다. Point와 Tree의 xpb 처리량은 각각 1.006배와 0.996배였다.

### Python xpb 반환 비용과 전체 필드 접근 비용

Python 생성 코덱은 알려진 레코드와 레코드 리스트의 태그를 직접 예측한다. Rust→Pydantic 경로는 입력 바이트를 슬라이스로 빌려 읽는다. CPython 3.12.10 생성 코드의 변경 전후 15쌍 측정에서 Tree xpb 디코딩은 510.5 → 496.1 µs/건, 쌍별 처리량은 1.036배였다.

아래는 CPython 3.14.5 / protobuf 7.36.2 upb, 공식 인코더의 같은 바이트열, 7회 중앙값(건/초)이다. 전체 접근은 양쪽의 모든 필드와 중첩 컬렉션을 Python에서 순회한다.

| 모델 | 작업 | 생성 Python → Pydantic | Rust → Pydantic | 공식 upb 메시지 |
|---|---|---:|---:|---:|
| Point | 디코딩 | 315,284 | 2,093,611 | 4,554,226 |
| Point | 디코딩 + 전체 접근 | 287,436 | 1,216,502 | 1,688,380 |
| Flat | 디코딩 | 77,211 | 643,220 | 2,910,842 |
| Flat | 디코딩 + 전체 접근 | 65,637 | 313,457 | 477,049 |
| Tree | 디코딩 | 2,101 | 16,553 | 253,224 |
| Tree | 디코딩 + 전체 접근 | 1,744 | 7,091 | 4,810 |

세 경로의 필드 값은 같았다. Rust 브리지는 모든 모델 필드를 설정된 것으로 표시하므로 생략된 선택 필드의 model_fields_set은 생성 Python 경로와 차이가 있다. 그래서 Rust 수치는 별도의 명시적 python.native 경로로 보고한다.

### Python xpb 생성 디코더의 버퍼 읽기

버퍼 입력에서는 생성 코드가 현재 위치를 로컬 변수로 유지한 채 알려진 태그, 1바이트 정수, 고정 폭 실수와 짧은 길이 필드를 읽는다. 길이가 긴 varint와 중첩 필드는 필요한 위치에서 리더와 동기화한다. 스트림과 예측하지 못한 필드는 기존 리더를 사용한다. 반환 모델은 같은 Pydantic 클래스다.

CPython 3.12.10, 직전 커밋 8dad36a1과 동일한 filled 바이트열을 번갈아 디코딩한 15쌍의 중앙값이다. 공식 비교는 CPython 3.14.5에서 공식 upb 인코더가 만든 같은 바이트열을 두 디코더에 전달해 측정했다(7회 중앙값, 모델 반환까지).

| 모델 | 변경 전 → 후 µs/건 | 쌍별 처리량 배율 | 변경 후 생성 Python 건/초 | 공식 upb 건/초 |
|---|---:|---:|---:|---:|
| Point | 3.060 → 3.091 | 0.990 | 313,685 | 4,452,915 |
| Flat | 12.750 → 11.047 | 1.156 | 90,296 | 2,966,672 |
| Tree | 510.356 → 468.304 | 1.089 | 2,216 | 252,697 |

### Python Thrift 호환 디코더

xtbinary 생성 코드는 스키마의 3바이트 필드 헤더를 버퍼에서 비교하고 고정 폭 스칼라를 big-endian으로 직접 읽는다. xtcompact는 버퍼에 있는 헤더를 한 번 읽고 필드 ID 델타와 타입이 일치할 때만 위치를 갱신한다. 두 코덱 모두 순서가 다른 필드와 미지 필드의 일반 디코딩을 유지한다.

변경 전 대비는 CPython 3.12.10에서 같은 입력을 교대로 읽은 15쌍의 처리량 배율이다. Apache Thrift 대비는 CPython 3.14.5에서 공식 인코더의 같은 바이트열을 양쪽 디코더에 전달한 7회 중앙값이다. 모델 값의 일치도 확인했다.

| 모델 | xtbinary 전 대비 | xtbinary 공식 대비 | xtcompact 전 대비 | xtcompact 공식 대비 |
|---|---:|---:|---:|---:|
| Point | 1.683 | 1.317 | 1.099 | 1.214 |
| Flat | 2.037 | 2.382 | 1.165 | 1.755 |
| Bundles | 미측정 | 1.221 | 미측정 | 1.733 |
| Tree | 1.445 | 1.046 | 1.136 | 1.141 |
