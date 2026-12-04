// Cross-language data integrity. Every language packs every record in every format; every other language
// unpacks those bytes; what it read must equal the values the schema-driven sampler started from.
//
//   npx tsx scripts/compile-gate/serializer-cross.ts [language ...]      (default: all five)
import { Reader, Writer } from 'protobufjs';
import { goCross } from './go-cross';
import * as fs from 'fs';
import * as path from 'path';
import { generate, type GeneratorLanguage } from '../../src/idl-codegen/Generator';
import { formatsFor, SERIALIZER_FORMATS, type SerRecord } from '../../src/idl-codegen/serializer/SerializerPlan';
import { hostPlatform, loadLanguageSpec, SERIALIZER_LANGUAGES, type GeneratedSource, type LanguageSpec, type Platform } from './serializer-languages';
import {
  bindSchema,
  carries,
  CATALOG,
  cppAllocatorFromEnv,
  convertedInput,
  errors,
  fileInput,
  fuzzInput,
  oracleEncode,
  oracleDecodeAll,
  compare,
  sampleRecord,
  stageNameOf,
  type RecordValue,
  type SchemaInput,
} from './serializer-gate';

const ROOT = path.join(__dirname, '..', '..');
const TEMPLATE_ROOT = path.join(ROOT, 'templates');
const CASES = ['filled', 'sparse'] as const;

const INPUTS: readonly SchemaInput[] = [
  fileInput(path.join(ROOT, 'test', 'fixtures', 'idl', 'serializer.deuk')),
  fileInput(path.join(ROOT, 'test', 'fixtures', 'idl', 'net.deuk')),
  fileInput(path.join(ROOT, 'test', 'fixtures', 'idl', 'numeric-lists.deuk')),
  fileInput(path.join(ROOT, 'test', 'fixtures', 'idl', 'protobuf-merge.deuk')),
  convertedInput(CATALOG, 'proto'),
  fuzzInput(7),
  fuzzInput(3, true),
];

// Split the singular Child into one message per field occurrence, then an empty message.
function splitChild(bytes: Buffer): Buffer {
  const parent = Reader.create(bytes);
  if (parent.uint32() !== 10) throw new Error('expected Parent.child');
  const child = Reader.create(parent.bytes());
  const out = Writer.create();
  while (child.pos < child.len) {
    const start = child.pos;
    child.skipType(child.uint32() & 7);
    out.uint32(10).bytes(child.buf.subarray(start, child.pos));
  }
  out.uint32(10).bytes(new Uint8Array(0));
  // Unknown to Parent but identical to Child.y's tag: an empty child must leave it for Parent.
  out.uint32(16).int32(42);
  return Buffer.from(out.finish());
}

interface Side {
  readonly language: GeneratorLanguage;
  readonly spec: LanguageSpec;
  readonly platform: Platform;
  readonly stage: string;
  readonly sources: GeneratedSource[];
}

function clearDir(dir: string): void {
  // a file a just-ended host or an indexer still holds is released within moments (Windows: EBUSY)
  fs.rmSync(dir, { recursive: true, force: true, maxRetries: 20, retryDelay: 250 });
  fs.mkdirSync(dir, { recursive: true });
}

function runHost(side: Side, what: string): Map<string, string> {
  fs.rmSync(path.join(side.stage, 'out'), { recursive: true, force: true, maxRetries: 20, retryDelay: 250 });
  const run = side.spec.buildAndRun(side.stage, side.sources, ROOT, side.platform);
  if (run.status !== 0 || !/^done\t/m.test(run.stdout)) {
    throw new Error(`${side.language} host failed while ${what} (exit ${run.status}):\n${run.stdout}\n${run.stderr}`);
  }
  // read\t<stem>\t<ok | path of the first differing field>: the host's in-memory comparison
  const reads = new Map<string, string>();
  for (const line of run.stdout.split('\n')) {
    const [channel, stem, verdict] = line.trimEnd().split('\t');
    if (channel === 'read') reads.set(stem!, verdict ?? 'missing');
  }
  return reads;
}

