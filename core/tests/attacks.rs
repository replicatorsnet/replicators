//! Every way we know to get paid without holding a sealed copy.
use replicator_core::*;

const L: u32 = 9;
const N: usize = 1 << L;
const IT: u32 = 50;

fn plain() -> Vec<u8> {
    (0..N * NODE).map(|i| (i as u64).wrapping_mul(2654435761).to_le_bytes()[2]).collect()
}
struct Miner { id: Hash, sealed: Vec<u8>, st: Vec<Hash>, pt: Vec<Hash>, seg: Hash }
fn miner(key: u8) -> Miner {
    let mut d = plain();
    let pt = tree(&d);
    let seg = *pt.last().unwrap();
    let id = replica_id(&[key; 32], &seg, IT);
    seal_range(&mut d, &id, IT, 0, N);
    let st = tree(&d);
    Miner { id, sealed: d, st, pt, seg }
}
impl Miner {
    fn root(&self) -> Hash { *self.st.last().unwrap() }
    fn proof(&self, seed: &Hash, o: u32, l: u32) -> Vec<u8> { prove(&self.sealed, &self.st, &self.pt, &self.id, seed, o, l) }
    fn check(&self, p: &[u8], seed: &Hash, o: u32, l: u32) -> Check { verify(p, &self.seg, &self.root(), &self.id, seed, L, IT, o, l) }
}

#[test]
fn honest_miner_passes_and_data_comes_back() {
    let m = miner(1);
    for s in 0..20u8 {
        assert_eq!(m.check(&m.proof(&[s; 32], 16, 4), &[s; 32], 16, 4), Check::Valid);
    }
    assert_eq!(unseal(&m.sealed, &m.id, IT), plain());
}
#[test]
fn sealing_in_slices_matches_sealing_at_once() {
    let m = miner(1);
    let mut d = plain();
    for i in (0..N).step_by(37) { seal_range(&mut d, &m.id, IT, i, (i + 37).min(N)); }
    assert_eq!(d, m.sealed);
}
#[test]
fn one_copy_cannot_serve_two_identities() {
    // solana-labs/solana#9772
    let (a, b) = (miner(1), miner(2));
    assert_ne!(a.root(), b.root());
    let same = a.sealed.chunks(NODE).zip(b.sealed.chunks(NODE)).filter(|(x, y)| x == y).count();
    assert_eq!(same, 0);
    let seed = [9; 32];
    // b presents a's copy and a's root as its own
    let p = prove(&a.sealed, &a.st, &a.pt, &b.id, &seed, 16, 4);
    assert_eq!(verify(&p, &a.seg, &a.root(), &b.id, &seed, L, IT, 16, 4), Check::BadSeal);
}
#[test]
fn unsealed_data_is_rejected() {
    let m = miner(1);
    let d = plain();
    let t = tree(&d);
    let r = *t.last().unwrap();
    let p = prove(&d, &t, &t, &m.id, &[3; 32], 16, 4);
    assert_eq!(verify(&p, &m.seg, &r, &m.id, &[3; 32], L, IT, 16, 4), Check::BadSeal);
}
#[test]
fn junk_data_is_rejected() {
    let m = miner(1);
    let mut d = vec![0u8; N * NODE];
    let t = tree(&d);
    seal_range(&mut d, &m.id, IT, 0, N);
    let st = tree(&d);
    let r = *st.last().unwrap();
    let p = prove(&d, &st, &t, &m.id, &[3; 32], 16, 4);
    assert_eq!(verify(&p, &m.seg, &r, &m.id, &[3; 32], L, IT, 16, 4), Check::BadSeal);
}
#[test]
fn skipping_the_slow_hash_is_rejected() {
    let m = miner(1);
    let mut d = plain();
    seal_range(&mut d, &m.id, 1, 0, N);
    let st = tree(&d);
    let r = *st.last().unwrap();
    let p = prove(&d, &st, &m.pt, &m.id, &[3; 32], 16, 4);
    assert_eq!(verify(&p, &m.seg, &r, &m.id, &[3; 32], L, IT, 16, 4), Check::BadSeal);
}
#[test]
fn replayed_proof_fails_on_a_new_seed() {
    let m = miner(1);
    let p = m.proof(&[1; 32], 16, 1);
    assert_eq!(m.check(&p, &[2; 32], 16, 1), Check::NotHeld);
}
#[test]
fn any_flipped_bit_or_length_change_fails() {
    let m = miner(1);
    let seed = [7; 32];
    let p = m.proof(&seed, 4, 2);
    for i in (0..p.len()).step_by(61) {
        let mut q = p.clone();
        q[i] ^= 1;
        assert_ne!(m.check(&q, &seed, 4, 2), Check::Valid, "byte {i}");
    }
    assert_eq!(m.check(&p[..p.len() - 1], &seed, 4, 2), Check::Length);
    let mut q = p.clone();
    q.push(0);
    assert_eq!(m.check(&q, &seed, 4, 2), Check::Length);
    assert_ne!(m.check(&[], &seed, 4, 2), Check::Valid);
}
#[test]
fn deleting_part_of_the_copy_gets_caught() {
    // drops 10% of nodes, answers zeros for them
    let m = miner(1);
    let mut d = m.sealed.clone();
    for i in (0..N).step_by(10) { d[i * NODE..(i + 1) * NODE].fill(0); }
    let caught = (0..=199u8).filter(|s| {
        let p = prove(&d, &m.st, &m.pt, &m.id, &[*s; 32], 16, 0);
        m.check(&p, &[*s; 32], 16, 0) != Check::Valid
    }).count();
    // expected 1 - 0.9^16 = 81%
    assert!((145..=180).contains(&caught), "caught {caught}/200");
}
#[test]
fn bad_params_do_not_panic() {
    let m = miner(1);
    for (l, o, lb) in [(0, 1, 0), (40, 1, 0), (L, 0, 0), (L, 1, 2)] {
        assert_eq!(verify(&[0; 9999], &m.seg, &m.seg, &m.id, &m.id, l, IT, o, lb), Check::BadParams);
    }
}
#[test]
fn parents_come_before() {
    for i in 1..40000u32 { for p in parents(i) { assert!(p < i); } }
}
#[test]
fn served_nodes_are_checked_against_the_segment() {
    let m = miner(1);
    let v = open_plain(&m.sealed, &m.pt, &m.id, IT, 5, 9);
    assert_eq!(check_plain(&v, &m.seg, L, 5).unwrap(), plain()[5 * NODE..9 * NODE]);
    assert!(check_plain(&v, &m.seg, L, 6).is_none());
    for i in (0..v.len()).step_by(97) {
        let mut q = v.clone();
        q[i] ^= 4;
        assert!(check_plain(&q, &m.seg, L, 5).is_none());
    }
    assert!(check_plain(&[], &m.seg, L, 5).is_none());
}
