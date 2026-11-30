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
| typescript | [tinybench 6.2.5](https://github.com/tinylibs/tinybench) | Node.js v22.17.0 | V8 sampling heap profiler |
| javascript | [tinybench 6.2.5](https://github.com/tinylibs/tinybench) | Node.js v22.17.0 | V8 sampling heap profiler |
| python | [pyperf 2.11.0](https://github.com/psf/pyperf) | CPython 3.14.5 | tracemalloc peak |
| cpp | [Google Benchmark 1.9.1](https://github.com/google/benchmark) | MSVC 195136260 | operator new counter |
| csharp | [BenchmarkDotNet 0.15.8.0](https://github.com/dotnet/BenchmarkDotNet) | .NET 11.0.0 | MemoryDiagnoser |
| rust | [criterion 0.5.1](https://github.com/bheisler/criterion.rs) | rustc 1.96.0 (ac68faa20 2026-05-25) | GlobalAlloc counter |

## sercat.Point

| 포맷 | 바이트 | typescript pack/s | typescript unpack/s | javascript pack/s | javascript unpack/s | python pack/s | python unpack/s | cpp pack/s | cpp unpack/s | csharp pack/s | csharp unpack/s | rust pack/s | rust unpack/s |
|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| `dppack` | 17 | 39,844,358 | 79,379,845 | 39,083,969 | 78,467,433 | 1,014,206 | 571,768 | 32,587,696 | 60,755,255 | 49,719,808 | 86,353,053 | 35,892,577 | 116,560,974 |
| `xtbinary` | 15 | 2,425,965 | 6,547,315 | 2,730,667 | 9,078,014 | 536,495 | 353,211 | 15,892,444 | 20,529,115 | 29,096,546 | 23,851,333 | 10,211,471 | 13,392,629 |
| `xtcompact` | 9 | 2,230,937 | 2,966,396 | 2,565,130 | 3,585,434 | 409,045 | 336,535 | 15,401,803 | 18,037,122 | 21,996,028 | 17,185,852 | 7,754,385 | 9,375,760 |
| `dpjson` | 24 | 617,537 | 1,000,000 | 699,072 | 1,111,111 | 355,400 | 99,817 | 10,979,681 | 5,732,463 | 9,540,010 | 3,290,232 | 3,741,277 | 2,497,643 |
| `dpcsv` | 20 | 871,045 | 547,945 | 771,084 | 1,031,011 | 500,635 | 124,671 | 8,107,935 | 4,483,530 | 10,055,849 | 3,405,905 | 4,203,054 | 2,033,939 |
| `xpb` | 17 | 1,019,920 | 1,486,643 | 922,523 | 1,604,010 | 354,120 | 195,039 | 14,714,202 | 13,219,477 | 20,574,699 | 14,412,098 | 6,019,193 | 8,543,926 |

## sercat.Flat

| 포맷 | 바이트 | typescript pack/s | typescript unpack/s | javascript pack/s | javascript unpack/s | python pack/s | python unpack/s | cpp pack/s | cpp unpack/s | csharp pack/s | csharp unpack/s | rust pack/s | rust unpack/s |
|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| `dppack` | 130 | 2,617,587 | 2,500,000 | 2,785,637 | 2,500,000 | 270,049 | 141,003 | 17,165,955 | 10,518,902 | 11,592,998 | 13,984,617 | 16,828,845 | 6,104,384 |
| `xtbinary` | 162 | 532,446 | 842,660 | 623,478 | 1,431,767 | 77,707 | 50,875 | 6,059,069 | 3,521,914 | 3,492,469 | 3,655,563 | 1,905,954 | 2,472,949 |
| `xtcompact` | 83 | 464,610 | 684,126 | 517,381 | 1,067,556 | 72,553 | 59,193 | 5,415,066 | 3,127,313 | 4,011,053 | 3,326,825 | 2,512,118 | 2,133,033 |
| `dpjson` | 316 | 77,745 | 116,279 | 82,009 | 128,721 | 33,048 | 10,452 | 1,559,377 | 546,380 | 810,818 | 418,125 | 657,793 | 290,935 |
| `dpcsv` | 268 | 286,225 | 101,491 | 307,840 | 116,576 | 87,464 | 11,077 | 1,101,891 | 512,767 | 1,315,495 | 464,594 | 624,871 | 309,271 |
| `xpb` | 122 | 251,770 | 293,443 | 276,817 | 353,591 | 59,480 | 32,318 | 4,166,529 | 2,170,920 | 3,560,739 | 2,520,299 | 2,294,038 | 1,781,074 |

## sercat.Bundles

| 포맷 | 바이트 | typescript pack/s | typescript unpack/s | javascript pack/s | javascript unpack/s | python pack/s | python unpack/s | cpp pack/s | cpp unpack/s | csharp pack/s | csharp unpack/s | rust pack/s | rust unpack/s |
|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| `dppack` | 596 | 711,111 | 555,556 | 695,652 | 555,556 | 32,230 | 19,791 | 3,312,922 | 555,910 | 2,443,721 | 1,517,393 | 5,659,317 | 695,542 |
| `xtbinary` | 722 | 161,453 | 240,783 | 174,863 | 308,880 | 21,578 | 14,403 | 2,000,726 | 468,237 | 1,055,781 | 744,328 | 1,315,244 | 525,326 |
| `xtcompact` | 483 | 72,760 | 91,064 | 76,082 | 99,302 | 14,522 | 11,355 | 1,566,017 | 418,449 | 877,094 | 610,495 | 1,076,340 | 453,568 |
| `dpjson` | 1215 | 24,368 | 33,058 | 25,253 | 34,276 | 11,120 | 1,762 | 524,951 | 109,904 | 261,768 | 71,881 | 231,674 | 77,182 |

## sercat.Tree

| 포맷 | 바이트 | typescript pack/s | typescript unpack/s | javascript pack/s | javascript unpack/s | python pack/s | python unpack/s | cpp pack/s | cpp unpack/s | csharp pack/s | csharp unpack/s | rust pack/s | rust unpack/s |
|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| `dppack` | 2780 | 149,254 | 91,638 | 145,719 | 103,359 | 11,198 | 3,283 | 834,949 | 199,016 | 421,111 | 246,634 | 1,074,338 | 125,135 |
| `xtbinary` | 4849 | 15,540 | 24,737 | 18,067 | 33,557 | 3,073 | 1,696 | 268,039 | 110,834 | 109,834 | 79,765 | 223,510 | 77,773 |
| `xtcompact` | 2851 | 16,149 | 23,141 | 18,240 | 31,274 | 3,381 | 1,968 | 235,577 | 105,493 | 127,607 | 77,447 | 196,739 | 76,603 |
| `dpjson` | 7038 | 4,852 | 5,618 | 5,128 | 6,357 | 1,387 | 290 | 104,811 | 22,212 | 43,454 | 18,743 | 94,536 | 14,836 |
| `xpb` | 2839 | 6,575 | 16,556 | 7,024 | 18,797 | 2,280 | 1,290 | 168,526 | 81,022 | 90,266 | 64,660 | 92,445 | 63,867 |

