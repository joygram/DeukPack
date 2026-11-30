# C++

```bash
npx deukpack gen hero.deuk --lang cpp --out generated
```

```cpp
#include "dto.codec.hpp"

dto::Hero hero;
hero.id = 1;
hero.name = "Deuki";
std::vector<std::uint8_t> bytes = dto::DpPack(hero, "dppack");

dto::Hero back;
dto::DpUnpack(back, bytes, "dppack");
```

- Files are named by namespace (`namespace Dto` → `dto`)
- Output: `dto.hpp` objects, `dto.codec.hpp/.cpp` codecs, `dp_serializer.hpp/.cpp` `dp_shared.hpp` `dp_codec.hpp` runtime
- Build `dp_serializer.cpp` and `dto.codec.cpp` with your sources
- Namespace = IDL namespace in lower case (`namespace Dto` → `dto`)
- `optional` fields = `std::optional`
- Arena: `--cpp-allocator pmr` → `std::pmr` containers, memory resource passed down every nested level. One arena per thread or per message
- MSVC: `/utf-8` (runtime source is UTF-8)
- Observed: MSVC (Windows x64), GCC (Linux x64)
- Formats: `dppack` `xpb` `xtbinary` `xtcompact` `dpjson` `dpcsv`
