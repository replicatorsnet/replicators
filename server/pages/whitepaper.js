// The paper. Every number in it is the one the code uses: core/src/lib.rs, lib/payouts.js, program/src/lib.rs and config.js.
import { page, art, out, acc } from './layout.js';
import { config } from '../config.js';
// A small maths notation turned into MathML: x_{i}, x^{2}, \frac{a}{b}, \text{words}, and symbols by name.
const NAMES = { sum: '∑', prod: '∏', le: '≤', ge: '≥', cdot: '·', oplus: '⊕', Vert: '‖', in: '∈', delta: 'δ', alpha: 'α', beta: 'β', to: '→', approx: '≈', floor: '⌊', roolf: '⌋', dots: '…', ne: '≠', times: '×', lt: '&lt;', prime: '′', log: 'log', min: 'min', mod: 'mod' };
function math(src, block) {
  let i = 0;
  const atom = () => {
    const c = src[i];
    if (c === '{') { i++; const r = row('}'); i++; return `<mrow>${r}</mrow>`; }
    if (c === '\\') {
      const w = /^\\([A-Za-z]+)/.exec(src.slice(i))[1]; i += w.length + 1;
      if (w === 'frac') return `<mfrac>${atom()}${atom()}</mfrac>`;
      if (w === 'text') { const e = src.indexOf('}', i), t = src.slice(i + 1, e); i = e + 1; if (!t.trim()) return '<mspace width="1em"/>'; return `<mtext>${t}</mtext>`; }
      if (/^(log|min|mod)$/.test(w)) return `${w === 'mod' ? '<mspace width=".3em"/>' : ''}<mi mathvariant="normal">${w}</mi><mspace width=".18em"/>`;
      return /^(delta|alpha|beta)$/.test(w) ? `<mi>${NAMES[w]}</mi>` : w === 'Vert' ? '<mo stretchy="false" lspace=".18em" rspace=".18em">‖</mo>' : `<mo>${NAMES[w]}</mo>`;
    }
    const n = /^[\d,.]*\d/.exec(src.slice(i)); if (n) { i += n[0].length; return `<mn>${n[0]}</mn>`; }
    i++; return /[A-Za-z]/.test(c) ? `<mi>${c}</mi>` : /[()]/.test(c) ? `<mo stretchy="false" lspace="0" rspace="0">${c}</mo>` : c === ',' ? '<mo rspace=".5em">,</mo>' : `<mo>${c === '-' ? '−' : c}</mo>`;
  };
  const row = (end) => {
    let r = '';
    while (i < src.length && src[i] !== end) {
      if (src[i] === ' ') { i++; continue; }
      const big = src.startsWith('\\sum', i) || src.startsWith('\\prod', i); let b = atom(), lo, hi;
      while (src[i] === '_' || src[i] === '^') { const k = src[i++]; const v = atom(); k === '_' ? (lo = v) : (hi = v); }
      const [a, s, u] = big ? ['munderover', 'munder', 'mover'] : ['msubsup', 'msub', 'msup'];
      r += lo && hi ? `<${a}>${b}${lo}${hi}</${a}>` : lo ? `<${s}>${b}${lo}</${s}>` : hi ? `<${u}>${b}${hi}</${u}>` : b;
    }
    return r;
  };
  const m = row();
  return `<math${block ? ' display="block"' : ''}>${m}</math>`;
}
const $ = (s, ...v) => math(String.raw(s, ...v)), eq = (s, n) => `<div class="eq">${math(s, true)}<span>(${n})</span></div>`;
const R = [
  ['S. Nakamoto, "Bitcoin: A Peer-to-Peer Electronic Cash System," 2008.', 'https://bitcoin.org/bitcoin.pdf'],
  ['"Solana: A new architecture for a high performance blockchain," 2018.', 'https://solana.com/solana-whitepaper.pdf'],
  ['Solana, "7) Replicators, Distributed ledger store," September 2019.', 'https://x.com/solana/status/1171170446097539072'],
  ['Solana documentation, "Ledger Replication," implementation proposal.', 'https://docs.anza.xyz/proposals/ledger-replication-to-implement'],
  ['solana-labs/solana, issue 9772, on regenerating archiver copies, 2020.', 'https://github.com/solana-labs/solana/issues/9772'],
  ['solana-labs/solana, pull request 9992, which removed the archiver code, 2020.', 'https://github.com/solana-labs/solana/pull/9992'],
  ['B. Fisch, "Tight Proofs of Space and Replication," 2018.', 'https://eprint.iacr.org/2018/702'],
  ['R. C. Merkle, "Protocols for Public Key Cryptosystems," IEEE Symposium on Security and Privacy, 1980.', ''],
];
const c = (...n) => `<a class="cite" href="#references">[${n.join(', ')}]</a>`;
const node = (x, y, t, k = '') => `<g class="${k}"><rect x="${x}" y="${y}" width="62" height="40" rx="5"/><text x="${x + 31}" y="${y + 25}">${t}</text></g>`;
const FIG1 = `<figure><svg viewBox="0 0 720 210" role="img" aria-label="Each sealed node depends on three sealed nodes before it">
<path class="l" d="M553 118C510 60 440 60 409 116"/><path class="l" d="M545 118C470 26 300 26 249 116"/><path class="l" d="M540 118C430 -6 130 -6 91 116"/>
${node(60, 118, 'S₀')}${node(138, 118, 'S₁')}${node(218, 118, 'Sₚ')}<text x="334" y="143" class="t">…</text>${node(378, 118, 'Sᵢ₋₁')}${node(520, 118, 'Sᵢ', 'on')}
<path class="l" d="M440 138h72"/><text x="476" y="130" class="s">H</text><text x="476" y="158" class="s">8,000 times</text><text x="551" y="186" class="s">sealed last</text></svg>
<figcaption>Figure 1. A node can be sealed only after the three it depends on, so a copy has to be made in order.</figcaption></figure>`;
const FIG2 = `<figure><svg viewBox="0 0 720 150" role="img" aria-label="One round: seed, answers, record, payment"><path class="l" d="M40 60h640"/>
${[[70, 'Seed', 'taken from SlotHashes'], [250, 'Answers', '8 nodes, 4 seconds'], [440, 'Record', 'roots written on Solana'], [630, 'Payment', 'SOL to every wallet']].map(([x, a, b], i) => `<circle cx="${x}" cy="60" r="7" class="${i ? '' : 'on'}"/><text x="${x}" y="38" class="b">${a}</text><text x="${x}" y="92" class="s">${b}</text>`).join('')}<path class="l" d="M70 116h560M70 111v10M630 111v10"/><text x="350" y="138" class="s">one round, every five minutes</text></svg><figcaption>Figure 2. One round.</figcaption></figure>`;
const table = (head, rows) => `<div class="tw"><table><thead><tr>${head.map((h) => `<th>${h}</th>`).join('')}</tr></thead><tbody>${rows.map((r) => `<tr>${r.map((d) => `<td>${d}</td>`).join('')}</tr>`).join('')}</tbody></table></div>`;

