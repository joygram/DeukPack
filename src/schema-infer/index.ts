// deukpack schema: existing sources → one .deuk
//   <file>.ts                 TypeScript interface, object type, enum
//   <file>.schema.json, $schema key  JSON Schema
//   <file>.json, <file>.jsonl JSON samples (one object, an array of objects, or one object per line)
//   <module>:<Model>          pydantic v2 model, read through model_json_schema()
import * as fs from 'fs';
import * as path from 'path';
import { spawnSync } from 'child_process';
import { fromJsonSchema } from './jsonSchema';
import { fromJsonSamples } from './jsonSample';
import { fromTypeScript } from './typescript';
import { emitDeuk, mergeSchemas, typeIdent, type InferSchema } from './model';

export { emitDeuk, mergeSchemas } from './model';

const PYDANTIC = /^[A-Za-z_][\w.]*:[A-Za-z_]\w*$/;

export function readSource(source: string, python: string): InferSchema {
  if (!fs.existsSync(source) && PYDANTIC.test(source)) return fromPydantic(source, python);
  if (!fs.existsSync(source)) throw new Error(`no such file: ${source}`);
  const text = fs.readFileSync(source, 'utf8');
  const base = path.basename(source).replace(/(\.schema)?\.(json|jsonl|ts)$/i, '');
  if (/\.ts$/i.test(source)) return fromTypeScript(source, text);
  if (/\.jsonl$/i.test(source)) {
    return fromJsonSamples(text.split(/\r?\n/).filter((line) => line.trim()).map((line, at) => parse(line, `${source}:${at + 1}`)), base, source);
  }
  if (/\.json$/i.test(source)) {
    const doc = parse(text, source);
    const isSchema = /\.schema\.json$/i.test(source) || (isObject(doc) && ('$schema' in doc || '$defs' in doc || ('properties' in doc && doc['type'] === 'object')));
    if (isSchema) return fromJsonSchema(doc as Record<string, unknown>, base, source);
    return fromJsonSamples(Array.isArray(doc) ? doc : [doc], base, source);
  }
  throw new Error(`${source}: read are .ts, .json, .jsonl, .schema.json and <module>:<PydanticModel>; for other languages see the DeukPack skill`);
}

function fromPydantic(target: string, python: string): InferSchema {
  const [module, model] = target.split(':') as [string, string];
  const script = 'import importlib, json, sys; m = importlib.import_module(sys.argv[1]); print(json.dumps(getattr(m, sys.argv[2]).model_json_schema()))';
  const run = spawnSync(python, ['-c', script, module, model], { cwd: process.cwd(), encoding: 'utf8', env: { ...process.env, PYTHONPATH: [process.cwd(), process.env['PYTHONPATH'] ?? ''].filter(Boolean).join(path.delimiter) } });
  if (run.error) throw new Error(`${target}: cannot run ${python} (${run.error.message}); pass --python <path>`);
  if (run.status !== 0) throw new Error(`${target}: ${python} failed:\n${run.stderr.trim()}`);
  return fromJsonSchema(JSON.parse(run.stdout) as Record<string, unknown>, typeIdent(model), target);
}

function parse(text: string, where: string): unknown {
  try {
    return JSON.parse(text);
  } catch (error) {
    throw new Error(`${where}: not JSON (${(error as Error).message})`);
  }
}

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

export function schemaFromSources(sources: readonly string[], namespace: string, python: string): string {
  if (sources.length === 0) throw new Error('schema needs at least one source');
  return emitDeuk(mergeSchemas(sources.map((one) => readSource(one, python))), namespace, sources.map((one) => path.basename(one)));
}
