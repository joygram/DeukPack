# dpcsv — 프로토콜 구조

표준 CSV(RFC 4180). record 하나 = 한 줄.

## 배리언트 축

| 축 | 값 |
|---|---|
| messageEnvelope | 헤더 줄 1개 (스키마 필드 이름, 스키마 순서) |
| fieldHeader | 열 위치. 헤더 이름으로 필드 확정 |
| framing | 줄 = `\r\n` |
| encoding | UTF-8, BOM 없음 |

## 대상

- 스칼라 · enum 필드만 가진 평면 record
- list · set · map · 중첩 record 필드 = 오류

## 셀 표현

| 타입 | 셀 |
|---|---|
| bool | `true` / `false` |
| 정수 | 10진 |
| float · double | 10진. 비유한값 = `NaN` `Infinity` `-Infinity` |
| string | 항상 `"…"`. 내부 `"` = `""` |
| binary | base64. 빈 값 = `""` |
| enum | 정수값 |
| `optional` 미설정 | 빈 셀 (따옴표 없음) |

- 빈 셀 ≠ `""` (빈 값)

## write

- 스트림 첫 record 앞에 헤더 1회
- 열 = 스키마 순서

## read

- 헤더 줄로 열 ↔ 필드 대응
- 미지 열 = skip
- 빠진 열 = 미등장
- 열 수 ≠ 헤더 열 수 = 오류
- 따옴표 안 줄바꿈 허용

## 검증 기준

- 표준 CSV 파서가 write 결과를 그대로 파싱
- 표준 파서 출력 → read → 객체 필드 대조
- 언어 간 교차 read
