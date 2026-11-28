import * as fs from 'fs';
import * as path from 'path';
import {
  agentPlatform,
  failed,
  hostPlatform,
  place,
  run,
  type LanguageSpec,
  type Platform,
} from '../serializer-languages';

const HOST = 'ser_gate_host';
const BENCH_HOST = 'ser_bench_host';
const GOOGLE_BENCHMARK = '1.9.1';


const UNIX_ARGS = (compiler: string): readonly string[] => [`-DCMAKE_CXX_COMPILER=${compiler}`];

// The correctness gate builds unoptimized: a large schema is one translation unit of megabytes of codec, and an
// optimizing build of it takes minutes per toolchain. Only the benchmark (bench.ms in the stage) builds Release.
function buildConfig(stage: string): 'Release' | 'Debug' {
  return fs.existsSync(path.join(stage, 'bench.ms')) ? 'Release' : 'Debug';
}

// cmake configure arguments per platform name. The CMakeLists is one file for every toolchain.
const CONFIGURE_ARGS = new Map<string, readonly string[]>();

function declare(platform: Platform, configureArgs: readonly string[]): Platform {
  CONFIGURE_ARGS.set(platform.name, configureArgs);
  return platform;
}

function hasTool(tool: string, root: string): boolean {
  return run(tool, ['--version'], root, true).status === 0;
}

// Every C++ toolchain reachable from this machine builds and runs the same generated sources.
function reachableToolchains(root: string): Platform[] {
  const toolchains: Platform[] = [];
  if (process.platform === 'win32') {
    toolchains.push(declare(hostPlatform('windows-msvc'), []));
    // Linux only on a build agent (DEUKPACK_LINUX_AGENT): its own disk and cores. Not through WSL, which compiles
    // the stage over /mnt and takes many times as long for a large schema.
    const agent = agentPlatform('linux-g++', root);
    if (agent) toolchains.push(declare(agent, []));
  } else {
    for (const compiler of ['g++', 'clang++']) {
      if (hasTool(compiler, root)) {
        toolchains.push(declare(hostPlatform(`${process.platform}-${compiler}`), UNIX_ARGS(compiler)));
      }
    }
  }
  if (toolchains.length === 0) throw new Error('[cpp-gate] no C++ toolchain reachable through cmake');
  return toolchains;
}

export const spec: LanguageSpec = {
  platforms(root) {
    return reachableToolchains(root);
  },
  buildAndRun(stage, sources, root, platform) {
    const src = path.join(stage, 'src');
    place(src, sources);
    // the benchmark stage (bench.ms) builds the benchmark host, with Google Benchmark
    const bench = fs.existsSync(path.join(stage, 'bench.ms'));
    const binaryName = bench ? BENCH_HOST : HOST;
    // the runtime source, every record's codec source and its gate comparison, compiled in parallel
    const codecSources = sources
      .filter((file) => file.path.endsWith('.cpp') && file.path !== `${HOST}.cpp`
        && ['ser-runtime', 'ser-codec', 'ser-gate-host'].includes(file.artifact))
      .map((file) => file.path)
      .sort();
    fs.writeFileSync(
      path.join(src, 'CMakeLists.txt'),
      [
        'cmake_minimum_required(VERSION 3.16)',
        'project(deukpack_serializer_gate LANGUAGES CXX)',
        'set(CMAKE_CXX_STANDARD 20)',
        'set(CMAKE_CXX_STANDARD_REQUIRED ON)',
        'set(CMAKE_CXX_EXTENSIONS OFF)',
        'if(MSVC)',
        '  add_compile_options(/utf-8 /W4 /bigobj /MP)',
        'else()',
        '  add_compile_options(-Wall -Wextra -Wpedantic)',
        'endif()',
        'include_directories(${CMAKE_SOURCE_DIR})',
        ...(bench
          ? [
            // the benchmark host: Google Benchmark, fetched once into the build dir
            'include(FetchContent)',
            'set(BENCHMARK_ENABLE_TESTING OFF CACHE BOOL "" FORCE)',
            'set(BENCHMARK_ENABLE_GTEST_TESTS OFF CACHE BOOL "" FORCE)',
            'set(BENCHMARK_ENABLE_INSTALL OFF CACHE BOOL "" FORCE)',
            'set(BENCHMARK_ENABLE_WERROR OFF CACHE BOOL "" FORCE)',
            `FetchContent_Declare(googlebenchmark URL https://github.com/google/benchmark/archive/refs/tags/v${GOOGLE_BENCHMARK}.tar.gz)`,
            'FetchContent_MakeAvailable(googlebenchmark)',
            `add_executable(${BENCH_HOST} ${BENCH_HOST}.cpp ${codecSources.join(' ')})`,
            `target_link_libraries(${BENCH_HOST} benchmark::benchmark)`,
            `target_compile_definitions(${BENCH_HOST} PRIVATE GOOGLE_BENCHMARK_VERSION="${GOOGLE_BENCHMARK}")`,
          ]
          : [`add_executable(${HOST} ${HOST}.cpp ${codecSources.join(' ')})`]),
      ].join('\n'),
      'utf8',
    );

    // A build agent has a compiler but not necessarily cmake: the one translation unit is built with it directly.
    // buildagent/ travels up with the stage (it is not build-*) and stays there (the agent returns no build*/ file).
    if (platform.remote) {
      const out = path.join(src, 'buildagent');
      fs.mkdirSync(out, { recursive: true });
      fs.writeFileSync(path.join(out, '.keep'), '', 'utf8');
      const binary = `${platform.pathOf(out)}/${HOST}`;
      const compile = platform.remote(
        stage,
        [
          'g++', '-std=c++20', ...(buildConfig(stage) === 'Release' ? ['-O3', '-DNDEBUG'] : ['-O0']),
          '-Wall', '-Wextra', '-Wpedantic', '-I', platform.pathOf(src), `${platform.pathOf(src)}/${HOST}.cpp`,
          ...codecSources.map((file) => `${platform.pathOf(src)}/${file}`), '-o', binary,
        ],
        true,
      );
      if (compile.status !== 0) return failed(`${platform.name}: g++`, compile);
      return platform.remote(stage, [binary, platform.pathOf(stage)], false);
    }

    const config = buildConfig(stage);
    const buildDir = path.join(src, `build-${platform.name.replace(/\+/g, 'x')}`);
    const configure = platform.exec(
      [
        'cmake', '-S', platform.pathOf(src), '-B', platform.pathOf(buildDir),
        ...(CONFIGURE_ARGS.get(platform.name) ?? []), `-DCMAKE_BUILD_TYPE=${config}`,
      ],
      root,
    );
    if (configure.status !== 0) return failed(`${platform.name}: cmake configure`, configure);
    const build = platform.exec(['cmake', '--build', platform.pathOf(buildDir), '--config', config, '--parallel'], root);
    if (build.status !== 0) return failed(`${platform.name}: cmake build`, build);

    const candidates = [
      path.join(buildDir, config, `${binaryName}.exe`),
      path.join(buildDir, `${binaryName}.exe`),
      path.join(buildDir, binaryName),
    ];
    const host = candidates.find((candidate) => fs.existsSync(candidate));
    if (!host) {
      return { status: -1, stdout: build.stdout, stderr: `[${platform.name}] host binary not found among ${candidates.join(', ')}` };
    }
    return platform.exec([platform.pathOf(host), platform.pathOf(stage)], root);
  },
};
