# xpb — 프로토콜 구조

Google Protocol Buffers wire 호환 프로토콜 (`proto2`, `proto3`). 정본 = [protobuf.dev Encoding](https://protobuf.dev/programming-guides/encoding/)이며 충돌 시 공식 문서가 이긴다.

## proto2 / proto3

- 문법 = 원본 proto 파일의 `syntax`. 미표기 = proto2. thrift, deuk 원본 = proto3 규칙
- 차이는 필드 단위 두 가지로만 스키마에 실림: presence(`cardinality`), packed
- proto2 `required` = 항상 기록 (zero 포함). proto3에는 없음
- proto2 미표기 presence 없음 (label 필수). proto3 미표기 = implicit
- 반복 스칼라 packed 기본: proto2 = unpacked, proto3 = packed. `[packed = true|false]`가 기본을 덮음
- read는 문법 무관 동일 (packed, unpacked 둘 다 수용)

## 배리언트 축

| 축 | 값 |
|---|---|
| messageEnvelope | none (magic 없음) |
| fieldHeader | tag: varint `(id<<3)\|protoWireCode` |
| framing | length-prefix (nested = `varint(len)+payload`, stop 없음) |
| scalar | varintPlain (int=plain varint, sint만 zigzag; float=I32 LE, double=I64 LE) |
| collection | protobuf-native (count 미기록) |
| presence | `optional` = 명시(설정 시 zero도 기록), 그 밖 = implicit(미등장 = zero) |

protoWireCode(tag 하위 3비트): 0=VARINT, 1=I64, 2=LEN, 5=I32. 3=SGROUP/4=EGROUP은 미사용.

## protoWireCode는 타입을 식별하지 않는다

3비트는 다대일 매핑이다 — 0 하나가 int32/int64/uint32/uint64/sint32/sint64/bool/enum 전부에, 2 하나가 string/bytes/embedded message/packed repeated 전부에 대응한다. 이 코드의 용도는 타입 판정이 아니라 길이를 읽는 법이다.

스키마의 논리 타입(`DpSchemaField.wireType`)과 이름이 겹치지 않게 구분한다. `protoWireCode → wireType` 역산은 성립하지 않는다.

## write

- 필드 = 스키마 순서. 미설정 값 = 미기록
- 설정된 값은 zero라도 기록 (proto3 reader는 명시된 zero를 그대로 수용)
- 스칼라 · string · bytes = `tag + 값`
- 반복 스칼라(numeric · bool · enum) = 필드의 packed가 참이면 `tag(LEN) + varint(payloadLen) + 값…`, 거짓이면 원소마다 `tag + 값`
- 반복 string · bytes · record = 원소마다 `tag(LEN)`
- map = 엔트리마다 `tag(LEN) + { field1=key, field2=value }`
- 중첩 record = `tag(LEN) + varint(len) + payload`
- 빈 컬렉션 = 미기록

## read

- tag = `(id<<3)|protoWireCode`. id로 스키마 필드 확정
- 미지 필드 = protoWireCode로 skip. group(3 · 4) = 오류
- 반복 스칼라 = packed · unpacked 둘 다 수용
- 반복 필드 · map = 같은 tag가 연달아 오는 만큼이 한 묶음
- 같은 반복 필드가 떨어져서 다시 나오면 마지막 묶음이 남음
- map 엔트리의 key · value = 순서 무관, 빠지면 zero
- `required` 미등장 = 오류가 아니라 zero (proto3는 zero를 wire에서 뺌)
- `optional` 미등장 = 미설정 유지

## read tag 처리 순서

`id`는 스키마 조회에 쓴다. `protoWireCode`는 `field == null`로 판명된 뒤에만 스킵 바이트 수 계산에 해석한다.

스키마가 아는 필드는 타입을 `field.wireType`에서 확정하며 그 필드의 `protoWireCode`를 해석하지 않는다. proto3 wire에 실재하지 않는 값(group 계열 3/4)이 나타나도 그 필드가 스키마에 있는 한 실패로 이어지지 않는다.

## 타입별 wire 표

| 타입 | wire (proto3) |
|---|---|
| int32/int64 | plain varint (음수 64-bit sign-extend 10B) |
| sint32/sint64 | zigzag varint |
| bool | varint (0/1) |
| float/double | I32(LE 4B) / I64(LE 8B) |
| string/bytes | LEN: `tag + varint(len) + bytes` |
| enum | plain varint |
| repeated LEN-type(string/bytes/msg) | unpacked — 원소마다 tag 반복 |
| repeated scalar (packed) | `tag(LEN) + varint(payloadLen) + [varint…]` |
| repeated scalar (unpacked) | 원소마다 tag 반복 |
| map | repeated Entry submessage — 엔트리마다 `tag(LEN){ field1=key, field2=val }` |
| nested struct | `tag(LEN) + varint(len) + payload` |
| 타입 zero 값 | tag 생략 (implicit presence), read가 스키마로 복원 |

## packed 대상은 스칼라 numeric 전용이다

공식 스펙: "Only repeated fields of **primitive numeric types** can be declared 'packed'. These are types that would normally use the `VARINT`, `I32`, or `I64` wire types."

string/bytes/message/map은 packed가 아니다 — 길이-구분 타입은 자기 tag 없이 반복할 수 없다. "length-delimited인가?"를 packed 판정에 쓰면 판정이 정확히 뒤집힌다. length-delimited인 것들이 unpacked 대상이다.

## map entry의 field 1/2는 wire 포맷 고정 상수다

map은 `repeated Entry submessage`로 인코딩되고, Entry 내부에서 key는 항상 field id **1**, value는 항상 field id **2**로 태그된다.

이 1/2는 `DpSchemaField`가 담는 값이 아니다 — 스키마는 map 필드 자체의 id와 key/value 타입만 안다. Entry 내부 필드 번호는 xpb fieldHeader 축이 소유한 고정 상수다. write는 이 고정 id로 태그를 내고, read는 Entry submessage 내부에서 이 고정 id를 기대해 파싱한다.

## 폭과 부호

| 스키마 타입 | proto 타입 |
|---|---|
| sbyte · int16 · int32 · enum | int32 |
| byte · uint16 · uint32 | uint32 |
| int64 / uint64 | int64 / uint64 |
| float / double | float(I32) / double(I64) |

- 좁은 정수는 넓은 칸으로 올려 싣고 read가 스키마 타입으로 복원
- 좁히기 없음

## 표현 가능 범위

- 컬렉션 바로 안의 컬렉션 = proto3에 없음 → 그 record는 `xpb` 대상 밖 (write · read 오류)
- 첫 멤버가 0이 아닌 enum = proto3에 없음 → 그 record는 `xpb` 대상 밖

## 구현 위치

- serializer의 한 포맷. 생성 코덱이 writer, reader 연산으로 구동 (`SERIALIZER_CONTRACT.md`)
- 생성 코덱 실행 경로에 reflection, 디스크립터 해석 없음. 게이트가 금지 토큰으로 감사

## 재귀와 프레임

nested는 length-prefix 프레임 end 스택으로 처리하고 원소는 append 재귀한다. 프레임 경계와 depth를 검사한다.

## 관측 동등 기준

- 판정 단위 = 디코드된 객체의 필드값. wire 바이트 동일성은 요구하지 않음
- `우리 write → protobuf read → 필드 대조`
- `protobuf write → 우리 read → 필드 대조`
- 오라클 = protobufjs. proto 정의는 게이트가 스키마에서 생성 (unpacked 필드 = `[packed = false]`)
- self round-trip은 이 기준의 대체물이 아님
