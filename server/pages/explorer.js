import { page, num, many, sol, when, size, mark, BARS } from './layout.js';
import { opening, askForm, got, person, span, numbers, closing, START } from './parts.js';

const pager = (base, at, all) => (all < 2 ? '' : `<nav class="pager" aria-label="Pages">${at > 1 ? `<a href="${base}${at - 1}">Newer</a>` : ''}<span>${num(at)} of ${num(all)}</span>${at < all ? `<a href="${base}${at + 1}">Older</a>` : ''}</nav>`);
export { pager };
// Each held piece is drawn as a stack: one bar for every copy that exists.
const stack = (n) => `<div class="stack" aria-hidden="true" style="--n:${Math.min(n, 7)}">${Array.from({ length: Math.min(n, 7) }, (_, i) => `<i style="--i:${i}"></i>`).join('')}</div>`;
const piece = (s) => `<li class="piece">${stack(s.copies)}<div><h3>${span(s)}</h3><p>${many(s.blocks, 'real Solana block')}, ${size(1024 * 2 ** s.level)}, ${many(s.copies, 'sealed copy', 'sealed copies')}</p><p class="by">Held by ${s.by.map(person).join(', ')}</p></div><a class="go" href="/explorer?block=${s.last}" data-ask="${s.last}">Get a block</a></li>`;
const roundRow = (e) => `<li><a class="full" href="/explorer/${e._id}"><b>Round ${num(e._id)}</b><span>${e.proven === e.copies ? many(e.proven, 'proof') : `${num(e.proven)} of ${many(e.copies, 'proof')}`}</span>${Number(e.total) > 0 ? `<span>${sol(e.total)} SOL to ${many(e.wallets, 'wallet')}</span>` : ''}<span class="dim">${when(e.created)}</span><span class="go">See the proofs</span></a></li>`;

export function explorer(ctx, { held, rounds, block }) {
  const { stats: s } = ctx, any = held?.rows.length;
  const body = `${opening('vault', 'Rows of phones going out of sight, each lit by the Replicators mark', `<h1>Solana&#39;s history, <span>held by phones.</span></h1>
${any ? `<p class="lead">Ask for a block. A phone opens its sealed copy and sends it back.</p>${askForm(block ?? held.rows[0].last)}` : `<p class="lead">Every piece is a run of real Solana blocks. The first phone to join takes the first piece.</p><a class="btn" href="/earn">${START}</a>`}`)}${got}
${any ? `<section class="wrap block-of" id="held"><h2>What they hold <span>right now.</span></h2>${numbers([[num(held.total), held.total === 1 ? 'piece of Solana' : 'pieces of Solana'], [s?.copies > 0 && num(s.copies), s?.copies === 1 ? 'sealed copy' : 'sealed copies'], [s?.bytesHeld > 0 && size(s.bytesHeld), 'kept on phones'], [s?.minersOnline > 0 && num(s.minersOnline), s?.minersOnline === 1 ? 'miner online' : 'miners online']])}<ul class="pieces">${held.rows.map(piece).join('')}</ul>${pager('/explorer?page=', held.page, held.pages)}</section>` : `<section class="wrap block-of plain"><h2>A piece, <span>a seal, a proof.</span></h2><div class="trio"><div>${mark('', BARS.slice(0, 1))}<h3>A piece</h3><p>Real Solana blocks, checked against their fingerprint.</p></div><div>${mark('', BARS.slice(0, 3))}<h3>A seal</h3><p>Every phone turns its piece into a copy nobody else has.</p></div><div>${mark()}<h3>A proof</h3><p>Every five minutes, answered in seconds. Anyone can check it.</p></div></div></section>`}
${rounds?.length ? `<section class="wrap block-of"><h2>Every round, <span>every proof.</span></h2><ul class="rows">${rounds.map(roundRow).join('')}</ul></section>` : ''}
${closing()}`;
  return page(ctx, { kind: 'explorer', at: '/explorer', title: 'Explorer | Replicators', about: 'The pieces of Solana history that phones hold right now, and the proofs behind them.', share: 'Solana history, held by phones', body });
}

