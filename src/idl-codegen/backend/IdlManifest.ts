import type { IdlArtifactKind } from '../contracts/GeneratedFile';

export interface IdlManifestEntry {
  readonly artifact: IdlArtifactKind;
  readonly templateFile: string;
}

export interface IdlManifest {
  readonly language: string;
  readonly templateDir: string;
  readonly entries: readonly IdlManifestEntry[];
}

export class IdlManifestError extends Error {
  constructor(message: string) {
    super(`[idl-manifest] ${message}`);
    this.name = 'IdlManifestError';
  }
}

const REQUIRED_ARTIFACTS: readonly IdlArtifactKind[] = [
  'deukpack-record',
  'deukpack-enum',
  'deukpack-observe',
];

export function requireManifestEntry(
  manifest: IdlManifest,
  artifact: IdlArtifactKind,
): IdlManifestEntry {
  const matches = manifest.entries.filter((entry) => entry.artifact === artifact);

  if (matches.length === 0) {
    throw new IdlManifestError(
      `${manifest.language}: no entry declares artifact ${artifact}`,
    );
  }
  if (matches.length > 1) {
    throw new IdlManifestError(
      `${manifest.language}: artifact ${artifact} is declared ${matches.length} times`,
    );
  }

  return matches[0]!;
}

export function assertManifestComplete(manifest: IdlManifest): void {
  for (const artifact of REQUIRED_ARTIFACTS) {
    requireManifestEntry(manifest, artifact);
  }

  const templateFiles = manifest.entries.map((entry) => entry.templateFile);
  const duplicated = templateFiles.filter(
    (file, index) => templateFiles.indexOf(file) !== index,
  );
  if (duplicated.length > 0) {
    throw new IdlManifestError(
      `${manifest.language}: template ${duplicated[0]} is declared by more than one artifact`,
    );
  }
}
