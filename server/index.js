import express from 'express';
import { createServer } from 'node:http';
import { fileURLToPath } from 'node:url';
import { config, proofParams } from './config.js';
import { openDb, keypair, lead, resign } from './db.js';
import { Chain } from './chain.js';
import { Rpc, PUBLIC_RPCS } from '../lib/rpc.js';
import { core as loadCore } from '../lib/node-core.js';
import { verifier } from './verifier.js';
import { Segments } from './segments.js';
import { Hub, wallet } from './hub.js';
import { Epochs } from './epochs.js';
import { Payer } from './payer.js';
import { MakeGood, parse } from './makegood.js';
import { Fees } from './fees.js';
import { Deployer, readKey } from './deploy.js';
import { Launch, launchRoutes, launched } from './launch.js';
import { Program } from '../lib/program.js';
import { tokenMeta } from './config.js';
import { randomBytes } from 'node:crypto';
import { pages, rest, assets } from './pages/index.js';
import { visitor } from './visitor.js';
import { Guard } from './guard.js';
import { Dataset, datasetRoutes } from './dataset.js';
import { mcpRoute } from './mcp.js';
import { Blocks, rpcRoute } from './blocks.js';

const log = (m) => console.log(new Date().toISOString(), m);
const S = { ready: false, stopping: false };
const app = express();
app.disable('x-powered-by');
app.set('trust proxy', config.trustProxy);
app.use((q, r, next) => { r.set({ 'cache-control': 'no-store', 'x-content-type-options': 'nosniff', 'access-control-allow-origin': '*' }); next(); });

const missing = () => [['MONGO_URL', config.mongo], ['RPC_URL', config.rpc.length]].filter(([, v]) => !v).map(([k]) => k);
app.get('/api/health', (q, r) => r.json({ ok: true, ready: S.ready, missing: missing(), paying: !!S.epochs, programs: S.deployer?.ready ? { storage: !!S.deployer.ready.program, fees: !!S.deployer.ready['fees-program'] } : undefined, miners: S.hub?.conns.size ?? 0 }));
app.get('/api/you', (q, r) => r.json({ ip: visitor(q, config.trustProxy) }));
app.use(assets);
for (const [url, f, type] of [['/core.wasm', '../lib/core.wasm', 'application/wasm'], ['/core.js', '../lib/core.js', 'text/javascript'], ['/miner.js', '../lib/miner.js', 'text/javascript']])
  app.get(url, (q, r) => r.type(type).sendFile(fileURLToPath(new URL(f, import.meta.url))));
app.use('/web', express.static(fileURLToPath(new URL('../web', import.meta.url)), { index: false, setHeaders: (r, f) => r.set('cache-control', /\.(jpg|woff2)$/.test(f) ? 'public, max-age=86400' : 'no-cache') }));
pages(app, { S, stats: () => currentStats(), log });
app.get('/token.json', (q, r) => r.json(tokenMeta(`${config.siteUrl}/token.png`)));
app.get('/token.png', (q, r) => r.set('cache-control', 'public, max-age=86400').sendFile(fileURLToPath(new URL('../programs/token.png', import.meta.url))));
launchRoutes(app, { S, json: express.json({ limit: '4kb' }), log });
rpcRoute(app, { S, json: express.json({ limit: '32kb', type: () => true }), who: (q) => visitor(q, config.trustProxy), log });
mcpRoute(app, { S, stats: () => currentStats(), json: express.json({ limit: '64kb', type: () => true }), who: (q) => visitor(q, config.trustProxy), log });
app.use('/api', (q, r, next) => (S.ready ? next() : r.status(503).json({ error: 'not ready' })));

const wrap = (fn) => (q, r) => fn(q, r).catch((e) => { log(`${q.method} ${q.path}: ${e.message}`); if (!r.headersSent) r.status(500).json({ error: 'something went wrong' }); });
const num = (v) => (/^\d{1,15}$/.test(v) ? Number(v) : null);
const hits = new Map();
setInterval(() => hits.clear(), 60_000).unref();
const limit = (n) => (q, r, next) => { const k = `${visitor(q, config.trustProxy)} ${q.route.path}`; const v = (hits.get(k) ?? 0) + 1; hits.set(k, v); v > n ? r.status(429).json({ error: 'slow down' }) : next(); };
datasetRoutes(app, { S, limit, wrap });
const clean = ({ _id, offsets, ...s }) => ({ index: _id, ...s });

