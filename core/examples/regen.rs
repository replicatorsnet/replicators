//! How long a cheater needs to answer after deleting the copy, against how much
//! of the copy they kept. The plain segment is assumed free to them.
use replicator_core::*;
use std::time::Instant;
fn main() {
    let a: Vec<u32> = std::env::args().skip(1).map(|x| x.parse().unwrap()).collect();
    let (level, iters) = (a[0], a[1]);
    let n = 1usize << level;
    let id = [1; 32];
    let mut d = vec![7u8; n * NODE];
    let t = Instant::now();
    seal_range(&mut d, &id, iters, 0, n);
    let full = t.elapsed().as_secs_f64();
    println!("full rebuild on this CPU: {full:.2}s  ({:.0} ns per hash step)", full * 1e9 / (n as f64 * iters as f64));
    let root = *tree(&d).last().unwrap();
    for keep in [0usize, 25, 50, 75, 90, 95] {
        for (name, kept) in [("random", 0), ("every k-th", 1)] {
            let has = |i: usize| if kept == 0 { (i.wrapping_mul(2654435761) >> 8) % 100 < keep } else { keep > 0 && (i * keep / 100) != ((i + 1) * keep / 100) };
            // Every missing node behind the 16 questions has to be recomputed, on however many cores.
            let mut work = 0usize;
            for s in 0..40u8 {
                let mut seen = vec![false; n];
                let mut todo: Vec<usize> = (0..16).map(|k| challenge(&[s; 32], &id, &root, k, n as u32) as usize).collect();
                while let Some(i) = todo.pop() {
                    if seen[i] || has(i) { continue; }
                    seen[i] = true;
                    work += 1;
                    if i > 0 { todo.extend(parents(i as u32).iter().map(|p| *p as usize)); }
                }
            }
            let work = work as f64 / 40.0;
            // 60 ns per step: a server CPU with SHA instructions. $0.01 per core hour, $0.02 per GB month.
            let cpu = work * iters as f64 * 60e-9 * 8640.0 / 3600.0 * 0.01;
            let disk = (n * NODE) as f64 * (100 - keep) as f64 / 100.0 / 1e9 * 0.02;
            println!("keeps {keep:>2}% ({name:<10}) recompute {work:>6.1} nodes per epoch: CPU ${cpu:.6}/month to save ${disk:.6}/month of disk = {:.0}x more expensive", cpu / disk);
        }
    }
}
