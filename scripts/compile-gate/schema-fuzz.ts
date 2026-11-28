// Seeded schema generator. A gate that only ever reads one hand-written fixture proves that fixture; this
// produces a different .deuk schema per seed so the generator and every format are exercised on shapes
// nobody tuned them for.

function rng(seed: number): () => number {
  let state = (seed * 2654435761) >>> 0 || 1;
  return () => {
    state ^= state << 13;
    state >>>= 0;
    state ^= state >>> 17;
    state ^= state << 5;
    state >>>= 0;
    return state / 0x100000000;
  };
}

const SCALARS = [
  'bool', 'sbyte', 'byte', 'int16', 'uint16', 'int32', 'uint32', 'int64', 'uint64', 'float', 'double', 'string', 'binary',
];
const KEYS = ['string', 'int32', 'int64', 'uint32', 'int16'];
const SET_ELEMENTS = ['string', 'int32', 'int64', 'uint16'];

// `protoExpressible` keeps to shapes proto3 can declare: no collection directly inside a collection.
export function fuzzSchema(seed: number, protoExpressible = false): string {
  const next = rng(seed);
  const pick = <T>(items: readonly T[]): T => items[Math.floor(next() * items.length)]!;
  const lines: string[] = [`namespace fuzz${seed}`, ''];

  const enums: string[] = [];
  const enumCount = 1 + Math.floor(next() * 2);
  for (let e = 0; e < enumCount; e += 1) {
    const name = `Kind${seed}x${e}`;
    enums.push(name);
    // proto3 requires the first enum value to be zero.
    let value = e === 0 || protoExpressible ? 0 : 2;
    lines.push(`enum ${name} {`);
    const members = 2 + Math.floor(next() * 4);
    for (let m = 0; m < members; m += 1) {
      lines.push(`  Member${m} = ${value}`);
      value += 1 + Math.floor(next() * 7);
    }
    lines.push('}', '');
  }

  const records: string[] = [];
  const recordCount = 3 + Math.floor(next() * 3);
  for (let r = 0; r < recordCount; r += 1) {
    const name = `Rec${seed}x${r}`;
    // The first record stays flat so every seed reaches dpcsv.
    const flat = r === 0;
    const leaf = (): string => {
      const roll = next();
      if (roll < 0.15) return pick(enums);
      if (!flat && roll < 0.3 && records.length > 0) return pick(records);
      return pick(SCALARS);
    };
    const fieldType = (): string => {
      if (flat) return leaf();
      const roll = next();
      if (roll < 0.45) return leaf();
      if (roll < 0.6) return `list<${leaf()}>`;
      if (roll < 0.68) return `set<${pick(SET_ELEMENTS)}>`;
      if (roll < 0.8) return `map<${pick(KEYS)}, ${leaf()}>`;
      if (protoExpressible) return leaf();
      if (roll < 0.88) return `list<list<${pick(SCALARS)}>>`;
      if (roll < 0.94) return `map<${pick(KEYS)}, list<${pick(SCALARS)}>>`;
      return `list<${name}>`;
    };

    lines.push(`struct ${name} {`);
    const fieldCount = 3 + Math.floor(next() * 10);
    let id = 0;
    for (let f = 0; f < fieldCount; f += 1) {
      const gap = next();
      id += gap < 0.7 ? 1 : gap < 0.9 ? 2 + Math.floor(next() * 5) : 17 + Math.floor(next() * 200);
      const type = fieldType();
      // A record must stay constructible: self-reference only through a collection, never required directly.
      const cardinality = next() < 0.7 ? 'required' : 'optional';
      lines.push(`  ${id}> ${cardinality} ${type} f${f}${next() < 0.5 ? 'Value' : '_item'}`);
    }
    lines.push('}', '');
    records.push(name);
  }
  return lines.join('\n');
}
