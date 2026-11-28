import * as path from 'path';
import type { CanonicalObjectSchema } from '../../contracts/CanonicalObjectSchema';
import { StrictTemplateRenderer } from '../../backend/StrictTemplateRenderer';
import type { SerializerBackend, SerializerGeneratedFile } from '../SerializerPlan';
import { projectJavascriptCodec, JS_RUNTIME_MODULE } from './JavascriptCodecProjector';

export const JAVASCRIPT_SERIALIZER_LANGUAGE_KEY = 'javascript';

export class JavascriptSerializerBackend implements SerializerBackend {
  readonly language = JAVASCRIPT_SERIALIZER_LANGUAGE_KEY;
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
    const context = projectJavascriptCodec(schema);
    const render = (templateFile: string, data: object = context): string =>
      this.renderer.render(this.manifest, { templateFile }, data);

    // One codec file per IDL source file (SERIALIZER_CONTRACT "생성 단위"), and its gate-only comparison beside it.
    const perModule = context.modules.flatMap((module) => [
      { artifact: 'ser-codec' as const, path: `${module.module}.codec.js`, content: render('ser_codec.js.hbs', { ...context, ...module }) },
      { artifact: 'ser-gate-host' as const, path: `${module.module}.diff.js`, content: render('ser_gate_diff.js.hbs', { ...context, ...module }) },
    ]);
    return [
      { artifact: 'ser-runtime', path: `${JS_RUNTIME_MODULE}.js`, content: render('ser_runtime.js.hbs') },
      { artifact: 'ser-file', path: 'dp_file.js', content: render('ser_file.js.hbs') },
      ...perModule,
      { artifact: 'ser-gate-host', path: 'ser_gate_host.js', content: render('ser_gate_host.js.hbs') },
      { artifact: 'ser-bench-host', path: 'ser_bench_host.js', content: render('ser_bench_host.js.hbs') },
    ];
  }
}
