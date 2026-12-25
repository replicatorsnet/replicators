// Checks a real proof in the visitor's browser, with the same code the network uses.
import { $, el, num, unb58, calm } from '/web/util.js';
const unhex = (s) => Uint8Array.from(s.match(/../g), (x) => parseInt(x, 16)), hex = (b) => Array.from(b, (x) => x.toString(16).padStart(2, '0')).join('');
const cat = (...p) => { const o = new Uint8Array(p.reduce((n, x) => n + x.length, 0)); let a = 0; for (const x of p) { o.set(x, a); a += x.length; } return o; };
const sha = async (...p) => new Uint8Array(await crypto.subtle.digest('SHA-256', cat(...p)));
const text = (s) => new TextEncoder().encode(s), le = (v, n) => { const b = new Uint8Array(n); let x = BigInt(v); for (let i = 0; i < n; i++) { b[i] = Number(x & 255n); x >>= 8n; } return b; };
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
let core; const load = () => (core ??= Promise.all([import('/core.js'), fetch('/core.wasm').then((r) => { if (!r.ok) throw new Error('core'); return r.arrayBuffer(); })]).then(([m, b]) => m.loadCore(b)).catch((e) => { core = null; throw e; }));
// Where the random number points: the same sum the phone had to do.
async function places(d, id) { const n = 2 ** d.level, out = []; for (let k = 0; k < d.opens; k++) { const r = await sha(text('replicators/challenge/v1'), unhex(d.seed), id, unhex(d.sealed), le(k, 4)); let v = 0n; for (let i = 7; i >= 0; i--) v = v * 256n + BigInt(r[i]); out.push(Number(v % BigInt(n)) / n); } return out; }
// The one fingerprint that stands for every result of the round.
async function rootOf(n, rows) {
  let l = []; for (const r of rows) l.push(await sha(Uint8Array.of(4), le(n, 8), unb58(r.miner), le(r.segment, 8), unhex(r.sealedRoot), unhex(r.proofHash), Uint8Array.of(r.check)));
  while (l.length > 1) { const up = []; for (let i = 0; i < l.length; i += 2) up.push(await sha(Uint8Array.of(5), l[i], l[i + 1] ?? l[i])); l = up; } return hex(l[0]);
}
export default function () {
  const lab = $('lab'); if (!lab) return;
  const box = $('piece3d'), check = $('check'), cheat = $('cheat'), ticks = $('ticks'), name = check.textContent; let d, scene, proof, id, gone = false, busy = false, turn = 0;
  const line = (t, cls = '', href) => ticks.append(el('li', { className: cls }, t, ...(href ? [' ', el('a', { href, target: '_blank', rel: 'noopener' }, 'See it')] : [])));
  async function choose(data) {
    const t = ++turn; d = data; proof = null; cheat.hidden = true; ticks.replaceChildren(); check.hidden = false; check.textContent = name; scene?.stop(); scene = null;
    try {
      const c = await load(); id = c.replicaId(unb58(d.miner), unhex(d.root), d.iters);
      const at = await places(d, id); if (gone || t !== turn) return;
      if (!calm()) { const m = await import('/web/scenes.js'); if (gone || t !== turn) return; scene = m.pieceScene(box, at); }
    } catch {}
  }
  const run = (p) => { const t = performance.now(); let r = 5; r = c0.verify({ proof: p, segmentRoot: unhex(d.root), sealedRoot: unhex(d.sealed), id, seed: unhex(d.seed), level: d.level, iters: d.iters, opens: d.opens, labels: d.labels }); return [r, performance.now() - t]; };
  let c0;
  check.onclick = async () => {
    if (busy) return; busy = true; check.disabled = true; check.textContent = 'Checking'; ticks.replaceChildren(); cheat.hidden = true; scene?.all(0); const t = turn;
    try {
      c0 = await load(); id ??= c0.replicaId(unb58(d.miner), unhex(d.root), d.iters);
      const r = await fetch(`/api/epochs/${d.round}/proofs/${d.miner}/${d.segment}`); if (r.status === 404) throw new Error('This proof is older than the ones kept here. Its result stays on Solana.'); if (!r.ok) throw new Error('No connection. Try again.');
      proof = new Uint8Array(await r.arrayBuffer()); const [bad, ms] = run(proof), print = hex(await sha(proof)) === d.hash; if (gone || t !== turn) return;
      if (!bad) for (let i = 0; i < d.opens; i++) { scene?.set(i, 1); if (scene) await wait(42); if (gone || t !== turn) return; }
      else scene?.all(-1);
      line(bad ? 'This proof does not hold.' : `Real. All ${d.opens} answers fit the sealed copy.`, bad ? 'bad big' : 'big');
      if (!bad) { line(`Checked by your browser in ${ms < 1 ? 'under 1' : num(Math.round(ms))} ms.`); cheat.hidden = false; }
      if (!bad && print) try {
        const e = await (await fetch(`/api/epochs/${d.round}`)).json(); if (e.results.length <= 4000 && await rootOf(d.round, e.results) === e.proofsRoot && e.recordTx && !gone && t === turn) line('Its fingerprint is in the results written on Solana.', '', `https://solscan.io/tx/${e.recordTx}`);
      } catch {}
      check.textContent = 'Check again';
    } catch (e) { if (!gone && t === turn) { line(/^This proof|^No conn/.test(e.message) ? e.message : 'No connection. Try again.', 'bad'); check.textContent = name; } } finally { busy = false; check.disabled = false; }
  };
  // Changes one byte of one answer, then runs the very same check.
  cheat.onclick = async () => {
    if (busy || !proof) return; busy = true; const each = 1024 + 32 * d.level, j = d.labels + Math.floor(Math.random() * (d.opens - d.labels)), p = proof.slice(); p[p.length - (d.opens - j) * each + Math.floor(Math.random() * 1024)] ^= 1;
    const [bad] = run(p); ticks.replaceChildren(); scene?.all(0); for (let i = 0; i < d.opens; i++) { scene?.set(i, bad && i === j ? -1 : i < j ? 1 : 0); if (scene) await wait(28); if (i === j || gone) break; }
    if (!gone) { line(bad ? 'Caught.' : 'It passed.', bad ? 'bad big' : 'big'); if (bad) { line(`One byte was changed in answer ${j + 1} of ${d.opens}, and the whole proof fails.`); line('That is why a phone has to really keep its piece.'); } check.textContent = 'Check the real one'; } busy = false;
  };
  const pick = (e) => { const b = e.target.closest('button[data-proof]'); if (!b || busy) return; const x = JSON.parse(b.dataset.proof), who = b.closest('li').querySelector('.who'), l = $('lab-who'); l.textContent = who.textContent; l.href = who.href; lab.scrollIntoView({ behavior: calm() ? 'instant' : 'smooth' }); choose(x).then(() => check.click()); };
  document.addEventListener('click', pick); choose(JSON.parse(lab.dataset.proof));
  return () => { gone = true; scene?.stop(); document.removeEventListener('click', pick); };
}
