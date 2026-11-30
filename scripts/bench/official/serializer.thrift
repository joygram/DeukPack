// The bench schema (test/fixtures/idl/serializer.deuk) as Apache Thrift reads it: thrift has no unsigned
// integers, no 8-bit unsigned and no 32-bit float, so those columns take the signed / double type xtbinary writes.
namespace js sercat
namespace netstd DpOfficial.Thrift
namespace rs dp_official_thrift
namespace cpp dp_official_thrift

enum Grade {
  Bronze = 0
  Silver = 1
  Gold = 2
}

struct Point {
  1: required i32 x
  2: required i32 y
}

struct Flat {
  1: required bool flag
  2: required i8 i8v
  3: required i8 u8v
  4: required i16 i16v
  5: required i16 u16v
  6: required i32 i32v
  7: required i32 u32v
  8: required i64 i64v
  9: required i64 u64v
  10: required double f32v
  11: required double f64v
  12: required string text
  13: required binary blob
  14: required Grade grade
  15: optional i32 maybeInt
  16: optional string maybeText
  40: optional bool maybeFlag
  41: i32 defaulted = 7
  42: required i32 requiredDefault = 5
  43: string defaultedText = "seven"
}

struct Bundles {
  1: required list<i32> numbers
  2: required set<string> tags
  3: required map<string, i32> counters
  4: required list<Point> path
  5: required map<i32, Point> byId
  6: required list<list<i64>> grid
  7: required map<string, list<bool>> flagsByName
  8: required list<bool> bits
  9: optional Point origin
  10: required list<double> reals
  11: required set<i32> ids
  12: required list<binary> blobs
  13: required map<i64, string> names
  14: required list<Grade> grades
}

struct Tree {
  1: required string label
  2: required list<Tree> children
  3: optional Point at
}
