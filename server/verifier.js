// Proof checks run on worker threads so the network loop never stalls.
import { Worker, isMainThread, parentPort } from 'node:worker_threads';
import { availableParallelism } from 'node:os';
import { core } from '../lib/node-core.js';
if (!isMainThread) {
  const c = await core();
  parentPort.on('message', ({ id, job }) => {
    let r;
    try { r = c.verify(job); } catch { r = 5; }
    parentPort.postMessage({ id, r });
  });
}
export function verifier(size = Math.max(1, Math.min(8, availableParallelism() - 1))) {
  const waiting = new Map();
  let n = 0;
  const spawn = () => {
    const w = new Worker(new URL(import.meta.url));
    w.jobs = 0;
    w.on('message', ({ id, r }) => { w.jobs--; waiting.get(id)?.(r); waiting.delete(id); });
    w.on('error', (e) => console.error('[verifier]', e.message));
    return w;
  };
  const pool = Array.from({ length: size }, spawn);
  return {
    check: (job) => new Promise((ok) => { const w = pool.reduce((a, b) => (b.jobs < a.jobs ? b : a)); w.jobs++; waiting.set(++n, ok); w.postMessage({ id: n, job }); }),
    close: () => Promise.all(pool.map((w) => w.terminate())),
  };
}
