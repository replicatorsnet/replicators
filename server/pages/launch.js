import { page } from './layout.js';
import { opening } from './parts.js';
export const launch = (ctx) => page(ctx, { kind: 'launch', title: 'Launch | Replicators', hidden: true, body: opening('coin', '', `<h1 id="l-head">Launch <span>$${ctx.symbol}.</span></h1>
<div id="l-plan" hidden><p class="lead" id="l-what"></p><dl class="nums" id="l-nums"><div><dd id="l-sol"></dd><dt>leaves the dev wallet</dt></div><div><dd id="l-have"></dd><dt>in it now</dt></div></dl><p class="address"><button class="ca" id="l-ca"></button><a class="go" id="l-see" target="_blank" rel="noopener" hidden>Open on Raydium</a></p></div>
<p class="err" id="l-err" role="alert"></p><p class="acts"><button class="btn" id="l-go">Dry run</button></p>`) });
