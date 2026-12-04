import * as fs from 'fs';
import * as path from 'path';
import { spawnSync } from 'child_process';
import type { CanonicalObjectSchema } from '../../src/idl-codegen/contracts/CanonicalObjectSchema';
import { bindTypeNameScope, scopedTypeName } from '../../src/idl-codegen/lang/TypeNameScope';
import { place, type LanguageSpec } from './serializer-languages';

export function goCross(schema: CanonicalObjectSchema, mode: 'cross' | 'bench' = 'cross'): LanguageSpec {
  bindTypeNameScope(schema);
  const entries = schema.records.map(r =>
    JSON.stringify(r.qualifiedName.replace(/::/g, '.')) + ':func()any{return new(' + scopedTypeName(r.qualifiedName) + ')},');
  return { buildAndRun(stage,sources,root) {
    const dir = path.join(stage,'src');
    place(dir,sources);
    const args = ['test', '-v', '-count=1'];
    if (mode === 'bench') {
      fs.copyFileSync(path.join(root, 'scripts/bench/go-bench-host.go'), path.join(dir, 'bench_test.go'));
      const ms = Number(fs.readFileSync(path.join(stage, 'bench.ms'), 'utf8'));
      if (!Number.isFinite(ms) || ms <= 0) throw new Error('Go benchmark duration must be positive');
      args.push('-run=^TestCodecBenchmark$', '-benchtime=' + Math.max(1, Math.round(ms / 3)) + 'ms');
    } else {
      fs.copyFileSync(path.join(__dirname, 'go-format-host.go'), path.join(dir, 'cross_test.go'));
      args.push('-run=^TestFormatCross$');
    }
    fs.writeFileSync(path.join(dir,'models_test.go'),['package deukpack','var crossRecords=map[string]func()any{',...entries,'}'].join('\n'));
    const res=spawnSync('go',[...args,'.'],{cwd:dir,encoding:'utf8',env:{...process.env,GO111MODULE:'off',DP_GO_CROSS:stage}});
    return {status:res.status,stdout:res.stdout??'',stderr:res.stderr??String(res.error??'')};
  }};
}
