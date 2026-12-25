//! Replicator core: sealing, proving and verifying copies of Solana ledger segments.
//!
//! Descends from Solana's Archivers (solana-labs/solana v1.1.23, see ../upstream).
//! There, a segment was encrypted with ChaCha CBC under a key derived from the
//! archiver's signature, and a proof was a hash over sampled bytes. A holder of the
//! plain segment could re-create any encryption on demand (solana-labs/solana#9772).
//!
//! Here each 1 KiB node is masked by a slow hash chain over sealed nodes that come
//! before it, so node i cannot be produced without its parents, and proofs open
//! Merkle paths that anyone can check.

use sha2::{Digest, Sha256};

pub const NODE: usize = 1024;
pub const PARENTS: usize = 3;
pub const MIN_LEVEL: u32 = 4;
pub const MAX_LEVEL: u32 = 15;
pub type Hash = [u8; 32];

fn h(parts: &[&[u8]]) -> Hash {
    let mut s = Sha256::new();
    for p in parts {
        s.update(p);
    }
    s.finalize().into()
}

pub fn leaf_hash(node: &[u8]) -> Hash {
    h(&[&[0u8], node])
}
fn inner_hash(l: &Hash, r: &Hash) -> Hash {
    h(&[&[1u8], l, r])
}

/// All tree levels in one vector, leaves first, root last.
pub fn tree(data: &[u8]) -> Vec<Hash> {
    let n = data.len() / NODE;
    let mut t: Vec<Hash> = Vec::with_capacity(2 * n);
    for c in data.chunks_exact(NODE) {
        t.push(leaf_hash(c));
    }
    let (mut start, mut width) = (0, n);
    while width > 1 {
        for i in 0..width / 2 {
            let x = inner_hash(&t[start + 2 * i], &t[start + 2 * i + 1]);
            t.push(x);
        }
        start += width;
        width /= 2;
    }
    t
}

fn path(t: &[Hash], n: usize, mut i: usize, out: &mut Vec<u8>) {
    let (mut start, mut width) = (0, n);
    while width > 1 {
        out.extend_from_slice(&t[start + (i ^ 1)]);
        start += width;
        width /= 2;
        i /= 2;
    }
}

fn root_from(leaf: Hash, mut i: usize, path: &[u8]) -> Hash {
    let mut x = leaf;
    for p in path.chunks_exact(32) {
        let p: Hash = p.try_into().unwrap();
        x = if i & 1 == 0 { inner_hash(&x, &p) } else { inner_hash(&p, &x) };
        i /= 2;
    }
    x
}

/// Binds a sealed copy to one miner key and one segment.
pub fn replica_id(miner: &Hash, segment_root: &Hash, iters: u32) -> Hash {
    h(&[b"replicators/replica/v1", miner, segment_root, &iters.to_le_bytes()])
}

/// Sealed nodes that node i depends on: the one before it, one sampled across
/// distance scales, one sampled uniformly. Only defined for i >= 1.
pub fn parents(i: u32) -> [u32; PARENTS] {
    let r = h(&[b"replicators/graph/v1", &i.to_le_bytes()]);
    let a = u64::from_le_bytes(r[0..8].try_into().unwrap());
    let b = u64::from_le_bytes(r[8..16].try_into().unwrap());
    let c = u64::from_le_bytes(r[16..24].try_into().unwrap());
    let scales = 32 - i.leading_zeros(); // number of powers of two up to i
    let span = (1u64 << (a % scales as u64)).min(i as u64);
    let dist = 1 + b % span;
    [i - 1, i - dist as u32, (c % i as u64) as u32]
}

fn mask(id: &Hash, i: u32, ps: [&[u8]; PARENTS], iters: u32) -> [u8; NODE] {
    let mut k = h(&[b"replicators/label/v1", id, &i.to_le_bytes(), ps[0], ps[1], ps[2]]);
    // Sequential hash chain, the same primitive as Proof of History.
    for _ in 0..iters {
        k = Sha256::digest(k).into();
    }
    let mut out = [0u8; NODE];
    for (j, c) in out.chunks_exact_mut(32).enumerate() {
        c.copy_from_slice(&h(&[&k, &(j as u32).to_le_bytes()]));
    }
    out
}

