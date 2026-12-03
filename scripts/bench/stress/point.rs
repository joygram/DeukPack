mod dp_serializer;
mod dp_model;
mod dp_codec;
use dp_model::sercat::Point;
use std::time::Instant;

fn main() {
    let value = Point { x: -1, y: 256 };
    for batch in 0..6 {
        let start = Instant::now();
        for _ in 0..100_000 {
            let wire = value.dp_pack("dppack").unwrap();
            assert_eq!(Point::dp_unpack(wire, "dppack").unwrap(), value);
        }
        if batch > 0 { println!("{}", start.elapsed().as_secs_f64() * 1000.0); }
    }
}