let cached, cachedAt = 0;
async function currentStats() { if (!cached || Date.now() - cachedAt > 3000) { cached = await stats(); cachedAt = Date.now(); } return cached; }
app.get('/api/stats', wrap(async (q, r) => r.json(await currentStats())));
async function stats() {
  const { db, hub, chain } = S, here = hub.here(), verified = [...hub.conns.values()].filter((c) => c.verified).length;
  const [seg, copies, paid, first, last, today] = await Promise.all([
    db.segments.aggregate([{ $match: { _id: { $in: await db.copies.distinct('segment', { state: 'active', miner: { $in: here } }) } } }, { $group: { _id: null, n: { $sum: 1 }, blocks: { $sum: '$blocks' }, first: { $min: '$first' }, last: { $max: '$last' } } }]).next(),
    db.copies.aggregate([{ $match: { state: 'active', miner: { $in: here } } }, { $group: { _id: null, n: { $sum: 1 }, bytes: { $sum: '$bytes' } } }]).next(),
    db.accounts.aggregate([{ $group: { _id: null, paid: { $sum: '$paid' }, wallets: { $sum: { $cond: [{ $gt: ['$paid', 0] }, 1, 0] } } } }]).next(),
    db.welcomes.aggregate([{ $match: { status: 'paid' } }, { $group: { _id: null, paid: { $sum: '$lamports' }, n: { $sum: 1 } } }]).next(),
    db.epochs.find({ status: 'done' }, { projection: { results: 0, miners: 0, accounts: 0 } }).sort({ _id: -1 }).limit(1).next(),
    S.epochs?.today(Date.now()),
  ]);
  const bal = await chain.balance(S.treasury).catch(() => null);
  return {
    segments: seg?.n ?? 0, blocks: seg?.blocks ?? 0, firstSlot: seg?.first ?? null, lastSlot: seg?.last ?? null, copies: copies?.n ?? 0, bytesHeld: copies?.bytes ?? 0,
    minersOnline: hub.conns.size, ...(verified && { verifiedPhonesOnline: verified }),
    paidLamports: String(BigInt(paid?.paid ?? 0) + BigInt(first?.paid ?? 0)), walletsPaid: Math.max(paid?.wallets ?? 0, first?.n ?? 0),
    treasury: S.treasury, treasuryLamports: bal === null ? null : String(bal), paidTodayLamports: String(today?.sent ?? 0), dayLimitLamports: String(config.dayLimit), lastEpoch: last?._id ?? null, nextRoundInMs: last?.created ? Math.max(0, last.created.getTime() + config.epochSeconds * 1000 - Date.now()) : null,
    epochSeconds: config.epochSeconds, params: proofParams(),
    program: chain.program?.id.toBase58() ?? null, token: config.tokenCa || null,
  };
}
app.get('/api/segments', wrap(async (q, r) => r.json((await S.db.segments.find({ _id: { $lt: num(q.query.before ?? '') ?? Number.MAX_SAFE_INTEGER } }, { projection: { offsets: 0 } }).sort({ _id: -1 }).limit(100).toArray()).map(clean))));
app.get('/api/segments/:i', wrap(async (q, r) => { const s = await S.db.segments.findOne({ _id: num(q.params.i) }); s ? r.json({ ...clean(s), copies: await S.db.copies.countDocuments({ segment: s._id, state: 'active' }) }) : r.status(404).json({ error: 'no such segment' }); }));
app.get('/api/segments/:i/data', limit(60), wrap(async (q, r) => {
  const b = await S.segments.bytes(num(q.params.i));
  b ? r.set('cache-control', 'public, max-age=31536000, immutable').type('application/octet-stream').send(Buffer.from(b)) : r.status(404).json({ error: 'no such segment' });
}));
const epochView = ({ _id, ...e }) => ({ epoch: _id, ...e });
app.get('/api/epochs', wrap(async (q, r) => r.json((await S.db.epochs.find({ _id: { $lt: num(q.query.before ?? '') ?? Number.MAX_SAFE_INTEGER } }, { projection: { results: 0, miners: 0, accounts: 0 } }).sort({ _id: -1 }).limit(50).toArray()).map(epochView))));
app.get('/api/epochs/:n', wrap(async (q, r) => { const e = await S.db.epochs.findOne({ _id: num(q.params.n) }); e ? r.json(epochView(e)) : r.status(404).json({ error: 'no such epoch' }); }));
app.get('/api/epochs/:n/proofs/:miner/:segment', wrap(async (q, r) => {
  if (num(q.params.n) === null || num(q.params.segment) === null || !wallet(q.params.miner)) return r.status(400).json({ error: 'bad request' });
  const p = await S.hub.proof(num(q.params.n), q.params.miner, num(q.params.segment));
  p ? r.type('application/octet-stream').send(p) : r.status(404).json({ error: 'proof not kept' });
}));
app.get('/api/copies/:miner/:segment', wrap(async (q, r) => {
  const c = wallet(q.params.miner) && await S.db.copies.findOne({ _id: `${q.params.miner}:${num(q.params.segment)}` }, { projection: { _id: 0 } });
  c ? r.json(c) : r.status(404).json({ error: 'no such copy' });
}));
app.get('/api/copies/:miner/:segment/proof', wrap(async (q, r) => {
  const p = wallet(q.params.miner) && num(q.params.segment) !== null && await S.hub.proof('seal', q.params.miner, num(q.params.segment));
  p ? r.type('application/octet-stream').send(p) : r.status(404).json({ error: 'proof not kept' });
}));
app.get('/api/wallets/:address', wrap(async (q, r) => {
  if (!wallet(q.params.address)) return r.status(400).json({ error: 'not a wallet address' });
  const at = q.params.address;
  const [a, miners, w, list, last] = await Promise.all([
    S.db.accounts.findOne({ _id: at }), S.db.miners.find({ payout: at }).limit(50).toArray(), S.db.welcomes.findOne({ _id: at, status: 'paid' }),
    S.db.payments.find({ 'rows.to': at, status: 'done', tx: { $ne: null } }).sort({ done: -1 }).limit(50).toArray(),
    config.tokenCa ? S.db.epochs.find({ status: { $in: ['paying', 'done'] } }, { projection: { miners: { $elemMatch: { payout: at } } } }).sort({ _id: -1 }).limit(1).next() : null]);
  const boost = last?.miners?.[0]?.boost;
  const payments = list.flatMap((p) => { const i = p.rows.findIndex((r) => r.to === at); return p.skipped.includes(i) ? [] : [{ lamports: p.rows[i].lamports, tx: p.tx, at: p.done, first: p._id.startsWith('first:') }]; });
  r.json({ address: at, paidLamports: String(BigInt(a?.paid ?? 0) + BigInt(w?.lamports ?? 0)), payments, owedLamports: String(a?.owed ?? 0), ...(boost > 10_000 && { boost: boost / 10_000 }), miners: miners.map((m) => ({ miner: m._id, joined: m.joined, online: S.hub.conns.has(m._id) })) });
}));
// Any stored Solana block, served by a miner out of its sealed copy.
app.get('/api/blocks/:slot', limit(30), wrap(async (q, r) => {
  const slot = num(q.params.slot);
  const b = slot === null ? null : await S.blocks.ask(slot);
  if (!b) return b === false ? r.status(503).json({ error: 'no miner holding this block is online' }) : r.status(404).json({ error: 'slot not stored here' });
  r.json({ slot: b.slot, parentSlot: b.parentSlot, blockhash: b.blockhash, previousBlockhash: b.previousBlockhash, transactions: b.transactions.map((t) => t.toString('base64')), segment: b.segment, segmentRoot: b.segmentRoot, servedBy: b.servedBy, ms: b.ms });
}));
app.use('/api', (q, r) => r.status(404).json({ error: 'not found' }));
rest(app, { S, stats: () => currentStats(), log });

