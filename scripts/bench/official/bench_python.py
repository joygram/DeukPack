# dppack against the official libraries on CPython: protobuf (google.protobuf, its default backend) and Apache
# Thrift (code the thrift compiler generated, on the pip thrift runtime). Same records, same values: each official
# object is built by reading the bytes our own codec wrote in that library's format.
# Run by scripts/bench/official-python.ts:  python bench_python.py <bench stage src dir> <official dir>
import json
import os
import statistics
import sys
import time
import tracemalloc

stage_src, official, native_home, objects_home = sys.argv[1], sys.argv[2], sys.argv[3], sys.argv[4]
sys.path.insert(0, stage_src)
sys.path.insert(0, os.path.join(official, 'gen-py'))
sys.path.insert(0, native_home)
sys.path.insert(0, objects_home)

from google.protobuf import descriptor_pb2, descriptor_pool, message_factory  # noqa: E402
from google.protobuf.internal import api_implementation  # noqa: E402
import google.protobuf  # noqa: E402
import thrift  # noqa: E402
from thrift.protocol import TBinaryProtocol, TCompactProtocol  # noqa: E402
from thrift.transport import TTransport  # noqa: E402

from dp_ser_pkg import sercat_codec as ours  # noqa: E402
from dp_native_pkg import dp_native  # noqa: E402  (python.native: the Rust codec over the same models)
from serializer import ttypes  # noqa: E402

import dp_native_obj  # noqa: E402  (python native objects: the Rust record itself, no pydantic)

NATIVE = 'dppack native to pydantic (DeukPack, Rust)'
OBJECT = 'dppack native object (DeukPack, Rust)'
OBJECT_READ = 'dppack native object, every field read'
PROTO_READ = 'protobuf, every field read'
_FIELDS = {}


_SCALAR = (int, float, str, bytes, bool, type(None))


def field_names(kind):
    """The field names of a record class (a native object, or a protobuf message), None for any other type."""
    if hasattr(kind, 'model_fields'):
        return list(kind.model_fields)
    if hasattr(kind, 'DESCRIPTOR'):
        return [field.name for field in kind.DESCRIPTOR.fields]
    if hasattr(kind, 'unpack'):
        return [name for name in dir(kind) if not name.startswith('_') and name not in ('pack', 'unpack')]
    return None


def touch(value):
    """Reads every field by attribute, through nested records and collections: one reader for both libraries."""
    kind = type(value)
    # an enum member is an int (enum.IntEnum)
    if kind in _SCALAR or isinstance(value, int):
        return
    names = _FIELDS.get(kind, _SCALAR)
    if names is _SCALAR:
        names = _FIELDS[kind] = field_names(kind)
    if names is not None:
        for name in names:
            touch(getattr(value, name))
    elif isinstance(value, dict):
        for item in value.values():
            touch(item)
    else:
        for item in value:
            touch(item)


touch_object = touch
touch_proto = touch

RECORDS = ('Point', 'Flat', 'Bundles', 'Tree')


def proto_classes():
    """The message classes of official/serializer.pbdesc.json (written from the schema), built in a pool."""
    with open(os.path.join(official, 'serializer.pbdesc.json'), 'r', encoding='utf-8') as handle:
        described = json.load(handle)
    field = descriptor_pb2.FieldDescriptorProto
    file = descriptor_pb2.FileDescriptorProto(name='gate.proto', package='gate', syntax='proto3')
    for enum in described['enums']:
        made = file.enum_type.add(name=enum['name'])
        for value in enum['values']:
            made.value.add(name=value['name'], number=value['number'])
    for message in described['messages']:
        made = file.message_type.add(name=message['name'])
        for item in message['fields']:
            added = made.field.add(name=item['name'], number=item['id'])
            added.label = field.LABEL_REPEATED if item['repeated'] else field.LABEL_OPTIONAL
            kind = item['type']
            if kind['kind'] == 'scalar':
                added.type = field.Type.Value('TYPE_' + kind['proto'].upper())
            else:
                added.type = field.TYPE_ENUM if kind['kind'] == 'enum' else field.TYPE_MESSAGE
                added.type_name = '.gate.' + kind['name']
            if item['optional']:
                added.oneof_index = len(made.oneof_decl)
                added.proto3_optional = True
                made.oneof_decl.add(name='_' + item['name'])
            if item['unpacked']:
                added.options.packed = False
    pool = descriptor_pool.DescriptorPool()
    pool.Add(file)
    return {message['record']: message_factory.GetMessageClass(pool.FindMessageTypeByName('gate.' + message['name']))
            for message in described['messages']}


