import * as fs from 'fs';
import * as path from 'path';
import { PY_SERIALIZER_PACKAGE } from '../../../src/idl-codegen/serializer/python/PythonCodecProjector';
import { failed, hostPlatform, place, run, wslPlatform, type LanguageSpec } from '../serializer-languages';

export const spec: LanguageSpec = {
  platforms(root) {
    const linux = wslPlatform('linux', root, ['python3', '-c', 'import sys, pydantic; print(sys.platform)']);
    return linux ? [hostPlatform(), linux] : [hostPlatform()];
  },
  buildAndRun(stage, sources, root, platform) {
    const src = path.join(stage, 'src');
    const pkg = path.join(src, PY_SERIALIZER_PACKAGE);
    // the host script runs from src; every other file, the gate-only comparison included, is the package
    const isHost = (file: { path: string }): boolean => file.path === 'ser_gate_host.py';
    const host = sources.filter(isHost);
    place(pkg, sources.filter((file) => !isHost(file)));
    fs.writeFileSync(path.join(pkg, '__init__.py'), '', 'utf8');
    place(src, host);

    if (!platform.native) {
      const compiledThere = platform.exec(['python3', '-m', 'compileall', '-q', platform.pathOf(src)], root);
      if (compiledThere.status !== 0) return failed(`${platform.name}: python3 -m compileall`, compiledThere);
      return platform.exec(['python3', platform.pathOf(path.join(src, host[0]!.path)), platform.pathOf(stage)], root);
    }
    const compiled = run('uv', ['run', 'python', '-m', 'compileall', '-q', src], root, true);
    if (compiled.status !== 0) return failed('python -m compileall', compiled);
    return run('uv', ['run', '--with', 'pydantic~=2.0', 'python', path.join(src, host[0]!.path), stage], root, true);
  },
};
