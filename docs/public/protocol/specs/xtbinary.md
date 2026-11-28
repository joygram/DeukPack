# xtbinary — 설계 문서

> **목표**: Apache Thrift `TBinaryProtocol`(strict, struct 직렬화) wire 완전 호환. 외부 스펙 그대로.
> **차별점**: 스키마 드리븐 — read는 TType 역산이 아니라 스키마 순서로 소비.

## 배리언트 축

| 축 | 값 |
|---|---|
| messageEnvelope | thriftBinary (magic/RPC envelope 없음 — struct 직렬화) |
| fieldHeader | typed: `[TType:1][id:i16 BE]`, record 종료 = STOP `0x00` |
| scalar | fixedBE (고정폭 빅엔디언) |
| length | fixed32 BE |
| collection | A(length-prefix): list `[elemTType][count:i32 BE]`, map `[keyTType][valTType][count:i32 BE]` |
| typeCodeMap | thrift (DpWireType → Thrift TType 매핑) |

## Thrift TType 매핑 (경계에서 변환)

DpWireType 값 ≠ Thrift TType 값이므로 write/read 경계에서 매핑:

| DpWireType(값) | Thrift TType(값) |
|---|---|
| Bool(2) | BOOL(2) |
| Int16(5) → I16(6), Int32(7) → I32(8), Int64(9) → I64(10) | |
| String(13) → STRING(11) | |
| Struct(15) → STRUCT(12) | |
| List(16) → LIST(15), Set(17) → SET(14), Map(18) → MAP(13) | |

## 타입별 처리 전략

| 타입 | wire |
|---|---|
| primitive | 고정폭 BE (int16=2B, int32=4B, int64=8B) |
| float/double | IEEE754 BE (4B/8B) |
| string | `[len:i32 BE][utf8]` |
| binary | `[len:i32 BE][bytes]` |
| enum | int32 BE |
| list/set | `[elemTType][count:i32 BE]` + 원소 재귀 |
| map | `[keyTType][valTType][count:i32 BE]` + 엔트리 재귀 |
| nested struct | `[TType STRUCT][id]` 후 재귀, 자체 STOP 종료 |

## write / read 흐름

```
write: for field in fieldOrder(if !null): push(thriftTType(field.wireType)); writeI16BE(field.id); writeValue → STOP(0x00)
read:  loop: TType=readByte(); if STOP break; id=readI16BE();
         field=schema.fieldsById[id]; value=readValue(field.wireType)   # ★ 스키마로 타입 확정
```

## 스키마 드리븐 포인트

read는 wire의 TType으로 타입을 역산하지 않고 **field id로 스키마 field를 찾아 그 타입대로** 값을 읽는다. 컬렉션도 wire의 elemTType은 소비만 하고 실제 해석은 스키마 `elementType` 기준.

## 성능 · 호환성

- **성능**: read가 `fieldsById[id]` O(1)로 field 확정 후 스키마 타입대로 고정폭 BE를 그대로 읽음 — TType 역산·조건 분기 없음. 고정폭이라 길이 계산 불필요.
- **호환성**: Apache Thrift와 완전 호환(순정 struct wire). 미지 필드는 TType 기반 skip으로 안전 흡수. TType↔DpWireType은 경계 매핑(폴백 없음).
- 저수준 알고리즘은 이 문서의 프레이밍과 fixed-endian 규칙을 따른다.

## 검증 기준

write byte-identity: DeukPack `dp/xtbinary.bin` ≡ 순정 Thrift `xt/xtbinary.bin`. 첫 바이트 `0b 00 01`(magic 없는 순정 field). cross-read: thrift-write 파일을 DeukPack reader로 왕복.

## 리스크 · 특장점 · 설계 목표

- **리스크**: 고정폭 i32 count/len 오독 시 buffer overrun(경계검사 필수). nested struct 깊이 = 스택 위험이므로 depth를 방어한다.
- **특장점**: 단순·빠름(고정폭, 분기 적음), Thrift 생태계 완전 호환.
- **설계 목표**: cross-read body(list/map) 인코딩을 Thrift 정본(list `[elemTType][count:i32 BE]`, map 헤더)에 맞춰 thrift-write 파일을 DeukPack reader로 왕복 읽는다.
- **재귀/스택**: list/map 원소·nested struct 재귀. read 루프는 count≤1M·len≤10MB·depth≤64 검사 후 진행.
