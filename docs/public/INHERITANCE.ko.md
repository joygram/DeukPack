[English](INHERITANCE.md) | **한국어**

# 정의 상속으로 가방 아이템 저장하기

**상속한 객체 그대로 팩 → 필요한 부모 코덱으로 언팩.** 저장 행을 만들 때 공통 필드를 하나도 직접 대입하지 않는다. 우편으로 보낼 때도 공통 부모를 거치면 새로 지정할 값은 우편 ID 하나뿐이다.

가방에는 여섯 필드가 필요하지만 저장할 값은 다섯 개다. 우편에 첨부할 때는 그중 아이템 ID와 수량만 필요하다. 이 예제에서는 공통 필드를 한 번 선언하고, **어떤 코덱으로 다시 팩하느냐**에 따라 보관할 필드를 결정한다.

RPG2D의 아이템 구조를 단순화한 예제다. 빈 디렉터리에서 시작한다. 검증 환경은 DeukPack 3.5.2, Node.js 22.17, .NET SDK 11이다. C# 단계는 선택 사항이다.

## 1. 공통 필드와 분기점을 정한다

아래 내용을 `items.deuk`로 저장한다.

```deuk
namespace Inventory

record ItemStack {
  1> int64 cid
  2> int32 count
}

record ItemData extends ItemStack {
  10> int32 enchant
  11> bool locked
}

record StoreItem extends ItemData {
  20> int64 owner
}

record BagItem extends StoreItem {
  40> optional string label
}

record MailItem extends ItemStack {
  20> int64 mailId
}
```

| 필요한 값 | 선택한 부모 | 새로 선언할 값 |
|---|---|---|
| 강화·잠금이 있는 아이템 | ItemStack | enchant, locked |
| 소유자가 있는 저장 행 | ItemData | owner |
| 가방에서 보여 줄 이름 | StoreItem | label |
| 우편 첨부 | ItemStack | mailId |

`extends`는 부모의 필드 번호와 타입을 자식 정의에 포함한다. 생성된 클래스 사이의 형 변환은 필요 없다. 우편은 강화와 잠금을 쓰지 않으므로 `ItemStack`에서 바로 분기한다.

## 2. JavaScript 모델과 코덱을 생성한다

새 디렉터리에서 `package.json`을 아래처럼 만들어 생성 파일을 ES 모듈로 읽는다.

```json
{"type":"module"}
```

```sh
npx deukpack gen items.deuk --lang javascript --out generated
```

## 3. 가방에서 저장 행을 만들고 다시 읽는다

`demo.mjs`로 저장한다. 첫 번째 언팩은 저장할 필드를 읽는다. 두 번째 팩은 그 필드만 `item.bin`에 남긴다. 예제의 검증문을 통해 큰 ID와 잠금 상태가 유지되고 표시명은 복원할 때 다시 만들어야 함을 확인할 수 있다.

```js
import { writeFileSync } from 'node:fs';
import assert from 'node:assert/strict';
import { BagItem } from './generated/inventory.js';
import { BagItemCodec, StoreItemCodec, ItemStackCodec, MailItemCodec } from './generated/inventory.codec.js';

const bag = Object.assign(new BagItem(), {
  cid: 9007199254740993n, count: 3, enchant: 7,
  locked: true, owner: 42n, label: 'Sword +7'
});
const bytes = BagItemCodec.pack(bag, 'dppack');
const row = StoreItemCodec.unpack(bytes, 'dppack');
assert.equal(row.cid, bag.cid);
assert.equal(row.owner, 42n);
assert.equal(row.locked, true);
assert.equal('label' in row, false);

const saved = StoreItemCodec.pack(row, 'dppack');
const restored = BagItemCodec.unpack(saved, 'dppack');
assert.equal(restored.enchant, 7);
assert.equal(restored.label == null, true);
restored.label = 'Sword +' + restored.enchant;

const stack = ItemStackCodec.unpack(saved, 'dppack');
assert.equal(stack.count, 3);
assert.equal('owner' in stack, false);
const attachment = MailItemCodec.unpack(ItemStackCodec.pack(stack, 'dppack'), 'dppack');
attachment.mailId = 501n;
const mail = MailItemCodec.unpack(MailItemCodec.pack(attachment, 'dppack'), 'dppack');
assert.equal(mail.mailId, 501n);
assert.equal(mail.cid, bag.cid);
assert.equal('locked' in mail, false);

console.log(String(stack.cid), stack.count, restored.label);
writeFileSync('item.bin', saved);
```

```sh
node demo.mjs
```

예상 출력

```text
9007199254740993 3 Sword +7
```

## 4. 같은 파일을 C#에서 복원한다

앞 단계의 디렉터리에서 실행한다. C#도 같은 `items.deuk`로 생성한다.

```sh
dotnet new console -o Reader --no-restore
npx deukpack gen items.deuk --lang csharp --out Reader/Generated
```

`Reader/Program.cs`를 아래 코드로 교체한다.

```csharp
using Inventory;

var bytes = File.ReadAllBytes("item.bin");
var bag = BagItemCodec.Unpack(bytes, "dppack");
if (bag.Cid != 9007199254740993L || bag.Count != 3 ||
    bag.Owner != 42 || !bag.Locked || bag.Enchant != 7 || bag.Label != null)
    throw new InvalidDataException("Unexpected inventory data");
bag.Label = $"Sword +{bag.Enchant}";
Console.WriteLine($"{bag.Cid} {bag.Count} {bag.Label}");
```

```sh
dotnet run --project Reader
```

JS와 같은 값이 출력된다. JS의 `bigint`와 C#의 `long`으로 64비트 ID를 끝자리까지 유지한다.

## 5. 어디에 필드를 추가할까?

- 모든 아이템에 필요한 값 → `ItemStack`에 빈 번호로 한 번 추가하고 양쪽 언어 재생성
- 저장해야 하는 값 → `StoreItem` 또는 그 부모에 선언. 기존 파일에 값이 없을 때의 복원 규칙도 확인
- 화면에서 계산할 값 → `BagItem`에만 추가하고 복원 후 계산
- 창고와 우편처럼 서로 다른 분기 → 공통 부모로 읽은 뒤 대상의 고유 값은 따로 지정

## 6. 번호 충돌과 데이터 손실을 확인한다

- `BagItem.label` 번호를 40에서 2로 바꾸고 생성 명령 재실행 → 부모의 `count`와 충돌해 생성 실패. 40으로 복구 후 재생성
- `owner`와 `mailId`는 다른 분기에서 같은 20번을 사용한다. 저장 행을 우편 코덱으로 직접 읽으면 소유자 ID가 우편 ID로 해석될 수 있다.
- 부모로 읽어도 원래 바이트에는 자식 필드가 남는다. 외부에 보낼 때는 허용한 필드만 있는 모델로 다시 팩하고 전송할 바이트를 검증한다.

[IDL 문법](IDL.md) · [JavaScript](languages/javascript.md) · [C#](languages/csharp.md)
