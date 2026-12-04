// Serializer benchmark across every language. Schema-driven: it generates each language's objects, codec
// and runtime for the given IDL, fills every record from the schema, and has each language time its own
// pack and unpack per format on this machine.
//
//   npm run bench -- [--idl <file>] [--ms <per-measurement milliseconds>] [--lang a,b] [--write-doc]
//
// --write-doc rewrites docs/public/BENCHMARK.md from the numbers just measured.
import { goCross } from '../compile-gate/go-cross';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { generate, loadSchema, type GeneratorLanguage } from '../../src/idl-codegen/Generator';
import { formatsFor } from '../../src/idl-codegen/serializer/SerializerPlan';
import { hostPlatform, loadLanguageSpec, SERIALIZER_LANGUAGES } from '../compile-gate/serializer-languages';
import { bindSchema, cppAllocatorFromEnv, dataCases, oracleEncode, sampleRecord, stageNameOf, useDataFiles } from '../compile-gate/serializer-gate';

const ROOT = path.join(__dirname, '..', '..');
const DOC = path.join(ROOT, 'docs', 'public', 'BENCHMARK.md');

interface Row {
  language: string;
  record: string;
  format: string;
  bytes: number;
  packPerSec: number;
  unpackPerSec: number;
  // heap bytes allocated per pack / unpack, when the language's host measures it
  packAlloc?: number;
  unpackAlloc?: number;
}

function arg(name: string, fallback: string): string {
  const index = process.argv.indexOf(name);
  return index >= 0 && process.argv[index + 1] ? process.argv[index + 1]! : fallback;
}

// each language's host times with its ecosystem's benchmark harness (templates/*/ser_bench_host.*) and reports
// the harness and runtime it ran on: `tool\t<harness version>\t<runtime>`
const TOOL_LINKS: Record<string, string> = {
  'Go testing.Benchmark': 'https://pkg.go.dev/testing#Benchmark',
  tinybench: 'https://github.com/tinylibs/tinybench',
  pyperf: 'https://github.com/psf/pyperf',
  'Google Benchmark': 'https://github.com/google/benchmark',
  BenchmarkDotNet: 'https://github.com/dotnet/BenchmarkDotNet',
  criterion: 'https://github.com/bheisler/criterion.rs',
};
const MEMORY_METHOD: Record<string, string> = {
  typescript: 'V8 sampling heap profiler',
  javascript: 'V8 sampling heap profiler',
  python: 'tracemalloc peak',
  cpp: 'operator new counter',
  csharp: 'MemoryDiagnoser',
  rust: 'GlobalAlloc counter',
  go: 'testing.BenchmarkResult.AllocedBytesPerOp',
};
interface Tool {
  language: string;
  harness: string;
  runtime: string;
}

function toolTable(tools: readonly Tool[]): string[] {
  return [
    '| language | harness | runtime | memory |',
    '|---|---|---|---|',
    ...tools.map((tool) => {
      const name = Object.keys(TOOL_LINKS).find((key) => tool.harness.startsWith(key));
      const harness = name ? `[${tool.harness}](${TOOL_LINKS[name]})` : tool.harness;
      return `| ${tool.language} | ${harness} | ${tool.runtime} | ${MEMORY_METHOD[tool.language] ?? ''} |`;
    }),
  ];
}

const fmt = (n: number): string => Math.round(n).toLocaleString('en-US');
// README 표 = 줄임 표기 (12.1M, 358K)
const short = (n: number): string =>
  n >= 1e6 ? `${(n / 1e6).toFixed(n >= 1e7 ? 1 : 2)}M` : n >= 1e3 ? `${Math.round(n / 1e3)}K` : String(Math.round(n));

const OTHERS = ['xpb', 'xtbinary', 'xtcompact', 'dpjson'] as const;
const times = (n: number): string => (n >= 10 ? `×${Math.round(n)}` : `×${n.toFixed(1)}`);
const geomean = (values: readonly number[]): number => Math.exp(values.reduce((sum, v) => sum + Math.log(v), 0) / values.length);
const find = (rows: readonly Row[], language: string, record: string, format: string): Row | undefined =>
  rows.find((one) => one.language === language && one.record === record && one.format === format);

function ratioTable(rows: readonly Row[], languages: readonly string[], records: readonly string[]): string[] {
  const cell = (language: string, format: string): string => {
    const pairs = records
      .map((record) => [find(rows, language, record, 'dppack'), find(rows, language, record, format)] as const)
      .filter((pair): pair is readonly [Row, Row] => pair[0] !== undefined && pair[1] !== undefined);
    if (pairs.length === 0) return '';
    const pack = geomean(pairs.map(([dp, other]) => dp.packPerSec / other.packPerSec));
    const unpack = geomean(pairs.map(([dp, other]) => dp.unpackPerSec / other.unpackPerSec));
    return `${times(pack)} / ${times(unpack)}`;
  };
  return [
    `| dppack speed vs (pack / unpack) | ${OTHERS.join(' | ')} |`,
    `|---|${OTHERS.map(() => '---:|').join('')}`,
    ...languages.map((language) => `| ${language} | ${OTHERS.map((format) => cell(language, format)).join(' | ')} |`),
  ];
}

