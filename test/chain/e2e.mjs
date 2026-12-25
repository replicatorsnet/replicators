// The whole thing: real mainnet blocks, a local chain, a real database, honest and cheating miners.
// usage: node test/chain/e2e.mjs <solana bin dir> <work dir> <mongod>, with an EMPTY=1 validator with mainnet.mjs data running
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdirSync, rmSync, createWriteStream } from 'node:fs';
import { Connection, Keypair, PublicKey, SystemProgram, Transaction, sendAndConfirmTransaction } from '@solana/web3.js';
import { createServer } from 'node:net';
import { MongoClient } from 'mongodb';
import bs58 from 'bs58';
import WebSocket from 'ws';
import { nodeMiner, signer } from '../../cli/index.js';
import { verifyEpoch, checkSegment } from '../../cli/verify.js';
import { core as loadCore } from '../../lib/node-core.js';
import { frame, loginMessage } from '../../lib/miner.js';
import { Program } from '../../lib/program.js';
import { rootOf } from '../../lib/core.js';
import { hex, unhex } from '../../lib/bytes.js';
import { FeeProgram, WSOL, curveBuy, launchIx, makeTokenAccount, readFees, sendToken, tokenAccount } from '../../lib/fee-program.js';
import { load, traders } from './raydium.mjs';
const [, W, mongod] = process.argv.slice(2);
const freePort = () => new Promise((r) => { const s = createServer().listen(0, () => { const { port } = s.address(); s.close(() => r(port)); }); });
const MPORT = process.env.MPORT || '27099', MONGO = `mongodb://127.0.0.1:${MPORT}`, RPC = process.env.RPC || 'http://127.0.0.1:8899', PORT = await freePort(), PORT2 = await freePort(), url = `http://127.0.0.1:${PORT}`;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const until = async (what, fn, ms = 120_000) => { const t = Date.now(); for (;;) { const v = await fn().catch(() => null); if (v) return v; if (Date.now() - t > ms) throw new Error(`timed out: ${what}`); await sleep(400); } };
const step = (s) => console.log(`\n== ${s}`), ok = (s) => console.log(`ok   ${s}`);
const conn = new Connection(RPC, 'confirmed'), core = await loadCore();
rmSync(`${W}/e2e`, { recursive: true, force: true }); mkdirSync(`${W}/e2e/db`, { recursive: true });
const mongo = spawn(mongod, ['--dbpath', `${W}/e2e/db`, '--port', MPORT, '--bind_ip', '127.0.0.1', '--quiet'], { stdio: 'ignore' });
const kids = [mongo]; process.on('exit', () => kids.forEach((k) => k.kill('SIGKILL')));
const db = (await until('database', async () => { const c = new MongoClient(MONGO, { serverSelectionTimeoutMS: 800 }); await c.connect(); return c; })).db('replicators');
const dev = Keypair.generate(), mintKey = Keypair.generate(), mint = mintKey.publicKey, T = traders(conn);
const logs = createWriteStream(`${W}/e2e/server.log`);
const boot = (port, extra = {}) => { const p = spawn('node', ['server/index.js'], { env: { PATH: process.env.PATH, HOME: process.env.HOME, HTTPS_PROXY: process.env.HTTPS_PROXY ?? '', NODE_EXTRA_CA_CERTS: process.env.NODE_EXTRA_CA_CERTS ?? '', NODE_USE_ENV_PROXY: process.env.NODE_USE_ENV_PROXY ?? '', PORT: port, MONGO_URL: MONGO, RPC_URL: RPC, LEDGER_RPC_URL: 'https://api.mainnet-beta.solana.com', LEDGER_RPC_GAP_MS: 300, FEES_EVERY_SECONDS: 4, TOKEN_CA: mint.toBase58(), DATA_DIR: `${W}/e2e/data${port}`, EPOCH_SECONDS: 12, MIN_EPOCH_SLOTS: 5, SEGMENT_LEVEL: 11, STARTER_LEVEL: 10, SEAL_ITERS: 400, MAX_COPIES: 2, MINER_DAY_LIMIT_LAMPORTS: 10e9, MIN_PAYOUT_LAMPORTS: 5000, WELCOME_PER_IP: 1000, PROOF_DEADLINE_MS: 2500, ...extra } }); p.stdout.pipe(logs, { end: false }); p.stderr.pipe(logs, { end: false }); kids.push(p); return p; };
const j = async (p, u = url) => { const r = await fetch(u + p); return r.ok ? r.json() : Promise.reject(new Error(`${p} ${r.status}`)); };
const drop = async (k, sol) => { const to = new PublicKey(k), had = await conn.getBalance(to, 'confirmed'); await conn.requestAirdrop(to, sol * 1e9); await until('airdrop', async () => (await conn.getBalance(to, 'confirmed')) > had, 60_000); };
await drop(dev.publicKey, 200);