def rate(work):
    """Calls per second: loops calibrated to 50 ms, median of 7."""
    count = 1
    while True:
        start = time.perf_counter()
        for _ in range(count):
            work()
        if time.perf_counter() - start >= 0.05:
            break
        count *= 2
    samples = []
    for _ in range(7):
        start = time.perf_counter()
        for _ in range(count):
            work()
        samples.append((time.perf_counter() - start) / count)
    return 1.0 / statistics.median(samples)


def allocated(work):
    """Heap bytes one call holds at its peak (the bench host's measure; a C extension's own heap is not traced)."""
    work()
    tracemalloc.start()
    tracemalloc.reset_peak()
    base = tracemalloc.get_traced_memory()[0]
    work()
    peak = tracemalloc.get_traced_memory()[1]
    tracemalloc.stop()
    return max(0, peak - base)


def private_bytes():
    """The process's private memory: what tracemalloc cannot see of a C extension is in it."""
    if sys.platform == 'win32':
        import ctypes
        from ctypes import wintypes

        class Counters(ctypes.Structure):
            _fields_ = [('cb', wintypes.DWORD), ('PageFaultCount', wintypes.DWORD)] + [
                (name, ctypes.c_size_t) for name in (
                    'PeakWorkingSetSize', 'WorkingSetSize', 'QuotaPeakPagedPoolUsage', 'QuotaPagedPoolUsage',
                    'QuotaPeakNonPagedPoolUsage', 'QuotaNonPagedPoolUsage', 'PagefileUsage', 'PeakPagefileUsage',
                    'PrivateUsage')]

        counters = Counters()
        counters.cb = ctypes.sizeof(Counters)
        kernel = ctypes.WinDLL('kernel32')
        kernel.GetCurrentProcess.restype = wintypes.HANDLE
        kernel.K32GetProcessMemoryInfo.argtypes = [wintypes.HANDLE, ctypes.c_void_p, wintypes.DWORD]
        kernel.K32GetProcessMemoryInfo(kernel.GetCurrentProcess(), ctypes.byref(counters), counters.cb)
        return counters.PrivateUsage
    with open('/proc/self/statm', 'r', encoding='ascii') as handle:
        return int(handle.read().split()[5]) * os.sysconf('SC_PAGE_SIZE')


_HELD = []


def retained(work, count):
    """Bytes one result keeps while it is alive: private memory growth over `count` results held, per result.
    The results stay held to the end of the run: memory a freed result left behind would hide the next growth."""
    before = private_bytes()
    _HELD.append([work() for _ in range(count)])
    return max(0, private_bytes() - before) // count


def thrift_pack(obj, protocol):
    buffer = TTransport.TMemoryBuffer()
    obj.write(protocol(buffer))
    return buffer.getvalue()


def thrift_unpack(cls, data, protocol):
    obj = cls()
    obj.read(protocol(TTransport.TMemoryBuffer(data)))
    return obj


