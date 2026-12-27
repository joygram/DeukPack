import { objectTransfers } from '../../contracts/ObjectTransfer';
import { sqlResultRecords } from '../../database/CsharpSqlBackend';
import { packedColumn } from '../../database/SqlitePlan';
import * as path from 'path';
import type { GeneratedFile, IdlGenerationRequest } from '../../contracts/GeneratedFile';
import type { IdlBackend } from '../IdlBackendRegistry';
import type { IdlManifest } from '../IdlManifest';
import { assertManifestComplete, requireManifestEntry } from '../IdlManifest';
import { StrictTemplateRenderer } from '../StrictTemplateRenderer';
import {
  CSHARP_LANGUAGE_KEY,
  projectCsharpEnum,
  projectCsharpObservation,
  projectCsharpRecord,
  projectCsharpSqlRecord,
} from './CsharpProjector';

export function createCsharpManifest(templateRoot: string): IdlManifest {
  const manifest: IdlManifest = {
    language: CSHARP_LANGUAGE_KEY,
    templateDir: path.join(templateRoot, CSHARP_LANGUAGE_KEY),
    entries: [
      { artifact: 'deukpack-record', templateFile: 'dp_record.cs.hbs' },
      { artifact: 'deukpack-enum', templateFile: 'dp_enum.cs.hbs' },
      { artifact: 'deukpack-shared', templateFile: 'dp_shared.cs.hbs' },
      { artifact: 'deukpack-observe', templateFile: 'dp_observe.cs.hbs' },
    ],
  };

  assertManifestComplete(manifest);
  return manifest;
}

// Several rendered declarations as one file: the file-level usings each one opens with go first, once.
function joinCsharpFiles(parts: readonly string[]): string {
  const usings = new Set<string>();
  const bodies = parts.map((part) => {
    const lines = part.split(/\r?\n/);
    let at = 0;
    while (at < lines.length && (lines[at]!.startsWith('using ') || lines[at]!.trim() === '')) {
      if (lines[at]!.startsWith('using ')) usings.add(lines[at]!);
      at += 1;
    }
    return lines.slice(at).join('\n').trimEnd();
  });
  return `${[...usings].join('\n')}\n\n${bodies.join('\n\n')}\n`;
}

export class CsharpIdlBackend implements IdlBackend {
  readonly language = CSHARP_LANGUAGE_KEY;

  constructor(
    private readonly manifest: IdlManifest,
    private readonly renderer: StrictTemplateRenderer,
    private readonly sqlColumns = false,
  ) {}

  generate(request: IdlGenerationRequest): readonly GeneratedFile[] {
    const transfer = objectTransfers(request.schema);
    const recordEntry = requireManifestEntry(this.manifest, 'deukpack-record');
    const enumEntry = requireManifestEntry(this.manifest, 'deukpack-enum');
    const sharedEntry = requireManifestEntry(this.manifest, 'deukpack-shared');
    const files: GeneratedFile[] = [];

    const firstRecord = request.schema.records[0];
    if (!firstRecord) {
      throw new Error('[csharp] schema declares no record; shared types have no namespace');
    }
    // Shared types live in the first record's namespace; every record and enum file brings them in with a using.
    const sharedNamespace = projectCsharpRecord(firstRecord).namespaceName;
    files.push({
      artifact: 'deukpack-shared',
      path: 'dp_shared.cs',
      content: this.renderer.render(this.manifest, sharedEntry, {
        namespaceName: sharedNamespace,
      }),
    });

    // One objects file per IDL source file (SERIALIZER_CONTRACT "생성 단위"): its enums, then its records.
    const modules = new Map<string, string[]>();
    const add = (module: string, content: string): void => {
      const parts = modules.get(module) ?? [];
      parts.push(content);
      modules.set(module, parts);
    };
    for (const source of request.schema.enums) {
      const context = projectCsharpEnum(source);
      add(source.sourceModule, this.renderer.render(this.manifest, enumEntry, { ...context, sharedNamespace }));
    }
    const results = this.sqlColumns ? sqlResultRecords(request.schema) : undefined;
    for (const record of request.schema.records) {
      const sqlColumns = results?.has(record) ?? false;
      const context = sqlColumns ? projectCsharpSqlRecord(record) : projectCsharpRecord(record);
      add(record.sourceModule, this.renderer.render(this.manifest, recordEntry, transfer.project({
        ...context, sharedNamespace, sqlColumns,
        fields: sqlColumns ? context.fields.map((field, index) => {
          const raw = record.fields[index]!;
          const cell = raw.attributes.neutral.some(t => /^storage:/i.test(t))
            ? packedColumn(raw, request.schema.records, record.qualifiedName) : undefined;
          return { ...field, packed: !!cell, json: cell?.format === 'dpjson', format: cell?.format ?? '' };
        }) : context.fields,
      })));
    }
    for (const [module, parts] of modules) {
      files.push({ artifact: 'deukpack-record', path: `${module}.cs`, content: joinCsharpFiles(parts) });
    }

    const observeEntry = requireManifestEntry(this.manifest, 'deukpack-observe');
    files.push({
      artifact: 'deukpack-observe',
      path: 'dp_observe_main.cs',
      content: this.renderer.render(
        this.manifest,
        observeEntry,
        projectCsharpObservation(request.schema),
      ),
    });

    return files;
  }
}