step('start, with nothing funded');
let srv = boot(PORT, { DEV_PRIVATE_KEY: bs58.encode(dev.secretKey) });
await until('health', () => j('/api/health').then((h) => h.ready));
const key = async (n) => (await db.collection('keys').findOne({ _id: n })).address;
await until('both programs on chain', () => j('/api/health').then((h) => h.programs.storage && h.programs.fees), 300_000); await drop(await key('operator'), 50); const PROGRAM = await key('program'), F = new FeeProgram(await key('fees-program')), books = async () => readFees((await conn.getAccountInfo(F.config, 'confirmed')).data);
srv.kill('SIGTERM'); await new Promise((r) => srv.on('exit', r)); srv = boot(PORT); await until('health', () => j('/api/health').then((h) => h.ready)); ok('the app put both programs on chain, and goes on without the key');
await until('starter and normal segments from mainnet', async () => (await j('/api/segments')).length >= 3, 200_000);
assert.ok(await checkSegment({ url, index: 0 }));

step('honest miners, brand new empty wallets');
const made = [];
const mk = async (name, payout = Keypair.generate().publicKey.toBase58(), kp = Keypair.generate()) => {
  const m = await nodeMiner({ dir: `${W}/e2e/m/${name}`, kp, url, payout }); m.name = name; m.seen = {}; m.kp = kp;
  m.on.any = (k, d) => { (m.seen[k] ??= []).push({ ...d, at: Date.now() }); }; m.t0 = Date.now(); m.start().catch((e) => { m.fatal = e.message; }); made.push(m); return m;
};
const a = await mk('a'), b = await mk('b');
await until('sealing', async () => a.seen.sealed?.length === 2 && b.seen.sealed?.length === 2);
assert.ok([...a.seen.sealed, ...b.seen.sealed].every((s) => s.ok));
ok(`new miner accepted ${((a.seen.sealed[0].at - a.t0) / 1000).toFixed(1)}s after opening`);
const W1 = async (k) => conn.getBalance(new PublicKey(k), 'confirmed');
await until('epoch with an empty treasury', async () => a.seen.epoch?.length);
assert.equal(a.seen.epoch[0].earned, '0'); assert.ok(a.seen.epoch[0].passed); assert.ok(!a.seen['first-payment']); ok('empty treasury: proofs still run, nothing invented');

step('fees arrive');
const treasury = await key('treasury');
assert.equal((await j('/api/stats')).treasury, treasury);
const feeWallet = await key('fees'), whale = Keypair.generate(), mover = load(`${W}/mainnet/mover.json`); await T.drop(whale.publicKey, 1500e9); await T.drop(mover.publicKey, 10e9);
await T.send([launchIx(dev.publicKey, mint, F, { name: 'Replicators', symbol: 'REPL', uri: 'https://replicators.network/token.json' })], [dev, mintKey]); ok('token launched');
await T.send([...T.wrap(whale, mint, 60e9), curveBuy(whale.publicKey, mint, F, 60e9, 1)], whale);
await until('fee split', async () => (await books()).minersGot > 0n);
await until('waiting miners get their first payment', async () => a.seen['first-payment'] && b.seen['first-payment']);
{ const s = await books(); assert.equal(s.minersGot + s.projectGot, 1_650_000_000n); assert.equal(s.minersGot, 599_940_000n); assert.equal(BigInt(await W1(feeWallet)), s.projectGot); }
ok('60 SOL bought on the curve: 1.65 SOL of fees, 36.36% went to the miners\' treasury, the rest to the project');
await sleep(15_000); assert.equal((await books()).minersGot, 599_940_000n); ok('the same fees are never split twice');

