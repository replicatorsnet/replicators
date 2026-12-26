// Checks an epoch from the outside: the chain is the reference, our server is the suspect.
import { Connection, SystemProgram } from '@solana/web3.js';
import bs58 from 'bs58';
import { core as loadCore } from '../lib/node-core.js';
import { Program, programLogs } from '../lib/program.js';
import { Rpc, PUBLIC_RPCS } from '../lib/rpc.js';
import { rebuildSegment, auditSegment } from '../lib/segment.js';
import { splitEpoch, boostOf, heldOf, payoutTree, proofsRoot, epochBudget } from '../lib/payouts.js';
import { hex, unhex, sha256 } from '../lib/bytes.js';
import { rootOf } from '../lib/core.js';

const get = async (u) => { const r = await fetch(u); if (!r.ok) throw Object.assign(new Error(`${u}: ${r.status}`), { status: r.status }); return r; };
const report = (say) => { let bad = 0; return { line: (ok, s) => { if (!ok) bad++; say(`${ok ? 'PASS' : 'FAIL'}  ${s}`); }, get ok() { return bad === 0; } }; };

const read = (conn, sig) => (sig ? conn.getTransaction(sig, { commitment: 'confirmed', maxSupportedTransactionVersion: 1 }) : null);

// What the program itself logged for this epoch.
export async function chainRecord(conn, program, epoch, sigs) {
  const out = {};
  for (const sig of sigs) {
    const tx = await read(conn, sig);
    if (!tx || tx.meta.err) continue;
    for (const f of programLogs(tx, program.id)) {
      if (Number(f[1].readBigUInt64LE()) !== Number(epoch)) continue;
      const kind = f[0].toString();
      if (kind === 'epoch') { out.slot = Number(f[2].readBigUInt64LE()); out.seed = f[3].toString('hex'); }
      if (kind === 'proofs') { out.proofsRoot = f[2].subarray(0, 32).toString('hex'); out.payoutsRoot = f[2].subarray(32, 64).toString('hex'); out.total = f[2].readBigUInt64LE(64); }
    }
  }
  return out;
}

// The SOL transfers and the note inside one real transaction.
export async function readPayment(conn, sig) {
  const tx = await read(conn, sig);
  if (!tx || tx.meta.err) return null;
  const m = tx.transaction.message, keys = m.staticAccountKeys ?? m.accountKeys;
  const out = { note: '', transfers: [] };
  for (const ix of m.compiledInstructions ?? m.instructions) {
    const id = keys[ix.programIdIndex], data = Buffer.from(typeof ix.data === 'string' ? bs58.decode(ix.data) : ix.data);
    if (id.toBase58() === 'MemoSq4gqABAXKb96qnH8TysNcWxMyWCqXgDLGmfcHr') out.note = data.toString();
    const at = ix.accountKeyIndexes ?? ix.accounts;
    if (id.equals(SystemProgram.programId) && data.length === 12 && data.readUInt32LE() === 2) out.transfers.push({ from: keys[at[0]].toBase58(), to: keys[at[1]].toBase58(), lamports: data.readBigUInt64LE(4) });
  }
  return out;
}

