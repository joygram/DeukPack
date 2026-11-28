import * as path from 'path';
import type { CanonicalObjectSchema } from '../../contracts/CanonicalObjectSchema';
import type { GeneratedFile, IdlGenerationRequest } from '../../contracts/GeneratedFile';
import type { IdlBackend } from '../../backend/IdlBackendRegistry';
import { StrictTemplateRenderer } from '../../backend/StrictTemplateRenderer';
import type { SerializerBackend, SerializerGeneratedFile } from '../SerializerPlan';
import { projectRustCodec, RUST_CODEC_MODULE, RUST_MODEL_MODULE, RUST_RUNTIME_MODULE } from './RustCodecProjector';

export const RUST_LANGUAGE_KEY = 'rust';

function manifestOf(templateRoot: string): { language: string; templateDir: string } {
  return { language: RUST_LANGUAGE_KEY, templateDir: path.join(templateRoot, RUST_LANGUAGE_KEY) };
}

// Records and enums: one module file, a nested `pub mod` per schema namespace.
export class RustIdlBackend implements IdlBackend {
  readonly language = RUST_LANGUAGE_KEY;

  constructor(
    private readonly templateRoot: string,
    private readonly renderer: StrictTemplateRenderer,
  ) {}

  generate(request: IdlGenerationRequest): readonly GeneratedFile[] {
    const context = projectRustCodec(request.schema);
    return [
      {
        artifact: 'deukpack-record',
        path: `${RUST_MODEL_MODULE}.rs`,
        content: this.renderer.render(manifestOf(this.templateRoot), { templateFile: 'dp_model.rs.hbs' }, context),
      },
      // one file per IDL source file, included by dp_model.rs
      ...context.files
        .filter((file) => file.path.endsWith('.model.rs'))
        .map((file) => ({ artifact: 'deukpack-record' as const, path: file.path, content: file.content })),
    ];
  }
}

export class RustSerializerBackend implements SerializerBackend {
  readonly language = RUST_LANGUAGE_KEY;

  constructor(
    private readonly templateRoot: string,
    private readonly renderer: StrictTemplateRenderer,
  ) {}

  generate(schema: CanonicalObjectSchema): readonly SerializerGeneratedFile[] {
    const context = projectRustCodec(schema);
    const render = (templateFile: string): string =>
      this.renderer.render(manifestOf(this.templateRoot), { templateFile }, context);
    return [
      { artifact: 'ser-runtime', path: `${RUST_RUNTIME_MODULE}.rs`, content: render('ser_runtime.rs.hbs') },
      { artifact: 'ser-codec', path: `${RUST_CODEC_MODULE}.rs`, content: render('ser_codec.rs.hbs') },
      // one file per IDL source file, included by dp_codec.rs
      ...context.files
        .filter((file) => file.path.endsWith('.codec.rs'))
        .map((file) => ({ artifact: 'ser-codec' as const, path: file.path, content: file.content })),
      { artifact: 'ser-gate-host', path: 'dp_gate_diff.rs', content: render('ser_gate_diff.rs.hbs') },
      { artifact: 'ser-gate-host', path: 'main.rs', content: render('ser_gate_host.rs.hbs') },
      { artifact: 'ser-bench-host', path: 'bench_main.rs', content: render('ser_bench_host.rs.hbs') },
    ];
  }
}
