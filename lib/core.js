// Thin wrapper over core.wasm. Runs unchanged in Node, browsers and workers.
export const NODE = 1024;
export const CHECKS = ['valid', 'wrong length', 'copy not held', 'parent not held', 'not sealed correctly', 'bad parameters'];

export async function loadCore(bytes) {
  const { instance } = await WebAssembly.instantiate(bytes, {});
  const x = instance.exports;
  const mem = () => new Uint8Array(x.memory.buffer);
  // Runs fn with every input copied into wasm memory, then frees it.
  const call = (inputs, outLen, fn) => {
    const ptrs = inputs.map((b) => { const p = x.alloc(b.length); mem().set(b, p); return p; });
    const out = outLen ? x.alloc(outLen) : 0;
    try {
      const r = fn(...ptrs, out);
      return { r, out: outLen ? mem().slice(out, out + outLen) : null };
    } finally {
      ptrs.forEach((p, i) => x.dealloc(p, inputs[i].length));
      if (outLen) x.dealloc(out, outLen);
    }
  };
  const need = (b, n, what) => { if (!(b instanceof Uint8Array) || b.length !== n) throw new Error(`${what} must be ${n} bytes`); };

  return {
    // Returns every tree hash; the root is the last 32 bytes.
    tree(data) {
      const n = data.length / NODE;
      return call([data], 32 * (2 * n - 1), (d, out) => x.build_tree(d, data.length, out)).out;
    },
    replicaId(miner, segmentRoot, iters) {
      need(miner, 32, 'miner'); need(segmentRoot, 32, 'segment root');
      return call([miner, segmentRoot], 32, (m, r, out) => x.make_replica_id(m, r, iters, out)).out;
    },
    // Seals in slices so a phone stays responsive. onSlice(done 0..1) may be async.
    async seal(plain, id, iters, onSlice, slice = 32) {
      need(id, 32, 'id');
      const n = plain.length / NODE;
      const p = x.alloc(plain.length), q = x.alloc(32);
      mem().set(plain, p); mem().set(id, q);
      try {
        for (let i = 0; i < n; i += slice) {
          x.seal(p, plain.length, q, iters, i, Math.min(n, i + slice));
          if (onSlice) await onSlice(Math.min(n, i + slice) / n);
        }
        return mem().slice(p, p + plain.length);
      } finally { x.dealloc(p, plain.length); x.dealloc(q, 32); }
    },
    unseal(sealed, id, iters) {
      need(id, 32, 'id');
      return call([sealed, id], sealed.length, (s, i, out) => x.unseal_all(s, sealed.length, i, iters, out)).out;
    },
    prove({ sealed, sealedTree, plainTree, id, seed, opens, labels }) {
      const level = Math.log2(sealed.length / NODE);
      const { r, out } = call([sealed, sealedTree, plainTree, id, seed], x.proof_max(level, opens, labels),
        (s, st, pt, i, sd, o) => x.make_proof(s, sealed.length, st, pt, i, sd, opens, labels, o));
      return out.slice(0, r);
    },
    verify({ proof, segmentRoot, sealedRoot, id, seed, level, iters, opens, labels }) {
      need(segmentRoot, 32, 'segment root'); need(sealedRoot, 32, 'sealed root'); need(id, 32, 'id'); need(seed, 32, 'seed');
      return call([proof, segmentRoot, sealedRoot, id, seed], 0,
        (p, a, b, c, d) => x.check_proof(p, proof.length, a, b, c, d, level, iters, opens, labels)).r;
    },
    // Plain nodes [from, to) read out of a sealed copy, with their Merkle paths.
    serve({ sealed, plainTree, id, iters, from, to }) {
      const level = Math.log2(sealed.length / NODE);
      if (!(from >= 0 && from < to && to <= sealed.length / NODE)) throw new Error('bad range');
      return call([sealed, plainTree, id], (to - from) * (NODE + 32 * level), (s, t, i, out) => x.serve(s, sealed.length, t, i, iters, from, to, out)).out;
    },
    // The plain bytes, or null when anything does not match the segment root.
    checkServed(served, segmentRoot, level, from) {
      need(segmentRoot, 32, 'segment root');
      const count = served.length / (NODE + 32 * level);
      if (!Number.isInteger(count) || !count) return null;
      const { r, out } = call([served, segmentRoot], count * NODE, (s, t, o) => x.check_served(s, served.length, t, level, from, o));
      return r ? out : null;
    },
    proofMax: (level, opens, labels) => x.proof_max(level, opens, labels),
  };
}
export const rootOf = (tree) => tree.slice(tree.length - 32);