export async function verifyEpoch({ url, rpc, epoch, program, say = console.log }) {
  const R = report(say), core = await loadCore();
  const stats = await (await get(`${url}/api/stats`)).json();
  epoch = Number(epoch ?? stats.lastEpoch);
  const e = await (await get(`${url}/api/epochs/${epoch}`)).json();
  const P = new Program(program ?? stats.program);
  const conn = new Connection(rpc ?? PUBLIC_RPCS[0], 'confirmed');
  const c = await chainRecord(conn, P, epoch, [e.openTx, e.recordTx]);
  say(`epoch ${epoch}, program ${P.id}`);
  R.line(c.seed === e.seed, 'the questions came from the seed the program took from Solana');
  R.line(c.proofsRoot === hex(proofsRoot(epoch, e.results)), 'the published results are the ones recorded on chain');

  const roots = new Map();
  let checked = 0, gone = 0, wrong = 0;
  for (const r of e.results.filter((r) => r.check === 0)) {
    let p;
    try { p = new Uint8Array(await (await get(`${url}/api/epochs/${epoch}/proofs/${r.miner}/${r.segment}`)).arrayBuffer()); } catch (x) { if (x.status !== 404) throw x; gone++; continue; }
    if (!roots.has(r.segment)) roots.set(r.segment, await (await get(`${url}/api/segments/${r.segment}`)).json());
    const s = roots.get(r.segment), root = unhex(s.root);
    const res = core.verify({ proof: p, segmentRoot: root, sealedRoot: unhex(r.sealedRoot), id: core.replicaId(bs58.decode(r.miner), root, e.params.iters), seed: unhex(e.seed), level: s.level, iters: e.params.iters, opens: e.params.opens, labels: e.params.labels });
    if (res !== 0 || hex(sha256(p)) !== r.proofHash || r.bytes !== 1024 * 2 ** s.level) wrong++;
    checked++;
  }
  R.line(wrong === 0, `${checked} proofs recomputed, ${wrong} wrong${gone ? `, ${gone} older proofs no longer kept` : ''}`);
  R.line(new Set(e.results.map((r) => `${r.miner}:${r.segment}`)).size === e.results.length, 'no copy counted twice');

  const m = new Map();
  for (const r of e.results) { const x = m.get(r.miner) ?? { id: r.miner, verified: r.verified, payout: r.payout, bytes: 0 }; if (r.check === 0) x.bytes += r.bytes; m.set(r.miner, x); }
  R.line(epochBudget({ ...e.rule, treasury: BigInt(e.rule.treasury) }) === BigInt(e.budget) && e.rule.spentToday + e.spent <= e.rule.dayLimit, `the budget follows the daily limit of ${e.rule.dayLimit / 1e9} SOL`);
  if (e.params.token) {
    const last = epoch ? await get(`${url}/api/epochs/${epoch - 1}`).then((r) => r.json()).catch((x) => { if (x.status !== 404) throw x; return null; }) : null;
    const before = new Map((last?.params?.token === e.params.token ? last.miners : []).map((x) => [x.payout, x.coins]));
    for (const x of e.miners) { const r = m.get(x.miner); if (r) r.boost = boostOf(heldOf(x.coins, before.get(x.payout)), e.params.boosts); }
    R.line(e.miners.every((x) => m.get(x.miner)?.boost === x.boost), 'every boost follows the coins held in two rounds in a row');
  }
  const earned = splitEpoch([...m.values()], BigInt(e.budget), e.params.phoneShareBps, e.params.minerLimit);
  R.line(e.miners.length === m.size && e.miners.every((x) => String(earned.get(x.miner) ?? 0n) === x.earned && m.get(x.miner)?.payout === x.payout), 'every miner earned exactly their share of the data they proved');
  if (e.params.phonesPerWallet) {
    const n = new Map();
    for (const x of e.miners) if (x.verified) n.set(x.payout, (n.get(x.payout) ?? 0) + 1);
    R.line([...n.values()].every((k) => k <= e.params.phonesPerWallet), `no wallet drew from the phone share with more than ${e.params.phonesPerWallet} phones`);
  }
  const by = new Map();
  for (const x of e.miners) by.set(x.payout, (by.get(x.payout) ?? 0n) + BigInt(x.earned));
  R.line(e.accounts.every((a) => String(by.get(a.to) ?? 0n) === a.earned && (a.paid === '0' || BigInt(a.paid) === BigInt(a.before) + BigInt(a.earned))), 'every payment is what the wallet had earned, nothing added');
  const t = payoutTree(epoch, e.accounts.filter((a) => a.paid !== '0').map((a) => ({ to: a.to, lamports: BigInt(a.paid) })));
  R.line(c.payoutsRoot === hex(t.root) && c.total === t.total, 'the payout list is the one recorded on chain');
  const kept = new Set(e.returned ?? []), wrongPay = [];
  let paid = 0n, wallets = 0;
  for (const [i, page] of t.pages.entries()) {
    const due = page.filter((r) => !kept.has(r.to)), tx = e.payTxs?.[i];
    if (!due.length && !tx) continue;
    const got = await readPayment(conn, tx);
    const same = got && got.note === `replicators epoch ${epoch} page ${i}` && got.transfers.length === due.length && due.every((r, k) => got.transfers[k].to === r.to && got.transfers[k].lamports === r.lamports && got.transfers[k].from === stats.treasury);
    if (!same) wrongPay.push(tx ?? `page ${i}`);
    else { wallets += due.length; paid += due.reduce((x, r) => x + r.lamports, 0n); }
  }
  R.line(!wrongPay.length, `${Number(paid) / 1e9} SOL really left the treasury ${stats.treasury} for ${wallets} wallets${kept.size ? `, ${kept.size} could not receive and are still owed` : ''}${wrongPay.length ? `, wrong: ${wrongPay.join(', ')}` : ''}`);
  say(R.ok ? 'Everything checks out.' : 'This epoch does NOT check out.');
  return R.ok;
}

export async function checkSegment({ url, rpc, index, say = console.log }) {
  const R = report(say), core = await loadCore();
  const s = await (await get(`${url}/api/segments/${index}`)).json();
  const bytes = new Uint8Array(await (await get(`${url}/api/segments/${index}/data`)).arrayBuffer());
  R.line(hex(rootOf(core.tree(bytes))) === s.root, `segment ${index} matches its published fingerprint`);
  const a = auditSegment(bytes);
  R.line(a.badSignatures === 0, `${a.signaturesChecked} transactions, every sender signature valid`);
  R.line(a.brokenLinks === 0, `${a.blocks} blocks, each naming the one before it`);
  const r = new Rpc(rpc ? [rpc] : PUBLIC_RPCS, { gap: 400 });
  R.line(hex(rootOf(core.tree(await rebuildSegment(r, s.first, s.last, s.level, 1)))) === s.root, `identical to slots ${s.first} to ${s.last} fetched from Solana directly`);
  return R.ok;
}
