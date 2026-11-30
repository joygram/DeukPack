// dppack against the official libraries in Rust: prost (code prost-build generated with protoc) and Apache Thrift
// (code the thrift compiler generated, on the thrift crate). Same records, same values: each official object is
// built by reading the bytes our own codec wrote in that library's format.
// Built and run by scripts/bench/official-rust.ts:  dp_official_bench <bench stage dir>
#![allow(non_snake_case, non_camel_case_types, dead_code, unused_imports, clippy::all)]

// the bench stage's generated codec, compiled into this crate
#[path = "ours/dp_serializer.rs"]
mod dp_serializer;
#[path = "ours/dp_model.rs"]
mod dp_model;
#[path = "ours/dp_codec.rs"]
mod dp_codec;
#[path = "serializer.rs"]
mod official_thrift;
mod official_proto {
    include!(concat!(env!("OUT_DIR"), "/gate.rs"));
}

use std::io::Cursor;
use std::sync::atomic::{AtomicUsize, Ordering};
use std::time::Instant;

use dp_serializer::*;
use prost::Message;
use thrift::protocol::{TBinaryInputProtocol, TBinaryOutputProtocol, TCompactInputProtocol, TCompactOutputProtocol, TSerializable};

struct CountingAlloc;
static ALLOCATED: AtomicUsize = AtomicUsize::new(0);
unsafe impl std::alloc::GlobalAlloc for CountingAlloc {
    unsafe fn alloc(&self, layout: std::alloc::Layout) -> *mut u8 {
        ALLOCATED.fetch_add(layout.size(), Ordering::Relaxed);
        std::alloc::System.alloc(layout)
    }
    unsafe fn dealloc(&self, ptr: *mut u8, layout: std::alloc::Layout) {
        std::alloc::System.dealloc(ptr, layout)
    }
}
#[global_allocator]
static GLOBAL: CountingAlloc = CountingAlloc;

struct Row {
    record: &'static str,
    codec: String,
    bytes: usize,
    pack: f64,
    unpack: f64,
    pack_alloc: usize,
    unpack_alloc: usize,
}

// calls per second: loops calibrated to 50 ms, median of 7
fn rate(work: &mut dyn FnMut()) -> f64 {
    let mut count: u64 = 1;
    loop {
        let start = Instant::now();
        for _ in 0..count {
            work();
        }
        if start.elapsed().as_millis() >= 50 {
            break;
        }
        count *= 2;
    }
    let mut samples = Vec::new();
    for _ in 0..7 {
        let start = Instant::now();
        for _ in 0..count {
            work();
        }
        samples.push(start.elapsed().as_secs_f64() / count as f64);
    }
    samples.sort_by(|a, b| a.partial_cmp(b).unwrap());
    1.0 / samples[samples.len() / 2]
}

// heap bytes one call allocates
fn allocated(work: &mut dyn FnMut()) -> usize {
    work();
    let before = ALLOCATED.load(Ordering::Relaxed);
    for _ in 0..256 {
        work();
    }
    (ALLOCATED.load(Ordering::Relaxed) - before) / 256
}

fn measure(rows: &mut Vec<Row>, record: &'static str, codec: &str, pack: &dyn Fn() -> Vec<u8>, unpack: &dyn Fn(&[u8])) {
    let data = pack();
    unpack(&data);
    let mut pack_work = || {
        std::hint::black_box(pack());
    };
    let mut unpack_work = || unpack(std::hint::black_box(&data));
    rows.push(Row {
        record,
        codec: codec.to_owned(),
        bytes: data.len(),
        pack: rate(&mut pack_work),
        unpack: rate(&mut unpack_work),
        pack_alloc: allocated(&mut pack_work),
        unpack_alloc: allocated(&mut unpack_work),
    });
    eprintln!("[official] {} {}", record, codec);
}

fn thrift_pack<T: TSerializable>(value: &T, compact: bool) -> Vec<u8> {
    let mut out = Vec::new();
    if compact {
        value.write_to_out_protocol(&mut TCompactOutputProtocol::new(&mut out)).expect("thrift write");
    } else {
        value.write_to_out_protocol(&mut TBinaryOutputProtocol::new(&mut out, true)).expect("thrift write");
    }
    out
}

