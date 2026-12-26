import { esc, short, sol, num, many, when, tx, out, art } from './layout.js';
export const START = 'Start earning';
export const person = (at) => `<a class="who" href="/wallet/${esc(at)}">${esc(short(at))}</a>`;
export const span = (s) => (s.first === s.last ? `Block ${num(s.first)}` : `Blocks ${num(s.first)} to ${num(s.last)}`);
export const startForm = (id = 'mine') => `<form id="${id}" class="start" action="/earn" novalidate><label for="to">Your Solana wallet address</label><div class="field"><input id="to" autocomplete="off" autocapitalize="off" autocorrect="off" spellcheck="false" enterkeyhint="go" maxlength="400" placeholder="Paste your address" aria-describedby="err"><button class="btn">${START}</button></div><p class="err" id="err" role="alert"></p></form>`;
export const askForm = (slot) => `<form id="ask" class="start" action="/explorer" novalidate><label for="slot">Block number</label><div class="field"><input id="slot" name="block" inputmode="numeric" autocomplete="off" maxlength="40" value="${esc(slot)}" aria-describedby="askerr"><button class="btn">Get block</button></div><p class="err" id="askerr" role="alert"></p></form>`;
export const got = '<section class="got wrap" id="got" aria-live="polite" tabindex="-1" hidden></section>';
export const money = (rows, { who = true } = {}) => `<ul class="rows money">${rows.map((p) => `<li><b>${sol(p.lamports)} SOL</b>${who ? `<span>to ${person(p.to)}</span>` : ''}<span>${p.round === null ? (p.first ? 'First payment' : 'For proofs') : `<a href="/explorer/${p.round}">Round ${num(p.round)}</a>`}</span>${p.at ? `<span class="dim">${when(p.at)}</span>` : ''}${out(tx(p.tx), 'See on Solscan', 'go')}</li>`).join('')}</ul>`;
// Full screen opening of a page: a picture with the words on top.
export const opening = (pic, alt, inside, cls = '') => `<section class="open ${cls}">${art(pic, alt)}<div class="wrap"><div class="say">${inside}</div></div></section>`;
export const numbers = (list) => { const l = list.filter(([v]) => v); return l.length ? `<dl class="nums">${l.map(([v, t]) => `<div><dd>${v}</dd><dt>${t}</dt></div>`).join('')}</dl>` : ''; };
export const closing = (pic = 'end') => `<section class="end">${art(pic, '', 'art', false)}<div class="wrap"><h2>Your phone is <span>already good enough.</span></h2><a class="btn" href="/earn">${START}</a></div></section>`;
// Something to copy into a terminal or an editor.
export const code = (t) => `<div class="code"><button class="btn small ghost" data-copy="${esc(t)}">Copy</button><pre tabindex="0"><code>${esc(t)}</code></pre></div>`;
export { many };
