import * as path from 'path';
import type { CanonicalObjectSchema } from '../../contracts/CanonicalObjectSchema';
import { StrictTemplateRenderer } from '../../backend/StrictTemplateRenderer';
import type { CppAllocatorMode } from '../../backend/cpp/CppContext';
import { guardOf, joinCppFiles, type CppPart } from '../../backend/cpp/CppJoin';
import type { SerializerBackend, SerializerGeneratedFile } from '../SerializerPlan';
import { CPP_CODEC_HEADER, CPP_RUNTIME_HEADER, CPP_RUNTIME_SOURCE, projectCppCodec } from './CppCodecProjector';

export const CPP_SERIALIZER_LANGUAGE_KEY = 'cpp';

export class CppSerializerBackend implements SerializerBackend {
  readonly language = CPP_SERIALIZER_LANGUAGE_KEY;
  private readonly manifest: { language: string; templateDir: string };

  constructor(
    templateRoot: string,
    private readonly renderer: StrictTemplateRenderer,
    // 'pmr' emits a codec that fills std::pmr records in place, and a gate host that reads over an arena.
    private readonly allocator: CppAllocatorMode = 'std',
  ) {
    this.manifest = {
      language: this.language,
      templateDir: path.join(templateRoot, this.language),
    };
  }

  generate(schema: CanonicalObjectSchema): readonly SerializerGeneratedFile[] {
    const context = projectCppCodec(schema, this.allocator);
    const render = (templateFile: string): string =>
      this.renderer.render(this.manifest, { templateFile }, context);

    // One codec header and one codec source per IDL source file (SERIALIZER_CONTRACT "생성 단위"); each record's
    // DpWrite / DpRead is over the abstract writer / reader. The format writers and readers are the runtime source,
    // compiled once.
    const byModule = new Map<string, { header: CppPart[]; source: CppPart[]; diff: CppPart[] }>();
    const fileOfHeader = new Map<string, string>();
    for (const record of context.records) {
      const recordContext = { ...context, record };
      const renderRecord = (templateFile: string): string =>
        this.renderer.render(this.manifest, { templateFile }, recordContext);
      const module = byModule.get(record.sourceModule) ?? { header: [], source: [], diff: [] };
      module.header.push({ header: `${record.codecFile}.hpp`, content: renderRecord('ser_record_codec.hpp.hbs') });
      module.source.push({ content: renderRecord('ser_record_codec.cpp.hbs') });
      // gate only: the in-memory comparison the gate host checks round trips with
      module.diff.push({ content: renderRecord('ser_record_diff.cpp.hbs') });
      byModule.set(record.sourceModule, module);
      fileOfHeader.set(`${record.codecFile}.hpp`, `${record.sourceModule}.codec.hpp`);
      fileOfHeader.set(record.recordHeader, `${record.sourceModule}.hpp`);
    }
    for (const enumHeader of context.enumHeaders) fileOfHeader.set(enumHeader.header, `${enumHeader.sourceModule}.hpp`);
    const perModule = [...byModule].flatMap(([module, parts]) => [
      {
        artifact: 'ser-codec' as const,
        path: `${module}.codec.hpp`,
        content: joinCppFiles(`${module}.codec.hpp`, parts.header, fileOfHeader, { guard: guardOf(`${module}.codec.hpp`) }),
      },
      { artifact: 'ser-codec' as const, path: `${module}.codec.cpp`, content: joinCppFiles(`${module}.codec.cpp`, parts.source, fileOfHeader) },
      { artifact: 'ser-gate-host' as const, path: `${module}.diff.cpp`, content: joinCppFiles(`${module}.diff.cpp`, parts.diff, fileOfHeader) },
    ]);
    return [
      { artifact: 'ser-runtime', path: CPP_RUNTIME_HEADER, content: render('ser_runtime.hpp.hbs') },
      { artifact: 'ser-runtime', path: CPP_RUNTIME_SOURCE, content: render('ser_runtime.cpp.hbs') },
      {
        artifact: 'ser-codec',
        path: CPP_CODEC_HEADER,
        content: joinCppFiles(CPP_CODEC_HEADER, [{ content: render('ser_codec.hpp.hbs') }], fileOfHeader),
      },
      ...perModule,
      { artifact: 'ser-gate-host', path: 'dp_gate_diff.hpp', content: render('ser_gate_diff.hpp.hbs') },
      { artifact: 'ser-gate-host', path: 'ser_gate_host.cpp', content: render('ser_gate_host.cpp.hbs') },
      { artifact: 'ser-bench-host', path: 'ser_bench_host.cpp', content: render('ser_bench_host.cpp.hbs') },
    ];
  }
}
