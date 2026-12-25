import { page, num, many, sol, short, esc, acc, out, when, size } from './layout.js';
import { opening, money, span, START } from './parts.js';
export function wallet(ctx, w) {
  const phones = w.phones.filter((p) => p.pieces.length), held = phones.reduce((n, p) => n + p.pieces.length, 0), paid = w.paid > 0n;
  const line = [w.joined && `Replicating since ${when(w.joined)}`, held && `holding ${many(held, 'sealed copy', 'sealed copies')} on ${many(phones.length, 'phone')}`].filter(Boolean).join(', ');
  const body = `${opening('coin', 'A line of coins with the Solana mark', `<h1>${paid ? `${sol(w.paid)} SOL <span>earned.</span>` : w.phones.length ? 'You are looking at <span>a Replicator.</span>' : 'This wallet <span>can start today.</span>'}</h1>
<p class="address"><button class="ca" data-copy="${esc(w.at)}" aria-label="Copy address ${esc(w.at)}">${esc(short(w.at))}</button>${out(acc(w.at), 'See on Solscan', 'go')}</p>
${line ? `<p class="lead">${line}.</p>` : `<p class="lead">Keep a piece of Solana on your phone and SOL lands here.</p><a class="btn" href="/earn" data-start="${esc(w.at)}">${START}</a>`}
${w.owed > 0n ? `<dl class="nums"><div><dd>${sol(w.owed)} SOL</dd><dt>saved up for the next payment</dt></div></dl>` : ''}`)}
${w.payments.length ? `<section class="wrap block-of"><h2>Every payment, <span>on Solana.</span></h2>${money(w.payments, { who: false })}</section>` : ''}
${phones.length ? `<section class="wrap block-of"><h2>What ${phones.length === 1 ? 'the phone keeps' : 'the phones keep'}</h2><ul class="rows">${phones.flatMap((p, i) => p.pieces.map((s) => `<li><b>${span(s)}</b><span>${many(s.blocks, 'block')}, ${size(1024 * 2 ** s.level)}</span>${phones.length > 1 ? `<span class="dim">Phone ${num(i + 1)}</span>` : ''}<a class="go" href="/explorer?block=${s.last}">Get a block</a></li>`)).join('')}</ul></section>` : ''}`;
  return page(ctx, { kind: 'wallet', title: `${short(w.at)} | Replicators`, about: 'SOL earned by keeping a piece of Solana.', share: paid ? `${sol(w.paid)} SOL earned by keeping Solana` : 'Keep Solana on your phone', body, hidden: true });
}
