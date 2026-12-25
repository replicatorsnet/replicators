// The live chart: reads real blocks through the same RPC anyone can use and builds the chart from them.
import { $, el } from '/web/util.js';
import { Flow, lens } from '/web/flow.js';
const PLAIN = new Set(['11111111111111111111111111111111', 'ComputeBudget111111111111111111111111111111', 'TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA', 'TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb', 'ATokenGPvbdGVxr1b2hvZbsiqW5xWH25efTNsLJA8knL', 'L2TExMFKdjpN9kozasaurPirfHy9P8sbXoAN1qA3S95', 'MemoSq4gqABAXKb96qnH8TysNcWxMyWCqXgDLGmfcHr', 'Memo1UhkJRfHyvLMcVucJwxXeuD728EqVDDwQDxFMNo', 'AddressLookupTab1e1111111111111111111111111']);
const NAMES = { transfer: 'Transfers', pAMMBay6oceH9fJKBRHGP5D4bD4sWpmSwMn52FMfXEA: 'PumpSwap', '6EF8rrecthR5Dkzon8Nwu78hRvfCKubJ14M5uBEwF6P': 'Pump.fun', EtrnLzgbS7nMMy5fbD42kXiUzGg8XQzJ972Xtk1cjWih: 'Phoenix', cpamdpZCGKUy5JxQXB4dcpGPiikHawvSWAd6mEn1sGG: 'Meteora', LBUZKhRxPF3XUpBCjp4YzTKgLccjZhTSDM9YuVaPwxo: 'Meteora DLMM', JUP6LkbZbjS1jKKwapdHNy74zcZ3tLUZoi5QNyVTaV4: 'Jupiter', '675kPX9MHTjS2zt1qfr1NYHuzeLXfQM9H24wFSUt1Mp8': 'Raydium', CPMMoo8L3F4NbTegBCKVNunggL7H1ZpdTHKxQB5qKP1C: 'Raydium CPMM', CAMMCzo5YL8w4VFF8KVHrK22GGUsp5VTaW7grrKgrWqK: 'Raydium CLMM', LanMV9sAd7wArD4vJFi2qDdfnVhFxYSUg6eADduJ3uj: 'LaunchLab', whirLbMiicVdio4qvUfM5KAg6Ct8VwpYzGff3uctyCc: 'Orca', Vote111111111111111111111111111111111111111: 'Votes', BGUMAp9Gq7iTEuizy4pqaxsTyUCBK68MDfK752saRPUY: 'Bubblegum', Stake11111111111111111111111111111111111111: 'Staking', metaqbxxUerdq28cj1RbAWkYQm3ybzjb6a8bt518x1s: 'Metaplex', S73nFsnUsMgWXzhw4ZqUfd8k7bXVpqZB5JL1g7oR51t: 'Replicators' };
const name = (p) => NAMES[p] ?? `${p.slice(0, 4)}…${p.slice(-4)}`, num = (n) => n.toLocaleString('en-US');
const TOP = 9, REST = 9;