const server = createServer(app);
server.on('upgrade', (req, socket, head) => {
  socket.on('error', () => {});
  if (!S.ready || S.stopping || new URL(req.url, 'http://x').pathname !== '/ws') return socket.end('HTTP/1.1 503 Service Unavailable\r\n\r\n');
  S.hub.upgrade(req, socket, head, visitor(req, config.trustProxy));
});
server.listen(config.port, () => log(`listening on ${config.port}`));

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
// Repeats a job while this instance leads. One failure never stops the loop.
const SOON = Symbol('soon');
function loop(name, every, fn) {
  const run = (async () => {
    while (!S.stopping) {
      const t = Date.now(); let again = every;
      // Takes over within a second of the older instance leaving, and looks again soon when there was nothing to do yet.
      try { if (!S.leader) again = 500; else if (await fn() === SOON) again = Math.min(every, 5000); } catch (e) { log(`${name}: ${e.message}`); }
      const until = t + again;
      while (!S.stopping && Date.now() < until) await sleep(Math.min(500, until - Date.now()));
    }
  })();
  S.loops.push(run);
}

async function start() {
  if (!config.mongo || !config.rpc.length) return log(`waiting for settings: ${missing().join(', ')}`);
  S.loops = [];
  const db = (S.db = await openDb());
  const operator = await keypair(db, 'operator'), fees = await keypair(db, 'fees'), treasury = await keypair(db, 'treasury');
  S.treasury = treasury.publicKey.toBase58();
  await db.state.updateOne({ _id: 'salt' }, { $setOnInsert: { value: randomBytes(32).toString('hex') } }, { upsert: true });
  const salt = Buffer.from((await db.state.findOne({ _id: 'salt' })).value, 'hex');
  const core = await loadCore();
  const chain = (S.chain = new Chain(config.rpc, config.programId));
  const rpc = new Rpc([...config.ledgerRpc, ...PUBLIC_RPCS], { gap: config.ledgerGap });
  S.verifier = verifier();
  const segments = (S.segments = new Segments({ db, rpc, core, log }));
  const guard = (S.guard = new Guard({ db, log })); await guard.load();
  const hub = (S.hub = new Hub({ db, guard, segments, verifier: S.verifier, core, chain, salt, log }));
  S.blocks = new Blocks({ db, hub });
  S.dataset = new Dataset({ db, segments, log });
  log(`operator wallet ${operator.publicKey.toBase58()} needs SOL for transaction fees`);
  log(`fee wallet ${fees.publicKey.toBase58()}${config.tokenCa ? '' : ', nothing arrives until the token is launched'}`);
  log(`miners' treasury wallet ${S.treasury}, at most ${config.dayLimit / 1e9} SOL a day`);
  S.leader = await lead(db);
  const beat = setInterval(async () => { try { S.leader = !S.stopping && await lead(db); } catch (e) { S.leader = false; log(`lease: ${e.message}`); } }, 6000);
  S.stopBeat = () => clearInterval(beat);
  // The token is known here from the launch on. The site shows it when the operator says so.
  const token = async () => { if (config.tokenCa) return config.tokenCa; const t = await launched(db); if (t?.shown) config.tokenCa = t.mint; return t?.mint; };
  await token();
  S.ready = true;

  loop('guard', 60_000, () => guard.sweep(hub));
  const making = setInterval(() => { S.dataset.fresh().catch((e) => log(`dataset: ${e.message}`)); }, 20_000); making.unref();
  loop('segments', 5000, async () => {
    for (const level of [config.starterLevel, config.segmentLevel]) if (await segments.needMore(level) && await segments.create(level)) hub.wake();
    if (!S.epochs) return;
    for (const s of await db.segments.find({ tx: null }).sort({ _id: 1 }).limit(10).toArray()) {
      // Numbers must match on chain, so they are written strictly in order.
      const n = (await chain.config()).segments;
      if (s._id >= n) { if (s._id > n) throw new Error(`segment ${n} is missing on chain`); await chain.send(chain.program.registerSegment(operator.publicKey, { ...s, root: Buffer.from(s.root, 'hex') }), [operator]).then((tx) => db.segments.updateOne({ _id: s._id }, { $set: { tx } })); }
      else await db.segments.updateOne({ _id: s._id }, { $set: { tx: 'recorded' } });
    }
  });
  const mine = () => {
    const payer = new Payer({ db, chain, operator, treasury, log });
    const epochs = new Epochs({ db, chain, hub, operator, treasury, payer, log });
    loop('first payments', 1500, () => S.epochs?.welcome());
    if (config.makeGood) {
      const good = (S.good = new MakeGood({ db, chain, epochs, payer, treasury, guard, what: parse(config.makeGood), dayLimit: config.dayLimit, log }));
      good.link().then((l) => log(`READY TO PAY rounds ${config.makeGood}. Open this private link: ${l}`)).catch((e) => log(`make good: ${e.message}`));
      loop('make good', 3000, async () => { if (S.epochs && !good.done) good.done = !!(await good.run())?.done; });
    }
    let fresh = false, begun = false; const born = Date.now();
    loop('epochs', config.epochSeconds * 1000, async () => {
      for (let said = false; !S.stopping && S.leader;) {
        const bal = await chain.balance(operator.publicKey);
        if (bal >= 10_000_000) break;
        if (!said) log(`operator wallet ${operator.publicKey.toBase58()} has ${bal / 1e9} SOL, add at least 0.05`);
        said = true; await sleep(5000);
      }
      if (S.stopping || !S.leader) return;
      if (!S.epochs) { await epochs.setup(); S.epochs = epochs; }
      if (!fresh) { await epochs.resume(); fresh = true; }
      // After a restart the next round keeps its time, and miners get a minute to come back first.
      if (!begun) { const last = await db.epochs.find({}, { projection: { created: 1 } }).sort({ _id: -1 }).limit(1).next(); if (last && Date.now() < Math.max(+last.created + config.epochSeconds * 1000, born + 75_000)) return SOON; begun = true; }
      try { if (await epochs.run() === null) return SOON; } catch (e) { fresh = false; throw e; }
    });
  };
  // Mining starts as soon as the storage program is there, fees as soon as theirs is.
  let dev = null; try { dev = readKey(process.env.DEV_PRIVATE_KEY); } catch (e) { log(e.message); }
  S.launch = new Launch({ db, chain, dev, miners: treasury.publicKey, project: fees.publicKey, log, done: () => {} });
  if (!config.tokenCa) await S.launch.link();
  const deployer = (S.deployer = new Deployer({ db, chain, dev, operator, miners: treasury.publicKey, project: fees.publicKey, log, upgrade: config.upgradePrograms }));
  let mining = false, moving = false;
  for (let done = false; !done && !S.stopping;) {
    try { done = await deployer.run(S.leader); } catch (e) { log(`programs: ${e.message}`); }
    const { program, 'fees-program': fee } = deployer.ready;
    if (program && !mining) { mining = true; chain.program = new Program(program); mine(); }
    if (fee && !moving) { if (S.launch.open()) log(`READY TO LAUNCH. Open this private link: ${await S.launch.link()}`); moving = true; let f = null; loop('fees', config.feesEvery * 1000, async () => { const mint = await token(); if (mint) await (f ??= new Fees({ chain, payer: operator, id: fee, mint, log })).collect(); }); }
    if (!done) await sleep(5000);
  }
}
async function stop() {
  if (S.stopping) return;
  S.stopping = true;
  log('stopping');
  S.hub?.close();
  server.close();
  await Promise.race([Promise.all(S.loops ?? []), sleep(20_000)]); // let a running payout finish
  S.stopBeat?.();
  if (S.db) { await resign(S.db).catch(() => {}); await S.db.client.close(); }
  await S.verifier?.close();
  process.exit(0);
}
process.on('SIGTERM', stop);
process.on('SIGINT', stop);
process.on('unhandledRejection', (e) => log(`unhandled: ${e?.stack ?? e}`));
start().catch((e) => { log(`start failed: ${e.message}`); process.exit(1); });