export function whitepaper(ctx) {
  const s = ctx.stats, body = `${art('aurora', '', 'sky paper-sky')}<article class="paper"><header class="title"><h1>Replicators: Proof of Replication for the Solana Ledger</h1>
<p>Replicators<br><!--email_off--><a href="mailto:dev@replicators.network">dev@replicators.network</a><!--/email_off--><br><a href="https://replicators.network">replicators.network</a></p></header>
<section class="abs"><p><b>Abstract.</b> A fast chain produces history faster than its validators can keep it. Solana's answer in 2019 was a network of small devices, called Replicators, that each store a piece of the ledger, prove that they still hold it, and are paid for it. The design was partly built and then removed. We complete it. A segment of finalized blocks is sealed into a copy unique to one key by a slow, sequential hash chain, the same primitive as Proof of History. Every five minutes the chain supplies a random seed, and each copy has four seconds to open sixteen positions that the seed selects. Openings are Merkle paths that anyone can check in milliseconds. Results are committed on Solana, and miners are paid in SOL in proportion to the bytes they proved. The work is light enough for a phone.</p></section>

<h2>1. Introduction</h2>
<p>A blockchain asks its nodes for two different things. They must agree on what happens next, and they must remember what happened before. Bitcoin joined the two: every full node keeps everything ${c(1)}. This works because the chain is slow. Solana separated ordering from consensus with a verifiable clock, Proof of History ${c(2)}, and removed the limit on speed. It also removed the assumption that every node can remember everything. At full capacity on a one gigabit network, the ledger grows by about four petabytes a year ${c(4)}.</p>
<p>In September 2019 Solana listed the inventions that make the network possible. The seventh was Replicators, a distributed ledger store ${c(3)}. Validators would hand history to a large set of ordinary devices. No device would hold much, and none would be trusted. Each would prove, again and again, that its piece was still there.</p>
<p>The plan left one problem open. A copy could be made again on demand from the public ledger, so a proof showed that a device could fetch the data, not that it stored it ${c(5)}. The code was removed in 2020 ${c(6)}. This paper describes a construction that closes the gap, and the system that runs on it today.</p>

<h2>2. Segments</h2>
<p>Finalized blocks are packed in slot order into segments of ${$`2^{l}`} nodes of 1,024 bytes. The packing is deterministic. Anyone who reads the same slots from any Solana node arrives at the same bytes. A first segment has ${$`l = 10`} and holds 1 MiB, so that a new phone begins to earn within a minute. Later segments have ${$`l = 13`} and hold 8 MiB.</p>
<p>Let ${$`D_{0}, \dots, D_{n-1}`} be the nodes of a segment, with ${$`n = 2^{l}`}, and let H be SHA-256. The segment is identified by the root ${$`R`} of the Merkle tree ${c(8)} over its nodes. Leaves and inner nodes are hashed with different prefixes, so one can never be presented as the other. The list of roots is chained into a single hash held by our program:</p>
${eq('C_{j+1} = H ( C_{j} \\Vert j \\Vert \\text{slots} \\Vert R_{j} )', 1)}
<p>A segment therefore cannot be exchanged or removed later without breaking every hash after it.</p>

<h2>3. Sealing</h2>
<p>A stored copy must cost real, sequential time to make, and must be useless to anyone else. Each copy is bound to a miner's public key ${$`K`} and to one segment by an identifier:</p>
${eq('I = H ( K \\Vert R \\Vert w )', 2)}
<p>where ${$`w = 8,000`} is the number of sequential steps per node. The sealed nodes ${$`S_{i}`} are then produced in order. Node ${$`i`} depends on three sealed nodes before it:</p>
${eq('p_{1} = i - 1 , \\text{  } p_{2} = i - d , \\text{  } p_{3} = r \\mod i', 3)}
<p>The first forces the order. The distance ${$`d`} of the second is sampled evenly across powers of two, which ties every node to near and far history alike. The third is uniform over everything before it. Both are derived from H and ${$`i`} alone, so the graph is fixed and public. The mask of a node is a hash chain:</p>
${eq('k_{0} = H ( I \\Vert i \\Vert S_{p_{1}} \\Vert S_{p_{2}} \\Vert S_{p_{3}} ) , \\text{  } k_{t+1} = H ( k_{t} )', 4)}
${eq('S_{i} = D_{i} \\oplus M ( k_{w} )', 5)}
<p>where ${$`M`} expands ${$`k_{w}`} to the length of a node. Equation (4) is a Proof of History chain. Solana uses it to show that time has passed between events. We use it to show that time has passed in the making of a copy.</p>
${FIG1}
<p>Sealing an 8 MiB segment takes</p>
${eq('T = n w = 8,192 \\times 8,000 = 65,536,000', 6)}
<p>hashes, one after another. More processors do not shorten a chain in which every step needs the one before. Opening a node is different. All three parents are already on disk, so any node can be opened alone with ${$`w`} hashes, and the miner can return a real Solana block to anyone who asks for it.</p>
<p>Two miners who store the same segment hold copies that differ in every node, because ${$`I`} differs. One disk cannot stand in for two. This is the property that separates proof of replication from proof of storage ${c(7)}.</p>

<h2>4. Commitment</h2>
<p>When the copy is complete, the miner commits to the Merkle root ${$`Q`} of its sealed nodes. Only then does a later Solana blockhash choose 64 positions. For each, the miner opens the sealed node, its three parents and the original node, and the verifier recomputes equations (4) and (5) in full. If a fraction ${$`\delta`} of the nodes was not sealed as described, the copy is accepted with probability</p>
${eq('( 1 - \\delta )^{64}', 7)}
<p>For ${$`\delta = 0.1`} this is 0.12%. The blockhash did not exist when the miner committed, so the positions could not be prepared for.</p>

<h2>5. Proofs</h2>
<p>Every five minutes a round begins. The program reads the newest entry of the SlotHashes sysvar itself and derives a seed for round ${$`e`}:</p>
${eq('r_{e} = H ( \\text{slot hash} \\Vert e )', 8)}
<p>No one supplies the seed, so no one can choose it. Each copy must open the positions</p>
${eq('c_{k} = H ( r_{e} \\Vert I \\Vert Q \\Vert k ) \\mod n , \\text{  } k = 0 , \\dots , 7', 9)}
<p>within four seconds of being asked. Every miner is asked at its own random moment in the first ten seconds of the round, so a large network answers smoothly. An opening is a sealed node with its path to ${$`Q`}. The first also opens the parents and the original node, so sealing is checked again in every round. A proof for an 8 MiB copy is about 15 KB and is checked in milliseconds, on a server, on a phone or in a browser.</p>
${FIG2}
<p>A miner that has lost a fraction ${$`\delta`} of its copy is caught in one round with probability</p>
${eq('P = 1 - ( 1 - \\delta )^{8}', 10)}
<p>and in ${$`m`} rounds with probability ${$`1 - ( 1 - \delta )^{8m}`}. A day has 288 rounds.</p>
${table(['Missing', 'Caught in one round', 'Caught within an hour'], [['1%', '7.7%', '61.9%'], ['5%', '33.7%', '99.3%'], ['10%', '57.0%', 'more than 99.99%'], ['25%', '90.0%', 'more than 99.99%'], ['50%', '99.6%', 'more than 99.99%']])}

<h2>6. The Cost of Cheating</h2>
<p>A miner could discard the copy and rebuild it when a round begins. From nothing, this is the full chain of equation (6). At 60 nanoseconds per hash, the speed of a server processor with SHA instructions, it takes about four seconds of a full processor core, for every copy and in every round. Keeping 8 MiB on a disk costs far less.</p>
<p>A miner could keep part of the copy and recompute the rest. Because parents reach across all distances, a missing node pulls in other missing nodes, and the work grows quickly as less is kept. Let ${$`\alpha`} be the fraction kept. We compare the price of recomputing with the price of the disk it saves, at 0.01 USD for a core hour and 0.02 USD for a gigabyte month:</p>
${table(['Kept', 'Recomputing costs'], [['nothing', '534 times the disk it saves'], ['25%', 'at least 301 times'], ['50%', 'at least 9 times'], ['75%', 'at least 2 times'], ['90%', 'about the same']])}
<p>Storing the copy is the cheapest way to answer. An honest phone does nothing between rounds. A dishonest one never stops hashing.</p>

<h2>7. Availability</h2>
<p>The network aims for 20 copies of every segment, each held under a different key. If a phone is reachable with probability ${$`q`}, a segment can be read with probability</p>
${eq('A = 1 - ( 1 - q )^{20}', 11)}
<p>With phones that are reachable only 30% of the time, ${$`A`} is 99.92%. At 50% it is above 99.9999%. New miners are given the segments with the fewest copies, so the thinnest part of history is always the next to be strengthened. Every block that is read passes through the same Merkle check, and a miner can return the true block or nothing.</p>

<h2>8. Settlement on Solana</h2>
<p>For each round the program records two roots. One commits to every result: miner, segment, sealed root, proof and verdict. The other commits to every payment. Each record is chained to the one before it:</p>
${eq('h_{e} = H ( h_{e-1} \\Vert e \\Vert \\text{results}_{e} \\Vert \\text{payments}_{e} )', 12)}
<p>Payments are plain SOL transfers whose note names the round. Anyone can start from a payment, find its round, fetch the proofs, recompute them against the seed on chain, and arrive at the same amount. The code includes a command that does this against any Solana node.</p>
<p>This is why the system is built on Solana and not beside it. Its blocks are the data, its blockhash is the source of randomness, its clock is the primitive that seals a copy, and its fees are low enough to settle a round every five minutes and pay every phone directly.</p>

<h2>9. Incentive</h2>
<p>Miners are paid from the trading fees of the token, in SOL. Nothing is minted for them. Let ${$`L`} be the daily limit of 10 SOL, ${$`U`} the amount already used today, ${$`g`} the rounds left today, ${$`F`} the balance of the miners' treasury, and ${$`E = 288`}. The budget of a round is</p>
${eq('B = \\min ( \\frac{L - U}{g} , \\frac{2 L}{E} , \\frac{F}{E} )', 13)}
<p>The first term spreads the day evenly. The second keeps a quiet morning from becoming one large payment. The third ties each payment to the size of the treasury. A miner that proved ${$`b_{j}`} bytes in a group with budget ${$`G`} receives</p>
${eq('a_{j} = \\floor \\frac{G b_{j}}{\\sum_{i} b_{i}} \\roolf', 14)}
<p>All of it is integer arithmetic, so every checker arrives at the same lamport. Payment follows bytes, not identities. If a miner divides its storage among ${$`v`} keys,</p>
${eq('\\sum_{u=1}^{v} \\frac{G b_{u}}{b} = \\frac{G}{b} \\sum_{u=1}^{v} b_{u}', 15)}
<p>and the total is unchanged. A miner whose payout wallet holds the token has its bytes weighted by a boost ${$`\beta`}, and equation (14) becomes</p>
${eq('a_{j} = \\floor \\frac{G \\beta_{j} b_{j}}{\\sum_{i} \\beta_{i} b_{i}} \\roolf', 16)}
<p>The boost is ${config.boosts.map(([n, b], i, l) => `${i ? (i === l.length - 1 ? ' and ' : ', ') : ''}${b / 10_000} from ${n.toLocaleString('en-US')} coins`).join('')}. A wallet's balance is read every round and the smaller of the last two readings counts, so the same coins cannot serve two wallets. The budget ${$`B`} does not depend on the boost. One key can earn at most 0.1 SOL a day, multiplied by its boost. Phones that prove their hardware with a statement signed by their security chip share 80% of each round among themselves, a group that a rack of servers cannot enter.</p>

<h2>10. Conclusion</h2>
<p>We have described a way for ordinary devices to keep the history of a fast chain. A sequential seal makes each copy costly to fake and unique to its holder. A seed that nobody controls makes each question a surprise. Merkle openings make each answer checkable by anyone, and Solana makes the result permanent and the payment immediate. Solana named this idea in 2019 as the seventh of its inventions. Seven years later, it runs on a phone.</p>

<h2 id="references">References</h2><ol class="refs">${R.map(([t, u]) => `<li>${u ? out(u, t) : t}</li>`).join('')}</ol>
<p class="on">On Solana: ${s?.program ? out(acc(s.program), 'storage program') : 'storage program'}${s?.treasury ? `, ${out(acc(s.treasury), 'miners&#39; treasury')}` : ''}.${config.githubUrl ? ` Code: ${out(config.githubUrl, config.githubUrl.replace('https://', ''))}.` : ''}</p></article>`;
  return page(ctx, { kind: 'whitepaper', at: '/whitepaper', title: 'Whitepaper | Replicators', about: 'Replicators: Proof of Replication for the Solana Ledger.', share: 'Replicators: Proof of Replication for the Solana Ledger', body });
}
