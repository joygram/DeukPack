# dpzero — 설계 문서

> **목표**: 최소 오버헤드 zero-copy. field id를 wire에 전혀 쓰지 않는 **order-based** 프로토콜.
> **차별점**: 스키마 드리븐의 극단형 — 순서가 곧 식별자.

## 배리언트 축

| 축 | 값 |
|---|---|
| messageEnvelope | dpMagic `[0x44 'D'][0x50 'P'][version][format]` (top-level) |
| fieldHeader | ordinal (id/타입 wire 미기록, 순서로 식별) |
| scalar | fixedLE |
| length | fixed32 LE |
| collection | A(length-prefix): `[count: i32 LE]`만, 타입 전부 생략 |
| backwardCompatible | false (skip 불가) |

## write 흐름

```
writeRecord(record):
  if depth == 0: push(MAGIC); push(version); push(format)
  for field in dpSchema.fieldOrder:                            # ★ 순서대로, id/타입 미기록
    value = (value == null) ? field.defaultValue : value       # null도 자리 채움(skip 없음)
    writeFieldValue(field, value):
      scalar        → writeXxxLE(value)
      string/binary → writeI32LE(len); bytes
      list/set/map  → writeI32LE(count); (타입 미기록) 원소/엔트리 재귀
      struct        → writeRecord(nested)
  # writeFieldHeader/writeFieldStop = no-op (헤더/스톱 없음)
```

## 타입별 처리 전략

| 타입 | wire |
|---|---|
| primitive | 고정폭 LE, id/타입 미기록 (순서로 식별) |
| float/double | IEEE754 LE |
| string/binary | `[i32 LE len][bytes]` |
| enum | int32 LE |
| list/set | `[i32 LE count]` + 원소 재귀 (타입 미기록) |
| map | `[i32 LE count]` + 엔트리 재귀 |
| nested struct | `writeRecord` 재귀 (id 없이 순서) |
| null 필드 | 기본값으로 자리 채움 (skip 없음 — 순서 유지) |

## read 흐름

```
readRecord(record):
  if depth == 0: readMagic()
  for field in dpSchema.fieldOrder:                            # ★ 순서대로 소비, readFieldId 사용 안 함
    record[field] = readFieldValue(field):
      scalar        → readXxxLE()
      string/binary → len=readI32LE(); bytes
      list/set/map  → count=readI32LE(); repeat count: readFieldValue(elem/entry)  # 타입은 스키마
      struct        → readRecord(field.recordCtor())
  # readFieldId/skipField = 사용 불가(호출 시 에러)
```

## 스키마 드리븐 포인트

wire에 식별자가 없으므로 "역산"할 대상 자체가 없다 — 스키마 `fieldOrder` 순서가 유일한 진실. 스키마 드리븐이 구조적으로 강제된다. field id가 없어 모르는 필드 skip이 원리상 불가 → forward-compat 없음(`backwardCompatible: false`).

## 검증 기준

self-round-trip byte-identity. 고정 스키마 시나리오 전용(스키마 불일치 = 정합 붕괴).

## 리스크 · 특장점 · 설계 목표

- **리스크**: 스키마 불일치 = 즉시 정합 붕괴(식별자 없음, skip 불가). 순서 어긋나면 전 필드 오독. forward-compat 없음.
- **특장점**: 최소 오버헤드, zero-copy 포인터 매핑(할당 0), 순서 기반 최고 성능.
- **설계 목표**: 식별자 없는 순서 기반이므로 고정 스키마 계약 검증 게이트로 write/read 스키마 일치를 보증한다.
- **재귀/스택**: nested struct 재귀(id 없이 순서), depth≤64·count≤1M 검사.
