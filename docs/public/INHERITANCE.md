**English** | [한국어](INHERITANCE.ko.md)

# Save inventory items with definition inheritance

**Pack the child as it is and unpack with the parent codec you need.** No shared fields need manual assignment. For mail, go through the common parent and set only the new mail ID.

A bag needs six fields. Storage needs five. A mail attachment shares only the item ID and quantity. Define each shared field once, then **choose the codec that writes the saved bytes** to control which fields persist.

This example simplifies the RPG2D inventory model. Start in an empty directory. Tested with DeukPack 3.5.2, Node.js 22.17 and .NET SDK 11. The C# step is optional.

## 1. Choose the shared fields and branches

Save this as `items.deuk`.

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

| Use | Parent | New fields |
|---|---|---|
| Upgrades and lock state | ItemStack | enchant, locked |
| Stored ownership | ItemData | owner |
| Bag display | StoreItem | label |
| Mail attachment | ItemStack | mailId |

`extends` includes the parent's field numbers and types in the child definition. No generated class casts are needed. Mail branches directly from `ItemStack` because it needs neither upgrades nor locks.

## 2. Generate JavaScript models and codecs

Create this `package.json` in the empty directory so Node loads the generated files as ES modules.

```json
{"type":"module"}
```

```sh
npx deukpack gen items.deuk --lang javascript --out generated
```

## 3. Save a bag item and load it again

Save this as `demo.mjs`. The first unpack reads the storage fields. Repacking with the storage codec writes just those fields to `item.bin`. The assertions check that the large ID and lock survive and the display label needs rebuilding.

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

Expected output

```text
9007199254740993 3 Sword +7
```

## 4. Read the same file in C#

Stay in the same working directory. Generate C# from the same `items.deuk`.

```sh
dotnet new console -o Reader --no-restore
npx deukpack gen items.deuk --lang csharp --out Reader/Generated
```

Replace `Reader/Program.cs` with this code.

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

Expect the same output as JavaScript. JS `bigint` and C# `long` preserve every digit of the 64-bit ID.

## 5. Where should a new field go?

- All items → choose an unused number in `ItemStack` and regenerate both languages.
- Persistent data → declare it in `StoreItem` or an ancestor. Check how older files load without the new value.
- Computed display values → add them to `BagItem` and rebuild after loading.
- Separate branches → read the common parent and supply destination-specific values explicitly.

## 6. Check for collisions and lost data

- Change `BagItem.label` from 40 to 2 and rerun generation. It fails because the parent already uses 2 for `count`. Restore 40 and regenerate.
- Separate branches use 20 for both `owner` and `mailId`. Reading a stored item directly with the mail codec could interpret an owner ID as a mail ID.
- Reading a parent leaves the original child bytes intact. Before sharing data, repack a model containing only the allowed fields and verify the outgoing bytes.

[IDL](IDL.md) · [JavaScript](languages/javascript.md) · [C#](languages/csharp.md)
