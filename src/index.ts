import { DEUKPACK_ENGINE_VERSION } from './idl-codegen/core/engineVersion';

export * from './idl-codegen/core/ThriftParser';
export * from './idl-codegen/core/DeukParser';
export * from './idl-codegen/core/ProtoParser';
export * from './idl-codegen/types/DeukPackTypes';

export {
  DpFormat,
  DpWireType,
  DpSchemaType,
  DpMessageType,
  DpDefinitionKind,
  DpFormatFamilyByValue,
  DP_MAGIC_BYTES,
  type DpSchemaField,
  type DpRecordSchema,
  makeDpRecordSchema,
  DpNameMap,
  DpValueName,
  parseDpFormat,
  parseDpWireType,
  parseDpMessageType,
  parseDpSchemaType,
  parseDpDefinitionKind,
  DP_CORE_TYPE_DICTIONARY,
  DpWireTypeByDataType,
  DpSchemaTypeByDataType,
} from './idl-codegen/core-types/DeukProtocolCore';

export const VERSION = DEUKPACK_ENGINE_VERSION;
export const ENGINE_NAME = 'DeukPack';

export * as DpTable from './plugin/dptable';
