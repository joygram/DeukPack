'use strict';

const DYNAMIC_SHAPE = ['dpSchema', 'dpGet(', 'dpSet(', 'schemaKind', 'factories'];
const NATIVE_SNAKE_SHAPE = ['DP_SCHEMA', 'dp_get', 'dp_set', 'dp_field', 'DpValue'];

const FORBIDDEN_TOKENS = new Map([
  ['typescript', [...DYNAMIC_SHAPE, 'Reflect.', 'Object.getPrototypeOf', 'constructor.name']],
  ['javascript', [...DYNAMIC_SHAPE, 'Reflect.', 'Object.getPrototypeOf', 'constructor.name']],
  ['python', ['dp_schema', 'dp_get(', 'dp_set(', 'schema_kind', 'factories', 'importlib', 'getattr(']],
  ['csharp', [
    'System.Reflection', 'MethodInfo', 'PropertyInfo', 'GetMethod(', 'GetProperty(',
    'GetGenericArguments', 'Activator.', '.Invoke(', 'Convert.ChangeType', 'Enum.ToObject',
  ]],
  ['cpp', [...NATIVE_SNAKE_SHAPE, 'DpTypeDescriptor', 'dp_dump', 'std::any', 'dynamic_cast', 'typeid']],
  ['rust', [...NATIVE_SNAKE_SHAPE, 'std::any', 'Any>', 'downcast', 'type_name']],
]);

function auditForbiddenTokens(language, sources, report) {
  const tokens = FORBIDDEN_TOKENS.get(language);
  if (!tokens) {
    throw new Error(`no forbidden token table for language ${language}`);
  }
  for (const source of sources) {
    for (const token of tokens) {
      if (source.content.includes(token)) {
        report('forbidden-token-audit', `${source.label} contains forbidden token ${token}`);
      }
    }
  }
}

function normalizeTypeName(name) {
  return name.replace(/_/g, '').toLowerCase();
}

function typeNameLeaf(typeName) {
  return typeName.split('::').pop().split('.').pop();
}

module.exports = { FORBIDDEN_TOKENS, auditForbiddenTokens, normalizeTypeName, typeNameLeaf };
