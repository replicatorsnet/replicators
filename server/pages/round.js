import { page, num, many, sol, size, short, esc, tx, out, art } from './layout.js';
import { person, span, numbers } from './parts.js';
import { pager } from './explorer.js';
const PER = 40;
const said = (c) => (c === 0 ? 'Proven' : c === 255 ? 'No answer' : c === 254 ? 'Too late' : 'Refused');

export function round(ctx, e, at = 1) {
  const n = e._id, done = ['paying', 'done'].includes(e.status), all = done ? e.results : [], good = all.filter((r) => r.check === 0);
  const paid = done ? e.accounts.filter((a) => a.paid !== '0' && !(e.returned ?? []).includes(a.to)).sort((a, b) => Number(b.paid) - Number(a.paid)) : [];
  // Payments go out in address order, a fixed number to a transaction.
  const order = done ? e.accounts.filter((a) => a.paid !== '0').map((a) => a.to).sort() : [], txOf = (to) => e.payTxs?.[Math.floor(order.indexOf(to) / (e.params?.pageSize ?? 16))];
  const pages = Math.max(1, Math.ceil(Math.max(all.length, paid.length) / PER)), p = Math.min(Math.max(1, at), pages), cut = (l) => l.slice((p - 1) * PER, p * PER);
  const kept = e.newest - n < ctx.proofsKept, segs = e.segs;
  const data = (r) => esc(JSON.stringify({ round: n, miner: r.miner, segment: r.segment, root: segs.get(r.segment)?.root, sealed: r.sealedRoot, hash: r.proofHash, level: r.level, seed: e.seed, iters: e.params.iters, opens: e.params.opens, labels: e.params.labels }));
  const can = (r) => kept && r.kept && r.check === 0 && segs.has(r.segment);
  const first = good.find(can), secs = (done ? e.params.deadlineMs : 4000) / 1000;
  const row = (r) => `<li${r.check ? ' class="no"' : ''}><b>${person(r.payout)}</b><span>${segs.has(r.segment) ? span(segs.get(r.segment)) : `Piece ${num(r.segment)}`}, ${size(r.bytes)}</span><span>${said(r.check)}${r.check === 0 && r.ms !== null ? ` in ${(Math.max(r.ms, 10) / 1000).toFixed(2)} s` : ''}</span>${can(r) ? `<button class="go" data-proof="${data(r)}">Check it</button>` : ''}</li>`;
  const move = `<nav class="pager" aria-label="Rounds">${e.older ? `<a href="/explorer/${n - 1}">Round ${num(n - 1)}</a>` : ''}<a href="/explorer">All rounds</a>${e.newer ? `<a href="/explorer/${n + 1}">Round ${num(n + 1)}</a>` : ''}</nav>`;
  const steps = [[e.openTx, 'Random number taken from Solana'], [e.recordTx, 'Results written on Solana'], ...Object.values(e.payTxs ?? {}).filter(Boolean).map((t, i, l) => [t, l.length > 1 ? `Payments, part ${num(i + 1)}` : 'Payments sent'])].filter(([t]) => t);
  const body = `<section class="round">${art('aurora', '', 'sky')}<div class="wrap"><div class="say"><h1>Round ${num(n)} <span>${!done ? 'is on.' : good.length ? `${many(good.length, 'proof')}.` : 'is closed.'}</span></h1>
<p class="lead">${done && good.length ? `Solana gave a random number. Every miner had ${secs} seconds to answer ${e.params.opens} questions with it.` : done ? 'Solana gave a random number, and this round closed without an answer.' : 'Solana gave a random number. The miners are answering.'}</p>
${numbers([[done && good.length && size(good.reduce((s, r) => s + r.bytes, 0)), 'of Solana proven'], [Number(e.total) > 0 && `${sol(e.total)} SOL`, `paid to ${many(paid.length, 'wallet')}`]])}</div>
${e.seed ? `<div class="seed"><h2>The random number</h2><p class="hash">${e.seed.match(/.{8}/g).map((x) => `<span>${x}</span>`).join('')}</p>${e.openTx ? out(tx(e.openTx), 'See it on Solscan', 'go') : ''}</div>` : ''}</div></section>
${first ? `<section class="lab wrap" id="lab" data-proof="${data(first)}"><div class="pane"><h2>Check a proof. <span>In your own browser.</span></h2><p>This is one sealed piece of Solana. The lit places are the ${e.params.opens} the number picked.</p><p class="whose">Kept by <a class="who" id="lab-who" href="/wallet/${esc(first.payout)}">${esc(short(first.payout))}</a></p>
<p class="acts"><button class="btn" id="check">Check this proof</button><button class="btn ghost" id="cheat" hidden>Now try to cheat</button></p><ol class="ticks" id="ticks" aria-live="polite"></ol></div><div class="piece3d" id="piece3d">${art('proof', 'A sealed piece of Solana, opened into thin plates', 'still', false)}</div></section>` : ''}
${all.length ? `<section class="wrap block-of" id="answers"><h2>Who proved what</h2><ul class="rows answers">${cut(all).map(row).join('')}</ul></section>` : ''}
${cut(paid).length ? `<section class="wrap block-of"><h2>Who was paid</h2><ul class="rows money">${cut(paid).map((a) => `<li><b>${sol(a.paid)} SOL</b><span>to ${person(a.to)}</span>${txOf(a.to) ? out(tx(txOf(a.to)), 'See on Solscan', 'go') : ''}</li>`).join('')}</ul></section>` : ''}
${pages > 1 ? `<div class="wrap">${pager(`/explorer/${n}?page=`, p, pages)}</div>` : ''}
${steps.length ? `<section class="wrap block-of"><h2>On Solana</h2><ul class="rows">${steps.map(([t, l]) => `<li><a class="full" href="${tx(esc(t))}" target="_blank" rel="noopener"><b>${l}</b><span class="mono">${esc(short(t))}</span><span class="go">See on Solscan</span></a></li>`).join('')}</ul></section>` : ''}
<div class="wrap foot-nav">${move}</div>`;
  return page(ctx, { kind: 'round', at: '/explorer', title: `Round ${num(n)} | Replicators`, about: `Round ${num(n)} of Replicators: the random number, the answers and the payments, all on Solana.`, share: `Round ${num(n)}, proven on Solana`, body });
}
