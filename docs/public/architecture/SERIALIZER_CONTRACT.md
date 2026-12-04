# Serializer 계약

IDL → serializer의 생성물 구조와 경계. 대상 범위는 `TARGET_SCOPE.md`.

## 생성물 세 겹

| 겹 | 산출 | 스키마 의존 |
|---|---|---|
| 객체 | record · enum 파일 | 있음 |
| 코덱 | record별 write, read (필드당 헬퍼 호출 한 줄) | 있음 |
| 헬퍼 | 타입별 필드 처리 (presence, required, zero, expect, 컬렉션) | 없음 |
| 포맷 | 포맷별 writer, reader, 입출력 | 없음 |

- 객체 = `GENERATED_OBJECT_CONTRACT.md`
- 객체는 코덱, 헬퍼, 포맷을 import하지 않음

## Go 생성 계약

- 단일 패키지 `deukpack`에 전체 모델 `dp_model.go` + 표준 라이브러리 기반 `dp_codec.go` 생성
- `Pack(record)` → `([]byte, error)`, `Unpack(data, &record)` → `error`. 완전한 dppack 레코드 하나 처리
- 포맷 지정 = `PackFormat(record, format)` · `UnpackFormat(data, &record, format)`. xpb · xtbinary · xtcompact · dpjson · dpcsv · dppack 지원
- dppack 기본 경로 = 생성된 타입별 인코더 · 스키마 순서 디코더. 중첩 크기 추정으로 버퍼 예약, 고정폭 리스트 일괄 읽기
- 호환 포맷 생성기는 기본 코덱과 같은 IDL과 Go 타입 매핑을 입력으로 사용한다. 호환 어댑터의 필드 표에는 ID, 타입, 필수 여부, 이름, 기본값 및 반복 필드 인코딩 옵션이 들어간다. 이전 생성 모델은 구조체 태그로 같은 정보를 복원한다.
- Go 바이너리 호환 코덱은 레코드마다 하나의 필드 쓰기 순서와 읽기용 필드 ID 분기를 생성한다. xpb·xtbinary·xtcompact에서 같은 코드를 사용하고 포맷 어댑터가 필드 헤더, 정수 표현, 컬렉션 경계를 담당한다. 읽기는 임시 레코드에 완료한 뒤 대상에 반영한다.
- 형식별 성능 및 재현 절차 = [Point 스트레스 결과](../POINT_STRESS.md)

## namespace 단위 생성 (Go 이외)

- 단위 = namespace 하나 (`sourceModule`). IDL 파일 이름, 파일 나눔과 무관
- 모듈 이름 = namespace 마디를 snake_case 로 바꿔 `_` 로 이음 (`MyGame.Dto` → `my_game_dto`)
- namespace 하나 → 언어마다 객체 파일 하나 + 코덱 파일 하나 (언어 관례상 헤더, 소스 쌍은 한 벌로 셈)
- 같은 namespace 를 쓰는 IDL 파일 여럿 = 한 모듈로 합침
- 서로 다른 namespace 가 같은 모듈 이름이 되면 생성 실패
- 런타임 = 스키마와 무관한 파일 하나 (C++ = 헤더, 소스 쌍)
- record마다 파일 금지
- 다른 namespace 의 타입 = 그 namespace 의 생성물을 import

## 코덱 = 필드당 한 줄

- 생성 시점 타입드 코드 (실행 중 표 해석, 노드 종류 분기 없음)
- write = 필드마다 헬퍼 호출 한 줄. read = id case마다 헬퍼 호출 한 줄
- 호출 인자 = id, 이름, 멤버, 필드 속성 상수(cardinality, 선언 기본값, unpacked)
- 필드마다 presence, required, zero, expect, 컬렉션 루프를 펼쳐 쓰기 금지
- 필드별 비교(diff) = 게이트 전용. 제품 생성물에 없음

## 객체 표면 = 필드당 한 줄

