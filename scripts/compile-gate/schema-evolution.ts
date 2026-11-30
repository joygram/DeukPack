// Schema evolution check: bytes one schema version packs, another version unpacks. Each case says what the reader
// must do: read it (new fields unset, unknown fields skipped) or fail on a changed type.
//
//   npx tsx scripts/compile-gate/schema-evolution.ts [--format dppack]
import * as fs from 'fs';
import * as path from 'path';
import { generate, loadSchemaFromSource } from '../../src/idl-codegen/Generator';

const ROOT = path.join(__dirname, '..', '..');
const STAGE = path.join(ROOT, 'test-output', 'schema-evolution');

const VERSIONS: Record<string, string> = {
  base: `namespace Evo
struct Hero {
  1> required int32 id
  2> optional string name
  3> optional float hp
  4> optional list<int32> tags
  5> optional Gear gear
}
struct Gear {
  1> required int32 power
}`,
  added: `namespace Evo
struct Hero {
  1> required int32 id
  2> optional string name
  3> optional float hp
  4> optional list<int32> tags
  5> optional Gear gear
  6> optional string title
  7> optional list<string> notes
}
struct Gear {
  1> required int32 power
  2> optional int64 weight
}`,
  removed: `namespace Evo
struct Hero {
  1> required int32 id
  3> optional float hp
  5> optional Gear gear
}
struct Gear {
  1> required int32 power
}`,
  hpDouble: `namespace Evo
struct Hero {
  1> required int32 id
  2> optional string name
  3> optional double hp
  4> optional list<int32> tags
  5> optional Gear gear
}
struct Gear {
  1> required int32 power
}`,
  hpString: `namespace Evo
struct Hero {
  1> required int32 id
  2> optional string name
  3> optional string hp
  4> optional list<int32> tags
  5> optional Gear gear
}
struct Gear {
  1> required int32 power
}`,
  tagsString: `namespace Evo
struct Hero {
  1> required int32 id
  2> optional string name
  3> optional float hp
  4> optional list<string> tags
  5> optional Gear gear
}
struct Gear {
  1> required int32 power
}`,
};

// writer version, reader version, expected outcome
const CASES: readonly [string, string, 'reads' | 'fails', string][] = [
  ['base', 'added', 'reads', 'new reader, old bytes: new fields unset'],
  ['added', 'base', 'reads', 'old reader, new bytes: unknown fields skipped'],
  ['base', 'removed', 'reads', 'reader without fields 2, 4: skipped'],
  ['removed', 'base', 'reads', 'reader with fields 2, 4: unset'],
  ['base', 'hpDouble', 'fails', 'same id 3, float to double'],
  ['base', 'hpString', 'fails', 'same id 3, float to string'],
  ['base', 'tagsString', 'fails', 'same id 4, list<int32> to list<string>'],
];

// what the format itself carries decides these, not the codec:
// - Thrift has no float type (a float travels as double) and JSON numbers have none: float → double reads the value
// - protobuf packs a list<int32> and a string in the same wire type (LEN): the list reads as one string, undetected
const FORMAT_EXPECTED: Record<string, Record<string, 'reads' | 'fails'>> = {
  xtbinary: { hpDouble: 'reads' },
  xtcompact: { hpDouble: 'reads' },
  dpjson: { hpDouble: 'reads' },
  xpb: { tagsString: 'reads' },
};

function arg(name: string, fallback: string): string {
  const index = process.argv.indexOf(name);
  return index >= 0 && process.argv[index + 1] ? process.argv[index + 1]! : fallback;
}

function build(version: string): string {
  const dir = path.join(STAGE, version);
  fs.mkdirSync(dir, { recursive: true });
  const schema = loadSchemaFromSource(VERSIONS[version]!, 'evo.deuk');
  for (const file of generate(schema, 'typescript', { templateRoot: path.join(ROOT, 'templates'), serializer: true, gateArtifacts: false })) {
    fs.writeFileSync(path.join(dir, file.path), file.content, 'utf8');
  }
  return dir;
}

function sample(module: any, version: string): unknown {
  const hero = new module.Hero();
  hero.id = 7;
  if ('name' in hero || version !== 'removed') hero.name = 'aria';
  hero.hp = version === 'hpString' ? 'full' : 12.5;
  if (version !== 'removed') hero.tags = version === 'tagsString' ? ['a', 'b'] : [1, 2, 3];
  const gear = new module.Gear();
  gear.power = 9;
  if (version === 'added') gear.weight = 40n;
  hero.gear = gear;
  if (version === 'added') {
    hero.title = 'captain';
    hero.notes = ['x', 'y'];
  }
  if (version === 'removed') delete hero.name;
  return hero;
}

function main(): void {
  const format = arg('--format', 'dppack');
  fs.rmSync(STAGE, { recursive: true, force: true });
  const modules = new Map<string, { objects: any; codec: any }>();
  for (const version of Object.keys(VERSIONS)) {
    const dir = build(version);
    modules.set(version, { objects: require(path.join(dir, 'evo.ts')), codec: require(path.join(dir, 'evo.codec.ts')) });
  }
  let failures = 0;
  for (const [writer, reader, declared, what] of CASES) {
    const expected = FORMAT_EXPECTED[format]?.[reader] ?? declared;
    const w = modules.get(writer)!;
    const r = modules.get(reader)!;
    const bytes = w.codec.HeroCodec.pack(sample(w.objects, writer), format);
    let outcome: string;
    let got: 'reads' | 'fails';
    try {
      const back = r.codec.HeroCodec.unpack(bytes, format);
      got = 'reads';
      outcome = JSON.stringify(back, (_k, v) => (typeof v === 'bigint' ? `${v}n` : v));
    } catch (error) {
      got = 'fails';
      outcome = String((error as Error).message);
    }
    const ok = got === expected;
    if (!ok) failures += 1;
    console.log(`[evolution] ${ok ? 'ok  ' : 'FAIL'} ${format} ${writer} -> ${reader}: ${what}\n             ${got}: ${outcome}`);
  }
  if (failures > 0) {
    console.log(`[evolution] ${failures} case(s) did not behave as expected`);
    process.exit(1);
  }
  console.log(`[evolution] ${format}: ${CASES.length} cases as expected`);
}

main();
