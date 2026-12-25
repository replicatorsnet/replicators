import { page, mark, art } from './layout.js';
import { startForm } from './parts.js';
const stat = (id, name) => `<div id="${id}" hidden><dt>${name}</dt><dd></dd></div>`;
export const earn = (ctx) => page(ctx, { kind: 'earn', at: '/earn', title: 'Start earning | Replicators', share: 'Keep Solana on your phone', body: `<section class="app" id="app" data-state="new">${art('aurora', '', 'sky')}
<div class="wrap"><div class="orb" id="orb">${mark('fill')}</div>
<div class="desk"><div id="enter"><h1>Your phone, <span>paid in SOL.</span></h1><p class="lead">Paste your wallet. Your phone takes a piece of Solana, seals it and starts proving.</p>${startForm()}</div>
<div id="run" hidden><div role="status" aria-live="polite"><h1 id="head"></h1><p class="lead" id="sub"></p></div><div class="meter" id="meter"><i id="bar"></i></div>
<dl class="stats">${stat('r1', 'Earned')}${stat('r3', 'Next round')}${stat('r2', 'Holding')}${stat('r4', 'Saved for you')}</dl>
<p class="note" id="why" hidden>Solana needs 0.00089 SOL to open a new wallet. Yours is sent as soon as you reach it.</p>
<p class="note" id="note" hidden></p><ul class="feed" id="feed" hidden></ul>
<p class="acts"><button class="btn small" id="install" hidden>Install app</button><a class="btn small ghost" id="mine-page" href="/explorer">Your wallet page</a><button class="quiet" id="stop">Stop</button></p><p class="note" id="how-ios" hidden>Tap the share button, then Add to Home Screen.</p></div></div></div></section>
<section class="wrap mypays" id="history" hidden><h2>Paid to you</h2><ul class="rows money" id="list"></ul></section>` });