const ZERO: [u8; NODE] = [0; NODE];

/// Seals nodes [from, to) of `data` in place. Everything before `from` is already sealed.
pub fn seal_range(data: &mut [u8], id: &Hash, iters: u32, from: usize, to: usize) {
    for i in from..to {
        let (done, rest) = data.split_at_mut(i * NODE);
        let m = if i == 0 {
            mask(id, 0, [&ZERO; PARENTS], iters)
        } else {
            let p = parents(i as u32).map(|p| &done[p as usize * NODE..(p as usize + 1) * NODE]);
            mask(id, i as u32, p, iters)
        };
        for (d, m) in rest[..NODE].iter_mut().zip(m.iter()) {
            *d ^= m;
        }
    }
}

/// Recovers the plain segment. Any node can be opened independently.
pub fn unseal(sealed: &[u8], id: &Hash, iters: u32) -> Vec<u8> {
    let mut out = sealed.to_vec();
    for i in 0..sealed.len() / NODE {
        let node = unseal_node(sealed, id, iters, i);
        out[i * NODE..(i + 1) * NODE].copy_from_slice(&node);
    }
    out
}

fn unseal_node(sealed: &[u8], id: &Hash, iters: u32, i: usize) -> [u8; NODE] {
    let at = |p: u32| &sealed[p as usize * NODE..(p as usize + 1) * NODE];
    let mut m = if i == 0 {
        mask(id, 0, [&ZERO; PARENTS], iters)
    } else {
        mask(id, i as u32, parents(i as u32).map(at), iters)
    };
    for (m, s) in m.iter_mut().zip(at(i as u32)) {
        *m ^= s;
    }
    m
}

/// Position of challenge k. Seeds come from a Solana blockhash that did not exist
/// when the copy was committed.
pub fn challenge(seed: &Hash, id: &Hash, sealed_root: &Hash, k: u32, n: u32) -> u32 {
    let r = h(&[b"replicators/challenge/v1", seed, id, sealed_root, &k.to_le_bytes()]);
    (u64::from_le_bytes(r[..8].try_into().unwrap()) % n as u64) as u32
}

/// `opens` challenges prove the sealed bytes are held. The first `labels` of them
/// also prove the node was sealed correctly from the real segment.
///
/// open:  node | path in the sealed tree
/// label: open(i) | open(parent) x3 (absent for node 0) | path of the plain node
pub fn prove(
    sealed: &[u8], sealed_tree: &[Hash], plain_tree: &[Hash],
    id: &Hash, seed: &Hash, opens: u32, labels: u32,
) -> Vec<u8> {
    let n = sealed.len() / NODE;
    let root = sealed_tree[sealed_tree.len() - 1];
    let mut out = Vec::new();
    let open = |i: usize, out: &mut Vec<u8>| {
        out.extend_from_slice(&sealed[i * NODE..(i + 1) * NODE]);
        path(sealed_tree, n, i, out);
    };
    for k in 0..opens {
        let i = challenge(seed, id, &root, k, n as u32) as usize;
        open(i, &mut out);
        if k < labels {
            if i > 0 {
                for p in parents(i as u32) {
                    open(p as usize, &mut out);
                }
            }
            path(plain_tree, n, i, &mut out);
        }
    }
    out
}

/// Serves plain nodes [from, to) out of a sealed copy, each with its path to the segment root.
pub fn open_plain(sealed: &[u8], plain_tree: &[Hash], id: &Hash, iters: u32, from: usize, to: usize) -> Vec<u8> {
    let mut out = Vec::new();
    for i in from..to {
        out.extend_from_slice(&unseal_node(sealed, id, iters, i));
        path(plain_tree, sealed.len() / NODE, i, &mut out);
    }
    out
}

