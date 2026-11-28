import * as path from 'path';
import type { CanonicalObjectSchema } from '../../contracts/CanonicalObjectSchema';
import { StrictTemplateRenderer } from '../../backend/StrictTemplateRenderer';
import type { SerializerBackend, SerializerGeneratedFile } from '../SerializerPlan';
import { projectPythonCodec, PY_RUNTIME_MODULE, type PythonBind } from './PythonCodecProjector';

export const PYTHON_SERIALIZER_LANGUAGE_KEY = 'python';

export class PythonSerializerBackend implements SerializerBackend {
  readonly language = PYTHON_SERIALIZER_LANGUAGE_KEY;
  private readonly manifest: { language: string; templateDir: string };

  constructor(
    templateRoot: string,
    private readonly renderer: StrictTemplateRenderer,
    // the caller's own pydantic models in place of generated objects
    private readonly bind?: PythonBind,
  ) {
    this.manifest = {
      language: this.language,
      templateDir: path.join(templateRoot, this.language),
    };
  }

  generate(schema: CanonicalObjectSchema): readonly SerializerGeneratedFile[] {
    const context = projectPythonCodec(schema, this.bind);
    const render = (templateFile: string, data: object = context): string =>
      this.renderer.render(this.manifest, { templateFile }, data);

    // One codec module per IDL source file (SERIALIZER_CONTRACT "생성 단위"); the gate-only comparison is one module.
    return [
      { artifact: 'ser-runtime', path: `${PY_RUNTIME_MODULE}.py`, content: render('ser_runtime.py.hbs') },
      ...context.modules.map((module) => ({
        artifact: 'ser-codec' as const,
        path: `${module.module}_codec.py`,
        content: render('ser_codec.py.hbs', { ...context, ...module }),
      })),
      { artifact: 'ser-gate-host', path: 'dp_gate_diff.py', content: render('ser_gate_diff.py.hbs') },
      { artifact: 'ser-gate-host', path: 'ser_gate_host.py', content: render('ser_gate_host.py.hbs') },
      { artifact: 'ser-bench-host', path: 'ser_bench_host.py', content: render('ser_bench_host.py.hbs') },
    ];
  }
}