function writeSeeds(side: Side, plans: readonly SerRecord[], expected: Map<string, RecordValue>): void {
  for (const plan of plans) {
    for (const caseName of CASES) {
      fs.writeFileSync(
        path.join(side.stage, 'oracle', `${plan.name}.${caseName}.seed`),
        oracleEncode('dppack', plan, expected.get(`${plan.name}.${caseName}`)!),
      );
    }
  }
}

function main(): void {
  // [language ...] [--idl <file>]...: --idl replaces the schema list
  const argv = process.argv.slice(2);
  const idls: SchemaInput[] = [];
  const chosen: string[] = [];
  for (let i = 0; i < argv.length; i += 1) {
    if (argv[i] === '--idl') idls.push(fileInput(path.resolve(argv[++i]!)));
    else chosen.push(argv[i]!);
  }
  const inputs = idls.length > 0 ? idls : INPUTS;
  const languages = (chosen.length > 0 ? chosen : [...SERIALIZER_LANGUAGES, 'go']) as GeneratorLanguage[];
  if (languages.length < 2) throw new Error('cross check needs at least two languages');

  // pair -> format -> ok
  const verdict = new Map<string, Map<string, boolean>>();
  let files = 0;
  let fields = 0;

  for (const input of inputs) {
    const schema = input.load();
    const plans: readonly SerRecord[] = bindSchema(schema);
    const expected = new Map<string, RecordValue>();
    for (const plan of plans) {
      for (const caseName of CASES) expected.set(`${plan.name}.${caseName}`, sampleRecord(plan, plan.name.length, caseName === 'sparse', 0));
    }

    const sides: Side[] = languages.map((language) => {
      const spec = language === 'go' ? goCross(schema) : loadLanguageSpec(language);
      const platform = (spec.platforms ? spec.platforms(ROOT) : [hostPlatform()])[0]!;
      const stage = path.join(ROOT, 'test-output', 'generated', 'serializer-cross', input.label, stageNameOf(language));
      // A fresh stage: sources left by an earlier run (an output path that has since changed) would compile too.
      clearDir(stage);
      const sources = generate(schema, language, {
        templateRoot: TEMPLATE_ROOT,
        serializer: true,
        gateArtifacts: true,
        cppAllocator: cppAllocatorFromEnv(),
      });
      return { language, spec, platform, stage, sources };
    });

    // 1. every language packs from the same seed values
    const packed = new Map<string, string>();
    for (const side of sides) {
      clearDir(path.join(side.stage, 'oracle'));
      fs.mkdirSync(path.join(side.stage, 'oracle', 'malformed'), { recursive: true });
      writeSeeds(side, plans, expected);
      for (const plan of plans) {
        for (const caseName of CASES) {
          for (const format of formatsFor(side.language)) {
            if (!carries(plan, format)) continue;
            const bytes = oracleEncode(format, plan, expected.get(`${plan.name}.${caseName}`)!);
            fs.writeFileSync(
              path.join(side.stage, 'oracle', `${plan.name}.${caseName}.${format}`),
              format === 'xpb' && plan.name === 'pbmerge.Parent' ? splitChild(bytes) : bytes,
            );
          }
        }
      }
      const reads = runHost(side, 'packing');
      for (const [key, result] of reads) {
        if (result !== 'ok') errors.push(`${side.language}/oracle/${key}: ${result}`);
      }
      if (side.language === 'go') {
        for (const plan of plans) for (const caseName of CASES) {
          const stem = plan.name + '.' + caseName;
          for (const format of formatsFor('go')) {
            if (!carries(plan,format)) continue;
            const key = stem + '.' + format;
            if (reads.get(key) !== 'ok') errors.push(key + '/oracle->go: ' + reads.get(key));
            const data = fs.readFileSync(path.join(side.stage,'out',key));
            const values = oracleDecodeAll(format,plan,data,key);
            if (values.length === 1) compare(plan,expected.get(stem)!,values[0]!,key+'/go->oracle');
            else errors.push(key+'/go->oracle: expected one record');
          }
        }
      }
      const keep = path.join(side.stage, 'packed');
      clearDir(keep);
      for (const name of fs.readdirSync(path.join(side.stage, 'out'))) {
        // the packed file itself: <Record>.<case>.<format>, no .back / .stream suffix (the record name may hold dots: ns.Record)
        const format = name.slice(name.lastIndexOf('.') + 1);
        if ((formatsFor(side.language) as readonly string[]).includes(format)) fs.copyFileSync(path.join(side.stage, 'out', name), path.join(keep, name));
      }
      packed.set(side.language, keep);
    }

    // 2. every other language unpacks those bytes
    for (const producer of sides) {
      for (const consumer of sides) {
        if (producer === consumer) continue;
        const pair = `${producer.language} -> ${consumer.language}`;
        const byFormat = verdict.get(pair) ?? new Map<string, boolean>();
        verdict.set(pair, byFormat);

        clearDir(path.join(consumer.stage, 'oracle'));
        fs.mkdirSync(path.join(consumer.stage, 'oracle', 'malformed'), { recursive: true });
        for (const name of fs.readdirSync(packed.get(producer.language)!)) {
          fs.copyFileSync(path.join(packed.get(producer.language)!, name), path.join(consumer.stage, 'oracle', name));
        }
        writeSeeds(consumer, plans, expected);
        const reads = runHost(consumer, `unpacking what ${producer.language} packed`);

        for (const plan of plans) {
          for (const caseName of CASES) {
            for (const format of formatsFor(consumer.language)) {
              // a format only one of the two languages has (json, json-sparse) is not crossed
              if (!formatsFor(producer.language).includes(format)) continue;
              if (!carries(plan, format)) continue;
              const stem = `${plan.name}.${caseName}.${format}`;
              const where = `${input.label}/${pair}/${stem}`;
              const before = errors.length;
              // The consumer compared, in memory and field by field, what it unpacked against its own record.
              const found = reads.get(stem) ?? 'missing';
              if (found !== 'ok') errors.push(`${where}: unpacked record differs at ${found}`);
              fields += plan.fields.length;
              files += 1;
              byFormat.set(format, (byFormat.get(format) ?? true) && errors.length === before);
            }
          }
        }
      }
    }
    console.log(`[cross] ${input.label}: ${plans.length} records, ${languages.length} languages packed and cross-unpacked`);
  }

  // every format any of the languages has; `-` where the pair does not share it
  const formats = [...new Set(languages.flatMap((language) => formatsFor(language)))];
  const mark = (held: boolean | undefined): string => (held === undefined ? '-' : held ? 'O' : 'X');
  console.log(`[cross] ${'packed by -> unpacked by'.padEnd(26)} | ${formats.map((f) => f.padEnd(11)).join(' | ')}`);
  for (const [pair, byFormat] of verdict) {
    console.log(`[cross] ${pair.padEnd(26)} | ${formats.map((f) => mark(byFormat.get(f)).padEnd(11)).join(' | ')}`);
  }
  if (errors.length > 0) {
    for (const line of errors.slice(0, 60)) console.error(`[cross] FAIL ${line}`);
    console.error(`[cross] ${errors.length} mismatch(es) across ${fields} field comparisons`);
    process.exit(1);
  }
  console.log(
    `[cross] ok — ${languages.length} languages, ${verdict.size} directed pairs, ${inputs.length} schemas, ${files} packed files unpacked and compared in memory (${fields} field comparisons)`,
  );
}

try {
  main();
} catch (error) {
  console.error(`[cross] FAIL ${String((error as Error)?.stack ?? error)}`);
  process.exit(1);
}