/// Checks nodes served by `open_plain` and strips the paths.
pub fn check_plain(served: &[u8], segment_root: &Hash, level: u32, from: usize) -> Option<Vec<u8>> {
    let step = NODE + 32 * level as usize;
    if served.is_empty() || served.len() % step != 0 {
        return None;
    }
    let mut out = Vec::with_capacity(served.len() / step * NODE);
    for (k, c) in served.chunks_exact(step).enumerate() {
        if from + k >= 1 << level || root_from(leaf_hash(&c[..NODE]), from + k, &c[NODE..]) != *segment_root {
            return None;
        }
        out.extend_from_slice(&c[..NODE]);
    }
    Some(out)
}

#[derive(Debug, PartialEq, Clone, Copy)]
#[repr(i32)]
pub enum Check {
    Valid = 0,
    Length = 1,
    NotHeld = 2,
    BadParent = 3,
    BadSeal = 4,
    BadParams = 5,
}

pub fn verify(
    proof: &[u8], segment_root: &Hash, sealed_root: &Hash, id: &Hash, seed: &Hash,
    level: u32, iters: u32, opens: u32, labels: u32,
) -> Check {
    if !(MIN_LEVEL..=MAX_LEVEL).contains(&level) || opens == 0 || labels > opens {
        return Check::BadParams;
    }
    let (n, plen) = (1u32 << level, 32 * level as usize);
    let mut rest = proof;
    let mut take = |len: usize| -> Option<&[u8]> {
        if rest.len() < len {
            return None;
        }
        let (a, b) = rest.split_at(len);
        rest = b;
        Some(a)
    };
    for k in 0..opens {
        let i = challenge(seed, id, sealed_root, k, n);
        let Some(node) = take(NODE) else { return Check::Length };
        let Some(p) = take(plen) else { return Check::Length };
        if root_from(leaf_hash(node), i as usize, p) != *sealed_root {
            return Check::NotHeld;
        }
        if k >= labels {
            continue;
        }
        let mut ps: [&[u8]; PARENTS] = [&ZERO; PARENTS];
        if i > 0 {
            for (slot, pi) in ps.iter_mut().zip(parents(i)) {
                let Some(pn) = take(NODE) else { return Check::Length };
                let Some(pp) = take(plen) else { return Check::Length };
                if root_from(leaf_hash(pn), pi as usize, pp) != *sealed_root {
                    return Check::BadParent;
                }
                *slot = pn;
            }
        }
        let Some(pp) = take(plen) else { return Check::Length };
        let mut plain = mask(id, i, ps, iters);
        for (m, s) in plain.iter_mut().zip(node) {
            *m ^= s;
        }
        if root_from(leaf_hash(&plain), i as usize, pp) != *segment_root {
            return Check::BadSeal;
        }
    }
    if rest.is_empty() { Check::Valid } else { Check::Length }
}

// ---- C ABI, used from JavaScript through WebAssembly ----

pub mod ffi {
    use super::*;
    use core::slice::{from_raw_parts as sl, from_raw_parts_mut as slm};

