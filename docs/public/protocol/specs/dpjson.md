# dpjson — 프로토콜 구조

표준 JSON(RFC 8259) 텍스트. 필드 이름 기반.

## 배리언트 축

| 축 | 값 |
|---|---|
| messageEnvelope | none |
| fieldHeader | name: 스키마 필드 이름 |
| framing | JSON 값 경계. 연속 기록 = 값 뒤 `\n` (JSON Lines) |
| encoding | UTF-8, BOM 없음 |

## 타입별 표현

| 타입 | JSON |
|---|---|
| bool | `true` / `false` |
| 8 · 16 · 32bit 정수 | number |
| int64 · uint64 | 10진 string |
| float · double | number. 비유한값 = `"NaN"` `"Infinity"` `"-Infinity"` |
| string | string |
| binary | base64 string (표준 알파벳, 패딩 있음) |
| enum | number (정수값) |
| list · set | array |
| map | object. key = 스칼라의 문자열 표기 |
| record | object |

## write

- 필드 = 스키마 순서
- `optional` 미설정 = 키 생략
- 공백 없음

## read

- 키 순서 무관
- 미지 키 = 값째로 skip
- `null` = 미등장으로 취급
- int64 · uint64 = string · number 둘 다 수용
- 타입 불일치 = 오류

## 검증 기준

- 언어 표준 JSON 파서가 write 결과를 그대로 파싱
- 표준 파서 출력 → read → 객체 필드 대조
- 언어 간 교차 read
