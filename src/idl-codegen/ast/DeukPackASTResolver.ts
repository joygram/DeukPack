/**
 * DeukPack AST Resolver & Validator — SSOT-aligned.
 *
 * Ticket 740 정정: DeukPackType union 폐기에 따라 본 모듈도 SSOT(DpSchemaField) 직접 처리로 재작성.
 *
 * 책임:
 *   - extends resolution (parent record fields 병합)
 *   - schema validation (duplicate field id, enum value 등)
 *   - schema 내 unresolved identifier(`recordType`/`enumType`)를 namespace/using 으로 resolve
 */

import { DeukPackAST, DeukPackEnum, DeukPackRecord, DeukPackError } from '../types/DeukPackASTTypes';
import { parseDeukNumericLiteral } from '../core/parseDeukNumericLiteral';
import { type DpSchemaField, DpWireType, makeDpRecordSchema } from '../core-types/DeukProtocolCore';
import { fqnShortName } from '../lang/NamingConvention';

export class DeukPackASTResolver {
  private static namespaceFromQualifiedName(name: string | undefined): string | undefined {
    if (!name) return undefined;
    const idx = name.lastIndexOf('::');
    return idx >= 0 ? name.slice(0, idx) : undefined;
  }

  /** Field id of the header a `messageHeader` declaration gives every message of its namespace. */
  private static readonly MESSAGE_HEADER_FIELD_ID = 31000;

  /**
   * Messages, once every file is merged:
   *   - `messageHeader ns.Header` adds `31000> optional Header msgInfo` to every message of its namespace
   *   - the numbered messages of a namespace make its enum `MsgId` (member = message name, value = number)
   */
  static resolveMessages(ast: DeukPackAST): void {
    const namespaceOf = (name: string): string => DeukPackASTResolver.namespaceFromQualifiedName(name) ?? '';
    const messages = ast.records.filter((record) => record.declarationKind === 'message');

    const headerByNamespace = new Map<string, string>();
    for (const header of ast.messageHeaders ?? []) {
      const type = header.type.replace(/\./g, '::');
      const declared = headerByNamespace.get(header.namespace);
      if (declared !== undefined && declared !== type) {
        throw new Error(`namespace ${header.namespace}: two message headers — ${declared} and ${type}`);
      }
      headerByNamespace.set(header.namespace, type);
    }
    for (const message of messages) {
      const header = headerByNamespace.get(namespaceOf(message.name));
      if (header === undefined) continue;
      const id = DeukPackASTResolver.MESSAGE_HEADER_FIELD_ID;
      message.fields.push({
        id,
        name: 'msgInfo',
        schema: { id, name: 'msgInfo', wireType: DpWireType.Struct, recordType: header },
        required: false,
        presence: 'optional',
      });
      message.dpSchema = makeDpRecordSchema(message.name, message.fields.map((field) => field.schema));
    }

    const declaredNames = new Set([...ast.records, ...ast.enums, ...ast.typedefs].map((one) => one.name));
    const enumByNamespace = new Map<string, DeukPackEnum>();
    for (const message of messages) {
      const number = message.annotations?.['msgId'];
      if (number === undefined) continue;
      const namespace = namespaceOf(message.name);
      let ids = enumByNamespace.get(namespace);
      if (!ids) {
        const name = namespace ? `${namespace}::MsgId` : 'MsgId';
        if (declaredNames.has(name)) {
          throw new Error(`${name} is declared, and is also the enum made from the namespace's message numbers`);
        }
        ids = { name, values: {} };
        if (message.sourceFile !== undefined) ids.sourceFile = message.sourceFile;
        enumByNamespace.set(namespace, ids);
        ast.enums.push(ids);
      }
      const value = parseDeukNumericLiteral(number);
      const member = fqnShortName(message.name);
      const taken = Object.keys(ids.values).find((other) => ids.values[other] === value);
      if (taken !== undefined) {
        throw new Error(`message number ${number} is given to both ${taken} and ${member} in ${ids.name}`);
      }
      if (member in ids.values) throw new Error(`message ${message.name} is declared twice`);
      ids.values[member] = value;
    }
  }

