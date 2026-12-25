// Asks for a block and draws what the phone sent.
import { $, el, num, b58, short, calm } from '/web/util.js';
const VOTE = 'Vote111111111111111111111111111111111111111';
const bin = (s) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));
const cu16 = (b, o) => { let v = 0, s = 0, c; do { c = b[o++]; v |= (c & 127) << s; s += 7; } while (c & 128); return [v, o]; };
// Reads a transaction as it stands in the block: its signature and which programs it names.
function read(raw) {
  const b = bin(raw); let sig, keys = [];
  try {
    if (b[0] === 0x81) { const n = b[1], k = b[41]; sig = b.subarray(b.length - 64 * n, b.length - 64 * n + 64); for (let i = 0; i < k; i++) keys.push(b.subarray(42 + 32 * i, 74 + 32 * i)); }
    else { const [n, o] = cu16(b, 0); sig = b.subarray(o, o + 64); let m = o + 64 * n; m += b[m] & 128 ? 4 : 3; const [k, a] = cu16(b, m); for (let i = 0; i < k; i++) keys.push(b.subarray(a + 32 * i, a + 32 * i + 32)); }
  } catch { keys = []; }
  return { sig, size: b.length, vote: keys.some((k) => k[0] === 7 && k[1] === 97 && b58(k) === VOTE) };
}
const mixc = (a, b, t) => a.map((x, i) => Math.round(x + (b[i] - x) * t));
const ramp = (t) => (t < 0.5 ? mixc([139, 77, 255], [92, 141, 255], t * 2) : mixc([92, 141, 255], [31, 240, 164], t * 2 - 1));

// One slanted bar for every transaction, in the order they are in the block.
function draw(box, list, pick) {
  const c = el('canvas', { className: 'txs' }); c.setAttribute('role', 'img'); c.setAttribute('aria-label', `${num(list.length)} transactions, one bar each`); box.append(c);
  let cell, cols, hot = -1, t0 = performance.now(), raf, alive = true;
  const paint = (now) => {
    const w = c.clientWidth, n = list.length; if (!w || !alive) return;
    cell = Math.max(w < 500 ? 11 : 13, Math.min(46, Math.sqrt((w * (w < 700 ? w * 0.95 : 380)) / Math.max(1, n)))); cols = Math.max(1, Math.floor(w / cell)); cell = w / cols;
    const rows = Math.ceil(n / cols), h = Math.ceil(rows * cell * 0.86) + 6, d = Math.min(2, devicePixelRatio || 1);
    if (c.height !== Math.round(h * d) || c.width !== Math.round(w * d)) { c.width = Math.round(w * d); c.height = Math.round(h * d); c.style.height = `${h}px`; }
    const g = c.getContext('2d'); g.setTransform(d, 0, 0, d, 0, 0); g.clearRect(0, 0, w, h);
    const e = calm() ? 1 : Math.min(1, (now - t0) / 1100), bh = cell * 0.6, s = cell * 0.26;
    list.forEach((x, i) => {
      const q = i % cols, r = Math.floor(i / cols), k = Math.max(0, Math.min(1, e * 1.7 - (i / n) * 0.7)); if (k <= 0) return;
      const X = q * cell + s * 0.5, Y = r * cell * 0.86 + 4 + (1 - k) * (1 - k) * 46, W = cell - s - 2.5, col = ramp(Math.min(1, (q / cols) * 0.62 + (1 - r / Math.max(1, rows)) * 0.42));
      g.globalAlpha = k * (i === hot ? 1 : x.vote ? 0.24 : 1); g.fillStyle = i === hot ? '#fff' : `rgb(${col})`;
      g.beginPath(); g.moveTo(X + s, Y); g.lineTo(X + s + W, Y); g.lineTo(X + W, Y + bh); g.lineTo(X, Y + bh); g.fill();
    });
    g.globalAlpha = 1; if (e < 1) raf = requestAnimationFrame(paint);
  };
  const at = (e) => { const r = c.getBoundingClientRect(), i = Math.floor((e.clientY - r.top - 2) / (cell * 0.86)) * cols + Math.min(cols - 1, Math.floor((e.clientX - r.left) / cell)); return i >= 0 && i < list.length ? i : -1; };
  const set = (i) => { if (i !== hot && i >= 0) { hot = i; pick(list[i], i); cancelAnimationFrame(raf); t0 = -1e6; paint(performance.now()); } };
  c.addEventListener('pointermove', (e) => { if (e.pointerType === 'mouse') set(at(e)); }); c.addEventListener('click', (e) => set(at(e)));
  const ro = 'ResizeObserver' in window ? new ResizeObserver(() => { cancelAnimationFrame(raf); raf = requestAnimationFrame(paint); }) : null; ro ? ro.observe(c) : paint(t0);
  return () => { alive = false; ro?.disconnect(); cancelAnimationFrame(raf); };
}
const go = (href, text, cls = 'go') => el('a', { href, target: '_blank', rel: 'noopener', className: cls }, text);

