// Several rendered C++ declarations as one file of their IDL module (SERIALIZER_CONTRACT "생성 단위").
//
// Each part was rendered as its own file: an include guard, its includes, its body, and maybe includes placed after
// its body (a record reached only through a sequence, so records in a cycle compile in either order). Joined:
//   - one guard (headers only); system includes once; other includes once
//   - an include of a header that now lives in this file is dropped; parts are ordered so a part follows the parts
//     it included before its body (a member held by value needs the complete type)
//   - an include of a header that now lives in another module's file includes that file, before the bodies or after
//     them as the part had it
export interface CppPart {
  // the header this part was rendered as (`<outputModule>.hpp`, `<outputModule>.codec.hpp`); none for a source
  readonly header?: string;
  readonly content: string;
}

const INCLUDE = /^#include\s+([<"])([^>"]+)[>"]\s*$/;

export function joinCppFiles(
  self: string,
  parts: readonly CppPart[],
  // a header some part was rendered as → the joined file that now holds it
  fileOfHeader: ReadonlyMap<string, string>,
  options: { readonly guard?: string; readonly first?: readonly string[] } = {},
): string {
  const system = new Set<string>();
  const local: string[] = [...(options.first ?? [])];
  const before = new Set<string>();
  const after = new Set<string>();
  const bodies = new Map<number, string>();
  const needs = new Map<number, Set<number>>();
  const partOfHeader = new Map<string, number>();
  parts.forEach((part, index) => {
    if (part.header) partOfHeader.set(part.header, index);
  });

  parts.forEach((part, index) => {
    const lines = part.content.split(/\r?\n/);
    // the part's own guard: `#ifndef G` / `#define G` first, `#endif  // G` last
    let first = 0;
    let last = lines.length;
    while (first < last && lines[first]!.trim() === '') first += 1;
    if (lines[first]?.startsWith('#ifndef ') && lines[first + 1]?.startsWith('#define ')) {
      first += 2;
      while (last > first && lines[last - 1]!.trim() === '') last -= 1;
      if (lines[last - 1]?.startsWith('#endif')) last -= 1;
    }
    const body: string[] = [];
    let closed = false;
    const deps = new Set<number>();
    for (const line of lines.slice(first, last)) {
      if (line.startsWith('}  // namespace')) closed = true;
      const include = INCLUDE.exec(line);
      if (!include) {
        body.push(line);
        continue;
      }
      const [, quote, header] = include;
      if (quote === '<') {
        system.add(header!);
        continue;
      }
      const file = fileOfHeader.get(header!);
      if (file === undefined) {
        if (!local.includes(header!)) local.push(header!);
        continue;
      }
      if (file === self) {
        const owner = partOfHeader.get(header!);
        if (!closed && owner !== undefined && owner !== index) deps.add(owner);
        continue;
      }
      (closed ? after : before).add(file);
    }
    bodies.set(index, body.join('\n').trim());
    needs.set(index, deps);
  });

  // parts after the parts they hold by value; a cycle (impossible by value) keeps declaration order
  const order: number[] = [];
  const state = new Map<number, 'visiting' | 'done'>();
  const visit = (index: number): void => {
    if (state.get(index)) return;
    state.set(index, 'visiting');
    for (const dep of [...needs.get(index)!].sort((a, b) => a - b)) visit(dep);
    state.set(index, 'done');
    order.push(index);
  };
  parts.forEach((_part, index) => visit(index));

  const head = [
    ...[...system].sort().map((header) => `#include <${header}>`),
    ...local.map((header) => `#include "${header}"`),
    ...[...before].sort().map((file) => `#include "${file}"`),
  ];
  const tail = [...after].filter((file) => !before.has(file)).sort().map((file) => `#include "${file}"`);
  const text = [head.join('\n'), ...order.map((index) => bodies.get(index)!), tail.join('\n')].filter((block) => block.length > 0);
  if (!options.guard) return `${text.join('\n\n')}\n`;
  return `#ifndef ${options.guard}\n#define ${options.guard}\n\n${text.join('\n\n')}\n\n#endif  // ${options.guard}\n`;
}

// A module name as an include guard.
export function guardOf(file: string): string {
  return `DP_${file.replace(/[^A-Za-z0-9]/g, '_').toUpperCase()}`;
}