  /**
   * Resolve struct extends: prepend parent fields into child (flat merge).
   * Multi-level inheritance, field ID collision throws.
   */
  static resolveExtends(ast: DeukPackAST): void {
    if (ast._extendsResolved) return;

    const byName = new Map<string, DeukPackRecord>();
    for (const s of ast.records) byName.set(s.name, s);

    const lookupParent = (child: DeukPackRecord, parentName: string): DeukPackRecord | undefined => {
      const direct = byName.get(parentName);
      if (direct) return direct;

      const namespace = DeukPackASTResolver.namespaceFromQualifiedName(child.name);
      if (namespace) {
        const qualified = byName.get(`${namespace}::${parentName}`);
        if (qualified) return qualified;
      }

      const short = fqnShortName(parentName);
      const matches = ast.records.filter((r) => fqnShortName(r.name) === short);
      if (matches.length === 1) return matches[0];
      if (matches.length > 1) {
        throw new Error(
          `record ${child.name} extends ambiguous type '${parentName}': ${matches.map((r) => r.name).join(', ')}`,
        );
      }
      return undefined;
    };

    const resolved = new Set<string>();
    const resolving = new Set<string>();

    const resolve = (s: DeukPackRecord) => {
      if (resolved.has(s.name)) return;
      if (resolving.has(s.name)) throw new Error(`Circular extends: ${s.name}`);
      if (!s.extends) {
        resolved.add(s.name);
        return;
      }

      resolving.add(s.name);

      const parentName = s.extends;
      const parent = lookupParent(s, parentName);
      if (!parent) throw new Error(`record ${s.name} extends unknown type '${parentName}'`);

      resolve(parent);
      s.resolvedParent = parent.name;

      const childIds = new Set(s.fields.map((f) => f.id));
      for (const pf of parent.fields) {
        if (childIds.has(pf.id)) {
          throw new Error(`Field ID ${pf.id} in parent '${parent.name}' collides with field in '${s.name}'`);
        }
      }

      s.fields = [...parent.fields, ...s.fields];
      // dpSchema 재구성 — 병합된 fields의 schema 슬롯으로 새 record schema 생성
      s.dpSchema = makeDpRecordSchema(s.name, s.fields.map((f) => f.schema));
      resolving.delete(s.name);
      resolved.add(s.name);
    };

    for (const s of ast.records) resolve(s);
    ast._extendsResolved = true;
  }

  /**
   * Validate: duplicate field id, duplicate enum value.
   */
  static validateSchema(ast: DeukPackAST): DeukPackError[] {
    const errors: DeukPackError[] = [];

    for (const recordDef of ast.records) {
      const fieldIds = new Set<number>();
      for (const field of recordDef.fields) {
        if (fieldIds.has(field.id)) {
          errors.push({
            message: `Duplicate field ID ${field.id} in record ${recordDef.name}`,
            line: 0, column: 0, file: '', severity: 'error',
          });
        }
        fieldIds.add(field.id);
      }
    }

    // Two enum members may share a value: thrift and protobuf (allow_alias) both declare such aliases.

    return errors;
  }

