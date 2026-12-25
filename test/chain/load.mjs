// Many miners at once, then a dishonest operator against the public checker.
// usage: node test/chain/load.mjs <bin> <work dir> <mongod> [miners]
import assert from 'node:assert/strict';
import { spawn, execFileSync } from 'node:child_process';
import { createServer } from 'node:http';
import { mkdirSync, rmSync, readFileSync, createWriteStream } from 'node:fs';
import { Connection, Keypair, PublicKey } from '@solana/web3.js';
import { MongoClient } from 'mongodb';
import bs58 from 'bs58';
import WebSocket from 'ws';
import { signer } from '../../cli/index.js';
import { Miner } from '../../lib/miner.js';
import { verifyEpoch } from '../../cli/verify.js';
import { core as loadCore } from '../../lib/node-core.js';
const [bin, W, mongod, N = 200] = process.argv.slice(2), MPORT = process.env.MPORT || '27099', MONGO = `mongodb://127.0.0.1:${MPORT}`, RPC = process.env.RPC || 'http://127.0.0.1:8899', url = 'http://127.0.0.1:18080';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms)), core = await loadCore(), conn = new Connection(RPC, 'confirmed');
const until = async (what, fn, ms = 200_000) => { const t = Date.now(); for (;;) { const v = await fn().catch(() => null); if (v) return v; if (Date.now() - t > ms) throw new Error(`timed out: ${what}`); await sleep(400); } };
rmSync(`${W}/load`, { recursive: true, force: true }); mkdirSync(`${W}/load/db`, { recursive: true });
const kids = [spawn(mongod, ['--dbpath', `${W}/load/db`, '--port', MPORT, '--bind_ip', '127.0.0.1', '--quiet'], { stdio: 'ignore' })]; process.on('exit', () => kids.forEach((k) => k.kill('SIGKILL')));
const db = (await until('db', async () => { const c = new MongoClient(MONGO, { serverSelectionTimeoutMS: 800 }); await c.connect(); return c; })).db('replicators');
const auth = Keypair.fromSecretKey(Uint8Array.from(JSON.parse(readFileSync(`${W}/auth.json`)))), prog = execFileSync(`${bin}/solana-keygen`, ['pubkey', `${W}/prog.json`]).toString().trim();
await db.collection('keys').insertOne({ _id: 'operator', address: auth.publicKey.toBase58(), secret: bs58.encode(auth.secretKey), created: new Date() });
const drop = async (k, sol) => conn.confirmTransaction(await conn.requestAirdrop(new PublicKey(k), sol * 1e9), 'confirmed'); await drop(auth.publicKey, 50);
const srv = spawn('node', ['server/index.js'], { env: { ...process.env, PORT: 18080, MONGO_URL: MONGO, RPC_URL: RPC, LEDGER_RPC_URL: 'https://api.mainnet-beta.solana.com', LEDGER_RPC_GAP_MS: 300, PROGRAM_ID: prog, DATA_DIR: `${W}/load/data`, EPOCH_SECONDS: 20, MIN_EPOCH_SLOTS: 5, SEAL_ITERS: 200, MAX_COPIES: 1, MINER_DAY_LIMIT_LAMPORTS: 10e9, DAY_LIMIT_LAMPORTS: 1e13, WELCOME_DAY_LIMIT_LAMPORTS: 1e12, WELCOME_PER_IP: 1e6, MIN_PAYOUT_LAMPORTS: 1000, SEGMENT_LEVEL: 11, MAX_CONNECTIONS_PER_IP: 10000 } }); kids.push(srv); const log = createWriteStream(`${W}/load/server.log`); srv.stdout.pipe(log); srv.stderr.pipe(log);
const j = async (p) => (await fetch(url + p)).json();
await until('starter segment', async () => (await j('/api/segments')).some((s) => s.level === 10));
await drop((await j('/api/stats')).treasury, 20);
const cache = new Map(), quick = async (u) => { if (!cache.has(u)) cache.set(u, fetch(u).then((r) => r.arrayBuffer())); const b = await cache.get(u); return { ok: true, arrayBuffer: async () => b.slice(0) }; };
const ms = []; let ok = 0;
for (let i = 0; i < N; i++) { const mem = new Map(); const m = new Miner({ core, key: signer(Keypair.generate()), WebSocket, fetch: quick, store: { get: async (k) => mem.get(k), set: async () => {}, del: async () => {}, keys: async () => [] } }, { url, payout: Keypair.generate().publicKey.toBase58(), max: 1 }); m.on.sealed = (s) => { if (s.ok) ok++; }; m.start(); ms.push(m); if (i % 10 === 9) await sleep(200); }
const t = Date.now(); await until('all sealed', async () => ok >= N, 300_000); console.log(`ok   ${N} miners sealed in ${((Date.now() - t) / 1000).toFixed(0)}s`);
const n0 = (await j('/api/epochs'))[0]?.epoch ?? 0;
const e = await until('full epoch', async () => { const x = (await j('/api/epochs')).find((x) => x.epoch > n0 && x.status === 'done' && x.pages >= Math.ceil(N / 16)); return x && j(`/api/epochs/${x.epoch}`); }, 120_000);
const passed = e.results.filter((r) => !r.check).length;
console.log(`     ${passed} of ${e.results.length} proven, slowest answer ${Math.max(...e.results.map((r) => r.ms ?? 0))}ms, ${e.pages} payout transactions, ${(new Date(e.done) - new Date(e.created)) / 1000}s from question to paid`);
assert.equal(passed, Number(N)); const st = await until('first payments', async () => { const w = await db.collection('welcomes').countDocuments({ status: 'paid' }); return w >= N && w; }); console.log(`ok   first payment reached ${st} wallets`); const quiet = { url, rpc: RPC, say: () => {} };
assert.ok(await verifyEpoch({ ...quiet, epoch: e.epoch })); console.log('ok   the public checker agrees with the honest epoch');