    unsafe fn hash(p: *const u8) -> Hash {
        sl(p, 32).try_into().unwrap()
    }
    #[no_mangle]
    pub extern "C" fn alloc(len: usize) -> *mut u8 {
        let mut v = vec![0u8; len].into_boxed_slice();
        let p = v.as_mut_ptr();
        core::mem::forget(v);
        p
    }
    /// # Safety
    /// `p` and `len` must come from `alloc`.
    #[no_mangle]
    pub unsafe extern "C" fn dealloc(p: *mut u8, len: usize) {
        drop(Box::from_raw(core::ptr::slice_from_raw_parts_mut(p, len)));
    }
    /// Writes 2n-1 hashes to `out`.
    /// # Safety
    /// Buffers must be valid for the stated lengths.
    #[no_mangle]
    pub unsafe extern "C" fn build_tree(data: *const u8, len: usize, out: *mut u8) {
        let t = tree(sl(data, len));
        for (i, x) in t.iter().enumerate() {
            slm(out.add(32 * i), 32).copy_from_slice(x);
        }
    }
    /// # Safety
    /// All pointers must reference 32 byte buffers.
    #[no_mangle]
    pub unsafe extern "C" fn make_replica_id(miner: *const u8, root: *const u8, iters: u32, out: *mut u8) {
        slm(out, 32).copy_from_slice(&replica_id(&hash(miner), &hash(root), iters));
    }
    /// # Safety
    /// Buffers must be valid for the stated lengths.
    #[no_mangle]
    pub unsafe extern "C" fn seal(data: *mut u8, len: usize, id: *const u8, iters: u32, from: usize, to: usize) {
        seal_range(slm(data, len), &hash(id), iters, from, to);
    }
    /// # Safety
    /// `out` must hold `len` bytes.
    #[no_mangle]
    pub unsafe extern "C" fn unseal_all(sealed: *const u8, len: usize, id: *const u8, iters: u32, out: *mut u8) {
        slm(out, len).copy_from_slice(&unseal(sl(sealed, len), &hash(id), iters));
    }
    pub fn proof_bound(level: u32, opens: u32, labels: u32) -> usize {
        let o = NODE + 32 * level as usize;
        opens as usize * o + labels as usize * (PARENTS * o + 32 * level as usize)
    }
    #[no_mangle]
    pub extern "C" fn proof_max(level: u32, opens: u32, labels: u32) -> usize {
        proof_bound(level, opens, labels)
    }
    /// Returns the proof length. `out` must hold `proof_max` bytes.
    /// # Safety
    /// Buffers must be valid for the stated lengths.
    #[no_mangle]
    pub unsafe extern "C" fn make_proof(
        sealed: *const u8, len: usize, sealed_tree: *const u8, plain_tree: *const u8,
        id: *const u8, seed: *const u8, opens: u32, labels: u32, out: *mut u8,
    ) -> usize {
        let count = 2 * (len / NODE) - 1;
        let p = prove(
            sl(sealed, len),
            sl(sealed_tree as *const Hash, count),
            sl(plain_tree as *const Hash, count),
            &hash(id), &hash(seed), opens, labels,
        );
        slm(out, p.len()).copy_from_slice(&p);
        p.len()
    }
    /// # Safety
    /// Buffers must be valid for the stated lengths.
    #[no_mangle]
    pub unsafe extern "C" fn check_proof(
        proof: *const u8, len: usize, segment_root: *const u8, sealed_root: *const u8,
        id: *const u8, seed: *const u8, level: u32, iters: u32, opens: u32, labels: u32,
    ) -> i32 {
        verify(sl(proof, len), &hash(segment_root), &hash(sealed_root), &hash(id), &hash(seed), level, iters, opens, labels) as i32
    }
    /// `out` must hold (to - from) * (1024 + 32 * level) bytes.
    /// # Safety
    /// Buffers must be valid for the stated lengths.
    #[no_mangle]
    pub unsafe extern "C" fn serve(sealed: *const u8, len: usize, plain_tree: *const u8, id: *const u8, iters: u32, from: usize, to: usize, out: *mut u8) {
        let t = sl(plain_tree as *const Hash, 2 * (len / NODE) - 1);
        let v = open_plain(sl(sealed, len), t, &hash(id), iters, from, to);
        slm(out, v.len()).copy_from_slice(&v);
    }
    /// Returns 1 and writes the plain nodes when every path checks out.
    /// # Safety
    /// Buffers must be valid for the stated lengths.
    #[no_mangle]
    pub unsafe extern "C" fn check_served(served: *const u8, len: usize, root: *const u8, level: u32, from: usize, out: *mut u8) -> i32 {
        match check_plain(sl(served, len), &hash(root), level, from) {
            Some(v) => {
                slm(out, v.len()).copy_from_slice(&v);
                1
            }
            None => 0,
        }
    }
}
