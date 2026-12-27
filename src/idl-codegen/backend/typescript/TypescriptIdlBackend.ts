import { objectTransfers } from '../../contracts/ObjectTransfer';
import * as path from 'path';
import type {
  GeneratedFile,
  IdlGenerationRequest,
} from '../../contracts/GeneratedFile';
import type { IdlBackend } from '../IdlBackendRegistry';
import type { IdlManifest } from '../IdlManifest';
import { assertManifestComplete, requireManifestEntry } from '../IdlManifest';
import { StrictTemplateRenderer } from '../StrictTemplateRenderer';
import {
  projectTypescriptEnum,
  projectTypescriptObservation,
  projectTypescriptRecord,
  TYPESCRIPT_LANGUAGE_KEY,
} from './TypescriptProjector';

export function createTypescriptManifest(templateRoot: string): IdlManifest {
  const manifest: IdlManifest = {
    language: TYPESCRIPT_LANGUAGE_KEY,
    templateDir: path.join(templateRoot, TYPESCRIPT_LANGUAGE_KEY),
    entries: [
      { artifact: 'deukpack-record', templateFile: 'dp_record.ts.hbs' },
      { artifact: 'deukpack-enum', templateFile: 'dp_enum.ts.hbs' },
      { artifact: 'deukpack-observe', templateFile: 'dp_observe.ts.hbs' },
      { artifact: 'deukpack-shared', templateFile: 'dp_shared.ts.hbs' },
    ],
  };

  assertManifestComplete(manifest);
  return manifest;
}

// `import { A, B } from './module'` (TypeScript) or `... from './module.js'` (JavaScript)
const IMPORT_LINE = /^import (type )?\{ ([^}]*) \} from '\.\/([^']+?)(\.js)?';$/;

// Several rendered declarations as one module file. Their imports are merged at the top: a per-declaration module
// (`./<outputModule>`) becomes the file of the IDL module that declares it, and imports of this file are dropped.
// Shared with the JavaScript backend, whose rendered files have the same import lines.
export function joinModuleFiles(module: string, contents: readonly string[], moduleOf: ReadonlyMap<string, string>): string {
  const imports = new Map<string, { typeOnly: boolean; names: Set<string> }>();
  let extension = '';
  const bodies = contents.map((content) => {
    const lines = content.split(/\r?\n/);
    const body: string[] = [];
    for (const line of lines) {
      const found = IMPORT_LINE.exec(line);
      if (!found) {
        body.push(line);
        continue;
      }
      if (found[4]) extension = found[4];
      const target = moduleOf.get(found[3]!) ?? found[3]!;
      if (target === module) continue;
      const key = `${found[1] ? 'type ' : ''}${target}`;
      const entry = imports.get(key) ?? { typeOnly: Boolean(found[1]), names: new Set<string>() };
      for (const name of found[2]!.split(',').map((part) => part.trim()).filter(Boolean)) entry.names.add(name);
      imports.set(key, entry);
    }
    return body.join('\n').trim();
  });
  const head = [...imports]
    .sort(([a], [b]) => (a < b ? -1 : 1))
    .map(([key, entry]) => `import ${entry.typeOnly ? 'type ' : ''}{ ${[...entry.names].sort().join(', ')} } from './${key.replace(/^type /, '')}${extension}';`);
  return `${head.join('\n')}\n\n${bodies.join('\n\n')}\n`;
}

export class TypescriptIdlBackend implements IdlBackend {
  readonly language = TYPESCRIPT_LANGUAGE_KEY;

  constructor(
    private readonly manifest: IdlManifest,
    private readonly renderer: StrictTemplateRenderer,
  ) {}

  generate(request: IdlGenerationRequest): readonly GeneratedFile[] {
    const transfer = objectTransfers(request.schema);
    const recordEntry = requireManifestEntry(this.manifest, 'deukpack-record');
    const enumEntry = requireManifestEntry(this.manifest, 'deukpack-enum');
    const files: GeneratedFile[] = [];

    const recordContexts = request.schema.records.map(projectTypescriptRecord);
    const enumContexts = request.schema.enums.map(projectTypescriptEnum);

    files.push({
      artifact: 'deukpack-shared',
      path: 'dp_shared.ts',
      content: this.renderer.render(this.manifest, requireManifestEntry(this.manifest, 'deukpack-shared'), {}),
    });

    // One objects file per IDL source file (SERIALIZER_CONTRACT "생성 단위"): its enums, then its records.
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
      files.push({ artifact: 'deukpack-record', path: `${module}.ts`, content: joinModuleFiles(module, contents, moduleOf) });
    }

    const observeEntry = requireManifestEntry(this.manifest, 'deukpack-observe');
    files.push({
      artifact: 'deukpack-observe',
      path: 'dp_observe.ts',
      content: joinModuleFiles(
        'dp_observe',
        [this.renderer.render(this.manifest, observeEntry, projectTypescriptObservation(request.schema))],
        moduleOf,
      ),
    });

    return files;
  }
}
