import * as path from 'path';
import type { CanonicalObjectSchema } from '../../contracts/CanonicalObjectSchema';
import { StrictTemplateRenderer } from '../../backend/StrictTemplateRenderer';
import type { SerializerBackend, SerializerGeneratedFile } from '../SerializerPlan';
import { projectCsharpCodec, CS_RUNTIME_FILE } from './CsharpCodecProjector';

export const CSHARP_SERIALIZER_LANGUAGE_KEY = 'csharp';

export class CsharpSerializerBackend implements SerializerBackend {
  readonly language = CSHARP_SERIALIZER_LANGUAGE_KEY;
  private readonly manifest: { language: string; templateDir: string };

  constructor(
    templateRoot: string,
    private readonly renderer: StrictTemplateRenderer,
  ) {
    this.manifest = {
      language: this.language,
      templateDir: path.join(templateRoot, this.language),
    };
  }

  generate(schema: CanonicalObjectSchema): readonly SerializerGeneratedFile[] {
    const context = projectCsharpCodec(schema);
    const render = (templateFile: string, data: object = context): string =>
      this.renderer.render(this.manifest, { templateFile }, data);

    // One codec file per IDL source file (SERIALIZER_CONTRACT "생성 단위"), and its gate-only comparison beside it.
    const modules = new Map<string, (typeof context.records)[number][]>();
    for (const record of context.records) {
      const list = modules.get(record.sourceModule) ?? [];
      list.push(record);
      modules.set(record.sourceModule, list);
    }
    const perModule = [...modules].flatMap(([module, records]) => [
      { artifact: 'ser-codec' as const, path: `${module}.codec.cs`, content: render('ser_codec.cs.hbs', { ...context, records }) },
      { artifact: 'ser-gate-host' as const, path: `${module}.diff.cs`, content: render('ser_gate_diff.cs.hbs', { ...context, records }) },
    ]);
    return [
      { artifact: 'ser-runtime', path: `${CS_RUNTIME_FILE}.cs`, content: render('ser_runtime.cs.hbs') },
      ...perModule,
      { artifact: 'ser-gate-host', path: 'ser_gate_host.cs', content: render('ser_gate_host.cs.hbs') },
      { artifact: 'ser-bench-host', path: 'ser_bench_host.cs', content: render('ser_bench_host.cs.hbs') },
    ];
  }
}
