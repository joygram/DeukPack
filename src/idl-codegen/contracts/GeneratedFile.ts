export type IdlArtifactKind =
  | 'deukpack-record'
  | 'deukpack-enum'
  | 'deukpack-shared'
  | 'deukpack-observe';

export interface GeneratedFile {
  readonly artifact: IdlArtifactKind;
  readonly path: string;
  readonly content: string;
}

export interface IdlGenerationRequest {
  readonly language: string;
  readonly outputRoot: string;
  readonly schema: import('./CanonicalObjectSchema').CanonicalObjectSchema;
}

export interface IdlGenerationResult {
  readonly language: string;
  readonly files: readonly GeneratedFile[];
}
