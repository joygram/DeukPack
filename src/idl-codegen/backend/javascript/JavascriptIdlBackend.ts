import { objectTransfers } from '../../contracts/ObjectTransfer';
import * as path from 'path';
import type { GeneratedFile, IdlGenerationRequest } from '../../contracts/GeneratedFile';
import type { IdlBackend } from '../IdlBackendRegistry';
import type { IdlManifest } from '../IdlManifest';
import { assertManifestComplete, requireManifestEntry } from '../IdlManifest';
import { StrictTemplateRenderer } from '../StrictTemplateRenderer';
import {
  JAVASCRIPT_LANGUAGE_KEY,
  projectJavascriptEnum,
  projectJavascriptObservation,
  projectJavascriptRecord,
} from './JavascriptProjector';
import { joinModuleFiles } from '../typescript/TypescriptIdlBackend';

export function createJavascriptManifest(templateRoot: string): IdlManifest {
  const manifest: IdlManifest = {
    language: JAVASCRIPT_LANGUAGE_KEY,
    templateDir: path.join(templateRoot, JAVASCRIPT_LANGUAGE_KEY),
    entries: [
      { artifact: 'deukpack-record', templateFile: 'dp_record.js.hbs' },
      { artifact: 'deukpack-enum', templateFile: 'dp_enum.js.hbs' },
      { artifact: 'deukpack-observe', templateFile: 'dp_observe.js.hbs' },
      { artifact: 'deukpack-shared', templateFile: 'dp_shared.js.hbs' },
    ],
  };

  assertManifestComplete(manifest);
  return manifest;
}

export class JavascriptIdlBackend implements IdlBackend {
  readonly language = JAVASCRIPT_LANGUAGE_KEY;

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
      path: 'dp_shared.js',
      content: this.renderer.render(this.manifest, requireManifestEntry(this.manifest, 'deukpack-shared'), {}),
    });

    // One objects file per IDL source file (SERIALIZER_CONTRACT "생성 단위"): its enums, then its records.
    const recordContexts = request.schema.records.map(projectJavascriptRecord);
    const enumContexts = request.schema.enums.map(projectJavascriptEnum);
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
      files.push({ artifact: 'deukpack-record', path: `${module}.js`, content: joinModuleFiles(module, contents, moduleOf) });
    }

    const observeEntry = requireManifestEntry(this.manifest, 'deukpack-observe');
    files.push({
      artifact: 'deukpack-observe',
      path: 'dp_observe.js',
      content: joinModuleFiles(
        'dp_observe',
        [this.renderer.render(this.manifest, observeEntry, projectJavascriptObservation(request.schema))],
        moduleOf,
      ),
    });

    return files;
  }
}
