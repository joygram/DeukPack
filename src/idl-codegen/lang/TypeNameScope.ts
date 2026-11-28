import type { CanonicalObjectSchema } from '../contracts/CanonicalObjectSchema';
import { toPascalCase, toSnakeCase } from './NamingConvention';

// Two namespaces may declare a type of the same name (thrift: every table's `data`, gplat_define.locale_string and
// meta_define.locale_string). A language without namespaces (one module per type, one codec module) names such a
// type with its namespace: MoItemMetaData in mo_item_meta.data. A name no other namespace declares keeps its
// short form, so schemas without the clash generate as before.

let colliding = new Set<string>();

function split(name: string): { namespace: string[]; leaf: string } {
  const parts = name.replace(/::/g, '.').split('.').filter((part) => part.length > 0);
  return { namespace: parts.slice(0, -1), leaf: parts[parts.length - 1] ?? name };
}

// Binds the scope to one schema; generate() calls it before any backend projects.
export function bindTypeNameScope(schema: CanonicalObjectSchema): void {
  const namespacesByLeaf = new Map<string, Set<string>>();
  for (const item of [...schema.records, ...schema.enums]) {
    const { namespace, leaf } = split(item.qualifiedName);
    const key = toPascalCase(leaf);
    if (!namespacesByLeaf.has(key)) namespacesByLeaf.set(key, new Set());
    namespacesByLeaf.get(key)!.add(namespace.join('.'));
  }
  colliding = new Set([...namespacesByLeaf].filter(([, namespaces]) => namespaces.size > 1).map(([leaf]) => leaf));
  qualifiedByScoped = new Map(
    [...schema.records, ...schema.enums].map((item) => [scopedTypeName(item.qualifiedName), item.qualifiedName] as const),
  );
}

let qualifiedByScoped = new Map<string, string>();

// The module of a type known by its scoped identifier (languages that collect referenced types by identifier).
export function scopedModuleOfType(identifier: string, joiner = '.'): string {
  const qualified = qualifiedByScoped.get(identifier);
  return qualified !== undefined ? scopedModuleName(qualified, joiner) : toSnakeCase(identifier);
}

// A name the language itself defines (TypeScript's String, Python's list) is qualified too: a type of that name
// would shadow the builtin the generated code calls.
const NO_RESERVED: ReadonlySet<string> = new Set();

function clashes(name: string, reserved: ReadonlySet<string>): boolean {
  const { namespace, leaf } = split(name);
  const pascal = toPascalCase(leaf);
  return namespace.length > 0 && (colliding.has(pascal) || reserved.has(pascal));
}

// Type identifier for a qualified name or a type reference (ns.X, ns::X).
export function scopedTypeName(name: string, reserved: ReadonlySet<string> = NO_RESERVED): string {
  const { namespace, leaf } = split(name);
  return clashes(name, reserved) ? [...namespace, leaf].map((part) => toPascalCase(part)).join('') : toPascalCase(leaf);
}

// Module (file stem) for a qualified name or a type reference.
export function scopedModuleName(name: string, joiner = '.', reserved: ReadonlySet<string> = NO_RESERVED): string {
  const { namespace, leaf } = split(name);
  return clashes(name, reserved) ? [...namespace, leaf].map((part) => toSnakeCase(part)).join(joiner) : toSnakeCase(leaf);
}

// An enum member keeps its leading underscores: thrift enums declare both _NONE and NONE (or None).
export function scopedMemberName(schemaName: string): string {
  const leading = /^_*/.exec(schemaName)![0];
  return leading + toPascalCase(schemaName.slice(leading.length));
}
