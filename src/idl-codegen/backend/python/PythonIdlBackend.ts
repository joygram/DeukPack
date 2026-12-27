import { objectTransfers } from '../../contracts/ObjectTransfer';
import * as path from 'path';
import type { GeneratedFile, IdlGenerationRequest } from '../../contracts/GeneratedFile';
import type { IdlBackend } from '../IdlBackendRegistry';
import type { IdlManifest } from '../IdlManifest';
import { assertManifestComplete, requireManifestEntry } from '../IdlManifest';
import { StrictTemplateRenderer } from '../StrictTemplateRenderer';
import {
  projectPythonEnum,
  projectPythonObservation,
  projectPythonRecord,
  PYTHON_LANGUAGE_KEY,
} from './PythonProjector';

export function createPythonManifest(templateRoot: string): IdlManifest {
  const manifest: IdlManifest = {
    language: PYTHON_LANGUAGE_KEY,
    templateDir: path.join(templateRoot, PYTHON_LANGUAGE_KEY),
    entries: [
      { artifact: 'deukpack-record', templateFile: 'dp_record.py.hbs' },
      { artifact: 'deukpack-enum', templateFile: 'dp_enum.py.hbs' },
      { artifact: 'deukpack-observe', templateFile: 'dp_observe.py.hbs' },
      { artifact: 'deukpack-shared', templateFile: 'dp_shared.py.hbs' },
    ],
  };

  assertManifestComplete(manifest);
  return manifest;
}

const RELATIVE_IMPORT = /^from \.(\w+) import (.+?)(\s+# noqa: E402)?$/;

// Several rendered declarations as one module. `from __future__` first; other top-level imports once, at the top;
// relative imports of other declarations last (records may refer to each other in a cycle), with a per-declaration
// module (`.<outputModule>`) rewritten to the module of the IDL file that declares it, and this module's own dropped.
export function joinPythonModules(
  module: string,
  contents: readonly string[],
  moduleOf: ReadonlyMap<string, string>,
  relativeLast = true,
): string {
  const future = new Set<string>();
  const head = new Set<string>();
  const tail = new Map<string, Set<string>>();
  const bodies = contents.map((content) => {
    const body: string[] = [];
    for (const line of content.split(/\r?\n/)) {
      if (line.startsWith('from __future__')) {
        future.add(line);
        continue;
      }
      const relative = RELATIVE_IMPORT.exec(line);
      if (relative && relative[1] !== 'dp_shared') {
        const target = moduleOf.get(relative[1]!) ?? relative[1]!;
        if (target === module) continue;
        const names = tail.get(target) ?? new Set<string>();
        for (const name of relative[2]!.split(',').map((part) => part.trim()).filter(Boolean)) names.add(name);
        tail.set(target, names);
        continue;
      }
      if (line.startsWith('from ') || line.startsWith('import ')) {
        head.add(line);
        continue;
      }
      body.push(line);
    }
    return body.join('\n').trim();
  });
  const imports = [...tail]
    .sort(([a], [b]) => (a < b ? -1 : 1))
    .map(([target, names]) => `from .${target} import ${[...names].sort().join(', ')}${relativeLast ? '  # noqa: E402' : ''}`);
  if (!relativeLast) return [...future, '', ...head, ...imports, '', '', bodies.join('\n\n\n'), ''].join('\n');
  return [
    ...future,
    '',
    ...head,
    '',
    '',
    bodies.join('\n\n\n'),
    '',
    '',
    '# Imported last: records may refer to each other in a cycle; every use above is an annotation or a later call.',
    ...imports,
    '',
  ].join('\n');
}

export class PythonIdlBackend implements IdlBackend {
  readonly language = PYTHON_LANGUAGE_KEY;

  constructor(
    private readonly manifest: IdlManifest,
    private readonly renderer: StrictTemplateRenderer,
  ) {}

  generate(request: IdlGenerationRequest): readonly GeneratedFile[] {
    const transfer = objectTransfers(request.schema);
    const recordEntry = requireManifestEntry(this.manifest, 'deukpack-record');
    const enumEntry = requireManifestEntry(this.manifest, 'deukpack-enum');
    const files: GeneratedFile[] = [];

    files.push({
      artifact: 'deukpack-shared',
      path: 'dp_shared.py',
      content: this.renderer.render(this.manifest, requireManifestEntry(this.manifest, 'deukpack-shared'), {}),
    });

    // One objects module per IDL source file (SERIALIZER_CONTRACT "생성 단위"): its enums, then its records.
    const recordContexts = request.schema.records.map(projectPythonRecord);
    const enumContexts = request.schema.enums.map(projectPythonEnum);
    const moduleOf = new Map<string, string>([
      ...recordContexts.map((context) => [context.outputModule, context.sourceModule] as const),
      ...enumContexts.map((context) => [context.outputModule, context.sourceModule] as const),
    ]);
    const parts = new Map<string, string[]>();
    const add = (module: string, content: string): void => {
      parts.set(module, [...(parts.get(module) ?? []), content]);
    };
    for (const context of enumContexts) add(context.sourceModule, this.renderer.render(this.manifest, enumEntry, context));
    for (const context of recordContexts) add(context.sourceModule, this.renderer.render(this.manifest, recordEntry, transfer.project(context)));
    for (const [module, contents] of parts) {
      files.push({ artifact: 'deukpack-record', path: `${module}.py`, content: joinPythonModules(module, contents, moduleOf) });
    }

    const observeEntry = requireManifestEntry(this.manifest, 'deukpack-observe');
    files.push({
      artifact: 'deukpack-observe',
      path: 'dp_observe.py',
      content: joinPythonModules(
        'dp_observe',
        [this.renderer.render(this.manifest, observeEntry, projectPythonObservation(request.schema))],
        moduleOf,
        false,
      ),
    });

    return files;
  }
}
