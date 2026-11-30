// TypeScript declarations (interface, object type alias, enum) → intermediate form.
// The parser is the `typescript` package of the user's project, loaded on use: the CLI does not ship it.
import * as path from 'path';
import { createRequire } from 'module';
import { fieldIdent, scalar, typeIdent, type InferEnum, type InferField, type InferRecord, type InferSchema, type TypeRef } from './model';

type TS = typeof import('typescript');

function loadTypeScript(near: string): TS {
  for (const base of [path.resolve(near), process.cwd(), __dirname]) {
    try {
      return createRequire(path.join(base, 'noop.js'))('typescript') as TS;
    } catch {
      // next place
    }
  }
  throw new Error('reading .ts needs the typescript package: npm i -D typescript in your project');
}

export function fromTypeScript(file: string, text: string): InferSchema {
  const ts = loadTypeScript(path.dirname(file));
  const source = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true, ts.ScriptKind.TS);
  const records: InferRecord[] = [];
  const enums: InferEnum[] = [];
  const declared = new Set<string>();
  source.forEachChild((node) => {
    if (ts.isInterfaceDeclaration(node) || ts.isTypeAliasDeclaration(node) || ts.isEnumDeclaration(node)) declared.add(node.name.text);
  });

  const typeOf = (node: import('typescript').TypeNode | undefined, where: string): { type: TypeRef; nullable: boolean; note?: string } => {
    if (!node) throw new Error(`${file}: ${where} has no type annotation`);
    if (ts.isParenthesizedTypeNode(node)) return typeOf(node.type, where);
    if (ts.isUnionTypeNode(node)) {
      const empty = (one: import('typescript').TypeNode) => one.kind === ts.SyntaxKind.UndefinedKeyword
        || (ts.isLiteralTypeNode(one) && one.literal.kind === ts.SyntaxKind.NullKeyword);
      const rest = node.types.filter((one) => !empty(one));
      if (rest.every((one) => ts.isLiteralTypeNode(one) && ts.isStringLiteral(one.literal))) {
        return { type: scalar('string'), nullable: rest.length < node.types.length, note: `string literal union ${rest.map((one) => one.getText(source)).join(' | ')}; make an enum if it is closed` };
      }
      if (rest.length !== 1) throw new Error(`${file}: ${where} is a union of ${rest.length} types; .deuk has no unions`);
      return { ...typeOf(rest[0], where), nullable: true };
    }
    if (ts.isArrayTypeNode(node)) {
      const item = typeOf(node.elementType, `${where}[]`);
      return { type: { kind: 'list', of: item.type }, nullable: false, ...(item.note ? { note: item.note } : {}) };
    }
    if (ts.isTypeLiteralNode(node) && node.members.length === 1 && ts.isIndexSignatureDeclaration(node.members[0]!)) {
      const index = node.members[0];
      const key = typeOf(index.parameters[0]?.type, `${where} key`);
      return { type: { kind: 'map', key: key.type, value: typeOf(index.type, `${where} value`).type }, nullable: false };
    }
    if (ts.isTypeLiteralNode(node)) {
      const name = typeIdent(where);
      declareRecord(name, node.members, where);
      return { type: { kind: 'ref', name }, nullable: false };
    }
    if (ts.isTypeReferenceNode(node)) {
      const name = node.typeName.getText(source);
      const args = node.typeArguments ?? [];
      if ((name === 'Array' || name === 'ReadonlyArray' || name === 'Set') && args.length === 1) {
        return { type: { kind: 'list', of: typeOf(args[0], `${where}[]`).type }, nullable: false };
      }
      if ((name === 'Record' || name === 'Map') && args.length === 2) {
        return { type: { kind: 'map', key: typeOf(args[0], `${where} key`).type, value: typeOf(args[1], `${where} value`).type }, nullable: false };
      }
      if (name === 'Uint8Array' || name === 'Buffer') return { type: scalar('binary'), nullable: false };
      if (name === 'Date') return { type: scalar('string'), nullable: false, note: 'Date kept as an ISO string' };
      if (name === 'bigint') return { type: scalar('int64'), nullable: false };
      if (!declared.has(name)) throw new Error(`${file}: ${where} uses ${name}, which this file does not declare; pass its file too`);
      return { type: { kind: 'ref', name }, nullable: false };
    }
    switch (node.kind) {
      case ts.SyntaxKind.StringKeyword: return { type: scalar('string'), nullable: false };
      case ts.SyntaxKind.BooleanKeyword: return { type: scalar('bool'), nullable: false };
      case ts.SyntaxKind.BigIntKeyword: return { type: scalar('int64'), nullable: false };
      case ts.SyntaxKind.NumberKeyword: return { type: scalar('double'), nullable: false, note: 'TS number; use int32 or int64 if it is always whole' };
      default: throw new Error(`${file}: ${where} has type ${node.getText(source)}, which .deuk cannot carry`);
    }
  };

  const declareRecord = (name: string, members: import('typescript').NodeArray<import('typescript').TypeElement>, where: string): void => {
    const fields: InferField[] = [];
    records.push({ name, fields, from: file });
    for (const member of members) {
      if (!ts.isPropertySignature(member)) throw new Error(`${file}: ${where} has a member that is not a property (${member.getText(source)})`);
      const key = member.name.getText(source).replace(/^['"]|['"]$/g, '');
      const ident = fieldIdent(key);
      const told = typeOf(member.type, `${name} ${key}`);
      const note = [ident.note, told.note].filter(Boolean).join('; ');
      fields.push({ name: ident.name, type: told.type, optional: Boolean(member.questionToken) || told.nullable, ...(note ? { note } : {}) });
    }
  };

  source.forEachChild((node) => {
    if (ts.isInterfaceDeclaration(node)) {
      if (node.heritageClauses?.length) throw new Error(`${file}: interface ${node.name.text} extends another; flatten it or write extends in .deuk`);
      declareRecord(node.name.text, node.members, node.name.text);
    } else if (ts.isTypeAliasDeclaration(node) && ts.isTypeLiteralNode(node.type)) {
      declareRecord(node.name.text, node.type.members, node.name.text);
    } else if (ts.isEnumDeclaration(node)) {
      let next = 0;
      const members = node.members.map((member) => {
        const init = member.initializer;
        if (init && ts.isNumericLiteral(init)) next = Number(init.text);
        else if (init) throw new Error(`${file}: enum ${node.name.text} has a non-numeric member; .deuk enums are integers`);
        return { name: member.name.getText(source), value: next++ };
      });
      enums.push({ name: node.name.text, members, from: file });
    }
  });
  if (records.length === 0 && enums.length === 0) throw new Error(`${file}: no interface, object type or enum found`);
  return { records, enums };
}
