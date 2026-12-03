// What a schema with messages resolves to, and the three declarations it refuses.
import * as fs from 'fs';
import * as path from 'path';
import { ENUM_TEXT_RULES, loadSchemaFromSource, type EnumTextRule } from '../../src/idl-codegen/Generator';

const ROOT = path.join(__dirname, '..', '..');
const FIXTURE = path.join(ROOT, 'test', 'fixtures', 'idl', 'net.deuk');

const problems: string[] = [];
const expect = (ok: boolean, what: string): void => {
  if (!ok) problems.push(what);
};
const schema = loadSchemaFromSource(fs.readFileSync(FIXTURE, 'utf8'), 'net.deuk');

const ids = schema.enums.find((one) => one.name === 'MsgId');
expect(ids !== undefined, 'MsgId enum is made from the message numbers');
if (ids) {
  const told = ids.values.map((member) => `${member.name}=${member.integer.decimal}`).sort().join(',');
  expect(told === 'LoginAck=1002,LoginReq=1001', `MsgId members: ${told}`);
}

const HEADER_FIELD = 31000;
for (const name of ['LoginReq', 'LoginAck', 'Note']) {
  const record = schema.records.find((one) => one.name === name);
  expect(record?.declarationKind === 'message', `${name} is a message of the schema`);
  expect(
    record?.fields.some((field) => field.id === HEADER_FIELD && field.schemaName === 'msgInfo' && field.cardinality === 'optional') === true,
    `${name} holds the optional header field msgInfo`,
  );
}
const trace = schema.records.find((one) => one.name === 'Trace');
expect(trace?.fields.every((field) => field.id !== HEADER_FIELD) === true, 'the header record itself holds no header field');

const channel = schema.enums.find((one) => one.name === 'Channel');
const texts = channel?.values.map((member) => `${member.integer.decimal}:${member.text}`).sort().join(',');
expect(texts === '0:world,1:guild_chat,2:party,3:room_3d', `Channel json texts: ${texts}`);

// A member's description: the comments above it and the one that ends its line. A comment on a later line is
// the next member's.
const docs = JSON.stringify(channel?.values.map((member) => member.doc));
const wantDocs = JSON.stringify(['everyone on the server', 'members of one guild', 'a party\n파티 "대화" \\ 방', '']);
expect(docs === wantDocs, `Channel member descriptions: ${docs}`);

// The option that picks the json text of every member: the member's name under the rule, nothing else.
const BY_RULE: Readonly<Record<EnumTextRule, string>> = {
  snake_case: '0:world,1:guild_chat,2:party,3:room_3d',
  name: '0:World,1:GUILD_CHAT,2:party,3:ROOM_3D',
  camelCase: '0:world,1:guildChat,2:party,3:room3d',
  PascalCase: '0:World,1:GuildChat,2:Party,3:Room3d',
  SCREAMING_SNAKE_CASE: '0:WORLD,1:GUILD_CHAT,2:PARTY,3:ROOM_3D',
  'kebab-case': '0:world,1:guild-chat,2:party,3:room-3d',
  lowercase: '0:world,1:guildchat,2:party,3:room3d',
  UPPERCASE: '0:WORLD,1:GUILDCHAT,2:PARTY,3:ROOM3D',
};
expect(Object.keys(BY_RULE).sort().join() === [...ENUM_TEXT_RULES].sort().join(), 'every enum text rule has an expected text here');
for (const rule of ENUM_TEXT_RULES) {
  const loaded = loadSchemaFromSource(fs.readFileSync(FIXTURE, 'utf8'), 'net.deuk', { enumText: rule });
  const told = loaded.enums.find((one) => one.name === 'Channel')?.values
    .map((member) => `${member.integer.decimal}:${member.text}`).sort().join(',');
  expect(told === BY_RULE[rule], `enumText ${rule}: ${told}`);
}

const REFUSED: readonly { readonly what: string; readonly source: string; readonly says: string }[] = [
  {
    what: 'one number given to two messages',
    source: 'namespace bad\nmessage<7> A { 1> int32 x }\nmessage<7> B { 1> int32 x }\n',
    says: 'message number 7',
  },
  {
    what: 'MsgId declared by hand beside numbered messages',
    source: 'namespace bad\nenum MsgId { None = 0 }\nmessage<7> A { 1> int32 x }\n',
    says: 'MsgId is declared',
  },
  {
    what: 'two headers in one namespace',
    source: 'namespace bad\nrecord H1 { 1> int32 x }\nrecord H2 { 1> int32 x }\nmessageHeader bad.H1\nmessageHeader bad.H2\nmessage<7> A { 1> int32 x }\n',
    says: 'two message headers',
  },
  {
    what: 'a text written after an enum member',
    source: 'namespace bad\nenum Medal { Gold = 2 "gold-medal" }\n',
    says: 'a member takes no text',
  },
];
for (const one of REFUSED) {
  let said = '';
  try {
    loadSchemaFromSource(one.source, 'bad.deuk');
  } catch (error) {
    said = String((error as { message?: unknown }).message ?? error);
  }
  expect(said.includes(one.says), `${one.what}: expected "${one.says}", got "${said || 'no error'}"`);
}

if (problems.length > 0) {
  for (const one of problems) console.error(`[messages] ${one}`);
  process.exit(1);
}
console.log(`[messages] resolved as declared; ${ENUM_TEXT_RULES.length} enum text rules; ${REFUSED.length} wrong declarations refused`);