function sizeTable(rows: readonly Row[], records: readonly string[], names: readonly string[]): string[] {
  const formats = ['dppack', ...OTHERS];
  return [
    `| bytes | ${formats.join(' | ')} |`,
    `|---|${formats.map(() => '---:|').join('')}`,
    ...records.map((record, i) => {
      const cells = formats.map((format) => rows.find((one) => one.record === record && one.format === format)?.bytes ?? '');
      return `| ${names[i]} | ${cells.join(' | ')} |`;
    }),
  ];
}

// 할당 바이트 = 그 언어 호스트가 재는 경우만
function allocTable(rows: readonly Row[], records: readonly string[], names: readonly string[]): string[] {
  const measured = [...new Set(rows.filter((one) => one.packAlloc !== undefined).map((one) => one.language))];
  if (measured.length === 0) return [];
  const bytes = (language: string, record: string): string => {
    const row = find(rows, language, record, 'dppack');
    return row?.packAlloc !== undefined ? `${short(row.packAlloc)} / ${short(row.unpackAlloc!)}` : '';
  };
  // 배수 = 그 포맷 할당 ÷ dppack 할당 (기하평균). 1 초과 = dppack 이 덜 씀
  const less = (language: string, format: string): string => {
    const pairs = records
      .map((record) => [find(rows, language, record, 'dppack'), find(rows, language, record, format)] as const)
      .filter((pair): pair is readonly [Row, Row] => pair[0]?.packAlloc !== undefined && pair[1]?.packAlloc !== undefined);
    const ratio = (key: 'packAlloc' | 'unpackAlloc'): string => {
      const usable = pairs.filter(([dp, other]) => dp[key]! > 0 && other[key]! > 0);
      return usable.length === 0 ? '-' : times(geomean(usable.map(([dp, other]) => other[key]! / dp[key]!)));
    };
    return pairs.length === 0 ? '' : `${ratio('packAlloc')} / ${ratio('unpackAlloc')}`;
  };
  return [
    `| dppack heap bytes per call (pack / unpack) | ${names.join(' | ')} |`,
    `|---|${names.map(() => '---:|').join('')}`,
    ...measured.map((language) => `| ${language} | ${records.map((record) => bytes(language, record)).join(' | ')} |`),
    '',
    `| dppack uses N× less memory than (pack / unpack) | ${OTHERS.join(' | ')} |`,
    `|---|${OTHERS.map(() => '---:|').join('')}`,
    ...measured.map((language) => `| ${language} | ${OTHERS.map((format) => less(language, format)).join(' | ')} |`),
  ];
}

// README 성능 표: 줄 = 언어, 칸 = record, 값 = dppack pack / unpack 초당 횟수 (그 실행 값 그대로)
function writeReadmeSummary(rows: readonly Row[], languages: readonly string[], records: readonly string[], tools: readonly Tool[]): void {
  const names = records.map((record) => record.split('.').pop()!);
  const tooling = toolTable(tools).join('\n');
  const caption = {
    'README.md': [
      `**Tools**: each language's standard benchmark harness, the version this run used\n\n${tooling}\n\n**1. Speed**: dppack operations per second, pack / unpack. Higher = faster`,
      '**2. dppack vs other formats**: ×N = dppack is N times as fast (geometric mean over records). Below ×1 = slower',
      '**3. Encoded size**: bytes per record. Smaller = less network and disk',
      '**4. Memory**: heap bytes per call, pack / unpack, and how many times less than other formats. Smaller = less GC. Python = peak held during the call, others = total allocated',
    ],
    'README.ko.md': [
      `**측정 도구**: 언어별 표준 벤치마크 도구, 이 실행이 쓴 버전\n\n${tooling}\n\n**1. 속도**: dppack 초당 횟수, pack / unpack. 클수록 빠름`,
      '**2. 다른 포맷 대비 배수**: ×N = dppack 이 N배 빠름 (record 기하평균). ×1 미만 = 느림',
      '**3. 인코딩 크기**: record 하나의 바이트. 작을수록 네트워크, 디스크 절약',
      '**4. 메모리**: 호출당 힙 바이트 pack / unpack, 다른 포맷보다 몇 배 덜 쓰는지. 작을수록 GC 부담 적음. Python = 호출 중 최대 점유, 나머지 = 총 할당',
    ],
  } as const;
  const alloc = allocTable(rows, records, names);
  const build = (c: readonly string[]): string => [
    c[0], '',
    `| dppack, ops/s (pack / unpack) | ${names.join(' | ')} |`,
    `|---|${names.map(() => '---:|').join('')}`,
    ...languages.map((language) => {
      const cells = records.map((record) => {
        const row = rows.find((one) => one.language === language && one.record === record && one.format === 'dppack');
        return row ? `${short(row.packPerSec)} / ${short(row.unpackPerSec)}` : '';
      });
      return `| ${language} | ${cells.join(' | ')} |`;
    }),
    '', c[1], '',
    ...ratioTable(rows, languages, records),
    '', c[2], '',
    ...sizeTable(rows, records, names),
    ...(alloc.length > 0 ? ['', c[3], '', ...alloc] : []),
  ].join('\n');
  for (const readme of ['README.md', 'README.ko.md'] as const) {
    const summary = build(caption[readme]);
    const file = path.join(ROOT, readme);
    const text = fs.readFileSync(file, 'utf8');
    const marked = /<!-- bench:begin -->[\s\S]*?<!-- bench:end -->/;
    if (!marked.test(text)) throw new Error(`${readme} has no <!-- bench:begin --> / <!-- bench:end --> markers`);
    fs.writeFileSync(file, text.replace(marked, `<!-- bench:begin -->\n${summary}\n<!-- bench:end -->`), 'utf8');
    console.log(`[bench] wrote ${readme} summary`);
  }
}

