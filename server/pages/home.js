import { config } from '../config.js';
import { sol, num, art, header, page, out } from './layout.js';
import { startForm, askForm, got, money, numbers, closing, START } from './parts.js';

const post = (id, who, date, body, alone) => `<blockquote class="twitter-tweet" data-theme="dark" data-dnt="true"${alone ? ' data-conversation="none"' : ''}><p lang="en" dir="ltr">${body}</p>${who} <a href="https://twitter.com/i/status/${id}">${date}</a></blockquote>`;
const word = (w) => `<mark>${w}</mark>`;
// The text of each post is laid over X's embed, invisible except for the marked word.
const POSTS = [
  { id: '1151915251891224576', who: 'Solana (@solana)', when: 'July 18, 2019', at: 'high', text: `Another tech blog post: ${word('Replicators')}. Learn how we are solving this important problem:`, alone: true },
  { id: '1171170446097539072', who: 'Solana (@solana)', when: 'September 9, 2019', at: 'low', text: `5) Sea Level — Parallel smart contracts run-time;\n6) Cloudbreak — Horizontally-Scaled Accounts Database; and\n7) ${word('Replicators')} — Distributed ledger store \n\nDetails here: solana.com/7-innovations-…` },
  { id: '1165931468876632064', who: 'Staking Facilities (@StakingFac)', when: 'August 26, 2019', at: 'low', text: `Depending on the actual build you will end up with $5-10k for a more enterprisey machine. Purely consumer hardware build is much cheaper. An easier way to participate in Solana is running a ${word('replicator')} (think Filecoin like 'storage mining' on Solana):\n\nmedium.com/solana-labs/re…` },
];
const card = (t) => `<div class="card">${post(t.id, t.who, t.when, t.text.replace(/<\/?mark>/g, '').replace(/\n/g, '<br>'), t.alone)}${t.at ? `<div class="over ${t.at}" aria-hidden="true">${t.text}</div>` : ''}</div>`;

const SEVEN = ['Proof of History', 'Tower BFT', 'Turbine', 'Gulf Stream', 'Sealevel', 'Cloudbreak', 'Replicators'];
const beat = (i, inside, id = '') => `<article class="beat"${id ? ` id="${id}"` : ''}>${art(`step-${i}`, '', 'still', false)}<div class="say">${inside}</div></article>`;
const ride = `<section class="ride" id="ride"><div class="view" id="view" aria-hidden="true">${art('aurora', '', 'sky', false)}</div><div class="beats wrap">
${beat(0, `<h2>Solana&#39;s seventh big idea. <span>Seven years in the making.</span></h2><p><b class="year">2019</b> Solana names its seven inventions. Number seven is Replicators.</p><ol class="seven">${SEVEN.map((s) => `<li>${s}</li>`).join('')}</ol>`, 'story')}
${beat(1, `<h2>2020 <span>One falls out.</span></h2><p>Still unfinished, ${out('https://github.com/solana-labs/solana/pull/9992', 'the code is removed')}. The other six stay.</p>`)}
${beat(2, `<h2>2026 <span>We finish it.</span></h2><p>Starting from ${out('https://docs.anza.xyz/proposals/ledger-replication-to-implement', 'Solana&#39;s own plan')}. It runs on a phone.</p>`)}
${beat(3, '<h2>Keep. <span>Your phone takes a piece.</span></h2><p>Solana&#39;s history is cut into small pieces. Your phone keeps one, sealed into a copy only it has.</p>', 'how')}
${beat(4, '<h2>Prove. <span>Solana asks, it answers.</span></h2><p>Every five minutes the chain picks random questions. Only a phone still holding its piece can answer.</p>')}
${beat(5, `<h2>Earn. <span>SOL, straight to your wallet.</span></h2><p>Each right answer earns a share of the round.</p><a class="btn" href="/earn">${START}</a>`)}
</div></section>`;

// Taller bars for more coins, cut like the logo's.
const hold = (symbol) => `<section class="hold-band" id="hold">${art('aurora', '', 'sky', false)}<div class="wrap"><div class="say"><h2>Hold $${symbol}. <span>Earn a bigger share.</span></h2><p>Keep $${symbol} in the wallet your phone pays. Every round, your share of the SOL grows with it.</p><a class="btn" href="/earn">${START}</a></div>
<ol class="tiers">${config.boosts.map(([coins, boost], i) => `<li style="--k:${[0.34, 0.5, 0.7, 1][i]}"><i aria-hidden="true"></i><b>${boost / 10_000}x</b><span>${num(coins)} $${symbol}</span></li>`).join('')}</ol></div></section>`;

export function home(ctx, { payments = [] }) {
  const { stats: s, ours } = ctx;
  const cards = ours ? [...POSTS, { id: ours, who: 'Replicators (@replicatorsnet)', when: 'Watch the video', text: 'Replicators', alone: true }] : POSTS;
  const has = Number(s?.copies) > 0;
  const facts = has ? `<section class="facts wrap">${numbers([
    [Number(s.paidLamports) > 0 && `${sol(s.paidLamports)} SOL`, 'paid to miners'],
    [s.minersOnline > 0 && num(s.minersOnline), s.minersOnline === 1 ? 'miner online' : 'miners online'],
    [num(s.copies), s.copies === 1 ? 'copy held' : 'copies held'],
    [s.blocks > 0 && num(s.blocks), 'Solana blocks stored']])}</section>` : '';
  const body = `<section class="hero" id="start" style="--n:${cards.length}"><div class="pin">${header(ctx, '/')}
<div class="wrap"><h1>Keep Solana <span>on your phone.</span></h1><p class="lead">In 2019 Solana planned Replicators, everyday devices that store the chain and get paid for it. It was never finished. Seven years later, we built it for your phone.</p>${startForm()}</div>
<div class="track"><div class="stage">${art('aurora', '', 'sky')}${art('hero', 'A line of black phones, each showing the Replicators mark', 'phones')}<div class="deck">${cards.map(card).join('')}</div></div></div></div></section>
${facts}${ride}
${has ? `<section class="band" id="blocks">${art('vault', '', 'art', false)}<div class="wrap"><div class="say"><h2>Ask for a block. <span>A miner sends it back.</span></h2>${askForm(s.heldSlot ?? s.lastSlot)}<p><a class="more" href="/explorer">See everything held right now</a></p></div></div></section>${got}` : ''}
${ctx.token ? hold(ctx.symbol) : ''}
${payments.length ? `<section class="band pays">${art('coin', '', 'art', false)}<div class="wrap"><div class="say"><h2>Paid in SOL. <span>Straight to the wallet.</span></h2>${money(payments.slice(0, 6))}</div></div></section>` : ''}
${closing()}<script async data-x="1" src="https://platform.twitter.com/widgets.js"></script>`;
  return page(ctx, { kind: 'home', title: 'Replicators | Keep Solana on your phone', body, top: ' ' });
}

