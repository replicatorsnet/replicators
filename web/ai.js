// The data and agent pages: both talk to the same address an AI agent uses.
import { $, el } from '/web/util.js';
const num = (n) => Number(n).toLocaleString('en-US');
const link = (sig) => `https://solscan.io/tx/${sig}`;
async function call(name, args, signal) {
  const r = await fetch('/mcp', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } }), signal });
  const j = await r.json(); if (j.error || j.result.isError) throw new Error(j.error?.message ?? j.result.content[0].text); return j.result.structuredContent;
}
const line = (t) => el('li', {}, el('a', { href: link(t.signature), target: '_blank', rel: 'noopener' }, t.text));
const calm = matchMedia('(prefers-reduced-motion:reduce)').matches;

export default function ai() {
  const stop = new AbortController(), timers = new Set(); const later = (f, ms) => timers.add(setTimeout(f, ms));
  if ($('stream')) stream().catch(() => {});
  async function stream() {
    const { newest } = await call('latest_blocks', { limit: 1 }, stop.signal), b = await call('read_block', { slot: newest, limit: 100 }, stop.signal); if (stop.signal.aborted) return;
    // One of each sentence shape first, so the first lines are not all the same trade.
    const seen = new Map(), rows = b.transactions.filter((t) => t.kind !== 'account').map((t) => { const k = t.text.replace(/\b\w{4}\.\.\.\w{4}\b|[\d.]+/g, ''); const n = seen.get(k) ?? 0; seen.set(k, n + 1); return { t, n }; }).sort((x, y) => x.n - y.n).slice(0, 24).map((x) => x.t);
    if (!rows.length) return; $('stream').hidden = false; $('from').textContent = `Block ${num(b.slot)}, read just now from miner ${b.served_by_miner.slice(0, 4)}…${b.served_by_miner.slice(-4)}.`;
    const ol = $('lines'), show = 6; let i = show; ol.replaceChildren(...rows.slice(0, show).map(line)); if (calm || rows.length <= show) return;
    const next = () => { if (stop.signal.aborted) return; if (!document.hidden) { const x = line(rows[i++ % rows.length]); x.className = 'in'; ol.prepend(x); ol.lastElementChild.remove(); } later(next, 2600); }; later(next, 2600);
  }
  const ASK = [['busiest_programs', { blocks: 3 }], ['find_transactions', { kind: 'launch', blocks: 8, limit: 8 }], ['find_transactions', { kind: 'transfer', blocks: 2, limit: 8 }], ['read_block', { limit: 8 }]];
  let turn = 0;
  const asks = $('asks'), out = $('answer');
  async function ask(b) {
    const mine = ++turn, [name, args] = ASK[b.dataset.ask]; for (const x of asks.querySelectorAll('[data-ask]')) x.setAttribute('aria-pressed', x === b);
    out.hidden = false; out.replaceChildren(el('p', { className: 'dim' }, 'Reading blocks from our miners'));
    try {
      const a = { ...args }; if (name === 'read_block') a.slot = (await call('latest_blocks', { limit: 1 }, stop.signal)).newest;
      const r = await call(name, a, stop.signal); if (mine !== turn) return;
      const head = el('p', { className: 'used' }, 'Used ', el('code', {}, name)); let body, sum;
      if (r.programs) { const top = r.programs.slice(0, 8); sum = `${num(r.transactions)} transactions in ${r.blocks.length} ${r.blocks.length === 1 ? 'block' : 'blocks'}`; body = el('ol', { className: 'rows bars' }, ...top.map((p) => el('li', {}, el('a', { href: `https://solscan.io/account/${p.program}`, target: '_blank', rel: 'noopener' }, p.name ?? `${p.program.slice(0, 4)}…${p.program.slice(-4)}`), el('i', { style: `width:${(p.transactions / top[0].transactions) * 100}%` }), el('span', {}, num(p.transactions))))); }
      else { const n = r.looked_through?.length; sum = r.looked_through ? (r.found ? `${num(r.found)} found in the newest ${n === 1 ? 'block' : `${n} blocks`}` : `None in the newest ${n === 1 ? 'block' : `${n} blocks`}. Ask again in a minute.`) : `Block ${num(r.slot)} holds ${num(r.transactions_in_block)} transactions`; body = el('ol', { className: 'lines' }, ...r.transactions.map(line)); }
      out.replaceChildren(head, el('h3', {}, sum), body);
    } catch (e) { if (mine === turn && !stop.signal.aborted) out.replaceChildren(el('p', {}, 'No answer this time. Ask again in a moment.')); }
  }
  const press = (e) => { const b = e.target.closest('[data-ask]'); if (b) ask(b); };
  asks?.addEventListener('click', press);
  return () => { stop.abort(); for (const t of timers) clearTimeout(t); asks?.removeEventListener('click', press); };
}
