// Keeps the heavy work off the page so it stays smooth while a phone seals its copy.
import { loadCore } from '/core.js';
import { Miner } from '/miner.js';
import * as ed from '/web/ed25519.js';

const A = '123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz';
const b58 = (b) => { let n = 0n, s = ''; for (const x of b) n = n * 256n + BigInt(x); while (n) { s = A[Number(n % 58n)] + s; n /= 58n; } for (const x of b) { if (x) break; s = '1' + s; } return s; };
const req = (r) => new Promise((ok, no) => { r.onsuccess = () => ok(r.result); r.onerror = () => no(r.error); });
const say = (k, d = {}) => postMessage([k, d]);

// Saved on the phone. When a browser refuses to save (private window, no room left) the copy lives in memory.
const ram = new Map();
let base = null, told = false;
const memory = () => { if (!told) { told = true; say('memory'); } };
const opened = (async () => { const o = indexedDB.open('replicators', 1); o.onupgradeneeded = () => o.result.createObjectStore('copies'); base = await Promise.race([req(o), new Promise((_, no) => setTimeout(() => no(new Error('slow')), 6000))]); })().catch(() => { base = null; memory(); });
const os = async (mode) => { await opened; return base?.transaction('copies', mode).objectStore('copies'); };
const written = (s, r) => new Promise((ok, no) => { r.onerror = () => no(r.error); s.transaction.oncomplete = ok; s.transaction.onabort = s.transaction.onerror = () => no(s.transaction.error); });
const store = {
  get: async (k) => { if (ram.has(k)) return ram.get(k); try { const s = await os('readonly'); return s && await req(s.get(k)); } catch { return undefined; } },
  set: async (k, v) => { try { const s = await os('readwrite'); if (!s) throw 0; await written(s, s.put(v, k)); ram.delete(k); } catch { ram.set(k, v); memory(); } },
  del: async (k) => { ram.delete(k); try { const s = await os('readwrite'); if (s) await written(s, s.delete(k)); } catch {} },
  keys: async () => { let l = []; try { const s = await os('readonly'); if (s) l = await req(s.getAllKeys()); } catch {} return [...new Set([...l, ...ram.keys()])].filter((k) => k !== 'key'); },
};
// Never replaces a key that exists.
async function secretKey() {
  const have = await store.get('key'); if (have) return have;
  const fresh = ed.utils.randomPrivateKey();
  try { const s = await os('readwrite'); if (!s) throw 0; await written(s, s.add(fresh, 'key')); } catch { if (!(await store.get('key'))) { ram.set('key', fresh); memory(); } }
  return await store.get('key');
}

// A download that stops moving is dropped and tried again.
async function pull(url) {
  const stop = new AbortController(); let t; const still = () => { clearTimeout(t); t = setTimeout(() => stop.abort(), 30_000); };
  try {
    still(); const r = await fetch(url, { signal: stop.signal }); if (!r.ok || !r.body?.getReader) { const b = r.ok ? await r.arrayBuffer() : null; return { ok: r.ok, status: r.status, arrayBuffer: async () => b }; }
    const all = Number(r.headers.get('content-length')) || 0, rd = r.body.getReader(), got = []; let n = 0, last = 0;
    for (;;) { const { done, value } = await rd.read(); if (done) break; still(); got.push(value); n += value.length; if (all && Date.now() - last > 150) { last = Date.now(); say('pulling', { done: Math.min(1, n / all) }); } }
    const b = new Uint8Array(n); let o = 0; for (const x of got) { b.set(x, o); o += x.length; }
    return { ok: true, status: 200, arrayBuffer: async () => b.buffer };
  } finally { clearTimeout(t); }
}

let miner, heard = 0, gone = false;
// A phone that slept or lost signal can hold a dead line for minutes. Ask, and drop it when nothing comes back.
function drop() { const ws = miner?.ws, f = ws?.onclose; if (!ws || !f) return; ws.onclose = ws.onmessage = ws.onerror = null; try { ws.close(); } catch {} f({ code: 1006 }); }
function check() { if (!miner?.ws || miner.ws.readyState > 1) return; const t = Date.now(); miner.send({ type: 'more' }); setTimeout(() => { if (heard < t) drop(); }, 9000); }
class Line extends WebSocket { constructor(u) { super(u); heard = Date.now(); this.addEventListener('message', () => { heard = Date.now(); }); setTimeout(() => { if (this.readyState === 0) { const f = this.onclose; this.onclose = this.onerror = null; try { this.close(); } catch {} f?.({ code: 1006 }); } }, 20_000); } }

async function mine(payout) {
  const secret = await secretKey(), pub = await ed.getPublicKeyAsync(secret);
  let core; for (let t = 0; !core; t++) { if (gone) return; try { const r = await fetch('/core.wasm'); if (!r.ok) throw new Error(); core = await loadCore(await r.arrayBuffer()); } catch (e) { if (typeof WebAssembly === 'undefined') throw new Error('old browser'); say('offline'); await new Promise((r) => setTimeout(r, Math.min(15_000, 1500 * (t + 1)))); } }
  if (gone) return;
  miner = new Miner({ core, store, WebSocket: Line, fetch: pull, key: { pub, address: b58(pub), sign: (m) => ed.signAsync(m, secret) } }, { url: location.origin, payout });
  miner.on.any = (k, d) => say(k, k === 'ready' ? { copies: d.copies.length, owed: d.owed } : d);
  const beat = setInterval(() => { if (miner.live && Date.now() - heard > 50_000) check(); }, 10_000);
  try { await miner.start(); } finally { clearInterval(beat); }
}
const fail = (e) => say('failed', { reason: String(e?.message ?? e) });
onmessage = async ({ data }) => {
  if (data.stop) { gone = true; miner?.stop(); return close(); }
  if (data.check) return check();
  // One tab mines at a time, so two tabs never fight over the same copy. The next one takes over when it closes.
  const locks = navigator.locks, go = () => mine(data.payout).catch(fail);
  if (!locks) return go();
  let got = false;
  await locks.request('replicators', { ifAvailable: true }, async (l) => { if (l) { got = true; await go(); } });
  if (!got) { say('busy'); await locks.request('replicators', async () => { if (gone) return; say('mine'); await go(); }); }
};
