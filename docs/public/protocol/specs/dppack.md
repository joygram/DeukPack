# dppack — 설계 문서

> **목표**: DeukPack 네이티브 tag 기반 바이너리(고성능·소형). 외부 스펙 없음 — 자체 규약.
> **차별점**: 스키마 드리븐의 네이티브 최적 표현.

## 배리언트 축

| 축 | 값 |
|---|---|
| messageEnvelope | dpMagic `[0x44 'D'][0x50 'P'][version][format]` (top-level only) |
| fieldHeader | typed: `[wireType:1][varint id]`(DpWireType 원값, Thrift 매핑 없음), 종료 STOP `0x00` |
| scalar | fixedLE |
| length | varint |
| collection | A(length-prefix): list·set `[elemType:1][varint count]`, map `[keyType:1][valType:1][varint count]` |

## write 흐름

```
writeRecord(record):
  if depth == 0: push(MAGIC); push(version); push(format)     # nested엔 magic 없음
  for field in dpSchema.fieldOrder:
    if value == null: continue
    writeFieldHeader(field.id, field.wireType):
      push(field.wireType)                                     # DpWireType 원값 1바이트
      writeVarint(field.id)
    writeFieldValue(field, value):
      scalar        → writeXxxLE(value)
      string/binary → writeVarint(len); bytes
      list/set      → push(elemType); writeVarint(count); 원소 재귀
      map           → push(keyType); push(valType); writeVarint(count); 엔트리 재귀
      struct        → writeRecord(nested)                      # magic 없이
  push(STOP 0x00)
```

## 타입별 처리 전략

| 타입 | wire |
|---|---|
| primitive | 고정폭 LE (int16=2B, int32=4B, int64=8B), bool/byte=1B |
| float/double | IEEE754 LE (4B/8B) |
| string/binary | `[varint len][bytes]` |
| enum | int32 LE + 경계 변환 |
| list/set | `[elemType:1][varint count]` + 원소 재귀 |
| map | `[keyType:1][valType:1][varint count]` + 엔트리 재귀 |
| nested struct | `[wireType][id]` 후 `writeRecord` 재귀, magic 없이 |

- 빈 list, set, map 필드 = 미기록 (`required` 포함). 읽는 쪽 = 미등장 컬렉션을 빈 컬렉션으로 둠
- 빈 string, binary 필드 = 미기록 (`optional`, 선언 기본값 있는 `implicit` 제외). 미등장 = 빈 값
- 기본값과 같은 `implicit` scalar, enum 필드 = 미기록. 읽는 코덱이 자기 기본값으로 채움

## read 흐름

```
readRecord(record):
  if depth == 0: readMagic()
  loop:
    id = readFieldId():
      wt = readByte(); if wt==STOP return 0
      lastWireType = wt; return readVarint()
    if id == 0: break
    field = dpSchema.fieldsById[id]                            # ★ 스키마로 타입 확정
    if field == null: skipField(); continue                    # 미지 필드 skip
    # 미지 필드 신호 규약(readFieldId 3값:
    # +id/0/-1) — 위 inline null-check는 그 -1 케이스의 dppack 예시일 뿐(readFieldId가 -1을 낼 수도, 여기처럼
    # id 반환 후 fieldsById에서 null일 수도 있으나 결과는 동일: 공용 루프가 skipField 라우팅).
    record[field] = readFieldValue(field):
      scalar        → readXxxLE()
      list/set/map  → 타입 바이트 소비·스키마 대조; count=readVarint(); repeat count: readFieldValue(elem/entry)
      struct        → readRecord(field.recordCtor())
```

## 스키마 드리븐 포인트

field header가 DpWireType 원값이라 TType 매핑 없이 곧장 dispatch. collection 헤더의 타입 바이트는 미지 필드 skip과 스키마 대조에만 쓰고, 원소 해석은 스키마 `elementType`/`keyType`/`valueType` 기준. LE 고정폭은 대부분 플랫폼 native endian과 일치.

## 검증 기준

self-round-trip byte-identity(write=read).

## 리스크 · 특장점 · 설계 목표

- **리스크**: varint count/len 오독 시 overrun. nested magic 오삽입 금지(top-level만).
- **특장점**: TType 매핑 없이 직행 dispatch, LE 고정폭 native 일치, 미지 필드를 타입 무관하게 skip.
- **설계 목표**: 언어별 record 값 접근은 해당 언어의 생성 객체 계약으로 정합한다.
- **재귀/스택**: 원소·nested 재귀, count≤1M·len≤10MB·depth≤64 검사.
