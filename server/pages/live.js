import { page, num } from './layout.js';
import { closing } from './parts.js';
export function live(ctx) {
  const s = ctx.stats;
  return page(ctx, { kind: 'live', at: '/live', title: 'Solana, built from its blocks | Replicators', about: 'A live 3D chart of the busiest programs on Solana. Every tile is a real transaction, read from our miners through the Replicators RPC.', share: 'Every tile is a real Solana transaction', body: `<section class="flow" id="flow"><canvas aria-label="A 3D chart where every tile is one Solana transaction, stacked by the program it used"></canvas><div id="labels" aria-hidden="true"></div>
<div class="wrap flow-top"><h1>Solana, <span>built from its blocks.</span></h1><p class="lead">Every tile is one real transaction, read from our miners and stacked by the program it used.</p></div><p class="wrap now" id="now" aria-live="off">Asking our miners for blocks</p></section>
<section class="wrap block-of" id="rank" hidden><h2>The busiest programs <span>in these blocks.</span></h2><p class="lead"><b id="total"></b> transactions from <b id="blocks"></b> blocks.</p><ol class="rows" id="rows"></ol></section>
<section class="wrap block-of made"><h2>Built with <span>the Replicators RPC.</span></h2><p class="lead">This page has no special access. It reads blocks through the same free link you can use in your own app${s?.minersOnline > 1 ? `, answered by ${num(s.minersOnline)} miners online right now` : ''}.</p><p class="acts"><a class="btn" href="/rpc">Build with it</a><a class="btn ghost" href="/earn">Store a piece</a></p></section>${closing()}` });
}
