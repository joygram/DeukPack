import { objectTransfers } from '../../contracts/ObjectTransfer';
import * as path from 'path';
import type { GeneratedFile, IdlGenerationRequest } from '../../contracts/GeneratedFile';
import type { IdlBackend } from '../IdlBackendRegistry';
import type { IdlManifest } from '../IdlManifest';
import { assertManifestComplete, requireManifestEntry } from '../IdlManifest';
import { StrictTemplateRenderer } from '../StrictTemplateRenderer';
import type { CppAllocatorMode } from './CppContext';
import { guardOf, joinCppFiles, type CppPart } from './CppJoin';
import {
  CPP_LANGUAGE_KEY,
  projectCppEnum,
  projectCppObservation,
  projectCppRecord,
} from './CppProjector';

export function createCppManifest(templateRoot: string): IdlManifest {
  const manifest: IdlManifest = {
    language: CPP_LANGUAGE_KEY,
    templateDir: path.join(templateRoot, CPP_LANGUAGE_KEY),
    entries: [
      { artifact: 'deukpack-record', templateFile: 'dp_record.hpp.hbs' },
      { artifact: 'deukpack-enum', templateFile: 'dp_enum.hpp.hbs' },
      { artifact: 'deukpack-shared', templateFile: 'dp_shared.hpp.hbs' },
      { artifact: 'deukpack-observe', templateFile: 'dp_observe.cpp.hbs' },
    ],
  };

  assertManifestComplete(manifest);
  return manifest;
}

export class CppIdlBackend implements IdlBackend {
  readonly language = CPP_LANGUAGE_KEY;

  constructor(
    private readonly manifest: IdlManifest,
    private readonly renderer: StrictTemplateRenderer,
    // 'std' emits plain std containers; 'pmr' emits allocator-aware records over std::pmr containers.
    private readonly allocator: CppAllocatorMode = 'std',
  ) {}

  generate(request: IdlGenerationRequest): readonly GeneratedFile[] {
    const transfer = objectTransfers(request.schema);
    const recordEntry = requireManifestEntry(this.manifest, 'deukpack-record');
    const enumEntry = requireManifestEntry(this.manifest, 'deukpack-enum');
    const sharedEntry = requireManifestEntry(this.manifest, 'deukpack-shared');
    const files: GeneratedFile[] = [];

    const firstRecord = request.schema.records[0];
    if (!firstRecord) {
      throw new Error('[cpp] schema declares no record; shared types have no namespace');
    }
    const firstContext = projectCppRecord(firstRecord, this.allocator);
    files.push({
      artifact: 'deukpack-shared',
      path: 'dp_shared.hpp',
      content: this.renderer.render(this.manifest, sharedEntry, {
        namespaceName: firstContext.namespaceName,
        guardMacro: `${firstContext.guardMacro.replace(/_[A-Z0-9]+_HPP_?$/, '')}_DP_SHARED_HPP`,
        pmr: this.allocator === 'pmr',
      }),
    });

    // One objects header per IDL source file (SERIALIZER_CONTRACT "생성 단위"): its enums and records, each
    // after what it holds by value.
    const parts = new Map<string, CppPart[]>();
    const fileOfHeader = new Map<string, string>();
    const add = (module: string, part: CppPart): void => {
      parts.set(module, [...(parts.get(module) ?? []), part]);
      fileOfHeader.set(part.header!, `${module}.hpp`);
    };
    for (const source of request.schema.enums) {
      const context = projectCppEnum(source);
      add(source.sourceModule, {
        header: `${context.outputModule}.hpp`,
        content: this.renderer.render(this.manifest, enumEntry, context),
      });
    }
    for (const record of request.schema.records) {
      const context = projectCppRecord(record, this.allocator);
      add(record.sourceModule, {
        header: `${context.outputModule}.hpp`,
        // a record in the shared namespace itself needs no using of it (MSVC C4515 on every source that includes it)
        content: this.renderer.render(this.manifest, recordEntry, {
          ...transfer.project(context),
          sharedNamespace: firstContext.namespaceName,
          usesSharedNamespace: context.namespaceName !== firstContext.namespaceName,
        }),
      });
    }
    for (const [module, moduleParts] of parts) {
      files.push({
        artifact: 'deukpack-record',
        path: `${module}.hpp`,
        content: joinCppFiles(`${module}.hpp`, moduleParts, fileOfHeader, { guard: guardOf(`${module}.hpp`) }),
      });
    }

    const observeEntry = requireManifestEntry(this.manifest, 'deukpack-observe');
    files.push({
      artifact: 'deukpack-observe',
      path: 'dp_observe.cpp',
      content: joinCppFiles(
        'dp_observe.cpp',
        [{ content: this.renderer.render(this.manifest, observeEntry, projectCppObservation(request.schema, this.allocator)) }],
        fileOfHeader,
      ),
    });

    return files;
  }
}