  /**
   * Schema 내 recordType/enumType 슬롯의 unresolved identifier를 namespace/using으로 resolve.
   * builder가 본문 파싱 시점에 알 수 없었던 후행 record/enum 참조도 본 단계에서 해소된다.
   */
  static resolveTypeNames(ast: DeukPackAST): void {
    const allQualifiedNames = new Set<string>();
    for (const s of ast.records) allQualifiedNames.add(s.name);
    for (const e of ast.enums) allQualifiedNames.add(e.name);
    for (const t of ast.typedefs) allQualifiedNames.add(t.name);

    // const 선언 → value 맵. 필드 defaultValue가 const 이름과 일치하면 const value로 인라인한다.
    // (IDL `total_counter = DEFAULT_COUNTER` 등 — const 식별자를 실제 값으로 해소.)
    // const value 자체가 또 다른 const 이름일 수 있어 cycle guard로 chain 해소.
    const constValueByName = new Map<string, unknown>();
    for (const c of ast.constants ?? []) {
      constValueByName.set(c.name, c.value);
      const short = fqnShortName(c.name);
      if (!constValueByName.has(short)) constValueByName.set(short, c.value);
    }
    // Thrift names another file's type by that file's stem (`include "mo_define.thrift"` → `mo_define.X`).
    // The stem stands for the namespace that file declares, or for no namespace when it declares none.
    const namespaceByStem = new Map<string, string>();
    const declaringFiles = new Set<string>();
    for (const item of [...ast.records, ...ast.enums, ...ast.typedefs, ...(ast.constants ?? [])]) {
      if (item.sourceFile) declaringFiles.add(item.sourceFile);
    }

    // A constant named through its file's stem (`version.app_version`) is that file's constant.
    const constKey = (name: string): string | undefined => {
      if (constValueByName.has(name)) return name;
      const match = /^(.+?)\.([^.]+)$/.exec(name);
      if (match && namespaceByStem.has(match[1]!) && constValueByName.has(match[2]!)) return match[2]!;
      return undefined;
    };
    const resolveConstRef = (value: unknown): unknown => {
      const seen = new Set<string>();
      let cur = value;
      while (typeof cur === 'string' && !seen.has(cur)) {
        const key = constKey(cur);
        if (key === undefined) break;
        seen.add(cur);
        cur = constValueByName.get(key);
      }
      return cur;
    };
    for (const file of declaringFiles) {
      const stem = (file.split(/[\\/]/).pop() ?? file).replace(/\.[^.]+$/, '');
      namespaceByStem.set(stem, ast.fileNamespaceMap?.[file] ?? '');
    }
    const fromStem = (raw: string): string | undefined => {
      const match = /^(.+?)(?:::|\.)([^.:]+)$/.exec(raw);
      if (!match || !namespaceByStem.has(match[1]!)) return undefined;
      const namespace = namespaceByStem.get(match[1]!)!;
      const qualified = namespace ? `${namespace}::${match[2]}` : match[2]!;
      return allQualifiedNames.has(qualified) ? qualified : undefined;
    };

    const resolveName = (raw: string | undefined, sourceFile?: string, currentNs?: string): string | undefined => {
      if (raw === undefined) return undefined;
      if (raw.includes('::') && allQualifiedNames.has(raw)) return raw;
      const viaStem = fromStem(raw);
      if (viaStem) return viaStem;
      if (allQualifiedNames.has(raw)) return raw;
      const effectiveNs = currentNs ?? (sourceFile && ast.fileNamespaceMap ? ast.fileNamespaceMap[sourceFile] : undefined);
      if (effectiveNs) {
        const qualified = `${effectiveNs}::${raw}`;
        if (allQualifiedNames.has(qualified)) return qualified;
      }
      const usings = (sourceFile && ast.fileUsings && ast.fileUsings[sourceFile]) || [];
      const matches = new Set<string>();
      for (const ns of usings) {
        const qualified = `${ns}::${raw}`;
        if (allQualifiedNames.has(qualified)) matches.add(qualified);
      }
      if (matches.size > 1) {
        throw new Error(`Ambiguous type reference '${raw}' via usings: ${Array.from(matches).join(', ')}`);
      }
      if (matches.size === 1) return Array.from(matches)[0];
      return raw;
    };

    const enumNames = new Set(ast.enums.map((e) => e.name));
    const typedefByName = new Map(ast.typedefs.map((t) => [t.name, t] as const));
    const expanding = new Set<string>();

    const resolveSchema = (schema: DpSchemaField, sourceFile?: string, currentNs?: string): DpSchemaField => {
      const recordType = schema.recordType !== undefined
        ? resolveName(schema.recordType, sourceFile, currentNs) ?? schema.recordType
        : undefined;

      // A typedef stands for its target type: the field keeps its own id, name and default.
      const typedef = recordType !== undefined ? typedefByName.get(recordType) : undefined;
      if (typedef) {
        if (expanding.has(typedef.name)) throw new Error(`typedef cycle through ${typedef.name}`);
        expanding.add(typedef.name);
        const target = resolveSchema(
          typedef.schema,
          typedef.sourceFile,
          DeukPackASTResolver.namespaceFromQualifiedName(typedef.name),
        );
        expanding.delete(typedef.name);
        const { id: _id, name: _name, defaultValue: _default, ...shape } = target;
        return {
          ...shape,
          id: schema.id,
          name: schema.name,
          ...(schema.defaultValue !== undefined ? { defaultValue: resolveConstRef(schema.defaultValue) } : {}),
        };
      }
      const enumType = schema.enumType !== undefined
        ? resolveName(schema.enumType, sourceFile, currentNs) ?? schema.enumType
        : undefined;

      // 한 파일만 보던 frontend는 다른 파일이 선언한 enum을 record로 분류한다.
      // 병합된 AST가 모든 선언을 알므로 여기서 슬롯을 바로잡는다.
      const misclassifiedEnum = recordType !== undefined && enumNames.has(recordType);

      const next: DpSchemaField = {
        id: schema.id,
        name: schema.name,
        wireType: misclassifiedEnum ? DpWireType.Int32 : schema.wireType,
        ...(schema.elementType !== undefined ? { elementType: resolveSchema(schema.elementType, sourceFile, currentNs) } : {}),
        ...(schema.keyType !== undefined ? { keyType: resolveSchema(schema.keyType, sourceFile, currentNs) } : {}),
        ...(schema.valueType !== undefined ? { valueType: resolveSchema(schema.valueType, sourceFile, currentNs) } : {}),
        ...(recordType !== undefined && !misclassifiedEnum ? { recordType } : {}),
        ...(misclassifiedEnum ? { enumType: recordType } : enumType !== undefined ? { enumType } : {}),
        ...(schema.defaultValue !== undefined ? { defaultValue: resolveConstRef(schema.defaultValue) } : {}),
      };
      return next;
    };

    for (const s of ast.records) {
      const currentNs = s.namespace ?? DeukPackASTResolver.namespaceFromQualifiedName(s.name);
      // A table's header defaults to its own namespace's MetaHeader. When that namespace declares none,
      // it is the one MetaHeader record the schema declares (thrift tables named gplat_define.MetaHeader).
      if (s.declarationKind === 'table') {
        const header = s.fields.find((f) => f.id === 1 && f.name === 'header');
        const declared = header?.schema.recordType;
        if (header && declared !== undefined && !allQualifiedNames.has(declared)) {
          const short = fqnShortName(declared);
          const found = ast.records.filter((r) => r.declarationKind !== 'table' && fqnShortName(r.name) === short);
          if (found.length === 1) header.schema = { ...header.schema, recordType: found[0]!.name };
        }
      }
      for (const f of s.fields) {
        f.schema = resolveSchema(f.schema, s.sourceFile, currentNs);
      }
      if (s.extends) {
        s.extends = resolveName(s.extends, s.sourceFile, currentNs) ?? s.extends;
      }
      // dpSchema 재구성
      s.dpSchema = makeDpRecordSchema(s.name, s.fields.map((f) => f.schema));
    }

    for (const t of ast.typedefs) {
      const currentNs = DeukPackASTResolver.namespaceFromQualifiedName(t.name);
      t.schema = resolveSchema(t.schema, t.sourceFile, currentNs);
    }

    if (ast.services) {
      for (const svc of ast.services) {
        const currentNs = DeukPackASTResolver.namespaceFromQualifiedName(svc.name);
        for (const m of svc.methods) {
          m.returnSchema = resolveSchema(m.returnSchema, svc.sourceFile, currentNs);
          for (const p of m.parameters) {
            p.schema = resolveSchema(p.schema, svc.sourceFile, currentNs);
          }
        }
      }
    }

    if (ast.constants) {
      for (const c of ast.constants) {
        const currentNs = DeukPackASTResolver.namespaceFromQualifiedName(c.name);
        c.schema = resolveSchema(c.schema, c.sourceFile, currentNs);
      }
    }
  }
}
