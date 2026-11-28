import * as fs from 'fs';
import * as path from 'path';
import Handlebars from 'handlebars';

export interface TemplateManifestRef {
  readonly language: string;
  readonly templateDir: string;
}

export interface TemplateEntryRef {
  readonly templateFile: string;
}

export class TemplateRenderError extends Error {
  constructor(message: string) {
    super(`[template] ${message}`);
    this.name = 'TemplateRenderError';
  }
}

export class StrictTemplateRenderer {
  private readonly compiled = new Map<string, HandlebarsTemplateDelegate>();
  private readonly engine: typeof Handlebars;

  constructor() {
    this.engine = Handlebars.create();
  }

  render(
    manifest: TemplateManifestRef,
    entry: TemplateEntryRef,
    context: unknown,
  ): string {
    const templatePath = path.join(manifest.templateDir, entry.templateFile);
    const template = this.compile(templatePath);

    try {
      return template(context, { helpers: {}, partials: {} });
    } catch (cause) {
      throw new TemplateRenderError(
        `${manifest.language}/${entry.templateFile}: ${(cause as Error).message}`,
      );
    }
  }

  private compile(templatePath: string): HandlebarsTemplateDelegate {
    const cached = this.compiled.get(templatePath);
    if (cached) {
      return cached;
    }

    if (!fs.existsSync(templatePath)) {
      throw new TemplateRenderError(`template not found: ${templatePath}`);
    }

    const source = fs.readFileSync(templatePath, 'utf8');
    const template = this.engine.compile(source, {
      strict: true,
      noEscape: true,
      preventIndent: true,
    });

    this.compiled.set(templatePath, template);
    return template;
  }
}
