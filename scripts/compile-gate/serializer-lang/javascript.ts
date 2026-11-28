import * as fs from 'fs';
import * as path from 'path';
import { failed, hostPlatform, place, run, wslPlatform, type LanguageSpec } from '../serializer-languages';

export const spec: LanguageSpec = {
  platforms(root) {
    const linux = wslPlatform('linux', root, ['node', '-p', 'process.platform']);
    return linux ? [hostPlatform(), linux] : [hostPlatform()];
  },
  buildAndRun(stage, sources, root, platform) {
    const src = path.join(stage, 'src');
    place(src, sources);
    fs.writeFileSync(path.join(src, 'package.json'), JSON.stringify({ type: 'module' }, null, 2), 'utf8');
    for (const name of fs.readdirSync(src).filter((entry) => entry.endsWith('.js')).sort()) {
      const check = run(process.execPath, ['--check', path.join(src, name)], root);
      if (check.status !== 0) return failed(`node --check ${name}`, check);
    }
    // the benchmark stage (bench.ms) runs the benchmark host
    const host = path.join(src, fs.existsSync(path.join(stage, 'bench.ms')) ? 'ser_bench_host.js' : 'ser_gate_host.js');
    if (!platform.native) {
      return platform.exec(['node', platform.pathOf(host), platform.pathOf(stage)], root);
    }
    return run(process.execPath, [host, stage], root);
  },
};
