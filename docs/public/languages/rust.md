# Rust

```bash
npx deukpack gen hero.deuk --lang rust --out src/generated
```

Crate root (`main.rs` or `lib.rs`), with the generated files in `src/`:

```rust
mod dp_serializer;
mod dp_model;
mod dp_codec;

use dp_model::dto::Hero;

fn main() -> Result<(), Box<dyn std::error::Error>> {
    let hero = Hero { id: 1, name: "Deuki".into(), ..Default::default() };
    let bytes = hero.dp_pack("dppack")?;
    let back = Hero::dp_unpack(bytes, "dppack")?;
    assert_eq!(hero, back);
    Ok(())
}
```

- Files are named by namespace (`namespace Dto` → `dto`)
- Output: `dp_model.rs` + `dto.model.rs` objects, `dp_codec.rs` + `dto.codec.rs` codecs, `dp_serializer.rs` runtime
- Module = IDL namespace in snake_case (`namespace MyGame.Dto` → `dp_model::my_game::dto`)
- Compiles with no warnings
- `optional` fields = `Option<T>`
- No crate dependencies
- Formats: `dppack` `xpb` `xtbinary` `xtcompact` `dpjson` `dpcsv`
