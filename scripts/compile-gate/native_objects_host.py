# Gate host of the python native objects (dp_native_obj): reads the oracle's bytes into objects, writes them back,
# rebuilds each object from its own attributes, and feeds the malformed inputs.
# Run by native-objects-gate.ts:  python native_objects_host.py <stage>
import gc
import json
import os
import sys

stage = sys.argv[1]
sys.path.insert(0, stage)

import dp_native_obj  # noqa: E402


def emit(line):
    sys.stdout.buffer.write((line + '\n').encode('utf-8'))


def read_file(path):
    with open(path, 'rb') as handle:
        return handle.read()


def arena(kind, fields, seed, untouched, fields_of):
    """A record read from bytes lies in an arena its objects share: the life of that arena, and leaving it."""
    # members outlive their holder, and the memory the holder's arena had is taken again by other reads
    alive = kind.unpack(seed)
    members = [getattr(alive, field) for field in fields]
    del alive
    gc.collect()
    churn = [kind.unpack(seed) for _ in range(40)]
    del churn
    if kind(**dict(zip(fields, members))).pack() != untouched:
        return 'members after their holder differ'
    # a change to a read object: every field set to its own value leaves the same record
    changed = kind.unpack(seed)
    for field in fields:
        setattr(changed, field, getattr(changed, field))
    if changed.pack() != untouched or changed != kind.unpack(seed):
        return 'a read object set to its own values differs'
    # a change to a held member is the holder's
    holder = kind.unpack(seed)
    for field in fields:
        value = getattr(holder, field)
        for item in (value if isinstance(value, list) else [value]):
            for name in fields_of.get(type(item).__name__, ()) if hasattr(type(item), 'unpack') else ():
                setattr(item, name, getattr(item, name))
    if holder.pack() != untouched:
        return 'a holder whose members were set to their own values differs'
    return 'ok'


def main():
    oracle = os.path.join(stage, 'oracle')
    out = os.path.join(stage, 'out')
    os.makedirs(out, exist_ok=True)
    with open(os.path.join(stage, 'manifest.json'), 'r', encoding='utf-8') as handle:
        manifest = json.load(handle)
    total = 0
    fields_of = {record['class']: record['fields'] for record in manifest['records']}
    for record in manifest['records']:
        name = record['name']
        kind = getattr(dp_native_obj, record['class'])
        # control: the two seeded cases hold different values, so == must tell them apart where they differ
        filled = kind.unpack(read_file(os.path.join(oracle, name + '.filled.seed')))
        sparse = kind.unpack(read_file(os.path.join(oracle, name + '.sparse.seed')))
        emit('control\t' + name + '\t' + ('ok' if filled == sparse else 'differs'))
        for case_name in record['cases']:
            seed = read_file(os.path.join(oracle, name + '.' + case_name + '.seed'))
            held = kind.unpack(seed)
            # every attribute read, a new object built from those values: the getters and setters carry the record
            untouched = held.pack()
            rebuilt = kind(**{field: getattr(held, field) for field in record['fields']})
            same = rebuilt == held and rebuilt.pack() == held.pack() == untouched
            # a held record, or a list of them, is the holder's own object: the same one on every read
            for field in record['fields']:
                value = getattr(held, field)
                if hasattr(type(value), 'unpack') or (isinstance(value, list) and value and hasattr(type(value[0]), 'unpack')):
                    same = same and getattr(held, field) is value
            emit('attr\t' + name + '.' + case_name + '\t' + ('ok' if same else 'differs'))
            emit('arena\t' + name + '.' + case_name + '\t' + arena(kind, record['fields'], seed, untouched, fields_of))
            for format_name in record['formats']:
                stem = name + '.' + case_name + '.' + format_name
                with open(os.path.join(out, stem), 'wb') as handle:
                    handle.write(held.pack(format_name))
                back = kind.unpack(read_file(os.path.join(oracle, stem)), format_name)
                emit('read\t' + stem + '\t' + ('ok' if back == held else 'differs'))
                total += 2
        for entry in record['malformed']:
            verdict = 'accepted'
            try:
                kind.unpack(read_file(os.path.join(oracle, 'malformed', entry)), entry[entry.rfind('.') + 1:])
            except ValueError:
                verdict = 'protocol-error'
            except Exception as error:  # noqa: BLE001
                verdict = 'other-error ' + repr(error)
            emit('malformed\t' + entry + '\t' + verdict)
    emit('done\t' + str(total))


main()
