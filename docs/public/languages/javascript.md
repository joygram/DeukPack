# JavaScript

```bash
npx deukpack gen hero.deuk --lang javascript --out generated
```

```js
import { Hero } from './generated/dto.js';
import { HeroCodec } from './generated/dto.codec.js';

const hero = new Hero();
hero.id = 1;
hero.name = 'Deuki';
const bytes = HeroCodec.pack(hero, 'dppack');      // Uint8Array
const back = HeroCodec.unpack(bytes, 'dppack');    // Hero
```

- Files are named by namespace (`namespace Dto` → `dto`)
- Output: ES modules. `dto.js` objects, `dto.codec.js` codecs, `dp_*.js` runtime
- Same calls as TypeScript, without types
- Formats: `dppack` `xpb` `xtbinary` `xtcompact` `dpjson` `dpcsv`
