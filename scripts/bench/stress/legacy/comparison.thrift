namespace go thmodel

struct Point {
  1: required i32 x
  2: required i32 y
}

struct Event {
  1: required i64 sequence
  2: required string name
  3: required bool active
  4: required double score
  5: required binary payload
  6: required list<i32> samples
  7: optional i32 retry
}

struct Batch {
  1: required string source
  2: required list<Event> events
}