const RENT = await conn.getMinimumBalanceForRentExemption(0);
const d = await mk('d');
await until('first payment', async () => d.seen['first-payment'], 60_000);
assert.ok((await W1(d.payout)) >= RENT);
ok(`FIRST PAYMENT: ${d.seen['first-payment'][0].lamports / 1e9} SOL in an empty wallet ${((d.seen['first-payment'][0].at - d.t0) / 1000).toFixed(1)}s after opening, ${((d.seen['first-payment'][0].at - d.seen.sealed[0].at) / 1000).toFixed(1)}s after the copy was accepted`);
const d2 = await mk('d2', d.payout); await until('second miner, same wallet', async () => d2.seen.sealed?.length >= 1); await sleep(6000);
assert.ok(!d2.seen['first-payment']); ok('a second miner for the same wallet gets no second first payment'); d2.stop();
const p1 = await until('regular payment', async () => a.seen.epoch.find((e) => e.payment?.tx));
ok(`epoch ${p1.epoch} paid ${p1.payment.lamports / 1e9} SOL`);
assert.ok(await verifyEpoch({ url, rpc: RPC, epoch: p1.epoch }));

step('holding the token');
const give = (from, to, n) => T.send([makeTokenAccount(from.publicKey ?? from, new PublicKey(to), mint), sendToken(tokenAccount(from.publicKey, mint), mint, tokenAccount(new PublicKey(to), mint), from.publicKey, BigInt(n) * 1_000_000n, 6)], from);
const holder = Keypair.generate(), second = Keypair.generate(); await drop(holder.publicKey, 1); await drop(second.publicKey, 1);
const h1 = await mk('h1', holder.publicKey.toBase58()), h2 = await mk('h2', second.publicKey.toBase58());
await until('both prove', async () => h1.seen.epoch?.some((e) => e.passed) && h2.seen.epoch?.some((e) => e.passed));
const roundOf = async (n) => { const e = await j(`/api/epochs/${n}`), at = (m) => e.miners.find((x) => x.payout === m.payout); return { e, h1: at(h1), h2: at(h2) }; };
const rate = (m, e) => Number(m.earned) / m.bytes;
await give(whale, h1.payout, 1_000_000);
const up = await until('the boost', async () => h1.seen.epoch.find((e) => e.boost === 20_000 && e.passed && Number(e.earned) > 0));
{ const { e, h1: x, h2: y } = await roundOf(up.epoch); assert.equal(x.coins, '1000000000000'); assert.equal(y.boost, 10_000); assert.ok(Math.abs(rate(x) / rate(y) - 2) < 0.001, `${rate(x) / rate(y)}`); assert.ok(e.miners.reduce((t, m) => t + BigInt(m.earned), 0n) <= BigInt(e.budget));
  const { h1: w } = await roundOf(up.epoch - 1); assert.equal(w.boost, 10_000); assert.equal((await j(`/api/wallets/${h1.payout}`)).boost, 2); }
assert.ok(await verifyEpoch({ url, rpc: RPC, epoch: up.epoch })); ok('1,000,000 coins, exactly twice the pay for every byte, from the second round on, inside the same budget');
await give(holder, h2.payout, 1_000_000); const from = (await j('/api/stats')).lastEpoch;
const moved = await until('the coins count in the other wallet', async () => h2.seen.epoch.find((e) => e.boost === 20_000));
for (let n = from + 1; n <= moved.epoch; n++) { const { h1: x, h2: y } = await roundOf(n); assert.ok(!(x?.boost > 10_000 && y?.boost > 10_000), `round ${n} counted the same coins twice`); }
assert.ok(await verifyEpoch({ url, rpc: RPC, epoch: moved.epoch })); ok('the same coins never boosted two wallets'); h1.stop(); h2.stop();

