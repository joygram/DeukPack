# Generated DeukPack Object Contract

## Purpose

The IDL compiler and language SDK meet only through generated DeukPack objects. This contract defines that
surface without assigning protocol behavior to an object.

The Go backend exposes exported struct fields, enum constants and constructors. It generates typed dppack methods and reads reordered or unknown fields through a tagged fallback. See the [Go surface](../languages/go.md).

## Canonical Schema

Parsers normalize `.proto`, `.thrift`, and `.deuk` declarations into `CanonicalObjectSchema`. The canonical
model is source-format independent and contains no language syntax, output path, import, expression, method
body, protobuf wire code, tag, or codec procedure.

Every type shape is a discriminated union. A collection cannot exist without its element type, a map cannot
exist without both key and value types, and a record or enum reference cannot exist without a qualified type
name. Integers and floating-point values use canonical decimal strings so JavaScript number precision cannot
alter another language's generated source.

Field declaration cardinality has three values:

- `required`: absence is invalid at the object contract boundary.
- `optional`: absence is represented by the language's explicit optional value.
- `implicit`: the source IDL defines no presence bit; the declared default represents absence.

Cardinality is source-schema meaning. It is not an encode policy. Each serializer format derives its own
presence behavior from it (see `SERIALIZER_CONTRACT.md`).

Defaults are explicit tagged values. `absent` and a declared zero value are different. A backend must not
invent a default when the canonical schema says `absent`.

An empty collection is the initial state of a collection field, not an invented default. The descriptor keeps
reporting `absent` for that field, so the distinction survives. Inventing a default means reporting a value the
schema never declared; constructing an empty container does not.

## Generated Record Surface

Every generated record provides:

1. language-idiomatic public members;
2. a static, deterministic schema descriptor;
3. `dpSchema`, returning that descriptor;
4. `dpGet(fieldId)`, returning the field's current value;
5. `dpSet(fieldId, value)`, validating and assigning the field value;
6. reading the object's filled state whole;
7. copying the record independently;
8. direct constructor binding for nested records;
9. validated enum conversion.

`dpSchema` preserves canonical field order and contains field id, schema name, cardinality, type shape, and
explicit default. It does not contain XBP wire codes or callable getter/setter closures.

## Type Shape Survives Projection Intact

A collection descriptor contains its element descriptor, and a map descriptor contains both its key and value
descriptors. Collections nest by containment, so a collection of collections is one descriptor holding
another of the same shape.

A record or enum descriptor names its qualified type instead of containing that type's schema. The named
declaration owns its own schema in its own generated file, so each generated record describes exactly one
level: its own fields, and the names its fields point at.

Naming rather than containing is what lets a record reference another record, and what lets a record
reference itself through a collection — the common shape for trees and nested documents. Expansion
terminates because a name is a leaf in the descriptor, so a cyclic reference is valid input, not a defect.

A generated record does not import itself. Self-reference resolves through the record's own declaration.

The SDK runtime resolves wire behavior from the descriptor alone. A descriptor that names a collection
without its element, or a map without its key and value, does not identify a wire type, so the generated
object has failed to deliver the schema even when the file compiles.

Cardinality and the explicit default belong to the descriptor for the same reason. `absent` and a declared
zero are distinct schema meanings, and a descriptor that drops the distinction cannot express presence.

Every language backend emits the same descriptor content. Language syntax belongs to the per-file template;
what the descriptor holds is one contract across all of them, because cross-language round trips read it.

A canonical type the descriptor cannot represent fails during projection. Collapsing it to a bare kind name
discards schema information and defers the failure to a runtime that can no longer see its cause.

## The Descriptor Is the Type, the Wire Format Is a Container

The generated object holds the origin of each column's type. A wire format carries that value; it does not
define it. When a format lacks a column the schema declares — thrift has no unsigned integer, and no float
distinct from double — the value travels in the widest column that format offers, and the reader restores it
through its own descriptor. Nothing is truncated, because the descriptor on both ends already names the type.

