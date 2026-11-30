// dppack against the official libraries in C++: protobuf (code protoc generated) and Apache Thrift (code the thrift
// compiler generated, on libthrift). Same records, same values: each official object is built by reading the bytes
// our own codec wrote in that library's format.
// Built and run by scripts/bench/official-cpp.ts:  dp_official_bench <bench stage dir>
#include <algorithm>
#include <chrono>
#include <cstdint>
#include <cstdio>
#include <cstdlib>
#include <filesystem>
#include <fstream>
#include <iterator>
#include <memory>
#include <new>
#include <string>
#include <vector>

#include <thrift/protocol/TBinaryProtocol.h>
#include <thrift/protocol/TCompactProtocol.h>
#include <thrift/transport/TBufferTransports.h>

#include "dp_codec.hpp"
#include "dp_serializer.hpp"
#include "serializer.pb.h"
#include "serializer_types.h"

namespace {

std::size_t g_allocated = 0;

}  // namespace

// every heap byte the process asks for, counted
void* operator new(std::size_t size) {
    g_allocated += size;
    if (void* at = std::malloc(size == 0 ? 1 : size)) return at;
    throw std::bad_alloc();
}
void operator delete(void* at) noexcept { std::free(at); }
void operator delete(void* at, std::size_t) noexcept { std::free(at); }

#ifdef _WIN32
// A library in its own DLL (protobuf, abseil, thrift) allocates through that DLL's import of the C runtime, which
// the operator new above never sees. Its malloc, calloc and realloc imports are pointed at counting ones here.
#define NOMINMAX
#define PSAPI_VERSION 2
#include <windows.h>
#include <psapi.h>
#include <cstring>

namespace {

void* CountedMalloc(std::size_t size) {
    g_allocated += size;
    return std::malloc(size);
}
void* CountedCalloc(std::size_t count, std::size_t size) {
    g_allocated += count * size;
    return std::calloc(count, size);
}
void* CountedRealloc(void* at, std::size_t size) {
    g_allocated += size;
    return std::realloc(at, size);
}

int CountModule(HMODULE module) {
    auto* base = reinterpret_cast<std::uint8_t*>(module);
    auto* nt = reinterpret_cast<IMAGE_NT_HEADERS*>(base + reinterpret_cast<IMAGE_DOS_HEADER*>(base)->e_lfanew);
    const IMAGE_DATA_DIRECTORY& imports = nt->OptionalHeader.DataDirectory[IMAGE_DIRECTORY_ENTRY_IMPORT];
    int patched = 0;
    if (imports.VirtualAddress == 0) return patched;
    for (auto* from = reinterpret_cast<IMAGE_IMPORT_DESCRIPTOR*>(base + imports.VirtualAddress); from->Name != 0; ++from) {
        if (from->OriginalFirstThunk == 0) continue;
        auto* names = reinterpret_cast<IMAGE_THUNK_DATA*>(base + from->OriginalFirstThunk);
        auto* slots = reinterpret_cast<IMAGE_THUNK_DATA*>(base + from->FirstThunk);
        for (; names->u1.AddressOfData != 0; ++names, ++slots) {
            if (IMAGE_SNAP_BY_ORDINAL(names->u1.Ordinal)) continue;
            const char* name = reinterpret_cast<IMAGE_IMPORT_BY_NAME*>(base + names->u1.AddressOfData)->Name;
            ULONG_PTR to = 0;
            if (std::strcmp(name, "malloc") == 0) to = reinterpret_cast<ULONG_PTR>(&CountedMalloc);
            else if (std::strcmp(name, "calloc") == 0) to = reinterpret_cast<ULONG_PTR>(&CountedCalloc);
            else if (std::strcmp(name, "realloc") == 0) to = reinterpret_cast<ULONG_PTR>(&CountedRealloc);
            if (to == 0) continue;
            DWORD old = 0;
            if (!VirtualProtect(&slots->u1.Function, sizeof(ULONG_PTR), PAGE_READWRITE, &old)) continue;
            slots->u1.Function = to;
            VirtualProtect(&slots->u1.Function, sizeof(ULONG_PTR), old, &old);
            patched += 1;
        }
    }
    return patched;
}

// every loaded module outside the Windows directory, this executable excepted (its operator new counts already)
void CountEveryModule() {
    HMODULE modules[1024];
    DWORD bytes = 0;
    if (!EnumProcessModules(GetCurrentProcess(), modules, sizeof(modules), &bytes)) return;
    char windows[MAX_PATH];
    const UINT prefix = GetWindowsDirectoryA(windows, MAX_PATH);
    for (DWORD i = 0; i < bytes / sizeof(HMODULE); i += 1) {
        char file[MAX_PATH];
        if (modules[i] == GetModuleHandleA(nullptr) || GetModuleFileNameA(modules[i], file, MAX_PATH) == 0) continue;
        if (_strnicmp(file, windows, prefix) == 0) continue;
        const int patched = CountModule(modules[i]);
        std::fprintf(stderr, "[official] counting allocations of %s (%d imports)\n", file, patched);
    }
}

}  // namespace
#else
namespace {
void CountEveryModule() {}
}  // namespace
#endif