step('cheats');
// speaks the protocol by hand so it can lie
const cheat = (lie) => new Promise(async (res) => {
  const kp = Keypair.generate(), key = signer(kp), ws = new WebSocket(`${url.replace('http', 'ws')}/ws`), st = { kp, msgs: [], ws };
  let iters, copy;
  ws.on('close', (code, r) => { st.closed = `${code} ${r}`; res(st); });
  ws.on('message', async (d) => {
    const m = JSON.parse(d); st.msgs.push(m);
    if (m.type === 'hello') { iters = m.params.iters; const payout = lie.payout ?? Keypair.generate().publicKey.toBase58(); st.payout = payout; ws.send(JSON.stringify({ type: 'login', miner: key.address, payout, signature: hex(await key.sign(loginMessage(lie.nonce ?? m.nonce, key.address, payout))) })); }
    if (m.type === 'ready') ws.send('{"type":"more"}');
    if (m.type === 'assign' && !copy) { const plain = new Uint8Array(await (await fetch(`${url}/api/segments/${m.segment.index}/data`)).arrayBuffer()); const plainTree = core.tree(plain); const id = core.replicaId(key.pub, unhex(m.segment.root), iters); copy = await lie.make({ plain, plainTree, id, iters, m, key }); copy.sealedTree = core.tree(copy.sealed); copy.plainTree ??= plainTree; copy.id ??= id; ws.send(JSON.stringify({ type: 'commit', segment: m.segment.index, sealedRoot: hex(rootOf(copy.sealedTree)) })); }
    if (m.type === 'seal-challenge') ws.send(frame({ type: 'seal-proof', segment: m.segment }, core.prove({ ...copy, seed: unhex(m.seed), opens: m.opens, labels: m.labels })));
    if (m.type === 'sealed') { if (m.ok) { st.accepted = true; lie.after?.(copy); } else if (st.accepted) st.caught = m.reason; else { st.refused = m.reason; ws.close(); } }
    if (m.type === 'challenge') for (const s of m.segments) { if (lie.delay) await sleep(lie.delay); ws.send(frame({ type: 'proof', epoch: m.epoch, segment: s }, lie.old ??= core.prove({ ...copy, seed: unhex(m.seed), opens: m.opens, labels: m.labels }))); if (!lie.replay) lie.old = undefined; }
    if (m.type === 'epoch' && (st.epochs = (st.epochs ?? 0) + 1) >= (lie.epochs ?? 1)) { st.last = m; ws.close(); }
  });
});
const good = async ({ plain, id, iters }) => ({ sealed: await core.seal(plain, id, iters) });
for (const [name, lie, test] of [
  ['stores the plain blocks without sealing', { make: async ({ plain }) => ({ sealed: plain }) }, (s) => s.refused],
  ['seals with less work than required', { make: async ({ plain, id }) => ({ sealed: await core.seal(plain, id, 1) }) }, (s) => s.refused],
  ['stores random junk', { make: async ({ plain, id, iters }) => { const z = new Uint8Array(plain.length).fill(3); return { sealed: await core.seal(z, id, iters) }; } }, (s) => s.refused],
  ['brings a copy sealed for someone else', { make: async ({ plain, m, iters }) => ({ sealed: await core.seal(plain, core.replicaId(a.kp.publicKey.toBytes(), unhex(m.segment.root), iters), iters) }) }, (s) => s.refused],
  ['deletes the copy after being accepted', { make: good, after: (c) => c.sealed.fill(0) }, (s) => s.caught && s.last.earned === '0' && !s.last.passed],
  ['replays yesterday\'s answer', { make: good, replay: true, epochs: 2 }, (s) => s.caught && s.last.earned === '0'],
  ['answers too late', { make: good, delay: 3500 }, (s) => s.last.earned === '0' && !s.last.passed],
  ['replays someone\'s old login', { nonce: '00'.repeat(16), make: good }, (s) => /bad signature/.test(s.closed)],
  ['asks for payment to an address nobody holds', { payout: new Program(PROGRAM).config.toBase58(), make: good }, (s) => /not a Solana wallet/.test(s.closed)],
  ['sends rubbish as an address', { payout: 'x'.repeat(5000), make: good }, (s) => /not a Solana wallet/.test(s.closed)],
]) { const s = await Promise.race([cheat(lie), sleep(200_000).then(() => ({ timeout: true }))]); assert.ok(!s.timeout && test(s), `${name}: ${JSON.stringify({ ...s, ws: 0, kp: 0, msgs: s.msgs?.slice(-2) })}`); ok(`blocked: ${name}`); }

