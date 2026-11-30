// Gate of the python native objects output (deukpack.json python.native without python.models): the generated
// pyo3 crate is built, its classes read the oracles' bytes and write them back, and what they wrote is decoded by
// the same independent oracles the serializer gate uses.
// Run: npx tsx scripts/compile-gate/native-objects-gate.ts [--idl <file>]... [--fuzz <seed>]...
import * as fs from 'fs';
import * as path from 'path';
import { spawnSync } from 'child_process';
import { generate } from '../../src/idl-codegen/Generator';
import { formatsFor } from '../../src/idl-codegen/serializer/SerializerPlan';
import { PY_NATIVE_OBJECTS_MODULE } from '../../src/idl-codegen/serializer/python/PythonNativeObjects';
import {
  BYTE_EXACT_FORMATS,
  CASES,
  DEFAULT_INPUTS,
  bindSchema,
  carries,
  checkCount,
  compare,
  errors,
  exactBytes,
  fileInput,
  fuzzInput,
  hasUnorderedField,
  malformedCases,
  oracleDecodeAll,
  oracleEncode,
  report,
  sampleRecord,
  type RecordValue,
  type SchemaInput,
} from './serializer-gate';
import { agentPlatform, failed, hostPlatform, run, type HostRun, type Platform } from './serializer-languages';

const ROOT = path.join(__dirname, '..', '..');
const HOME = path.join(ROOT, 'test-output', 'generated', 'native-objects-gate');

const HOST = 'native_objects_host.py';
const NAME = PY_NATIVE_OBJECTS_MODULE;

// Builds the crate of the stage and runs the host over it; the host's lines come back.
function buildAndRun(stage: string, platform: Platform): HostRun {
  if (platform.remote) {
    // a build agent: the crate is built in the mirror of the stage, the library placed and the host run by python3
    // the lock file this machine's cargo wrote is not the agent's to read: its cargo resolves its own
    fs.rmSync(path.join(stage, 'src', 'native', 'Cargo.lock'), { force: true });
    const built = platform.remote(stage,['cargo', 'build', '--release', '--quiet', '--manifest-path', 'src/native/Cargo.toml', '--target-dir', 'target'], true);
    if (built.status !== 0) return failed(`${platform.name}: cargo build`, built);
    const script = `import runpy, shutil, sys; shutil.copy('target/release/lib${NAME}.so', '${NAME}.abi3.so'); sys.argv = ['${HOST}', '.']; runpy.run_path('${HOST}', run_name='__main__')`;
    return platform.remote(stage, ['python3', '-c', script], false);
  }
  const target = path.join(HOME, 'target');
  const made = spawnSync(
    'cargo',
    ['build', '--release', '--quiet', '--manifest-path', path.join(stage, 'src', 'native', 'Cargo.toml'), '--target-dir', target],
    { cwd: ROOT, encoding: 'utf8', shell: process.platform === 'win32' },
  );
  if (made.status !== 0) return { status: made.status, stdout: made.stdout, stderr: `[cargo build]\n${made.stderr}` };
  const built = process.platform === 'win32' ? `${NAME}.dll` : process.platform === 'darwin' ? `lib${NAME}.dylib` : `lib${NAME}.so`;
  fs.copyFileSync(path.join(target, 'release', built), path.join(stage, process.platform === 'win32' ? `${NAME}.pyd` : `${NAME}.abi3.so`));
  return run('uv', ['run', '--no-project', 'python', path.join(stage, HOST), stage], ROOT, process.platform === 'win32');
}

