# xtcompact — 설계 문서

> **목표**: Apache Thrift `TCompactProtocol` 완전 호환.
> **차별점**: 이 wire를 스키마 드리븐으로 고성능 처리.

## 배리언트 축

| 축 | 값 |
|---|---|
| messageEnvelope | none (RPC protocol id `82 21` 안 씀) |
| fieldHeader | delta: `[(delta<<4)\|compactType]`, 초과 시 `[compactType][zigzag varint id]` |
| scalar | varintZigzag (signed=zigzag, unsigned=plain varint) |
| length | varint |
| collection | A(length-prefix, nibble 압축) |

## write 흐름

```
writeRecord(record):
  writeLastFieldIdStack.push(lastFieldId); lastFieldId = 0    # 중첩 delta 기준점
  for field in dpSchema.fieldOrder:
    if value == null: continue
    ct = compactType(field.wireType, value)          # bool: value로 1(true)/2(false) 확정. 그외: 타입만으로 결정
    writeFieldHeader(field.id, ct):
      delta = field.id - lastFieldId
      if 1<=delta<=15: push((delta<<4)|ct)                    # 압축 1바이트
      else:            push(ct); writeVarint(zigzag(field.id))
      lastFieldId = field.id
    writeFieldValue(field, value):
      bool          → no-op (header nibble에 이미 인코딩 완료)
      signed int    → writeVarint(zigzag(v))
      unsigned int  → writeVarint(v)
      string/binary → writeVarint(len); bytes
      list/set      → push((count<<4)|elemCt) [count<15] / push(0xF0|elemCt);writeVarint(count)
                      for item: writeFieldValue(elem, item)
      map           → writeVarint(count); push((kCt<<4)|vCt); entries
      struct        → writeRecord(nested)
  push(STOP 0x00)
  lastFieldId = writeLastFieldIdStack.pop()
```

bool의 wire 코드(1=true/2=false)는 header를 쓰기 **전** `compactType(wireType, value)` 계산 단계에서 값으로 확정된다. header push 시점에 이미 올바른 nibble이 실리므로, 이후 `writeFieldValue`의 bool 분기는 쓸 바이트가 없는 no-op이다 — "쓴 뒤 되돌아가 고치는" 시점은 write 흐름에 존재하지 않는다. 이 성질 덕분에 스트리밍 writer(임의 소비자로 즉시 흘려보내고 되돌아갈 수 없는 writer)에서도 동일한 흐름으로 구현된다.

## 타입별 처리 전략

| 타입 | wire |
|---|---|
| bool | `compactType(wireType, value)`가 header 작성 시점에 값으로 nibble 확정(1=true/2=false), 별도 바이트 없음 |
| signed int | zigzag varint |
| unsigned int | plain varint |
| float/double | IEEE754 LE (4B/8B) |
| string/binary | `[varint len][bytes]` |
| enum | zigzag varint(int32) |
| list/set | `[(count<<4)\|elemType]`(count<15) / `[0xF0\|elemType][varint count]` + 원소 재귀 |
| map | `[varint count][keyType<<4\|valType]` + 엔트리 재귀 |
| nested struct | field header(STRUCT) 후 재귀, 자체 STOP, delta 기준점 스택 |

## read 흐름

```
readRecord(record):
  readLastFieldIdStack.push(lastFieldId); lastFieldId = 0
  loop:
    id = readFieldId():
      b = readByte(); if b==0 return 0
      compactType = b & 0x0F; delta = (b>>4) & 0x0F
      lastCompactType = compactType                           # bool nibble 보관
      id = (delta==0) ? zigzagDecode(readVarint()) : lastFieldId+delta
      lastFieldId = id; lastWireType = wireTypeOf(compactType); return id
    if id == 0: break
    field = dpSchema.fieldsById[id]                            # ★ 스키마로 타입 확정
    if field == null: skipField(); continue
    record[field] = readFieldValue(field):
      bool          → lastCompactType==1 ? true : false
      signed int    → zigzagDecode(readVarint())
      list/set      → hdr=readByte(); count=(hdr>>4); if ==0xF: count=readVarint()
                      repeat count: readFieldValue(field.elementType)
      map           → count=readVarint(); read type nibble; entries
      struct        → readRecord(field.recordCtor())
```

## 스키마 드리븐 포인트

delta header를 풀어 field id 복원 → 스키마로 타입 확정. compactType은 값 형태 판별용, 타입 정체성은 스키마. bool은 스키마가 "이 field는 bool"임을 알기에 header nibble에서 직접 해석한다 — write 쪽도 동일하게, header를 쓰는 시점에 스키마가 이미 "이 field는 bool"을 알고 있으므로 그 자리에서 값을 받아 nibble을 확정할 수 있다.

## 검증 기준

Apache Thrift TCompactProtocol 바이트와 byte-identity + cross-read.

## 리스크 · 특장점 · 설계 목표

- **리스크**: delta 복원이 스키마 대신 wire를 역산하면 경계 상실(과거 `xt_compact:442 Stop panic`). nibble delta 오프바이원. varint 무한루프(종결비트 누락) → 최대 바이트수 제한. bool nibble 확정을 header 작성 이후로 미루면(사후 수정 방식) 스트리밍 writer에서 재현 불가능한 미결함이 생긴다 — 반드시 header 작성 **이전** 시점에 값을 받아 결정한다.
- **특장점**: delta+varint+nibble로 최소 크기. Thrift Compact 완전 호환.
- **설계 목표**: cross-read body를 Thrift Compact 정본(list `[(count<<4)|elemType]`, map/set 헤더, zigzag)에 맞춰 thrift-write 파일을 DeukPack reader로 왕복 읽는다.
- **재귀/스택**: 원소·nested 재귀 + delta 기준점 스택 push/pop. 경계·depth 검사 필수.