namespace {

using Bytes = std::vector<std::uint8_t>;
using apache::thrift::protocol::TBinaryProtocol;
using apache::thrift::protocol::TCompactProtocol;
using apache::thrift::transport::TMemoryBuffer;

struct Row {
    std::string record;
    std::string codec;
    std::size_t bytes = 0;
    double pack = 0;
    double unpack = 0;
    std::size_t pack_alloc = 0;
    std::size_t unpack_alloc = 0;
};

std::vector<Row> g_rows;

volatile std::size_t g_sink = 0;

// calls per second: loops calibrated to 50 ms, median of 7
template <typename Work>
double Rate(Work&& work) {
    using Clock = std::chrono::steady_clock;
    std::uint64_t count = 1;
    for (;;) {
        const auto start = Clock::now();
        for (std::uint64_t i = 0; i < count; i += 1) work();
        if (std::chrono::duration<double>(Clock::now() - start).count() >= 0.05) break;
        count *= 2;
    }
    std::vector<double> samples;
    for (int s = 0; s < 7; s += 1) {
        const auto start = Clock::now();
        for (std::uint64_t i = 0; i < count; i += 1) work();
        samples.push_back(std::chrono::duration<double>(Clock::now() - start).count() / static_cast<double>(count));
    }
    std::sort(samples.begin(), samples.end());
    return 1.0 / samples[samples.size() / 2];
}

template <typename Work>
std::size_t Allocated(Work&& work) {
    work();
    const std::size_t before = g_allocated;
    for (int i = 0; i < 64; i += 1) work();
    return (g_allocated - before) / 64;
}

template <typename Pack, typename Unpack>
void Measure(const std::string& record, const std::string& codec, Pack&& pack, Unpack&& unpack) {
    const Bytes data = pack();
    unpack(data);
    auto pack_work = [&]() { g_sink = g_sink + pack().size(); };
    auto unpack_work = [&]() { unpack(data); };
    Row row;
    row.record = record;
    row.codec = codec;
    row.bytes = data.size();
    row.pack = Rate(pack_work);
    row.unpack = Rate(unpack_work);
    row.pack_alloc = Allocated(pack_work);
    row.unpack_alloc = Allocated(unpack_work);
    g_rows.push_back(row);
    std::fprintf(stderr, "[official] %s %s\n", record.c_str(), codec.c_str());
}

Bytes ReadFile(const std::filesystem::path& path) {
    std::ifstream in(path, std::ios::binary);
    return Bytes((std::istreambuf_iterator<char>(in)), std::istreambuf_iterator<char>());
}

template <typename Protocol, typename T>
Bytes ThriftPack(const T& value) {
    auto buffer = std::make_shared<TMemoryBuffer>();
    Protocol protocol(buffer);
    value.write(&protocol);
    std::uint8_t* at = nullptr;
    std::uint32_t size = 0;
    buffer->getBuffer(&at, &size);
    return Bytes(at, at + size);
}

template <typename Protocol, typename T>
void ThriftUnpack(T& value, const Bytes& data) {
    auto buffer = std::make_shared<TMemoryBuffer>(const_cast<std::uint8_t*>(data.data()), static_cast<std::uint32_t>(data.size()));
    Protocol protocol(buffer);
    value.read(&protocol);
}

template <typename Ours>
void Own(const std::string& record, const Ours& value, const std::string& format) {
    Measure(record, format + " (DeukPack)", [&]() { return DpPack(value, format); }, [&](const Bytes& data) {
        Ours back;
        DpUnpack(back, data, format);
        g_sink = g_sink + sizeof(back);
    });
}

template <typename Ours, typename Thrift>
Ours Record(const std::filesystem::path& stage, const std::string& record) {
    Ours value;
    DpUnpack(value, ReadFile(stage / "oracle" / ("sercat." + record + ".filled.seed")), "dppack");
    Own(record, value, "dppack");
    Own(record, value, "xtbinary");
    Thrift held;
    ThriftUnpack<TBinaryProtocol>(held, DpPack(value, "xtbinary"));
    Measure(record, "TBinaryProtocol (Apache Thrift)", [&]() { return ThriftPack<TBinaryProtocol>(held); }, [&](const Bytes& data) {
        Thrift back;
        ThriftUnpack<TBinaryProtocol>(back, data);
        g_sink = g_sink + sizeof(back);
    });
    Own(record, value, "xtcompact");
    Measure(record, "TCompactProtocol (Apache Thrift)", [&]() { return ThriftPack<TCompactProtocol>(held); }, [&](const Bytes& data) {
        Thrift back;
        ThriftUnpack<TCompactProtocol>(back, data);
        g_sink = g_sink + sizeof(back);
    });
    return value;
}

template <typename Ours, typename Proto>
void OfficialProto(const std::string& record, const Ours& value) {
    Own(record, value, "xpb");
    const Bytes ours = DpPack(value, "xpb");
    Proto message;
    if (!message.ParseFromArray(ours.data(), static_cast<int>(ours.size()))) {
        std::fprintf(stderr, "%s: protobuf rejected our xpb bytes\n", record.c_str());
        std::exit(1);
    }
    Measure(record, "protobuf", [&]() {
        Bytes out(message.ByteSizeLong());
        message.SerializeToArray(out.data(), static_cast<int>(out.size()));
        return out;
    }, [&](const Bytes& data) {
        Proto back;
        back.ParseFromArray(data.data(), static_cast<int>(data.size()));
        g_sink = g_sink + sizeof(back);
    });
}

std::string Short(double value) {
    char text[32];
    if (value >= 1e6) std::snprintf(text, sizeof(text), "%.2fM", value / 1e6);
    else std::snprintf(text, sizeof(text), "%.0fK", value / 1e3);
    return text;
}

}  // namespace