step('reading a Solana block back out of a miner');
const seg = (await j('/api/segments')).find((s) => a.copies.has(s.index)), slot = seg.first;
{
  // The same block through the Solana RPC, asked for with web3.js as any app would.
  const app = new Connection(`${url}/rpc`), own = (body) => fetch(`${url}/rpc`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: typeof body === 'string' ? body : JSON.stringify(body) });
  const block = await app.getBlock(slot, { maxSupportedTransactionVersion: 1 }), real = await j(`/api/blocks/${slot}`);
  assert.equal(block.blockhash, real.blockhash); assert.equal(block.parentSlot, real.parentSlot); assert.equal(block.transactions.length, real.transactions.length);
  assert.ok((await app.getBlocks(slot, slot)).includes(slot)); assert.ok(await app.getSlot() >= slot); assert.ok(await app.getFirstAvailableBlock() <= slot);
  assert.equal(await app.getGenesisHash(), '5eykt4UsFv8P8NJdTREpY1vzqKqZKvdpKuc147dw2N9d');
  const raw = await (await own({ jsonrpc: '2.0', id: 7, method: 'getBlock', params: [slot, { encoding: 'base64', maxSupportedTransactionVersion: 1 }] })).json();
  assert.equal(raw.id, 7); assert.deepEqual(raw.result.transactions.map((t) => t.transaction[0]), real.transactions);
  const code = async (body) => { const x = await (await own(body)).json(); return x.error.code; }, q = (method, params) => ({ jsonrpc: '2.0', id: 1, method, params });
  assert.equal(await code(q('getBlock', [1])), -32009); assert.equal(await code(q('sendTransaction', ['x'])), -32601); assert.equal(await code('{'), -32700); assert.equal(await code([]), -32600);
  assert.equal(await code(q('getBlock', ['x'])), -32602); assert.equal(await code(q('getBlock', [{ $gt: 0 }])), -32602); assert.equal(await code(q('getBlock', [slot, { encoding: 'jsonParsed' }])), -32602); assert.equal(await code(q('constructor', [])), -32601);
  assert.equal((await (await own([q('getSlot', []), q('getHealth', [])])).json()).length, 2);
  ok('apps read stored blocks through the RPC with web3.js, and bad requests get the usual errors');
}
const got = await j(`/api/blocks/${slot}`);
const real = await fetch('https://api.mainnet-beta.solana.com', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'getBlock', params: [slot, { encoding: 'base64', transactionDetails: 'full', rewards: false, maxSupportedTransactionVersion: 1 }] }) }).then((r) => r.json());
assert.equal(got.blockhash, real.result.blockhash); assert.deepEqual(got.transactions, real.result.transactions.map((t) => t.transaction[0]));
ok(`slot ${slot}: ${got.transactions.length} transactions from miner ${got.servedBy[0].slice(0, 8)} in ${got.ms}ms, identical to Solana`);

step('server killed while a payment is on its way, three times');
for (let k = 0; k < 3; k++) {
  const cut = await until('payment in flight', async () => { for (let i = 0; i < 200; i++) { const p = await db.collection('payments').findOne({ status: 'new', sig: { $ne: null } }); if (p) return p; await sleep(5); } }, 90_000);
  srv.kill('SIGKILL'); await sleep(k === 1 ? 21_000 : 500);
  srv = boot(PORT);
  await until('health', () => j('/api/health').then((h) => h.ready));
  await until('the cut payment finished', async () => (await db.collection('payments').findOne({ _id: cut._id }))?.status === 'done', 180_000);
  ok(`killed during ${cut._id}, finished after the restart`);
}
await until('miners back by themselves', async () => (await j('/api/stats')).minersOnline >= 2);

step('wallets are moved while it runs');
const owner = Keypair.generate().publicKey.toBase58();
const withdraw = (from, how, say = 'yes') => new Promise((r) => { const p = spawn('node', ['admin/withdraw.js', from, owner, how], { env: { ...process.env, MONGO_URL: MONGO, RPC_URL: RPC } }); let out = ''; p.stdout.on('data', (d) => { out += d; if (/Type yes/.test(d)) p.stdin.write(`${say}\n`); }); p.stderr.on('data', (d) => { out += d; }); p.on('exit', (code) => r({ code, out })); });
let r = await withdraw('treasury', 'all', 'no'); assert.equal(r.code, 1); assert.equal(await W1(owner), 0); ok('answering anything but yes sends nothing');
r = await withdraw('treasury', '0.2'); assert.equal(r.code, 0, r.out); assert.equal(await W1(owner), 0.2e9); ok('moved 0.2 SOL');
r = await withdraw('treasury', 'all'); for (let t = 0; r.code && t < 5; t++) r = await withdraw('treasury', 'all'); assert.equal(r.code, 0, r.out); let taken = (await W1(owner)); ok(`moved everything, ${taken / 1e9} SOL in total`);
const n1 = a.seen.epoch.length; await until('epochs go on with an empty treasury', async () => a.seen.epoch.length >= n1 + 2); assert.ok(a.seen.epoch.at(-1).passed);
const n2 = a.seen.epoch.length;
{ // the curve fills up and the coin moves to its pool while everything runs
  await T.send([...T.wrap(whale, mint, 60e9), curveBuy(whale.publicKey, mint, F, 60e9, 1)], whale); const s0 = await books(), sup = async () => BigInt((await conn.getTokenSupply(mint, 'confirmed')).value.amount); await T.bond(mint, F, mover); await sleep(3000); const P = await T.poolAt(mint), n0 = await sup(); assert.ok(P);
  for (let i = 0; i < 4; i++) await T.send([...T.wrap(whale, mint, 100e9), T.poolSwap(whale, P, WSOL, 100e9)], whale); await T.send(T.poolSwap(whale, P, mint, await T.tokens(tokenAccount(whale.publicKey, mint)) / 5n), whale);
  await until('pool fees', async () => (await books()).minersGot > s0.minersGot + 3_000_000_000n, 90_000); ok(`curve full, moved to the pool, 400 SOL traded: fees switched over by themselves, ${Number(n0 - await sup()) / 1e6} coins burned so far`); }