function main(): void {
  const chosen: SchemaInput[] = [];
  for (let i = 2; i < process.argv.length; i += 2) {
    const value = process.argv[i + 1];
    if (!value) throw new Error(`${process.argv[i]} needs a value`);
    if (process.argv[i] === '--idl') chosen.push(fileInput(path.resolve(value)));
    else if (process.argv[i] === '--fuzz') chosen.push(fuzzInput(Number(value)));
    else if (process.argv[i] === '--fuzz-proto') chosen.push(fuzzInput(Number(value), true));
    else throw new Error(`unknown option ${process.argv[i]}`);
  }
  const inputs = chosen.length > 0 ? chosen : DEFAULT_INPUTS;
  const formats = formatsFor('rust');
  // this machine, and linux on a build agent when DEUKPACK_LINUX_AGENT names one
  const linux = agentPlatform('linux', ROOT);
  const platforms = linux ? [hostPlatform(), linux] : [hostPlatform()];
  let recordCount = 0;
  let byteChecks = 0;
  let malformedCount = 0;
  let extra = 0;

  for (const input of inputs) {
    const stage = path.join(HOME, input.label);
    fs.rmSync(stage, { recursive: true, force: true });
    fs.mkdirSync(path.join(stage, 'oracle', 'malformed'), { recursive: true });
    const schema = input.load();
    const plans = bindSchema(schema);
    recordCount += plans.length;

    const sources = generate(schema, 'python', {
      templateRoot: path.join(ROOT, 'templates'),
      serializer: true,
      gateArtifacts: false,
      pythonNativeObjects: true,
    });
    for (const source of sources) {
      const file = path.join(stage, 'src', source.path);
      fs.mkdirSync(path.dirname(file), { recursive: true });
      fs.writeFileSync(file, source.content);
    }
    fs.copyFileSync(path.join(__dirname, HOST), path.join(stage, HOST));

    const expected = new Map<string, RecordValue>();
    const manifest = plans.map((plan) => {
      const carried = formats.filter((format) => carries(plan, format));
      for (const caseName of CASES) {
        const value = sampleRecord(plan, plan.name.length, caseName === 'sparse', 0);
        expected.set(`${plan.name}.${caseName}`, value);
        fs.writeFileSync(path.join(stage, 'oracle', `${plan.name}.${caseName}.seed`), oracleEncode('dppack', plan, value));
        for (const format of carried) fs.writeFileSync(path.join(stage, 'oracle', `${plan.name}.${caseName}.${format}`), oracleEncode(format, plan, value));
      }
      const malformed = malformedCases(plan, expected.get(`${plan.name}.filled`)!)
        .filter((item) => (carried as readonly string[]).includes(item.name.slice(item.name.lastIndexOf('.') + 1)))
        .filter((item) => item.data.length > 0 || !item.name.endsWith('.xpb'));
      for (const item of malformed) fs.writeFileSync(path.join(stage, 'oracle', 'malformed', item.name), item.data);
      malformedCount += malformed.length;
      return {
        name: plan.name,
        class: plan.name.slice(plan.name.lastIndexOf('.') + 1),
        fields: plan.fields.map((field) => field.schemaName),
        cases: [...CASES],
        formats: carried,
        malformed: malformed.map((item) => item.name),
      };
    });
    fs.writeFileSync(path.join(stage, 'manifest.json'), JSON.stringify({ records: manifest }, null, 2));

    for (const platform of platforms) {
    const at = `${input.label}/${platform.name}`;
    fs.rmSync(path.join(stage, 'out'), { recursive: true, force: true });
    const ran = buildAndRun(stage, platform);
    if (ran.status !== 0) throw new Error(`${at}: host exited ${ran.status}:\n${ran.stdout}\n${ran.stderr}`);
    const said = new Map<string, string>();
    let done = false;
    for (const raw of ran.stdout.split('\n')) {
      const line = raw.trimEnd();
      if (line.length === 0) continue;
      const [channel, key, verdict] = line.split('\t');
      if (channel === 'done') done = true;
      else said.set(`${channel}\t${key}`, verdict ?? 'missing');
    }
    if (!done) report(`${at}/host`, 'host did not report completion');

    plans.forEach((plan, index) => {
      const entry = manifest[index]!;
      const filled = expected.get(`${plan.name}.filled`)!;
      const sparse = expected.get(`${plan.name}.sparse`)!;
      const differs = !oracleEncode('dppack', plan, filled).equals(oracleEncode('dppack', plan, sparse));
      const control = said.get(`control\t${plan.name}`) ?? 'missing';
      extra += 1;
      if (control !== (differs ? 'differs' : 'ok')) report(`${at}/control/${plan.name}`, `== said "${control}", the cases ${differs ? 'differ' : 'are equal'}`);
      for (const caseName of CASES) {
        const want = expected.get(`${plan.name}.${caseName}`)!;
        extra += 1;
        const attr = said.get(`attr\t${plan.name}.${caseName}`) ?? 'missing';
        if (attr !== 'ok') report(`${at}/attr/${plan.name}.${caseName}`, `object rebuilt from its attributes: ${attr}`);
        extra += 1;
        const arena = said.get(`arena\t${plan.name}.${caseName}`) ?? 'missing';
        if (arena !== 'ok') report(`${at}/arena/${plan.name}.${caseName}`, `objects sharing the arena of a read: ${arena}`);
        for (const format of entry.formats) {
          const stem = `${plan.name}.${caseName}.${format}`;
          const where = `${at}/${stem}`;
          const file = path.join(stage, 'out', stem);
          if (!fs.existsSync(file)) {
            report(where, 'host did not write it');
            continue;
          }
          const written = fs.readFileSync(file);
          try {
            if (BYTE_EXACT_FORMATS.includes(format) && !hasUnorderedField(plan)) {
              byteChecks += 1;
              if (!written.equals(exactBytes(format, plan, want))) report(`${where}/bytes`, 'differs from the reference encoding');
            }
            const ours = oracleDecodeAll(format, plan, written, `${where}/ours->oracle`);
            if (ours.length !== 1) report(`${where}/ours->oracle`, `decoded ${ours.length} record(s), expected 1`);
            else compare(plan, want, ours[0]!, `${where}/ours->oracle`);
          } catch (error) {
            report(where, `oracle could not decode: ${String((error as Error).message ?? error)}`);
          }
          extra += 1;
          const read = said.get(`read\t${stem}`) ?? 'missing';
          if (read !== 'ok') report(`${where}/oracle->ours`, `object read from the oracle's bytes: ${read}`);
        }
      }
      for (const name of entry.malformed) {
        extra += 1;
        const verdict = said.get(`malformed\t${name}`) ?? 'missing';
        if (verdict !== 'protocol-error') report(`${at}/malformed/${name}`, `expected protocol-error, got ${verdict}`);
      }
    });
    console.log(`[native-objects] ${at}: ${plans.length} records built, ran, checked against the oracles`);
    }
  }

  if (errors.length > 0) {
    for (const line of errors.slice(0, 60)) console.error(`[native-objects] FAIL ${line}`);
    console.error(`[native-objects] ${errors.length} mismatch(es)`);
    process.exit(1);
  }
  console.log(
    `[native-objects] ok on ${platforms.map((one) => one.name).join(' + ')} — ${inputs.length} schemas (${inputs.map((entry) => entry.label).join(', ')}), ${recordCount} records x {filled,sparse} x {ours->oracle, oracle->ours, attribute rebuild} + ${byteChecks} byte-identical encodings + ${malformedCount} malformed fail-first (${checkCount() + extra} checks)`,
  );
}

try {
  main();
} catch (error) {
  console.error(`[native-objects] FAIL ${String((error as Error)?.stack ?? error)}`);
  process.exit(1);
}