- 서술자, `dpGet`, `dpSet`, dump, clone (`GENERATED_OBJECT_CONTRACT.md`) = 필드당 한 줄씩
- 타입 검사, 서술자 조립, dump 변환 = 공유 런타임 (record마다 재정의 금지)
- enum 쓰기 = enum의 검증 변환 경유. 멤버 아닌 값 = 오류

## 헬퍼 = 런타임 한 벌

- 타입(스칼라 op, enum, record, list, set, map)마다 제네릭 하나. record 수, 필드 수와 무관
- 필드 속성 = 컴파일 상수 인자. 분기는 언어 컴파일러가 접음
- required 미등장 오류 = 헬퍼 한 곳
- 중첩 record = 그 record의 코덱 write, read 호출
- 성능 = 벤치로 전후 비교. 퇴행은 보고 대상

## python 모델 묶음

- `deukpack.json` `python.models` = 사용자 pydantic 모듈 목록 → 코덱이 그 모델을 바로 읽고 씀. 객체 모듈 생성 없음
- record, enum = 스키마 이름으로 모듈에서 찾음 (import 시 한 번). 없으면 import 실패
- enum = 멤버 이름 ↔ IDL 정의 값
- 컨테이너 = 묶은 모델 필드 주석대로 (tuple, list, frozenset, set). 필드마다 import 시 한 번
- read = 검증 없이 `__dict__`에 넣고 fields_set 표시. 코덱이 값 확인함
- `python.scalarChoice` = optional 스칼라만 가진 record ↔ 담긴 값 하나 (`bool | int | float | str`). 값의 타입과 같은 멤버로 씀
- `python.native` = python 출력 아래 `native/` pyo3 크레이트 + `dp_native.py`. 바이트 = 같은 스키마의 Rust 코덱, 객체 = 묶은 모델
- native 다리 = pydantic-core 방식 (`cls.__new__`, `__dict__`, fields_set). dict 경유, 재검증 없음
- native 필드 키 = 묶은 모델 속성 이름. 컨테이너, enum 멤버 = `dp_native.py` import 시 한 번 넘김
- native 빌드 = 사용 측 몫 (cargo). 확장 없으면 `dp_native` import 실패
- native 휠 = `native/pyproject.toml` (maturin). 확장 자리 = `dp_native.py` 옆, 없으면 설치된 휠
- Pyodide 휠 = `deukpack native pyodide --version <Pyodide 버전>` → `<python 출력>/pyodide/*.whl` (wasm32-emscripten)
- Pyodide 휠 빌드 = Linux (Windows 는 WSL 경유). 도구 = rustup, git, Pyodide 와 같은 판의 Python. 나머지는 캐시에 설치
- `python.models` 없는 `python.native` = native 객체 출력. `native/` 크레이트만, 모듈 `dp_native_obj`. pydantic 모델, Python 코덱 미생성
- native 객체 = record마다 Rust 레코드를 든 클래스. 생성자 키워드 = 스키마 필드 이름, `pack(format)`, `unpack(data, format)`, `==`
- native 객체 속성 = 읽을 때 변환. 컨테이너 = list, set, dict
- native 객체 enum = 모듈의 `enum.IntEnum` 클래스 멤버. 넣을 때는 int 도 받음
- native 객체 record 필드, record list 필드 = 든 쪽의 객체 그대로 (매번 같은 객체, 고치면 든 쪽에 반영)
- 그 밖 컨테이너 안 record = 사본. 객체 중첩 64 초과 = `ValueError`
- native 객체 크레이트 할당자 = mimalloc
- native 객체 dppack 읽기 = 아레나. 레코드의 힙 조각을 한 블록에서 잘라 쓰고 통째 해제
- 아레나 레코드 = 읽기 전용. 속성 대입 시 일반 값으로 복사 후 변경
- 든 record 객체 = 같은 아레나 공유. 마지막 객체가 해제
- Rust 모델: 필드가 직접 든 record = 든 쪽으로 되돌아오는 순환일 때만 `Box`
- `python.scalarChoice` = `python.models` 있을 때만

## 포맷

