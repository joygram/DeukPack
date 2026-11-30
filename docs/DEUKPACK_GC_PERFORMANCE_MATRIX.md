# DeukPack GC and memory

- Heap per call, pack and unpack, measured in six languages
- `dppack` vs protobuf-compatible `xpb`: up to ×46 less heap per call (C++ unpack)
- `dppack` vs JSON (`dpjson`): up to ×23 less heap per call (C# pack)
- C++ and Rust unpack of small records: 0 heap bytes
- C++ arena: `--cpp-allocator pmr` puts generated objects on your `std::pmr` resource

## Full numbers

- Memory tables, per language and record: [README, Performance](../README.md#performance)
- Machine, method, every format: [BENCHMARK.md](public/BENCHMARK.md)
- Harness per language: V8 heap profiler, tracemalloc, operator new counter, MemoryDiagnoser, GlobalAlloc counter

## Try it

- `npm i -g deukpack` → `deukpack gen <schema> --lang <languages> --out <dir>`
- Start: [README](../README.md)