def main():
    messages = proto_classes()
    rows = []

    def measure(record, name, pack, unpack_of):
        data = pack()
        unpack = unpack_of(data)
        unpack()
        unpack_rate = rate(unpack)
        # about 40 MB of results at most, and no more than a second or so of calls
        # (a work that returns nothing keeps nothing: no figure for it)
        held = -1 if unpack() is None else retained(unpack, int(max(300, min(20000, 40_000_000 // (len(data) * 12 + 200), unpack_rate))))
        rows.append((record, name, len(data), rate(pack), unpack_rate, allocated(pack), allocated(unpack), held))
        sys.stderr.write('[official] %s %s\n' % (record, name))

    same_wire = []
    for leaf in RECORDS:
        codec = getattr(ours, leaf + 'Codec')
        with open(os.path.join(os.path.dirname(stage_src), 'oracle', 'sercat.%s.filled.seed' % leaf), 'rb') as handle:
            record = codec.unpack(handle.read(), 'dppack')

        def own(format_name):
            measure(leaf, format_name + ' (DeukPack)', lambda: codec.pack(record, format_name),
                    lambda data: lambda: codec.unpack(data, format_name))

        def official_thrift(label, protocol):
            cls = getattr(ttypes, leaf)
            obj = thrift_unpack(cls, codec.pack(record, 'xtbinary'), TBinaryProtocol.TBinaryProtocol)
            measure(leaf, label, lambda: thrift_pack(obj, protocol), lambda data: lambda: thrift_unpack(cls, data, protocol))

        own('dppack')
        model = type(record)
        # both codecs carry the same value (bytes may differ: a set and a map have no order on the wire)
        if dp_native.unpack(model, codec.pack(record, 'dppack'), 'dppack') != record:
            raise SystemExit('%s: the native codec read the python codec\'s bytes to a different record' % leaf)
        if codec.unpack(dp_native.pack(record, 'dppack'), 'dppack') != record:
            raise SystemExit('%s: the python codec read the native codec\'s bytes to a different record' % leaf)
        measure(leaf, NATIVE, lambda: dp_native.pack(record, 'dppack'), lambda data: lambda: dp_native.unpack(model, data, 'dppack'))
        # the native object: no python value is built until an attribute is read
        kind = getattr(dp_native_obj, leaf)
        held = kind.unpack(codec.pack(record, 'dppack'))
        if codec.unpack(held.pack(), 'dppack') != record:
            raise SystemExit('%s: the python codec read the native object\'s bytes to a different record' % leaf)
        measure(leaf, OBJECT, held.pack, lambda data: lambda: kind.unpack(data))
        measure(leaf, OBJECT_READ, held.pack, lambda data: lambda: touch_object(kind.unpack(data)))
        own('xtbinary')
        official_thrift('TBinaryProtocol (Apache Thrift)', TBinaryProtocol.TBinaryProtocol)
        own('xtcompact')
        official_thrift('TCompactProtocol (Apache Thrift)', TCompactProtocol.TCompactProtocol)
        if codec.proto:
            own('xpb')
            cls = messages['sercat.' + leaf]
            message = cls.FromString(codec.pack(record, 'xpb'))
            measure(leaf, 'protobuf', message.SerializeToString, lambda data: lambda: cls.FromString(data))
            measure(leaf, PROTO_READ, message.SerializeToString, lambda data: lambda: touch_proto(cls.FromString(data)))

            for encoder, wire in (('xpb', codec.pack(record, 'xpb')), ('upb', message.SerializeToString())):
                generated = codec.unpack(wire, 'xpb')
                native = dp_native.unpack(model, wire, 'xpb')
                if generated != record or native != generated or cls.FromString(wire) != message:
                    raise ValueError(f'{leaf}: {encoder} cross-decoding mismatch')
                same_wire.append((leaf, encoder, len(wire), rate(lambda: codec.unpack(wire, 'xpb')),
                                  rate(lambda: dp_native.unpack(model, wire, 'xpb')), rate(lambda: cls.FromString(wire))))

                if encoder == 'upb':
                    same_wire.append((leaf, 'upb + read all fields', len(wire),
                                      rate(lambda: touch(codec.unpack(wire, 'xpb'))),
                                      rate(lambda: touch(dp_native.unpack(model, wire, 'xpb'))),
                                      rate(lambda: touch(cls.FromString(wire)))))

    def short(value):
        return '%.2fM' % (value / 1e6) if value >= 1e6 else '%dK' % round(value / 1e3)

    import platform
    from importlib import metadata
    print('CPython %s, protobuf %s (%s backend), thrift %s, median of 7 calibrated loops\n' % (
        platform.python_version(), google.protobuf.__version__, api_implementation.Type(), metadata.version('thrift')))
    print('retained B = private memory one unpacked result keeps while alive (C extension memory included)\n')
    print('| record | codec | bytes | pack ops/s | unpack ops/s | pack heap B | unpack heap B | retained B |')
    print('|---|---|---:|---:|---:|---:|---:|---:|')
    for row in rows:
        print('| %s | %s | %d | %s | %s | %d | %d | %s |' % (
            row[0], row[1], row[2], short(row[3]), short(row[4]), row[5], row[6], '' if row[7] < 0 else str(row[7])))
    for own_name, rivals in (
        ('dppack (DeukPack)', ('TBinaryProtocol (Apache Thrift)', 'TCompactProtocol (Apache Thrift)', 'protobuf')),
        (NATIVE, ('TBinaryProtocol (Apache Thrift)', 'protobuf')),
        (OBJECT, ('TBinaryProtocol (Apache Thrift)', 'protobuf')),
        (OBJECT_READ, (PROTO_READ,)),
    ):
        print('\n| %s vs official (pack / unpack speed) | ' % own_name + ' | '.join(RECORDS) + ' |')
        print('|---|' + '---:|' * len(RECORDS))
        for name in rivals:
            cells = []
            for leaf in RECORDS:
                mine = next(row for row in rows if row[0] == leaf and row[1] == own_name)
                other = next((row for row in rows if row[0] == leaf and row[1] == name), None)
                cells.append('' if other is None else 'x%.2f / x%.2f' % (mine[3] / other[3], mine[4] / other[4]))
            print('| %s | %s |' % (name, ' | '.join(cells)))

    print('\nSame protobuf bytes, decode ops/s. Native marks every model field as set.')
    print('| record | encoder | bytes | generated Pydantic | native Pydantic | upb message |')
    print('|---|---|---:|---:|---:|---:|')
    for leaf, encoder, size, generated, native, upb in same_wire:
        print(f'| {leaf} | {encoder} | {size} | {generated:,.0f} | {native:,.0f} | {upb:,.0f} |')


main()