function main(): void {
  // --summary-only <result.json>: 다시 재지 않고 그 실행 결과로 README 표만 씀
  const summaryOnly = arg('--summary-only', '');
  if (summaryOnly) {
    const saved = JSON.parse(fs.readFileSync(path.resolve(summaryOnly), 'utf8')) as { rows: Row[]; tools?: Tool[] };
    const languages = [...new Set(saved.rows.map((row) => row.language))];
    const records = [...new Set(saved.rows.map((row) => row.record))];
    writeReadmeSummary(saved.rows, languages, records, saved.tools ?? []);
    return;
  }
  const idl = path.resolve(arg('--idl', path.join(ROOT, 'test', 'fixtures', 'idl', 'serializer.deuk')));
  const budgetMs = Number(arg('--ms', '250'));
  const languages = arg('--lang', [...SERIALIZER_LANGUAGES, 'go'].join(',')).split(',') as GeneratorLanguage[];
  const label = path.basename(idl).replace(/\./g, '-');
  // --include-tree <dir>: thrift includes found below it; --data <file.json>: real records (serializer-gate --data
  // format) — a record with data is timed on its largest one instead of a sampled value.
  const includeTree = arg('--include-tree', '');
  const dataFile = arg('--data', '');
  if (dataFile) useDataFiles([path.resolve(dataFile)]);

  const schema = loadSchema(idl, includeTree ? { includeTrees: [path.resolve(includeTree)] } : {});
  const plans = bindSchema(schema);
  const seeds = new Map(
    plans.map((plan) => {
      const real = dataFile ? dataCases(plan).map((value) => oracleEncode('dppack', plan, value)) : [];
      const largest = real.sort((a, b) => b.length - a.length)[0];
      return [plan.name, largest ?? oracleEncode('dppack', plan, sampleRecord(plan, plan.name.length, false, 0))] as const;
    }),
  );
  const fromData = new Set(dataFile ? plans.filter((plan) => dataCases(plan).length > 0).map((plan) => plan.name) : []);
  const rows: Row[] = [];
  const tools: Tool[] = [];
  const toolchains: string[] = [];

  for (const language of languages) {
    const spec = language === 'go' ? goCross(schema, 'bench') : loadLanguageSpec(language);
    const platform = (spec.platforms ? spec.platforms(ROOT) : [hostPlatform()])[0]!;
    const stage = path.join(ROOT, 'test-output', 'bench', label, stageNameOf(language));
    fs.rmSync(path.join(stage, 'src'), { recursive: true, force: true });
    fs.rmSync(path.join(stage, 'oracle'), { recursive: true, force: true });
    fs.mkdirSync(path.join(stage, 'oracle', 'malformed'), { recursive: true });
    for (const plan of plans) {
      fs.writeFileSync(path.join(stage, 'oracle', `${plan.name}.filled.seed`), seeds.get(plan.name)!);
    }
    fs.writeFileSync(path.join(stage, 'bench.ms'), String(budgetMs), 'utf8');

    const sources = generate(schema, language, {
      templateRoot: path.join(ROOT, 'templates'),
      serializer: true,
      gateArtifacts: true,
      cppAllocator: cppAllocatorFromEnv(),
    });
    const run = spec.buildAndRun(stage, sources, ROOT, platform);
    if (run.status !== 0 || !/^done\t/m.test(run.stdout)) {
      throw new Error(`${language} bench host failed (exit ${run.status}):\n${run.stdout}\n${run.stderr}`);
    }
    toolchains.push(`${stageNameOf(language)} on ${platform.name}`);
    for (const line of run.stdout.split('\n')) {
      const [channel, record, format, bytes, pack, unpack, packAlloc, unpackAlloc] = line.trim().split('\t');
      if (channel === 'tool') {
        tools.push({ language, harness: record!, runtime: format! });
        continue;
      }
      if (channel !== 'bench') continue;
      rows.push({
        language, record: record!, format: format!, bytes: Number(bytes), packPerSec: Number(pack), unpackPerSec: Number(unpack),
        ...(packAlloc !== undefined ? { packAlloc: Number(packAlloc), unpackAlloc: Number(unpackAlloc) } : {}),
      });
    }
    if (!tools.some((tool) => tool.language === language)) throw new Error(`${language} bench host reported no tool line`);
    console.log(`[bench] ${language}: ${rows.filter((row) => row.language === language).length} measurements`);
  }

  const formats = formatsFor(languages[0]!);
  const machine = `${os.cpus()[0]?.model.trim() ?? 'unknown cpu'}, ${os.cpus().length} threads, ${process.platform}-${process.arch}`;
  const idlRel = path.relative(ROOT, idl).replace(/\\/g, '/');
  const doc: string[] = [
    '# 성능 측정',
    '',
    '`npm run bench -- --write-doc` 가 쓴 파일. 손으로 고치지 않음.',
    '',
    `- 스키마: \`${idlRel}\``,
    `- 기기: ${machine}`,
    `- 실행: ${toolchains.join(', ')}`,
    `- 방법: 값 = 초당 횟수 = 1 / 중앙 지연. 측정 시간 기준 ${budgetMs}ms. pack = 객체 → 바이트, unpack = 바이트 → 새 객체`,
    '- 언어 사이 비교는 같은 기기에서만 뜻이 있음. 다른 기기 수치와 섞지 않음',
    '- C++ = Release 빌드, C# = Release 빌드',
    '',
    '## 측정 도구',
    '',
    ...toolTable(tools),
    '',
  ];
  // with --data: only the records the data fills (the tables), each timed on its largest real row
  for (const plan of fromData.size > 0 ? plans.filter((entry) => fromData.has(entry.name)) : plans) {
    doc.push(`## ${plan.name}`, '', `| 포맷 | 바이트 | ${languages.map((l) => `${l} pack/s | ${l} unpack/s`).join(' | ')} |`, `|---|---:|${languages.map(() => '---:|---:|').join('')}`);
    console.log(`[bench] ${plan.name}`);
    for (const format of formats) {
      const cells = languages.map((language) => rows.find((row) => row.language === language && row.record === plan.name && row.format === format));
      if (cells.every((cell) => cell === undefined)) continue;
      const bytes = cells.find((cell) => cell !== undefined)!.bytes;
      doc.push(`| \`${format}\` | ${bytes} | ${cells.map((cell) => (cell ? `${fmt(cell.packPerSec)} | ${fmt(cell.unpackPerSec)}` : ' | ')).join(' | ')} |`);
      const alloc = (cell: Row | undefined): string =>
        cell?.packAlloc !== undefined ? ` (${fmt(cell.packAlloc)}B/${fmt(cell.unpackAlloc!)}B alloc)` : '';
      console.log(`[bench]   ${format.padEnd(10)} ${String(bytes).padStart(6)}B  ${cells.map((cell, i) => `${languages[i]} ${cell ? `${fmt(cell.packPerSec)}/${fmt(cell.unpackPerSec)}${alloc(cell)}` : '-'}`).join('  ')}`);
    }
    doc.push('');
  }

  // the cpp pmr mode keeps its own result beside the std one
  const resultFile = path.join(ROOT, 'test-output', 'bench', label, cppAllocatorFromEnv() === 'std' ? 'result.json' : `result-${cppAllocatorFromEnv()}.json`);
  fs.writeFileSync(resultFile, JSON.stringify({ idl: idlRel, machine, toolchains, tools, budgetMs, rows }, null, 2));
  console.log(`[bench] result: ${path.relative(ROOT, resultFile).replace(/\\/g, '/')}`);
  if (process.argv.includes('--write-doc')) {
    fs.writeFileSync(DOC, `${doc.join('\n')}\n`, 'utf8');
    console.log(`[bench] wrote ${path.relative(ROOT, DOC).replace(/\\/g, '/')}`);
    const shown = fromData.size > 0 ? plans.filter((entry) => fromData.has(entry.name)) : plans;
    writeReadmeSummary(rows, languages, shown.map((plan) => plan.name), tools);
  }
}

try {
  main();
} catch (error) {
  console.error(`[bench] FAIL ${String((error as Error)?.stack ?? error)}`);
  process.exit(1);
}
