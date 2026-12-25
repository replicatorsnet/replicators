import { config } from '../config.js';
import { page, esc, num } from './layout.js';
import { opening, askForm, got, numbers, closing } from './parts.js';
const METHODS = [
  ['getBlock', 'A block with every signed transaction in it, as json or base64.'],
  ['getBlocks', 'The block numbers our miners hold between two slots.'],
  ['getBlocksWithLimit', 'The same, from one slot on, up to a number you choose.'],
  ['getFirstAvailableBlock', 'The oldest block our miners hold.'],
  ['getSlot', 'The newest block our miners hold.'],
  ['getHealth', 'Whether miners are online to answer.'],
  ['getGenesisHash', 'Which Solana this is. It is mainnet.'],
];
const code = (t) => `<div class="code"><button class="btn small ghost" data-copy="${esc(t)}">Copy</button><pre tabindex="0"><code>${esc(t)}</code></pre></div>`;
export function rpc(ctx) {
  const link = `${config.siteUrl}/rpc`, s = ctx.stats, slot = s?.lastSlot ?? 485798568;
  const js = `import { Connection } from '@solana/web3.js';\n\nconst solana = new Connection('${link}');\n\nconst block = await solana.getBlock(${slot}, {\n  maxSupportedTransactionVersion: 1,\n});\n\nconsole.log(block.blockhash, block.transactions.length);`;
  const curl = `curl ${link} -H 'content-type: application/json' -d '{"jsonrpc":"2.0","id":1,"method":"getBlock","params":[${slot},{"maxSupportedTransactionVersion":1}]}'`;
  return page(ctx, { kind: 'rpc', at: '/rpc', title: 'Solana RPC from phones | Replicators', about: 'A Solana RPC answered by phones. Change one link and your app reads real Solana blocks from our miners.', share: 'A Solana RPC served by phones', body: `${opening('vault', 'A vault of light holding pieces of Solana', `<h1>A Solana RPC <span>served by phones.</span></h1><p class="lead">Change one link and your app reads real Solana blocks from our miners.</p><p class="acts"><button class="btn" data-copy="${esc(link)}">Copy the link</button><code class="link">${esc(link)}</code></p>`)}
<section class="wrap block-of">${numbers([[s?.blocks && num(s.blocks), 'blocks to read'], [s?.minersOnline && num(s.minersOnline), s?.minersOnline === 1 ? 'miner online' : 'miners online'], [s?.copies && num(s.copies), 'copies held']])}</section>
<section class="wrap block-of two"><div><h2>Works with the tools <span>you already use.</span></h2><p class="lead">It speaks the same language as every Solana RPC, so web3.js and the rest work as they are.</p></div><div>${code(js)}${code(curl)}</div></section>
<section class="wrap block-of"><h2>What you <span>can ask.</span></h2><dl class="calls">${METHODS.map(([m, t]) => `<div><dt><code>${m}</code></dt><dd>${t}</dd></div>`).join('')}</dl><p class="small-print">Every answer is checked against the block's Merkle root before it reaches you, and names the miner that sent it in the x-served-by header. Blocks come with their signed transactions. meta, blockTime and blockHeight are null. You can read 60 blocks a minute.</p></section>
<section class="wrap block-of"><h2>Try it <span>right here.</span></h2>${askForm(slot)}</section>${got}${closing()}` });
}