- 포맷 = 템플릿 고정부. record를 모름
- 런타임 소스 = 한 번만 컴파일 (C++ = 별도 소스, 다른 언어 = 모듈 하나)

## 코덱 ↔ 포맷 접점

- 접점 = writer · reader 연산 집합 하나
- 코덱 한 벌이 `dppack` · `xpb` · `xtbinary` · `xtcompact` · `dpjson` · `dpcsv`를 모두 구동

일반 생성 모델의 `xpb`, `xtbinary`, `xtcompact` 호출 경로는 다음과 같다.

| 대상 | 레코드 필드 처리 | 포맷 선택 |
|---|---|---|
| TypeScript · JavaScript | 생성된 레코드 코덱의 `write` / `read` | `createWriter` / `createReader` |
| Python (생성 Python 코덱) | 생성된 레코드 코덱의 `write` / `read` | `create_writer` / `create_reader` |
| C# | 생성된 타입별 코덱의 `Write` / `Read` | `DpSerializer.CreateWriter` / `CreateReader` |
| C++ | 생성된 `DpWrite` / `DpRead`가 타입별 필드를 처리 | `DpCreateWriter` / `DpCreateReader` |
| Rust | 생성된 레코드의 필드별 쓰기·읽기 연산 | `dp_create_writer` / `dp_create_reader` |
| Go | 생성된 멤버 접근, 필드 ID 분기 및 타입이 정해진 슬라이스를 세 호환 포맷에서 공유 | `PackFormat` / `UnpackFormat` |

포맷 간에 모델과 필드 정의를 공유해도 호출당 할당, 숫자 변환, 버퍼 관리, 동적 호출 비용은 언어와 포맷에 따라 달라진다. 기본 포맷 전용 최적화 경로의 처리량은 동일 포맷 외부 구현 비교와 별도로 측정한다. [호환 코덱 성능표](../BENCHMARK_COMPAT.md)


- `json` = 다른 JSON 라이브러리와 호환되는 꼴. 정본 [json.md](../protocol/specs/json.md). 지원 = Rust, Python native, TypeScript, JavaScript
- enum 멤버의 글 = 멤버 이름에 `enumText` 규칙을 적용한 것. `json` 이 그 글로 읽고 씀

### 포맷별 상태의 범위

공용 필드 표는 IDL 선언을 담는다. 예를 들어 `required`는 필드의 선언이다. 해당 필드가 바이트에 없을 때 어떤 값을 만들거나 오류를 낼지는 reader가 결정한다.

| 상황 | Go에서 확인하는 동작 |
|---|---|
| Protobuf 빈 메시지 → 정수 Point | 두 필드 모두 0으로 복원 |
| Thrift Binary/Compact의 STOP만 있는 Point | 필수 필드 누락 오류. 입력 전 대상 값 보존 |
| 중첩 Batch → CSV | 평면 레코드 제약으로 거부 |
| 포맷 A 성공 → A 오류 → 포맷 B 성공 | Point에 대해 여섯 포맷의 36개 순서에서 B의 바이트와 복원값 확인 |

현재 생성 코드는 Protobuf 누락값 초기화와 Thrift 필수 필드 검사를 분리한다. 이전 모델용 범용 Protobuf reader는 초기화 계획을 전용 캐시에 보관한다. 입력 위치, 발견한 필드 목록, Thrift Compact의 직전 필드 ID는 호출 중에만 사용한다. 위 사례들은 `npm run bench:go:compare`의 호환성 테스트에 포함된다.

### writer 연산

- `structBegin(fields)` / `structEnd()`
- `fieldBegin(id, name, type)` / `fieldEnd()`
- 스칼라: `bool` `i8` `u8` `i16` `u16` `i32` `u32` `i64` `u64` `f32` `f64` `string` `binary`
- `listBegin(elemType, count)` / `listEnd()`
- `setBegin(elemType, count)` / `setEnd()`
- `mapBegin(keyType, valueType, count)` / `mapEnd()`

### reader 연산

