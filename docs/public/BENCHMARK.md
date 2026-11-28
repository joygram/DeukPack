# 성능 측정

`npm run bench -- --write-doc` 가 쓴 파일. 손으로 고치지 않음.

- 스키마: `test/fixtures/idl/serializer.deuk`
- 기기: 13th Gen Intel(R) Core(TM) i7-13700K, 24 threads, win32-x64
- 실행: typescript on win32, javascript on win32, python on win32, cpp on windows-msvc, csharp on win32, rust on win32
- 방법: 값 = 초당 횟수 = 1 / 중앙 지연. 측정 시간 기준 250ms. pack = 객체 → 바이트, unpack = 바이트 → 새 객체
- 언어 사이 비교는 같은 기기에서만 뜻이 있음. 다른 기기 수치와 섞지 않음
- C++ = Release 빌드, C# = Release 빌드

## 측정 도구

| language | harness | runtime | memory |
|---|---|---|---|
| typescript | [tinybench 6.2.5](https://github.com/tinylibs/tinybench) | Node.js v22.17.0 | heapUsed growth after gc |
| javascript | [tinybench 6.2.5](https://github.com/tinylibs/tinybench) | Node.js v22.17.0 | heapUsed growth after gc |
| python | [pyperf 2.11.0](https://github.com/psf/pyperf) | CPython 3.14.5 | tracemalloc peak |
| cpp | [Google Benchmark 1.9.1](https://github.com/google/benchmark) | MSVC 195136260 | operator new counter |
| csharp | [BenchmarkDotNet 0.15.8.0](https://github.com/dotnet/BenchmarkDotNet) | .NET 11.0.0 | MemoryDiagnoser |
| rust | [criterion 0.5.1](https://github.com/bheisler/criterion.rs) | rustc 1.96.0 (ac68faa20 2026-05-25) | GlobalAlloc counter |

## sercat.Point

| 포맷 | 바이트 | typescript pack/s | typescript unpack/s | javascript pack/s | javascript unpack/s | python pack/s | python unpack/s | cpp pack/s | cpp unpack/s | csharp pack/s | csharp unpack/s | rust pack/s | rust unpack/s |
|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| `dppack` | 17 | 2,360,535 | 6,066,351 | 2,810,099 | 11,479,821 | 603,620 | 374,420 | 16,395,266 | 20,089,658 | 24,413,663 | 18,155,207 | 7,486,291 | 12,792,439 |
| `xtbinary` | 15 | 2,390,289 | 6,087,990 | 2,669,447 | 9,808,429 | 585,465 | 360,317 | 15,866,944 | 21,401,975 | 24,227,662 | 21,653,171 | 10,188,801 | 13,460,606 |
| `xtcompact` | 9 | 2,304,230 | 2,853,958 | 2,754,169 | 3,753,666 | 437,903 | 342,286 | 15,419,479 | 19,358,702 | 18,725,768 | 16,564,862 | 7,482,630 | 9,447,228 |
| `dpjson` | 24 | 634,921 | 1,180,812 | 708,945 | 1,250,000 | 384,268 | 101,941 | 11,191,700 | 5,777,730 | 9,440,347 | 3,436,908 | 3,734,914 | 2,555,327 |
| `dpcsv` | 20 | 937,729 | 551,012 | 790,611 | 1,014,062 | 549,522 | 126,525 | 7,955,000 | 4,422,338 | 9,563,138 | 3,405,767 | 4,168,836 | 2,067,448 |
| `xpb` | 17 | 1,016,276 | 1,542,169 | 950,613 | 1,614,633 | 373,751 | 199,601 | 14,826,675 | 13,974,322 | 17,529,945 | 12,958,064 | 5,973,067 | 8,774,177 |

## sercat.Flat

| 포맷 | 바이트 | typescript pack/s | typescript unpack/s | javascript pack/s | javascript unpack/s | python pack/s | python unpack/s | cpp pack/s | cpp unpack/s | csharp pack/s | csharp unpack/s | rust pack/s | rust unpack/s |
|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| `dppack` | 130 | 539,629 | 774,818 | 696,788 | 1,300,152 | 103,151 | 65,106 | 7,151,803 | 2,526,119 | 4,765,075 | 2,771,418 | 2,888,525 | 2,524,479 |
| `xtbinary` | 162 | 518,009 | 829,016 | 621,661 | 1,265,447 | 85,082 | 52,111 | 5,932,155 | 2,399,895 | 3,774,537 | 2,866,111 | 2,753,298 | 2,592,702 |
| `xtcompact` | 83 | 451,499 | 685,592 | 525,883 | 958,801 | 79,411 | 60,310 | 5,508,991 | 2,325,329 | 4,099,639 | 2,832,963 | 2,557,755 | 2,289,946 |
| `dpjson` | 316 | 76,683 | 119,048 | 82,859 | 131,959 | 34,749 | 10,472 | 1,539,386 | 465,127 | 787,049 | 392,124 | 673,354 | 289,724 |
| `dpcsv` | 268 | 290,777 | 99,163 | 304,834 | 118,959 | 96,194 | 11,240 | 1,105,542 | 453,029 | 1,257,324 | 427,885 | 629,478 | 314,789 |
| `xpb` | 122 | 244,461 | 298,090 | 285,970 | 351,070 | 62,059 | 32,267 | 4,464,098 | 1,743,262 | 3,513,088 | 2,135,141 | 2,294,645 | 1,778,361 |

## sercat.Bundles

| 포맷 | 바이트 | typescript pack/s | typescript unpack/s | javascript pack/s | javascript unpack/s | python pack/s | python unpack/s | cpp pack/s | cpp unpack/s | csharp pack/s | csharp unpack/s | rust pack/s | rust unpack/s |
|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| `dppack` | 596 | 154,143 | 235,988 | 183,066 | 301,176 | 26,294 | 16,814 | 2,460,736 | 461,933 | 1,189,098 | 623,437 | 1,389,482 | 530,399 |
| `xtbinary` | 722 | 152,745 | 252,167 | 179,171 | 308,582 | 22,478 | 14,490 | 1,984,461 | 456,831 | 980,300 | 631,900 | 1,330,800 | 538,491 |
| `xtcompact` | 483 | 70,828 | 89,186 | 76,046 | 96,197 | 15,169 | 11,426 | 1,700,007 | 427,674 | 873,408 | 493,135 | 1,073,816 | 460,188 |
| `dpjson` | 1215 | 24,615 | 33,473 | 24,783 | 34,965 | 11,488 | 1,744 | 526,476 | 108,645 | 269,985 | 71,453 | 235,393 | 75,782 |

## sercat.Tree

| 포맷 | 바이트 | typescript pack/s | typescript unpack/s | javascript pack/s | javascript unpack/s | python pack/s | python unpack/s | cpp pack/s | cpp unpack/s | csharp pack/s | csharp unpack/s | rust pack/s | rust unpack/s |
|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| `dppack` | 3462 | 16,051 | 26,359 | 18,966 | 37,541 | 4,460 | 2,162 | 357,405 | 132,826 | 166,691 | 76,113 | 273,954 | 72,848 |
| `xtbinary` | 4849 | 15,183 | 26,221 | 19,541 | 37,366 | 3,332 | 1,697 | 280,630 | 125,241 | 119,769 | 72,330 | 255,738 | 76,550 |
| `xtcompact` | 2851 | 15,561 | 23,229 | 19,389 | 32,026 | 3,690 | 1,983 | 249,226 | 124,488 | 138,688 | 74,461 | 228,269 | 74,428 |
| `dpjson` | 7038 | 5,030 | 5,872 | 5,308 | 6,502 | 1,441 | 292 | 108,540 | 22,788 | 44,657 | 18,140 | 100,078 | 15,252 |
| `xpb` | 2839 | 6,700 | 17,094 | 7,278 | 18,484 | 2,395 | 1,288 | 189,345 | 92,391 | 92,796 | 62,108 | 87,772 | 60,763 |

