// App and launch command as the owner uses them: one key, launch, TOKEN_CA, fees arrive.
// usage: node test/chain/launch.mjs <rpc of an EMPTY=1 validator with mainnet.mjs data> <mongo url>
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { Connection, Keypair, PublicKey } from '@solana/web3.js';
import { MongoClient } from 'mongodb';
import bs58 from 'bs58';
import { FeeProgram, curveBuy, readFees, tokenAccount } from '../../lib/fee-program.js';
import { traders } from './raydium.mjs';
const [RPC, mongo] = process.argv.slice(2), c = new Connection(RPC, 'confirmed'), cl = await new MongoClient(mongo).connect(), db = cl.db('launch_test'), { drop, send, wrap, tokens } = traders(c); await db.dropDatabase();
const PORT = 23200, SITE = `http://127.0.0.1:${PORT}`, tmp = mkdtempSync('/tmp/rep-'), ok = (s) => console.log('ok  ', s), sleep = (ms) => new Promise((r) => setTimeout(r, ms)), dev = Keypair.generate(), DEV = bs58.encode(dev.secretKey);
const until = async (what, fn) => { for (const t = Date.now(); ;) { const v = await fn(); if (v) return v; if (Date.now() - t > 200_000) throw new Error(`timed out: ${what}\n${p?.out.slice(-2000)}`); await sleep(300); } };
const base = { PATH: process.env.PATH, MONGO_URL: mongo, DB_NAME: 'launch_test', RPC_URL: RPC, SITE_URL: SITE }; let p; process.on('exit', () => p?.kill('SIGKILL'));
const app = (env) => { p = spawn('node', ['server/index.js'], { env: { ...base, PORT, LEDGER_RPC_URL: 'http://127.0.0.1:1', DATA_DIR: tmp, ...env } }); p.out = ''; for (const s of [p.stdout, p.stderr]) s.on('data', (d) => { p.out += d; }); p.gone = new Promise((r) => p.on('exit', r)); };
const run = (file, args, { say, env = { DEV_PRIVATE_KEY: DEV } } = {}) => new Promise((r) => { const q = spawn('node', [`admin/${file}.js`, ...args], { env: { ...base, ...env } }); let out = ''; q.stdout.on('data', (d) => { out += d; if (say && /Type LAUNCH/.test(d)) q.stdin.write(`${say}\n`); }); q.stderr.on('data', (d) => { out += d; }); q.on('exit', (code) => { assert.ok(!out.includes(DEV)); r({ code, out }); }); });
const refuse = async (name, re, args, o) => { const r = await run('launch', args, o); assert.equal(r.code, 1, r.out); assert.match(r.out, re, r.out); ok(`refused: ${name}`); };
const mk = Keypair.generate(), wrong = `${tmp}/wrong.json`; writeFileSync(wrong, JSON.stringify([...mk.secretKey]));
await refuse('no first buy given', /usage/, []); await refuse('no key', /DEV_PRIVATE_KEY/, ['1'], { env: {} }); await refuse('no mint key yet', /mint key file/, ['1']); await refuse('a mint that does not end in REPL', /does not end in REPL/, ['1', wrong]);
await db.collection('keys').insertOne({ _id: 'mint', address: mk.publicKey.toBase58(), secret: bs58.encode(mk.secretKey), created: new Date() }); // stands in for the REPL one
await refuse('programs not on chain', /start the app/, ['1']);
await drop(dev.publicKey, 1e9); app({ DEV_PRIVATE_KEY: DEV }); await until('programs', () => /can be taken out/.test(p.out)); ok('app put both programs on chain');
p.kill('SIGTERM'); await p.gone; await refuse('picture and details not online', /have to be online/, ['3']); app({}); await until('app', async () => (await fetch(`${SITE}/token.json`).catch(() => null))?.ok);
const meta = await (await fetch(`${SITE}/token.json`)).json(); assert.equal(meta.name, 'Replicators'); assert.equal(meta.symbol, 'REPL'); assert.ok(meta.description && meta.twitter && meta.website); assert.equal((await fetch(meta.image)).headers.get('content-type'), 'image/png');
await refuse('not enough SOL', /trial run failed/, ['30'], { say: 'LAUNCH' }); await drop(dev.publicKey, 20e9); await refuse('anything but LAUNCH typed', /nothing was sent/, ['3'], { say: 'yes' });
const b = await c.getBalance(dev.publicKey, 'confirmed'), r = await run('launch', ['3'], { say: 'LAUNCH' }); assert.equal(r.code, 0, r.out); console.log(r.out.replace(/^/gm, '     ')); const told = Math.round(Number(r.out.match(/all in all ([\d.]+)/)[1]) * 1e9), paid = b - await c.getBalance(dev.publicKey, 'confirmed'); assert.ok(paid - told >= 0 && paid - told < 200_000, `${paid} ${told}`); ok(`launched, cost ${paid / 1e9} SOL as announced`);
await refuse('launching again', /launched already/, ['3'], { say: 'LAUNCH' });
const held = await tokens(tokenAccount(dev.publicKey, mk.publicKey)); assert.ok(held >= 30_000_000_000_000n); ok(`first buy is in the wallet: ${Number(held) / 1e6} coins`);
p.kill('SIGTERM'); await p.gone; const id = async (n) => new PublicKey((await db.collection('keys').findOne({ _id: n })).address); await drop(await id('operator'), 1e9); app({ TOKEN_CA: mk.publicKey.toBase58(), FEES_EVERY_SECONDS: 3 });
const F = new FeeProgram(await id('fees-program')), S = async () => readFees((await c.getAccountInfo(F.config, 'confirmed')).data); await until('fees', async () => (await S()).minersGot > 0n);
const buyer = Keypair.generate(); await drop(buyer.publicKey, 10e9); const s0 = await S(); await send([...wrap(buyer, mk.publicKey, 5e9), curveBuy(buyer.publicKey, mk.publicKey, F, 5e9, 1)], buyer); await until('next fees', async () => (await S()).minersGot > s0.minersGot); const s = await S(), all = s.minersGot + s.projectGot - s0.minersGot - s0.projectGot; assert.equal(all, 137_500_000n); assert.equal(s.minersGot - s0.minersGot, all * 3636n / 10_000n);
assert.equal(BigInt(await c.getBalance(await id('treasury'), 'confirmed')), s.minersGot); assert.equal(BigInt(await c.getBalance(await id('fees'), 'confirmed')), s.projectGot); ok(`a 5 SOL buy: ${Number(all) / 1e9} SOL of fees moved by the app itself, miners ${Number(s.minersGot - s0.minersGot) / 1e9}`);
const st = await run('fees', ['status']); assert.equal(st.code, 0, st.out); console.log(st.out.replace(/^/gm, '     ')); const st2 = await run('fees', ['set', '40', '50']); assert.equal(st2.code, 0, st2.out); assert.equal((await S()).curveShare, 4000); ok('npm run fees: status and set');
for (let i = 0; i < 2; i++) { const v = await run('verify', ['https://github.com/example/example', 'a'.repeat(40)], { env: { DEV_PRIVATE_KEY: DEV, VERIFY_SERVICE: '' } }); assert.equal(v.code, 0, v.out); assert.equal(v.out.match(/source written on chain/g).length, 2); } ok('npm run verify: written on chain by Solana\'s real verify program, and again for a later commit');
p.kill('SIGTERM'); await p.gone; console.log('ALL PASSED'); process.exit(0);
