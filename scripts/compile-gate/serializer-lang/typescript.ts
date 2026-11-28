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
    fs.writeFileSync(
      path.join(src, 'tsconfig.json'),
      JSON.stringify({
        compilerOptions: {
          target: 'ES2022',
          module: 'ES2022',
          moduleResolution: 'bundler',
          strict: true,
          noEmit: true,
          skipLibCheck: true,
          types: ['node'],
          typeRoots: [path.join(root, 'node_modules', '@types')],
        },
        files: fs.readdirSync(src).filter((name) => name.endsWith('.ts')),
      }, null, 2),
      'utf8',
    );
    const tsc = run(process.execPath, [path.join(root, 'node_modules', 'typescript', 'bin', 'tsc'), '--noEmit', '-p', path.join(src, 'tsconfig.json')], root);
    if (tsc.status !== 0) return failed('tsc --noEmit', tsc);
    // the benchmark stage (bench.ms) runs the benchmark host
    const host = path.join(src, fs.existsSync(path.join(stage, 'bench.ms')) ? 'ser_bench_host.ts' : 'ser_gate_host.ts');
    if (!platform.native) {
      return platform.exec(
        [
          'node',
          platform.pathOf(path.join(root, 'node_modules', 'tsx', 'dist', 'cli.mjs')),
          platform.pathOf(host),
          platform.pathOf(stage),
        ],
        root,
      );
    }
    return run(process.execPath, [path.join(root, 'node_modules', 'tsx', 'dist', 'cli.mjs'), host, stage], root);
  },
};