export default function () {
  const f = $('ask'), box = $('got'); if (!f || !box) return;
  const err = $('askerr'), input = $('slot'), b = f.querySelector('button'), name = b.textContent; let busy = false, end, gone = false;
  async function ask(slot, quiet) {
    if (busy) return; busy = true; b.disabled = true; b.textContent = 'Asking'; err.textContent = ''; end?.(); end = null;
    box.hidden = false; box.className = 'got wrap asking'; box.replaceChildren(el('h2', {}, 'Asking a miner ', el('span', {}, 'for its copy.')), el('div', { className: 'wait' }, el('i'), el('i'), el('i')));
    if (!quiet) box.scrollIntoView({ behavior: calm() ? 'instant' : 'smooth', block: 'start' });
    let why, r, x; const stop = new AbortController(), t = setTimeout(() => stop.abort(), 90_000);
    try { r = await fetch(`/api/blocks/${slot}`, { signal: stop.signal }); x = r.ok ? await r.json() : null; } catch { why = 'No connection. Try again.'; }
    clearTimeout(t); busy = false; b.disabled = false; b.textContent = name; if (gone) return;
    if (!x) {
      why ??= r.status === 404 ? 'Nobody holds that block yet. Pick one from the pieces below.' : r.status === 429 ? 'That was a lot of blocks. Try again in a minute.' : 'The miners with that block just left. Try another one.';
      box.hidden = true; err.textContent = why; input.focus({ preventScroll: true }); f.scrollIntoView({ block: 'center', behavior: calm() ? 'instant' : 'smooth' }); return;
    }
    if (document.body.dataset.page === 'explorer') history.replaceState(history.state, '', `/explorer?block=${slot}`);
    const txs = x.transactions.map(read), votes = txs.filter((q) => q.vote).length, real = txs.filter((q) => !q.vote), one = el('p', { className: 'picked' });
    const pick = (q, i) => { const s = b58(q.sig); one.replaceChildren(el('b', {}, `Transaction ${num(i + 1)}`), el('span', {}, q.vote ? 'Vote' : `${num(q.size)} bytes`), go(`https://solscan.io/tx/${s}`, short(s))); };
    const ms = Math.max(x.ms, 10);
    box.className = 'got wrap'; box.replaceChildren(
      el('h2', {}, `Block ${num(x.slot)} `, el('span', {}, `back in ${(ms / 1000).toFixed(ms < 1000 ? 2 : 1)} s.`)),
      el('p', { className: 'lead' }, `A miner opened its sealed copy and sent this${txs.length ? `. ${num(txs.length)} real Solana transactions` : ''}${votes && real.length ? ', the bright ones are payments, swaps and programs' : ''}.`));
    end = draw(box, txs, pick);
    const show = real.length ? real : txs; if (show.length) pick(show[0], txs.indexOf(show[0]));
    box.append(one, el('dl', { className: 'facts2' }, ...[['Blockhash', x.blockhash], ['Block before it', num(x.parentSlot)], ['Sent by', x.servedBy.map(short).join(', ')]].map(([k, v]) => el('div', {}, el('dt', {}, k), el('dd', {}, v)))), el('p', { className: 'acts' }, go(`https://solscan.io/block/${x.slot}`, 'Compare on Solscan', 'btn small ghost')));
    if (!quiet) box.focus({ preventScroll: true });
  }
  const slotOf = (v) => { const d = String(v).trim(); const m = /solscan\.io\/block\/(\d+)/.exec(d)?.[1] ?? d.replace(/[\s,.'’_]/g, ''); return /^\d{1,12}$/.test(m) ? String(Number(m)) : null; };
  const submit = (e) => { e.preventDefault(); const s = slotOf(input.value); if (!s) { err.textContent = 'A block number has only digits, like 389201123.'; input.focus(); return; } input.value = s; ask(s); };
  const link = (e) => { const a = e.target.closest('[data-ask]'); if (!a || e.metaKey || e.ctrlKey || e.shiftKey || e.button) return; e.preventDefault(); input.value = a.dataset.ask; ask(a.dataset.ask); };
  f.addEventListener('submit', submit); input.addEventListener('input', () => { err.textContent = ''; }); document.addEventListener('click', link);
  const want = document.body.dataset.page === 'explorer' && slotOf(new URLSearchParams(location.search).get('block') ?? ''); if (want) ask(want);
  return () => { gone = true; end?.(); document.removeEventListener('click', link); };
}