// The operator lies: a proxy rewrites what the site publishes.
let port = 18090;
const lie = async (name, change) => {
  port++; const px = createServer(async (q, r) => { const u = await fetch(url + q.url); let b = Buffer.from(await u.arrayBuffer()); if (u.ok) b = change(q.url, b) ?? b; r.writeHead(u.status, { connection: 'close' }); r.end(b); }).listen(port);
  const res = await verifyEpoch({ ...quiet, url: 'http://127.0.0.1:' + port, epoch: e.epoch }); px.close(); px.closeAllConnections(); assert.equal(res, false, name); console.log(`ok   caught: ${name}`);
};
const ep = (fn) => (u, b) => { if (u !== `/api/epochs/${e.epoch}`) return; const x = JSON.parse(b); fn(x); return Buffer.from(JSON.stringify(x)); };
await lie('operator adds a miner that does not exist', ep((x) => x.results.push({ ...x.results[0], miner: Keypair.generate().publicKey.toBase58() })));
await lie('operator marks a miner as failed', ep((x) => { x.results[0].check = 2; }));
await lie('operator gives one miner more', ep((x) => { x.miners[0].earned = String(BigInt(x.miners[0].earned) + 1n); }));
await lie('operator adds its own wallet to the payouts', ep((x) => x.accounts.push({ to: auth.publicKey.toBase58(), before: '0', earned: '0', paid: '5000' })));
await lie('operator changes the questions', ep((x) => { x.seed = 'ab'.repeat(32); }));
await lie('operator points at someone else\'s transactions', ep((x) => { x.payTxs = Object.fromEntries(Object.keys(x.payTxs).map((k) => [k, x.recordTx])); }));
await lie('operator says a wallet could not be paid when it was', ep((x) => { x.returned = [x.accounts.find((q) => q.paid !== '0').to]; }));
await lie('operator raises the budget', ep((x) => { x.budget = String(BigInt(x.budget) * 2n); }));
await lie('operator swaps in a fake proof', (u, b) => (u.includes('/proofs/') ? (b[500] ^= 1, b) : undefined));
await lie('operator changes a segment fingerprint', (u, b) => { if (!/^\/api\/segments\/\d+$/.test(u)) return; const x = JSON.parse(b); x.root = 'cd'.repeat(32); return Buffer.from(JSON.stringify(x)); });
console.log('ALL PASSED'); process.exit(0);