This makes the direction asymmetric. Reading a thrift definition yields signed columns, because signed is all
that definition could have declared. Emitting a deuk `uint32` into thrift yields `i32`, because that is the
only column available to hold it. Both are correct.

What is not correct is narrowing a column the target format can express. proto3 has `uint32` and `uint64`, so
a `UInt32` descriptor emits `uint32`; mapping it to `int32` discards the sign for no reason the format
imposed. The rule is not "match the format's habits" but "carry the declared type wherever the format has a
column for it, and widen only where it does not."

`dpGet` and `dpSet` dispatch by field id using code emitted in the record's language template. Reflection and
member-name lookup are not part of the contract. Unknown ids and incompatible values fail with a dedicated
generated-object contract error; they are not ignored and do not produce a language default.

Mutable languages assign in place. Languages whose idiomatic value model is immutable return an updated
record from the setter-equivalent operation. The SDK runtime consumes the language-specific surface directly;
the cross-language invariant is the observable field value, not an identical method signature.

## A Filled Object Can Be Read Whole

`dpGet` answers for one field. Debugging asks what the whole object currently holds, and the descriptor cannot
answer that — it carries the declaration, not the values. Without a surface that reads a filled object whole,
the only remaining comparison is the encoded bytes, which report that two objects differ without reporting
where.

This surface is always present. Debugging happens when something has already broken, so a dump that must first
be switched on and regenerated is a dump that is not there when it is needed.

A dump reports every field in canonical field order, keyed by schema name, and expands a nested record by
dumping it. The descriptor names a referenced type rather than containing it, so expansion follows the value,
not the descriptor.

The dump is a structured value in the language's own mapping type, because the purpose is comparing two
objects by meaning rather than by text. Rendering that value as text is the language's own concern and carries
no contract of its own.

Schema meaning survives the dump:

- an enum field dumps its member schema name, and an integer matching no member dumps as an explicit unknown
  marker naming that integer;
- an absent `optional` field dumps as an explicit absent marker, distinct from a declared zero;
- a value already visited in the current expansion dumps as an explicit cycle marker naming the record, since a
  cyclic reference is valid input and values, unlike descriptors, have no leaf.

Dumping never fails. A record whose state violates its own schema is the object a dump exists to show, so
contract violations appear as markers in the output instead of raising. This is the one place the generated
object reports a violation rather than raising it.

A marker is stable: dumping the same logical state twice yields the same marker. This is what makes the
surface usable for comparison, so a value the dump cannot classify becomes a marker naming its type rather
than the language's own rendering of that value, which may carry an address or identity that differs per run.
Only the value shapes the schema can declare pass through as themselves.

Dumping is one-way. Nothing reads a dump back into an object; that would make the surface a codec.

## A Record Can Be Copied Independently

A generated record yields a copy whose every field observably equals the original's and whose nested records
are themselves copies. Mutating either the original or the copy leaves the other unchanged. Languages whose idiomatic value model is immutable satisfy this by their own value semantics.

## Generated Enum Surface

Every generated enum provides total validated conversion in both directions:

- member to integer;
- integer to member;
- member to schema name;
- schema name to member.

Unknown integer and string values fail. They never become the first member, zero, `None`, `nil`, or `null`.

An enum field without a declared default starts at the first member the definition declares. Which integer that
member carries is the definition's choice; no member value is special.

## Invariants

- Record qualified names and enum qualified names are unique.
- Field ids and schema names are unique within a record.
- Field order is deterministic and follows canonical declaration order.
- Referenced record and enum names resolve before projection.
- Map keys use a type supported by the target language and the serializer formats; unsupported keys fail during projection.
- A backend does not read the source IDL family.
- A generated object does not import or call a serializer codec or format runtime.
- A format runtime does not access concrete generated member names; only the generated codec does.
