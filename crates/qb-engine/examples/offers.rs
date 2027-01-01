//! Print the plans offered for a field: `cargo run --example offers -- 24 12 10`
fn main() {
    let n: Vec<u32> = std::env::args().skip(1).map(|a| a.parse().expect("teams rooms rounds")).collect();
    for o in qb_engine::plan::offers(n[0] as usize, n[1], n[2]) {
        println!("{} {}: {} [{} rounds, {} rooms]{}", if o.fits { "●" } else { "○" }, o.title, o.detail, o.rounds, o.rooms, o.problem.map_or(String::new(), |p| format!(" — {p}")));
    }
}