export default function live() {
  const box = $('flow'), canvas = box?.querySelector('canvas'); if (!canvas) return;
  const calm = matchMedia('(prefers-reduced-motion:reduce)').matches, phone = matchMedia('(max-width:900px)'), WANT = phone.matches ? 10 : 24, FIRST = 3;
  let gone = false, flow = null, raf = 0, timer = 0, top = null, playAt = 0, clock = 0, last = 0, x = [], layer = 0.24, seenAt = 0, mx = 0, my = 0, sx = 0, sy = 0;
  const wait = [], landing = [], shown = [], got = new Set(), stop = new AbortController(), labels = $('labels'), list = $('rank'), now = $('now');
  const say = (...a) => now.replaceChildren(...a);
  async function ask(method, params) {
    const r = await fetch('/rpc', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }), signal: stop.signal });
    const j = await r.json(); if (j.error) throw new Error(j.error.message); return { result: j.result, by: r.headers.get('x-served-by')?.split(',')[0] };
  }
  const used = (t) => { const k = t.transaction.message.accountKeys; for (const i of t.transaction.message.instructions) { const p = k[i.programIdIndex]; if (!PLAIN.has(p)) return p; } return 'transfer'; };
  async function read(slot) {
    if (got.has(slot)) return; got.add(slot);
    try { const { result, by } = await ask('getBlock', [slot, { maxSupportedTransactionVersion: 1 }]); if (!gone && result.transactions.length) { wait.push({ slot, by, programs: result.transactions.map(used) }); begin(); } } catch { got.delete(slot); }
  }
  async function fill() {
    const { result: newest } = await ask('getSlot', []), { result: held } = await ask('getBlocks', [Math.max(0, newest - 400), newest]);
    const todo = held.filter((s) => !got.has(s)).slice(-Math.max(0, WANT - got.size)); if (gone) return;
    await Promise.all([0, 1, 2].map(async () => { while (todo.length && !gone) await read(todo.shift()); }));
  }
  const load = () => fill().catch(() => {}).finally(() => { if (!gone && got.size < WANT) timer = setTimeout(load, 8000); });

  // The nine busiest programs are picked from the first blocks, then keep their stacks.
  function begin() {
    if (top || wait.length < FIRST) return;
    const c = new Map(); for (const b of wait) for (const p of b.programs) c.set(p, (c.get(p) ?? 0) + 1);
    top = [...c].sort((a, b) => b[1] - a[1]).slice(0, TOP).map(([p]) => ({ p, n: 0, tag: null, row: null }));
    for (const t of top) { t.tag = el('div', {}, el('b', {}, name(t.p)), el('span', {}, '')); labels.append(t.tag); }
    place(true); box.classList.add('on');
  }
  function place(first) {
    const order = [...top].sort((a, b) => b.n - a.n), all = shown.reduce((s, b) => s + b.programs.length, 0);
    order.forEach((t, i) => { t.x = (i - (TOP - 1) / 2) * 3.35; }); if (first) x = top.map((t) => t.x);
    if (!all) return; list.hidden = false; $('total').textContent = num(all); $('blocks').textContent = num(shown.length);
    $('rows').replaceChildren(...order.filter((t) => t.n).map((t) => el('li', {}, t.p === 'transfer' ? el('b', {}, name(t.p)) : el('a', { href: `https://solscan.io/account/${t.p}`, target: '_blank', rel: 'noopener' }, name(t.p)), el('i', { style: `width:${(t.n / order[0].n) * 100}%` }), el('span', {}, `${num(t.n)} · ${((t.n / all) * 100).toFixed(1)}%`))));
  }
  function show(b) {
    const cols = b.programs.map((p) => { const i = top.findIndex((t) => t.p === p); return i < 0 ? REST : i; });
    if (flow && !flow.add(cols, clock)) return;
    say(el('b', {}, `Block ${num(b.slot)}`), el('span', {}, b.by ? ` read from miner ${b.by.slice(0, 4)}…${b.by.slice(-4)}` : ' read from a miner'));
    landing.push({ b, cols, at: clock + (calm ? 0 : 2.7) });
  }
  function tick(t) {
    if (gone) return; raf = requestAnimationFrame(tick); const dt = Math.min(0.05, (t - last) / 1000 || 0); last = t;
    if (document.hidden || (seenAt && !box.seen)) return; clock += dt;
    if (top && wait.length && clock > playAt) { playAt = clock + (calm ? 0.2 : wait.length > 8 ? 1.5 : 2.1); show(wait.shift()); }
    while (landing.length && clock >= landing[0].at) { const { b, cols } = landing.shift(); shown.push(b); for (const i of cols) if (i < TOP) top[i].n++; place(); }
    if (!flow) return;
    const r = Math.min(devicePixelRatio || 1, phone.matches ? 2 : 1.6), w = Math.round(box.clientWidth * r), h = Math.round(box.clientHeight * r); if (!w || !h) return; flow.size(w, h);
    const a = w / h, narrow = a < 1, ease = 1 - Math.exp(-dt * 3.2);
    if (top) { let tall = 8; top.forEach((q, i) => { x[i] += (q.x - x[i]) * ease; flow.x[i] = x[i]; tall = Math.max(tall, q.n / 20); }); layer += (Math.min(narrow ? 0.4 : 0.26, (narrow ? 17 : 9.6) / tall) - layer) * ease; flow.layer = layer; }
    sx += (mx - sx) * ease; sy += (my - sy) * ease; const far = Math.max(30, 30.5 / Math.min(a, 1.5) * 1.42), eye = [Math.sin(clock * 0.09) * 3.4 + sx * 5, 9.2 - sy * 3, narrow ? far * 1.08 : far], at = [0, narrow ? 5 : 6.4, 0];
    const vp = lens(eye, at, 0.72, a, narrow ? 0.36 : -0.1); flow.slab[0] = narrow ? 0 : 7.5; flow.slab[1] = narrow ? 24 : 11.4; flow.slab[3] = narrow ? 10 : 6.4; flow.still = calm ? 1 : 0; flow.draw(clock, vp, eye);
    if (top) top.forEach((q, i) => { const p = [flow.x[i], 0, 1.5, 1], o = [0, 1, 3].map((k) => p.reduce((s, v, c) => s + vp[c * 4 + k] * v, 0)); q.tag.style.transform = `translate(${((o[0] / o[2]) * 0.5 + 0.5) * box.clientWidth}px,${(0.5 - (o[1] / o[2]) * 0.5) * box.clientHeight}px) translate(-50%,24px)`; q.tag.lastChild.textContent = q.n ? num(q.n) : ''; });
  }
  const eyeOn = new IntersectionObserver(([e]) => { box.seen = e.isIntersecting; seenAt = 1; }); eyeOn.observe(box);
  const move = (e) => { if (e.pointerType === 'mouse') { mx = e.clientX / innerWidth * 2 - 1; my = e.clientY / innerHeight * 2 - 1; } }; addEventListener('pointermove', move, { passive: true });
  const lost = (e) => { e.preventDefault(); flow = null; box.classList.add('flat'); }; canvas.addEventListener('webglcontextlost', lost);
  const sky = new Image(); sky.src = '/web/aurora.jpg'; sky.decode().then(() => { if (!gone) flow = new Flow(canvas, sky); }).catch(() => box.classList.add('flat')).finally(() => { if (!gone) { raf = requestAnimationFrame(tick); load(); } });
  return () => { gone = true; stop.abort(); clearTimeout(timer); cancelAnimationFrame(raf); eyeOn.disconnect(); removeEventListener('pointermove', move); canvas.removeEventListener('webglcontextlost', lost); flow?.free(); };
}
