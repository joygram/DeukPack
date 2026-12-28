import type { CanonicalObjectSchema, CanonicalRecord, CanonicalField } from '../contracts/CanonicalObjectSchema';
import { projectCsharpRecord } from '../backend/csharp/CsharpProjector';
import { sqlResultRecords } from './CsharpSqlBackend';
import { quote, planSqlite, type SqliteColumn } from './SqlitePlan';

/** Read managers use the caller's DpSql connection and its generated row mapper. */
export function generateCsharpTableReaders(schema: CanonicalObjectSchema, tableNames?: readonly string[]) {
  const root = projectCsharpRecord(schema.records[0]!).namespaceName;
  const source = `global::${root}.IDpSqlSource`;
  const reader = `global::${root}.DpSql`;
  const roots = sqlResultRecords(schema);
  const declared = new Set(schema.records.map(record => record.qualifiedName));
  if (declared.has([...schema.records[0]!.namespace, 'DpReaderBatch'].join('.')))
    throw new Error('DpReaderBatch collides with a declared row');
  const inbound = new Map<string, { record: CanonicalRecord; field: CanonicalField; target: string }[]>();
  for (const record of schema.records) for (const field of record.fields) {
    for (const link of field.relations ?? []) {
      const links = inbound.get(link.record) ?? [];
      links.push({ record, field, target: link.field });
      inbound.set(link.record, links);
    }
  }
  const plans = planSqlite(schema, tableNames);
  const byRecord = new Map(plans.map(p => [p.record.qualifiedName, p]));
  const tables = plans.map(table => {
    if (!roots.has(table.record)) throw new Error(table.name + ': a read manager needs its entity row mapper');
    const row = projectCsharpRecord(table.record);
    const manager = row.recordName + 'Reader';
    if (declared.has(table.record.qualifiedName + 'Reader'))
      throw new Error(table.name + ': read manager name collides with a declared row');
    const rowType = `global::${row.namespaceName}.${row.recordName}`;
    const methods = new Set<string>();
    const reserve = (name: string) => {
      if (methods.has(name)) throw new Error(table.name + ': duplicate read method ' + name);
      methods.add(name);
    };
    const emit = (name: string, sql: string, columns: readonly SqliteColumn[], one: boolean) => {
      reserve(name);
      const fields = columns.map(column => row.fields.find(field => field.id === column.field.id)!);
      const parameters = fields.map((field, index) => `${field.declaredType} key${index + 1}`);
      const args = fields.map((field, index) => field.isEnum ? `(int)key${index + 1}` : `key${index + 1}`);
      const signature = [source + ' source', ...parameters].join(', ');
      const bindings = ['source', JSON.stringify(sql), ...args].join(', ');
      const result = one ? rowType + '?' : `global::System.Collections.Generic.List<${rowType}>`;
      return `        public static ${result} ${name}(${signature})\n            => ${reader}.Read${one ? 'One' : 'All'}<${rowType}>(${bindings});`;
    };
    const find = emit('Find', table.findSql, table.key, true);
    const all = emit('All', table.selectSql + table.orderSql, [], false);
    const batches: string[] = [];
    const collection = 'global::System.Collections.Generic.';
    const batch = (name: string, columns: readonly SqliteColumn[], one: boolean) => {
      const column = columns[0];
      if (columns.length !== 1 || !column || column.field.type.kind !== 'scalar' ||
          !['INTEGER', 'TEXT'].includes(column.storage)) return;
      const field = row.fields.find(f => f.id === column.field.id)!;
      const key = field.declaredType;
      const flat = name + 'Rows';
      reserve(flat);
      const groupFields = column.field.groupBoundaries;
      let request = ' FROM ' + quote(table.name) + ' d';
      let match = 'd.' + quote(column.name);
      if (groupFields) {
        if (table.key.length !== 1 || table.key[0]!.storage !== 'INTEGER')
          throw new Error(table.name + ': grouped reads require one ordered integer key');
        const pk = quote(table.key[0]!.name);
        const boundary = groupFields.map(name => {
          const col = table.columns.find(c => c.field.schemaName === name)!;
          return col.storage === 'TEXT' ? "trim(" + quote(col.name) + ") <> ''" : quote(col.name) + ' IS NOT NULL';
        }).join(' OR ');
        request += ` JOIN (SELECT ${pk} AS start, LEAD(${pk}) OVER (ORDER BY ${pk}) AS stop, ${quote(column.name)} AS value FROM ${quote(table.name)} WHERE ${boundary}) h ON d.${pk} >= h.start AND (h.stop IS NULL OR d.${pk} < h.stop)`;
        match = 'h.value';
      }
      const head = 'SELECT d.*' + request;
      const order = table.key.map(c => 'd.' + quote(c.name)).join(', ');
      batches.push(`        public static ${collection}List<${rowType}> ${flat}(${source} source, ${collection}IEnumerable<${key}> keys, int pageSize = 500)
            => global::${root}.DpReaderBatch.Request(keys, pageSize, ${JSON.stringify(match)}, (join, args) =>
                ${reader}.ReadAll<${rowType}>(source, ${JSON.stringify(head)} + join + ${JSON.stringify(' ORDER BY requested.column2, ' + order)}, args));`);
      const result = one ? rowType + '?' : collection + 'IReadOnlyList<' + rowType + '>';
      const method = name + 'Many';
      reserve(method);
      const sql = JSON.stringify(table.selectSql + ' WHERE ' + quote(column.name) + ' IN (');
      const suffix = JSON.stringify(')' + (one ? '' : table.orderSql));
      const lookup = one ? 'null' : 'global::System.Array.Empty<' + rowType + '>()';
      const batchType = 'global::' + root + '.DpReaderBatch';
      batches.push(`        public static ${collection}List<${result}> ${method}(${source} source, ${collection}IReadOnlyList<${key}> keys, int pageSize = 500)
            => ${batchType}.${one ? 'Unique' : 'Groups'}<${key}, ${rowType}>(keys, pageSize,
                (slots, args) => ${reader}.Read<${rowType}>(source, ${sql} + slots + ${suffix}, args),
                static row => row.${field.memberName}${column.nullable ? ' ?? throw new global::System.InvalidOperationException("NULL in matched key")' : ''});`);

      for (const owner of inbound.get(table.record.qualifiedName) ?? []) {
        if (owner.target !== column.field.schemaName) continue;
        const parent = projectCsharpRecord(owner.record);
        const member = parent.fields.find(f => f.id === owner.field.id)!;
        const from = 'global::' + parent.namespaceName + '.' + parent.recordName;
        const accessor = 'For' + parent.recordName + member.memberName;
        reserve(accessor);
        const input = collection + 'IReadOnlyList<' + from + '> input';
        const output = collection + 'List<' + result + '>';
        const get = member.isOptional ? `entry.${member.memberName} is {} id ? (true, id) : (false, default!)` : `(true, entry.${member.memberName})`;
        batches.push(`        public static ${output} ${accessor}(${source} source, ${input}, int pageSize = 500)
            => ${batchType}.Resolve<${from}, ${key}, ${result}>(input, static entry => ${get},
                keys => ${method}(source, keys, pageSize), ${lookup});

        public static ${output} ${accessor}(${collection}IReadOnlyDictionary<${key}, ${one ? rowType : result}> index, ${input})
            => ${batchType}.FromIndex<${from}, ${result}>(input, entry =>
                ${member.isOptional ? `entry.${member.memberName} is {} id && ` : ''}index.TryGetValue(${member.isOptional ? 'id' : 'entry.' + member.memberName}, out var value) ? value : ${lookup});`);
      }
    };
    batch('Find', table.key, true);
    const lookups = table.lookups.map(lookup => {
      const name = 'By' + lookup.columns.map(column => row.fields.find(f => f.id === column.field.id)!.memberName).join('');
      batch(name, lookup.columns, lookup.unique);
      return emit(name, lookup.selectSql, lookup.columns, lookup.unique);
    });
    // Join equal targets by role. Independent collections stay separate to avoid multiplying rows.
    const roles = table.columns.flatMap(column => (column.field.relations ?? []).flatMap(link => {
      const target = byRecord.get(link.record);
      if (!target) return [];
      const key = target.columns.find(c => c.field.schemaName === link.field)!;
      const member = row.fields.find(f => f.id === column.field.id)!;
      const model = projectCsharpRecord(target.record);
      const single = (target.key.length === 1 && target.key[0] === key) ||
        target.lookups.some(l => l.unique && l.columns.length === 1 && l.columns[0] === key);
      const optional = column.nullable || column.field.foreignKey !== link;
      return [{column, key, target, single, optional, model, role: 'Via' + member.memberName}];
    }));
    const groups = new Map<string, typeof roles>();
    for (const role of roles) {
      const suffix = role.model.recordName + (role.single ? '' : role.role);
      const group = groups.get(suffix) ?? [];
      group.push(role);
      groups.set(suffix, group);
    }
    const singles = roles.filter(r => r.single);
    if (new Set(singles.map(r => r.target)).size > 1)
      groups.set('', singles.map(r => singles.some(other => other !== r && other.role === r.role)
        ? {...r, role: r.role + r.model.recordName} : r));
    const joins: string[] = [];
    for (const [suffix, group] of groups) {
      const parts = [{target: table, model: row, role: 'Source', optional: false}, ...group];
      const types = parts.map(p => 'global::' + p.model.namespaceName + '.' + p.model.recordName);
      const tuple = '(' + parts.map((p, i) => types[i] + (p.optional ? '? ' : ' ') + p.role).join(', ') + ')';
      const output = collection + 'List<' + tuple + '>';
      const projections: string[] = [], assignments: string[] = [], bindings: string[] = [];
      for (const [i, part] of parts.entries()) {
        const offset = projections.length;
        const presence = offset + part.target.columns.indexOf(part.target.key[0]!);
        const names = part.target.columns.map(c => JSON.stringify(c.name));
        const identity = i > 0 && part.target.key.length === 1 ? presence - offset : -1;
        bindings.push(`var part${i} = new ${reader}.JoinPart<${types[i]}>(${identity}, ${names.join(', ')});`);
        for (const c of part.target.columns) projections.push(`t${i}.${quote(c.name)} AS c${projections.length}`);
        const read = `part${i}.Read(buffer, ${offset})`;
        assignments.push(part.optional ? `buffer[${presence}] is null or global::System.DBNull ? null : ${read}` : read);
      }
      const headers = new Map<SqliteColumn, string>();
      const windows: string[] = [], heads: string[] = [];
      for (const {column} of group) {
        if (!column.field.groupBoundaries || headers.has(column)) continue;
        if (table.key.length !== 1 || table.key[0]!.storage !== 'INTEGER')
          throw new Error(table.name + ': grouped joins require one ordered integer key');
        const id = quote(table.key[0]!.name), alias = 'h' + headers.size;
        const boundary = column.field.groupBoundaries.map(name => {
          const col = table.columns.find(c => c.field.schemaName === name)!;
          return col.storage === 'TEXT' ? "trim(" + quote(col.name) + ") <> ''" : quote(col.name) + ' IS NOT NULL';
        }).join(' OR ');
        windows.push('MAX(CASE WHEN ' + boundary + ' THEN ' + id + ' END) OVER (ORDER BY ' + id + ') AS ' + alias);
        heads.push(' LEFT JOIN ' + quote(table.name) + ' ' + alias + ' ON ' + alias + '.' + id + ' = g.' + alias);
        headers.set(column, alias);
      }
      const from = quote(table.name) + ' t0';
      const pk = quote(table.key[0]!.name);
      const context = windows.length ? ' JOIN (SELECT ' + pk + ' AS rid, ' + windows.join(', ') + ' FROM ' +
        quote(table.name) + ') g ON g.rid = t0.' + pk + heads.join('') : '';
      const sourceKey = (c: SqliteColumn) => (headers.get(c) ?? 't0') + '.' + quote(c.name);
      const sql = 'SELECT ' + projections.join(', ') + ' FROM ' + from + context +
        group.map((r, i) => ` LEFT JOIN ${quote(r.target.name)} t${i+1} ON t${i+1}.${quote(r.key.name)} = ${sourceKey(r.column)}`).join('');
      const order = parts.flatMap((p, i) => p.target.key.map(c => 't' + i + '.' + quote(c.name))).join(', ');
      const ending = suffix ? 'With' + suffix : 'Joined';
      const helper = 'Read' + ending;
      reserve(helper);
      joins.push(`        private static ${output} ${helper}(${source} source, string filter, bool requested, params object?[] args)
        {
            var buffer = new ${reader}.JoinBuffer(${projections.length});
            ${bindings.join('\n            ')}
            return buffer.Read(source, ${JSON.stringify(sql)} + filter + (requested ? " ORDER BY requested.column2, " : " ORDER BY ") + ${JSON.stringify(order)}, args,
                () => (${assignments.join(', ')}));
        }`);
      const joinMethod = (name: string, columns: readonly SqliteColumn[]) => {
        reserve(name + ending);
        const fields = columns.map(c => row.fields.find(f => f.id === c.field.id)!);
        const args = fields.map((f, i) => (f.isEnum ? '(int)' : '') + 'key' + (i+1));
        const signature = [source + ' source', ...fields.map((f, i) => f.declaredType + ' key' + (i+1))];
        const filter = columns.length ? ' WHERE ' + columns.map((c,i) => sourceKey(c) + ' = ?' + (i+1)).join(' AND ') : '';
        joins.push(`        public static ${output} ${name + ending}(${signature.join(', ')})
            => ${helper}(${['source', JSON.stringify(filter), 'false', ...args].join(', ')});`);
        const c = columns[0];
        if (columns.length !== 1 || !c || c.field.type.kind !== 'scalar' || !['INTEGER', 'TEXT'].includes(c.storage)) return;
        const flat = name + 'Rows' + ending;
        reserve(flat);
        joins.push(`        public static ${output} ${flat}(${source} source, ${collection}IEnumerable<${fields[0]!.declaredType}> keys, int pageSize = 500)
            => global::${root}.DpReaderBatch.Request(keys, pageSize, ${JSON.stringify(sourceKey(c))},
                (join, args) => ${helper}(source, join, true, args));`);
      };
      joinMethod('Find', table.key);
      joinMethod('All', []);
      for (const lookup of table.lookups)
        joinMethod('By' + lookup.columns.map(c => row.fields.find(f => f.id === c.field.id)!.memberName).join(''), lookup.columns);
    }
    return `namespace ${row.namespaceName}\n{\n    public static class ${manager}\n    {\n${[find, all, ...lookups, ...batches, ...joins].join('\n\n')}\n    }\n}`;
  });
  const helper = `namespace ${root}
{
    using global::System.Collections.Generic;
    internal static class DpReaderBatch
    {
        internal static List<TRow?> Unique<TKey, TRow>(IReadOnlyList<TKey> keys, int pageSize,
            global::System.Func<string, object?[], IEnumerable<TRow>> fetch,
            global::System.Func<TRow, TKey> key) where TKey : notnull where TRow : class
        {
            var index = new Dictionary<TKey, TRow>();
            foreach (var page in Pages(keys, pageSize))
                foreach (var row in fetch(page.Slots, page.Bindings)) index.Add(key(row), row);
            return FromIndex<TKey, TRow?>(keys, id => index.TryGetValue(id, out var row) ? row : null);
        }

        internal static List<IReadOnlyList<TRow>> Groups<TKey, TRow>(IReadOnlyList<TKey> keys, int pageSize,
            global::System.Func<string, object?[], IEnumerable<TRow>> fetch,
            global::System.Func<TRow, TKey> key) where TKey : notnull
        {
            var index = new Dictionary<TKey, List<TRow>>();
            foreach (var page in Pages(keys, pageSize))
            foreach (var row in fetch(page.Slots, page.Bindings))
            {
                var id = key(row);
                if (!index.TryGetValue(id, out var group)) index.Add(id, group = new List<TRow>());
                group.Add(row);
            }
            return FromIndex<TKey, IReadOnlyList<TRow>>(keys, id =>
                index.TryGetValue(id, out var group) ? group : global::System.Array.Empty<TRow>());
        }

        internal static List<TResult> FromIndex<TInput, TResult>(IReadOnlyList<TInput> input,
            global::System.Func<TInput, TResult> resolve)
        {
            var rows = new List<TResult>(input.Count);
            foreach (var entry in input) rows.Add(resolve(entry));
            return rows;
        }

        internal static List<TResult> Resolve<TInput, TKey, TResult>(IReadOnlyList<TInput> input,
            global::System.Func<TInput, (bool Present, TKey Id)> get,
            global::System.Func<List<TKey>, List<TResult>> read, TResult missing)
        {
            var keys = new List<TKey>(input.Count);
            foreach (var entry in input)
            {
                var key = get(entry);
                if (key.Present) keys.Add(key.Id);
            }
            var values = read(keys);
            if (values.Count == input.Count) return values;
            int i = 0;
            return FromIndex(input, entry => get(entry).Present ? values[i++] : missing);
        }

        internal static global::System.Collections.Generic.List<TRow> Request<TKey, TRow>(
            global::System.Collections.Generic.IEnumerable<TKey> keys, int pageSize, string column,
            global::System.Func<string, object?[], global::System.Collections.Generic.List<TRow>> fetch)
        {
            if (pageSize < 1) throw new global::System.ArgumentOutOfRangeException(nameof(pageSize));
            var rows = new global::System.Collections.Generic.List<TRow>();
            var bindings = new global::System.Collections.Generic.List<object?>();
            var slots = new global::System.Collections.Generic.List<string>();
            void Flush()
            {
                var join = " JOIN (VALUES " + string.Join(",", slots.GetRange(0, bindings.Count)) +
                    ") requested ON requested.column1 = " + column;
                rows.AddRange(fetch(join, bindings.ToArray()));
                bindings.Clear();
            }
            foreach (var key in keys)
            {
                bindings.Add(key);
                if (slots.Count < bindings.Count)
                    slots.Add(global::System.FormattableString.Invariant($"(?{bindings.Count},{slots.Count})"));
                if (bindings.Count == pageSize) Flush();
            }
            if (bindings.Count > 0) Flush();
            return rows;
        }

        internal static global::System.Collections.Generic.IEnumerable<(string Slots, object?[] Bindings)> Pages<TKey>(
            global::System.Collections.Generic.IReadOnlyList<TKey> keys, int pageSize) where TKey : notnull
        {
            if (pageSize < 1) throw new global::System.ArgumentOutOfRangeException(nameof(pageSize));
            var seen = new global::System.Collections.Generic.HashSet<TKey>();
            var bindings = new global::System.Collections.Generic.List<object?>();
            var slots = new global::System.Collections.Generic.List<string>();
            string? fullPageSlots = null;
            for (int i = 0; i < keys.Count; i++)
            {
                if (seen.Add(keys[i]))
                {
                    bindings.Add(keys[i]);
                    if (slots.Count < bindings.Count)
                        slots.Add("?" + bindings.Count.ToString(global::System.Globalization.CultureInfo.InvariantCulture));
                }
                if (bindings.Count == 0 || (bindings.Count < pageSize && i + 1 < keys.Count)) continue;
                var parameters = bindings.Count == pageSize
                    ? fullPageSlots ??= string.Join(",", slots)
                    : string.Join(",", slots.ToArray(), 0, bindings.Count);
                yield return (parameters, bindings.ToArray());
                bindings.Clear();
            }
        }
    }
}`;
  return { artifact: 'db-tables', path: 'dp_table_readers.cs',
    content: '// Generated by DeukPack.\n' +
      '// Join declared relations before iterating. Batch packet keys with ...Many.\n#nullable enable\n\n' + [helper, ...tables].join('\n\n') + '\n' };
}
