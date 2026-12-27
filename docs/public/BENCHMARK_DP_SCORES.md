# dppack 대비 호환 코덱 처리량

같은 언어, 모델의 기본 dppack 처리량을 100으로 두었다. 각 칸은 **인코딩 / 디코딩**이고, 50점이면 같은 시간에 절반을 처리한다. JS, TS, Python, C#, C++, Rust는 각 언어 공식 비교 러너가 표시한 단위(K/M)를 이용해 계산했다. 따라서 표시 정밀도가 낮은 Python 값은 근사치다. Go는 동일 프로세스 30회 시간 중앙값의 역수로 계산했다. 모델과 실행 환경이 다른 행끼리 절대 성능을 비교할 수 없다.

[처리량과 소수점 점수 75행](assets/compat-dp-scores.csv)    [공식 구현을 포함한 언어별 러너 측정값](assets/compat-measurements-dp-scores.csv)

| 언어 | 모델 | xpb | xtbinary | xtcompact |
|---|---|---:|---:|---:|
| JavaScript | Point | 7 / 9 | 7 / 14 | 7 / 5 |
| JavaScript | Flat | 22 / 17 | 44 / 44 | 34 / 32 |
| JavaScript | Bundles | — | 50 / 55 | 14 / 18 |
| JavaScript | Tree | 31 / 25 | 40 / 37 | 38 / 31 |
| TypeScript | Point | 6 / 5 | 6 / 8 | 6 / 4 |
| TypeScript | Flat | 18 / 13 | 34 / 25 | 27 / 21 |
| TypeScript | Bundles | — | 44 / 44 | 13 / 16 |
| TypeScript | Tree | 23 / 24 | 29 / 27 | 26 / 24 |
| Python | Point | 39 / 38 | 55 / 65 | 41 / 62 |
| Python | Flat | 25 / 23 | 30 / 37 | 28 / 43 |
| Python | Bundles | — | 66 / 79 | 44 / 58 |
| Python | Tree | 18 / 33 | 27 / 67 | 27 / 67 |
| C# | Point | 32 / 19 | 86 / 50 | 37 / 24 |
| C# | Flat | 30 / 17 | 64 / 44 | 35 / 21 |
| C# | Bundles | — | 70 / 77 | 37 / 46 |
| C# | Tree | 25 / 30 | 54 / 60 | 31 / 37 |
| C++ | Point | 46 / 21 | 50 / 32 | 47 / 29 |
| C++ | Flat | 27 / 22 | 34 / 32 | 32 / 31 |
| C++ | Bundles | — | 58 / 82 | 50 / 74 |
| C++ | Tree | 21 / 41 | 30 / 53 | 28 / 49 |
| Rust | Point | 18 / 7 | 29 / 11 | 22 / 8 |
| Rust | Flat | 17 / 27 | 21 / 38 | 19 / 34 |
| Rust | Bundles | — | 20 / 72 | 18 / 56 |
| Rust | Tree | 10 / 51 | 22 / 56 | 21 / 58 |
| Go | Point | 42 / 50 | 41 / 51 | 42 / 49 |
| Go | Event | 60 / 71 | 58 / 76 | 58 / 73 |
| Go | Batch | 67 / 61 | 68 / 82 | 73 / 78 |

Bundles에 포함된 중첩 컬렉션은 Protobuf에 직접 대응하지 않아 xpb 점수가 없다. Go Batch는 Event 16개로 구성된다. 다른 6개 언어의 Tree와 동일한 모델이 아니다. Python dppack의 분모는 Python 모델 경로다.

## 이번 변경

- JS, TS는 xpb, Thrift Binary, Thrift Compact의 문자열을 최종 출력 버퍼에서 UTF-8로 인코딩한다. xpb, Compact의 바이트 길이는 본문을 쓴 뒤 채우며, Binary는 고정 길이 헤더에 기록한다.
- JS, TS, Python의 생성된 xpb 리스트 디코더는 먼저 와이어를 훑어 원소 수를 구하던 단계를 제거했다. C#, C++, Rust는 기존 개수 기반 리더에서 한 바이트 태그를 두 번 해석하던 부분을 줄였다.
- 여섯 언어 모두 같은 Protobuf 리스트 필드가 나중에 다시 등장하면 앞의 원소를 보존한다. 회귀 테스트는 unpacked 원소, 알 수 없는 필드, packed 구간, 마지막 빈 packed 구간을 섞고 논리적 결과를 참조 구현과 비교한다.

## Tree 변경 전후 처리량

동일 입력에서 변경 전후 구현을 교대로 측정했다. 각 값은 변경 전 중앙 실행 시간을 변경 후 중앙 실행 시간으로 나눈 배수다. JS와 TS는 회당 500건씩 9회, Python은 10회 측정했다.

| 언어 | xpb 인코딩 | xtbinary 인코딩 | xtcompact 인코딩 | xpb 디코딩 |
|---|---:|---:|---:|---:|
| JavaScript | 2.59× | 2.56× | 2.82× | 1.06× |
| TypeScript | 2.60× | 2.43× | 2.65× | 1.08× |
| Python | — | — | — | 1.09× |

[회차별 실행 시간(ns/op)](assets/compat-tree-paired.csv)