int main(int argc, char** argv) {
    if (argc < 2) {
        std::fprintf(stderr, "usage: dp_official_bench <bench stage dir>\n");
        return 2;
    }
    CountEveryModule();
    const std::filesystem::path stage = argv[1];
    OfficialProto<sercat::Point, gate::sercat_Point>("Point", Record<sercat::Point, dp_official_thrift::Point>(stage, "Point"));
    OfficialProto<sercat::Flat, gate::sercat_Flat>("Flat", Record<sercat::Flat, dp_official_thrift::Flat>(stage, "Flat"));
    Record<sercat::Bundles, dp_official_thrift::Bundles>(stage, "Bundles");
    OfficialProto<sercat::Tree, gate::sercat_Tree>("Tree", Record<sercat::Tree, dp_official_thrift::Tree>(stage, "Tree"));

    const char* records[] = {"Point", "Flat", "Bundles", "Tree"};
    std::printf("| record | codec | bytes | pack ops/s | unpack ops/s | pack heap B | unpack heap B |\n");
    std::printf("|---|---|---:|---:|---:|---:|---:|\n");
    for (const Row& row : g_rows) {
        std::printf("| %s | %s | %zu | %s | %s | %zu | %zu |\n", row.record.c_str(), row.codec.c_str(), row.bytes,
                    Short(row.pack).c_str(), Short(row.unpack).c_str(), row.pack_alloc, row.unpack_alloc);
    }
    std::printf("\n| dppack vs official (pack / unpack speed) | Point | Flat | Bundles | Tree |\n|---|---:|---:|---:|---:|\n");
    for (const char* name : {"TBinaryProtocol (Apache Thrift)", "TCompactProtocol (Apache Thrift)", "protobuf"}) {
        std::printf("| %s |", name);
        for (const char* record : records) {
            const Row* mine = nullptr;
            const Row* other = nullptr;
            for (const Row& row : g_rows) {
                if (row.record != record) continue;
                if (row.codec == "dppack (DeukPack)") mine = &row;
                if (row.codec == name) other = &row;
            }
            if (mine != nullptr && other != nullptr) std::printf(" x%.2f / x%.2f |", mine->pack / other->pack, mine->unpack / other->unpack);
            else std::printf(" |");
        }
        std::printf("\n");
    }
    return 0;
}