await until('payments start again with new fees', async () => a.seen.epoch.slice(n2).some((e) => e.payment?.tx), 90_000); ok('new fees arrived and payments went on by themselves');

step('old and new version running together');
const srv2 = boot(PORT2);
await until('second instance', () => j('/api/health', `http://127.0.0.1:${PORT2}`).then((h) => h.ready));
await sleep(30_000);
assert.equal(srv2.exitCode, null, 'second instance died'); srv2.kill('SIGTERM'); await new Promise((r) => srv2.on('exit', r)); assert.equal(srv2.exitCode, 0); ok('new instance waited its turn and left cleanly');

step('books');
await sleep(14_000); srv.kill('SIGTERM'); await new Promise((r) => srv.on('exit', r));
const eps = await db.collection('epochs').find().sort({ _id: 1 }).toArray();
assert.ok(eps.every((e) => e.status === 'done')); assert.deepEqual(eps.map((e) => e._id), eps.map((_, i) => i)); ok(`${eps.length} epochs, none missing, all finished`);
const all = await db.collection('accounts').find().toArray(), first = await db.collection('welcomes').find({ status: 'paid' }).toArray();
for (const w of new Set([...all.map((x) => x._id), ...first.map((x) => x._id)])) {
  const x = all.find((y) => y._id === w), f = first.find((y) => y._id === w)?.lamports ?? 0;
  // the two holders were given 1 SOL, and the first one paid for sending its coins
  const own = w === h1.payout ? 1e9 - 2_044_280 : w === h2.payout ? 1e9 : 0;
  assert.equal(await W1(w), Number(x?.paid ?? 0) + f + own, `wallet ${w}`);
  if (x) assert.equal(BigInt(x.owed) + BigInt(x.paid), eps.flatMap((e) => e.accounts).filter((y) => y.to === w).reduce((t, y) => t + BigInt(y.earned), 0n));
}
const out = all.reduce((t, x) => t + Number(x.paid), 0) + first.reduce((t, x) => t + x.lamports, 0), routed = Number((await books()).minersGot);
const gone = routed - out - await W1(treasury) - taken; assert.ok(gone >= 0 && gone < 60_000, `unexplained ${gone}`);
ok(`every lamport accounted for: ${routed / 1e9} SOL in, ${out / 1e9} paid to ${first.length} wallets, ${taken / 1e9} moved, ${gone} lamports in network fees for the withdrawals`);
assert.ok(eps.every((e) => e.rule.spentToday + e.spent <= 10e9)); ok('no round went over the daily limit');
{ const n = await db.collection('keys').countDocuments(); assert.equal(await db.collection('keys_backup').countDocuments(), n); ok(`${n} keys, unchanged and backed up`); }
assert.equal(BigInt(await W1(feeWallet)), (await books()).projectGot); assert.equal(await W1(F.owner.toBase58()), RENT); ok('the project\'s wallet holds exactly its part, the fee program only its reserve');
step('every wallet can be emptied to the last lamport');
for (const w of ['treasury', 'fees', 'operator']) { const had = await W1(await key(w)); const q = await withdraw(w, 'all'); assert.equal(q.code, 0, q.out); assert.equal(await W1(await key(w)), 0); ok(`${had / 1e9} SOL out of ${w}, wallet at 0`); }
made.forEach((m) => m.stop());
console.log('\nALL PASSED'); process.exit(0);
