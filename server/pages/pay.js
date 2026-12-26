import { page } from './layout.js';
import { opening } from './parts.js';
const sol = (n) => (n / 1e9).toFixed(4).replace(/0+$/, '').replace(/\.$/, '');
export const pay = (ctx, v) => page(ctx, { kind: 'pay', title: 'Pay | Replicators', hidden: true, body: opening('coin', '', `<h1>${v.done ? 'All <span>paid.</span>' : v.go ? 'Paying <span>now.</span>' : 'Pay the <span>miners.</span>'}</h1>
<p class="lead">Rounds ${v.from} to ${v.to}. ${sol(v.lamports)} SOL to ${v.wallets.toLocaleString('en-US')} wallets, from the miners' treasury.</p>
${v.problem && !v.done ? `<p class="err" role="alert">Waiting, ${v.problem}.</p>` : ''}
${v.go ? '' : '<form method="post"><p class="acts"><button class="btn">Pay now</button></p></form>'}`) + (v.txs.length ? `<section class="wrap block-of"><h2>${v.txs.length}${v.done ? '' : ` of ${v.pages}`} <span>payments.</span></h2><p>${v.txs.map((t) => `<a class="go" href="https://solscan.io/tx/${t}" target="_blank" rel="noopener">${t.slice(0, 12)}</a>`).join(' ')}</p></section>` : '') });
