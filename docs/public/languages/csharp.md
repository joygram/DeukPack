# C#

```bash
npx deukpack gen hero.deuk --lang csharp --out generated
```

```csharp
using Dto;

var hero = new Hero { Id = 1, Name = "Deuki" };
byte[] bytes = HeroCodec.Pack(hero, "dppack");
Hero back = HeroCodec.Unpack(bytes, "dppack");
```

- Files are named by namespace (`namespace Dto` → `dto`)
- Output: `dto.cs` objects, `dto.codec.cs` codecs, `dp_*.cs` runtime. Add all to the project
- Namespace = IDL namespace in PascalCase (`namespace Dto` → `Dto`)
- Properties = PascalCase (`id` → `Id`)
- Builds for netstandard2.1 and the installed .NET runtime, C# 9 syntax
- Unity: copy the folder under `Assets/`
- Formats: `dppack` `xpb` `xtbinary` `xtcompact` `dpjson` `dpcsv`
