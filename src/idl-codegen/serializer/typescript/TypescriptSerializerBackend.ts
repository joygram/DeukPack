import * as path from 'path';
import type { CanonicalObjectSchema } from '../../contracts/CanonicalObjectSchema';
import { StrictTemplateRenderer } from '../../backend/StrictTemplateRenderer';
import type { SerializerBackend, SerializerGeneratedFile } from '../SerializerPlan';
import { projectTypescriptCodec, TS_RUNTIME_MODULE } from './TypescriptCodecProjector';

export const TYPESCRIPT_SERIALIZER_LANGUAGE_KEY = 'typescript';

export class TypescriptSerializerBackend implements SerializerBackend {
  readonly language = TYPESCRIPT_SERIALIZER_LANGUAGE_KEY;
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
    const context = projectTypescriptCodec(schema);
    const render = (templateFile: string, data: object = context): string =>
      this.renderer.render(this.manifest, { templateFile }, data);

    // One codec file per IDL source file (SERIALIZER_CONTRACT "생성 단위"), and its gate-only comparison beside it.
    const perModule = context.modules.flatMap((module) => [
      { artifact: 'ser-codec' as const, path: `${module.module}.codec.ts`, content: render('ser_codec.ts.hbs', { ...context, ...module }) },
      { artifact: 'ser-gate-host' as const, path: `${module.module}.diff.ts`, content: render('ser_gate_diff.ts.hbs', { ...context, ...module }) },
    ]);
    return [
      { artifact: 'ser-runtime', path: `${TS_RUNTIME_MODULE}.ts`, content: render('ser_runtime.ts.hbs') },
      { artifact: 'ser-file', path: 'dp_file.ts', content: render('ser_file.ts.hbs') },
      ...perModule,
      { artifact: 'ser-gate-host', path: 'ser_gate_host.ts', content: render('ser_gate_host.ts.hbs') },
      { artifact: 'ser-bench-host', path: 'ser_bench_host.ts', content: render('ser_bench_host.ts.hbs') },
    ];
  }
}