fn thrift_unpack<T: TSerializable>(data: &[u8], compact: bool) -> T {
    if compact {
        T::read_from_in_protocol(&mut TCompactInputProtocol::new(Cursor::new(data))).expect("thrift read")
    } else {
        T::read_from_in_protocol(&mut TBinaryInputProtocol::new(Cursor::new(data), true)).expect("thrift read")
    }
}

// our codec as the record's dp_pack / dp_unpack do: dppack the dedicated path, the rest a writer / reader
macro_rules! own {
    ($rows:expr, $record:literal, $ours:ty, $value:expr, $format:literal) => {
        measure(
            $rows,
            $record,
            concat!($format, " (DeukPack)"),
            &|| $value.dp_pack($format).expect("pack"),
            &|data| {
                if $format == "dppack" {
                    std::hint::black_box(dp_direct_unpack::<$ours>(data, $record).expect("unpack"));
                } else {
                    std::hint::black_box(<$ours>::dp_unpack(data.to_vec(), $format).expect("unpack"));
                }
            },
        );
    };
}

macro_rules! record {
    ($rows:expr, $stage:expr, $record:literal, $ours:ty, $thrift:ty $(, $proto:ty)?) => {{
        let seed = std::fs::read(format!("{}/oracle/sercat.{}.filled.seed", $stage, $record)).expect("seed");
        let value = <$ours>::dp_unpack(seed, "dppack").expect("seed record");
        own!($rows, $record, $ours, value, "dppack");
        own!($rows, $record, $ours, value, "xtbinary");
        let held: $thrift = thrift_unpack(&value.dp_pack("xtbinary").expect("pack"), false);
        measure($rows, $record, "TBinaryProtocol (Apache Thrift)", &|| thrift_pack(&held, false), &|data| {
            std::hint::black_box(thrift_unpack::<$thrift>(data, false));
        });
        own!($rows, $record, $ours, value, "xtcompact");
        measure($rows, $record, "TCompactProtocol (Apache Thrift)", &|| thrift_pack(&held, true), &|data| {
            std::hint::black_box(thrift_unpack::<$thrift>(data, true));
        });
        $(
            own!($rows, $record, $ours, value, "xpb");
            let message = <$proto>::decode(&value.dp_pack("xpb").expect("pack")[..]).expect("prost decode");
            measure($rows, $record, "prost", &|| message.encode_to_vec(), &|data| {
                std::hint::black_box(<$proto>::decode(data).expect("prost decode"));
            });
        )?
    }};
}

fn short(value: f64) -> String {
    if value >= 1e6 { format!("{:.2}M", value / 1e6) } else { format!("{}K", (value / 1e3).round()) }
}

fn main() {
    let stage = std::env::args().nth(1).expect("usage: dp_official_bench <bench stage dir>");
    let mut rows: Vec<Row> = Vec::new();
    record!(&mut rows, stage, "Point", dp_model::sercat::Point, official_thrift::Point, official_proto::SercatPoint);
    record!(&mut rows, stage, "Flat", dp_model::sercat::Flat, official_thrift::Flat, official_proto::SercatFlat);
    record!(&mut rows, stage, "Bundles", dp_model::sercat::Bundles, official_thrift::Bundles);
    record!(&mut rows, stage, "Tree", dp_model::sercat::Tree, official_thrift::Tree, official_proto::SercatTree);

    println!("| record | codec | bytes | pack ops/s | unpack ops/s | pack heap B | unpack heap B |");
    println!("|---|---|---:|---:|---:|---:|---:|");
    for row in &rows {
        println!("| {} | {} | {} | {} | {} | {} | {} |", row.record, row.codec, row.bytes, short(row.pack), short(row.unpack), row.pack_alloc, row.unpack_alloc);
    }
    let records = ["Point", "Flat", "Bundles", "Tree"];
    println!("\n| dppack vs official (pack / unpack speed) | {} |", records.join(" | "));
    println!("|---|---:|---:|---:|---:|");
    for name in ["TBinaryProtocol (Apache Thrift)", "TCompactProtocol (Apache Thrift)", "prost"] {
        let cells: Vec<String> = records
            .iter()
            .map(|record| {
                let mine = rows.iter().find(|row| row.record == *record && row.codec == "dppack (DeukPack)").unwrap();
                match rows.iter().find(|row| row.record == *record && row.codec == name) {
                    Some(other) => format!("x{:.2} / x{:.2}", mine.pack / other.pack, mine.unpack / other.unpack),
                    None => String::new(),
                }
            })
            .collect();
        println!("| {} | {} |", name, cells.join(" | "));
    }
}
