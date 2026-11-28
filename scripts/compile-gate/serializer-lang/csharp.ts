import * as fs from 'fs';
import * as path from 'path';
import { failed, place, run, type LanguageSpec } from '../serializer-languages';

const { hostProject, libraryProject, runtimeTargetFramework } = require('../dotnet');

const HOST = 'ser_gate_host';
const BENCH_HOST = 'ser_bench_host';
const BENCHMARK_DOTNET = '0.15.8';

export const spec: LanguageSpec = {
  buildAndRun(stage, sources) {
    const src = path.join(stage, 'src');
    const lib = path.join(src, 'lib');
    const host = path.join(src, 'host');

    // The generated objects, codec and runtime build as a library for netstandard2.1 and the installed
    // runtime; the host is the only executable and references that library.
    // The gate-only Diff is a partial of each codec class, so it builds in the library beside it; the host is
    // the one executable source.
    // the benchmark stage (bench.ms) builds the benchmark host, with BenchmarkDotNet
    const bench = fs.existsSync(path.join(stage, 'bench.ms'));
    const hosts = [`${HOST}.cs`, `${BENCH_HOST}.cs`];
    const chosen = bench ? BENCH_HOST : HOST;
    // a reused stage may hold the other host: one project, one Main
    const other = bench ? HOST : BENCH_HOST;
    for (const stale of [`${other}.cs`, `${other}.csproj`]) fs.rmSync(path.join(host, stale), { force: true });
    place(lib, sources.filter((file) => !hosts.includes(file.path)));
    place(host, sources.filter((file) => file.path === `${chosen}.cs`));
    place(lib, [{ artifact: 'project', path: 'dp_generated.csproj', content: libraryProject() }]);
    place(host, [
      {
        artifact: 'project',
        path: `${chosen}.csproj`,
        content: hostProject(path.join('..', 'lib', 'dp_generated.csproj'), bench ? [['BenchmarkDotNet', BENCHMARK_DOTNET]] : []),
      },
    ]);

    // A project reference builds the library for the host's framework only, so the library is built on its
    // own first: that is what compiles it for netstandard2.1 as well.
    const library = run('dotnet', ['build', '--nologo', '-v', 'quiet', '-c', 'Release', lib], lib);
    if (library.status !== 0) return failed('dotnet build library (netstandard2.1 + installed runtime)', library);
    const build = run('dotnet', ['build', '--nologo', '-v', 'quiet', '-c', 'Release', host], host);
    if (build.status !== 0) return failed('dotnet build (netstandard2.1 + installed runtime)', build);
    return run('dotnet', [path.join(host, 'bin', 'Release', runtimeTargetFramework(), `${chosen}.dll`), stage], host);
  },
};
