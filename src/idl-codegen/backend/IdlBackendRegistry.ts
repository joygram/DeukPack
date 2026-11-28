import type {
  GeneratedFile,
  IdlGenerationRequest,
} from '../contracts/GeneratedFile';

export interface IdlBackend {
  readonly language: string;
  generate(request: IdlGenerationRequest): readonly GeneratedFile[];
}

export class UnsupportedBackendError extends Error {
  constructor(language: string, supported: readonly string[]) {
    super(
      `[idl-registry] unsupported backend: ${language}. registered: ${
        supported.length > 0 ? supported.join(', ') : '(none)'
      }`,
    );
    this.name = 'UnsupportedBackendError';
  }
}

export class DuplicateBackendError extends Error {
  constructor(language: string) {
    super(`[idl-registry] backend already registered: ${language}`);
    this.name = 'DuplicateBackendError';
  }
}

export class IdlBackendRegistry {
  private readonly backends = new Map<string, IdlBackend>();

  register(backend: IdlBackend): void {
    if (this.backends.has(backend.language)) {
      throw new DuplicateBackendError(backend.language);
    }
    this.backends.set(backend.language, backend);
  }

  require(language: string): IdlBackend {
    const backend = this.backends.get(language);
    if (!backend) {
      throw new UnsupportedBackendError(language, [...this.backends.keys()]);
    }
    return backend;
  }

  registeredLanguages(): readonly string[] {
    return [...this.backends.keys()].sort();
  }
}