- `structBegin(fields)` / `structEnd()`
- `fieldBegin()` → field id, 끝 = 0
- `expect(type)` → 필드 wire 타입 불일치 시 오류
- `skip()` → 미지 필드 소비
- 스칼라 · 컬렉션 = writer와 대칭. `listBegin(elemType)` → count

### 규칙

- `type` = `DpWireType` 값
- `fields` = record의 `(id, name)` 상수표. 텍스트 포맷의 이름 ↔ id 변환 전용
- enum = `i32`
- 타입 판정은 코덱이 스키마로 확정. wire 타입은 검증 · skip에만 사용
- 코덱 실행 경로에 reflection, 디스크립터 해석, factory 주입 없음 [DR-25]

## presence

- 미설정 값 → 필드 미기록
- `required` 미설정 → write 오류
- read 후 미등장 필드 = 객체 초기값 유지
- `required` 미등장 → read 오류
- 컬렉션 = presence 없음. `optional` 빈 컬렉션 → 미기록, 미등장 → 빈 컬렉션
- `dppack` = 빈 컬렉션 미기록 (`required`, `implicit` 포함). 미등장 컬렉션 → 빈 컬렉션, 오류 아님
- `dppack` = 빈 string, binary 도 미기록, 미등장 → 빈 값. 대상 = `required`, 선언 기본값 없는 `implicit`
- `optional` string, binary = presence 유지 (설정된 빈 값은 기록)
- 포맷별 판정 = writer `dropsEmpty`, reader `absentIsEmpty` (dppack 만 참)
- `implicit` 미등장 = 선언 기본값 유지
- 기본값 = 코덱이 가짐. 득팩 코덱끼리는 기본값과 같은 값을 보내지 않고, 읽는 코덱이 자기 기본값으로 채움
- 기본값 생략 대상 = `implicit` 의 scalar, enum, string, binary. 기본값 = 선언 기본값, 없으면 zero
- 기본값 비교: 실수 = 비트 동일, 그 밖 = 값 동일. record 필드 = 항상 기록
- 기본값 생략 포맷 = `dppack` (득팩 코덱끼리), `json-sparse` (빠진 필드를 스스로 채우는 모델이 읽을 때)
- 내보내기 포맷(`json`, `xpb`, `xtbinary`, `xtcompact`, `dpjson`, `dpcsv`) = 생략 없음, 값 전부 기록
- 양쪽 코덱의 기본값이 다르면 읽는 쪽 기본값이 됨 (스키마 판이 다르면 기본값도 다른 것으로 봄)
- `xpb` = zero 값이 wire에서 빠지는 포맷이고 선언 기본값이 없음. `required` · `implicit` 미등장 → 오류나 기본값 대신 zero
- 판정 기준 = wire에 그 필드가 있었는가. 객체에 값이 들어 있는지로 판정하지 않음

## 타입 운반

- 포맷에 같은 칸이 있으면 그 칸
- 없으면 넓은 칸으로 올림, read가 스키마 타입으로 복원
- Thrift: unsigned → 같은 폭 signed, `float` → `double`
- 좁히기 금지

## 입출력

- `DpOutput` = 버퍼 + 선택적 sink. 최상위 record 종료 시 sink로 flush
- `DpInput` = 버퍼 + 선택적 source. 부족분만 source에서 보충
- sink · source = 언어 표준 스트림
- 파일 = 스트림의 파일 바인딩
- 스트림 위 레코드 연속 = 포맷 자체 경계로 구분 (STOP · 줄 · JSON 값)
- `xpb`는 자체 경계 없음 → 입력 하나에 record 하나. 스트림 연속 기록 없음

## 한계

- 길이 ≤ 10MB, 원소 수 ≤ 1M, 깊이 ≤ 64
- 초과 = 할당 전 오류

## 오류

- 포맷 오류 = 전용 오류 타입 하나 (`DpProtocolError`)
- 잘린 입력 · 타입 불일치 · 한계 초과 · 잘못된 utf-8 = 전부 이 타입
- 값 보정 · 폴백 없음
