// The app puts its own programs on chain from one key, whatever goes wrong on the way.
// usage: node test/chain/deploy.mjs <rpc of an EMPTY=1 validator> <mongo url>
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { mkdtempSync } from 'node:fs';
import { Connection, Keypair, PublicKey, SystemProgram, Transaction, sendAndConfirmTransaction } from '@solana/web3.js';
import { MongoClient } from 'mongodb';
import bs58 from 'bs58';
import { Program, readConfig } from '../../lib/program.js';
import { FeeProgram, readFees } from '../../lib/fee-program.js';
import { LOADER, dataOf, readKey } from '../../server/deploy.js';
const [RPC, mongo] = process.argv.slice(2), c = new Connection(RPC, 'confirmed'), cl = new MongoClient(mongo); await cl.connect();
const sleep = (ms) => new Promise((r) => setTimeout(r, ms)), ok = (s) => console.log('ok  ', s), tmp = mkdtempSync('/tmp/rep-');
const until = async (what, fn, ms = 200_000) => { for (const t = Date.now(); ;) { const v = await fn(); if (v) return v; if (Date.now() - t > ms) throw new Error(`timed out: ${what}\n${[...kids].map((k) => k.out.slice(-1500)).join('\n--\n')}`); await sleep(100); } };
const drop = async (k, sol) => c.confirmTransaction(await c.requestAirdrop(k, Math.round(sol * 1e9)), 'confirmed'), bal = (k) => c.getBalance(k, 'confirmed');
let port = 23100; const kids = new Set(); process.on('exit', () => kids.forEach((k) => k.kill('SIGKILL')));
function app(db, env = {}) {
  const p = spawn('node', ['server/index.js'], { env: { PATH: process.env.PATH, PORT: ++port, MONGO_URL: mongo, DB_NAME: db, RPC_URL: RPC, LEDGER_RPC_URL: 'http://127.0.0.1:1', DATA_DIR: `${tmp}/${port}`, ...env } });
  p.port = port; p.out = ''; for (const s of [p.stdout, p.stderr]) s.on('data', (d) => { p.out += d; }); kids.add(p); p.gone = new Promise((r) => p.on('exit', () => { kids.delete(p); r(); })); return p;
}
const health = (p) => fetch(`http://127.0.0.1:${p.port}/api/health`).then((r) => r.json()).catch(() => null);
const fresh = async (name) => { const db = cl.db(name); await db.dropDatabase(); return db; };
const idOf = async (db, n) => { const k = await db.collection('keys').findOne({ _id: n }); return k && new PublicKey(k.address); };
const live = async (p) => { const h = await health(p); return h?.programs?.storage && h.programs.fees; };
const secret = (k) => bs58.encode(k.secretKey), so = (f) => readFileSync(new URL(`../../programs/${f}.so`, import.meta.url));
const buffers = async (db) => { let n = 0; for (const k of await db.collection('keys').find({ _id: /^buffer:/ }).toArray()) if (await c.getAccountInfo(new PublicKey(k.address), 'confirmed')) n++; return n; };
async function right(db, dev) {
  const [p, f, op] = [await idOf(db, 'program'), await idOf(db, 'fees-program'), await idOf(db, 'operator')], F = new FeeProgram(f), at = async (k) => (await c.getAccountInfo(k, 'confirmed'))?.data;
  for (const [id, file] of [[p, 'replicators_program'], [f, 'replicators_fees']]) { const d = await at(dataOf(id)); assert.ok(d.subarray(45).equals(so(file))); assert.equal(new PublicKey(d.subarray(13, 45)).toBase58(), dev.publicKey.toBase58()); }
  assert.equal(readConfig(await at(new Program(p).config)).authority, op.toBase58()); const s = readFees(await at(F.config));
  assert.equal(s.authority.toBase58(), dev.publicKey.toBase58()); assert.equal(s.miners.toBase58(), (await idOf(db, 'treasury')).toBase58()); assert.equal(s.project.toBase58(), (await idOf(db, 'fees')).toBase58()); assert.equal(await buffers(db), 0);
  assert.equal(await bal(F.owner), await c.getMinimumBalanceForRentExemption(0)); return { p, f };
}
const noKey = (p, dev) => { assert.ok(!p.out.includes(secret(dev)) && !p.out.includes(JSON.stringify([...dev.secretKey]).slice(1, 60))); };
let clean;
{
  const db = await fresh('dep1'), dev = Keypair.generate(); let p = app('dep1');
  await until('asks for the key', () => /set DEV_PRIVATE_KEY/.test(p.out)); assert.ok((await health(p)).ok); p.kill('SIGKILL'); await p.gone;
  p = app('dep1', { DEV_PRIVATE_KEY: 'nonsense' }); await until('refuses nonsense', () => /not a Solana private key/.test(p.out)); assert.ok(!p.out.includes('nonsense')); assert.ok((await health(p)).ok); p.kill('SIGTERM'); await p.gone; ok('no key or a wrong key: says so, the site stays up');
  p = app('dep1', { DEV_PRIVATE_KEY: secret(dev) }); const m = await until('asks for SOL', () => p.out.match(/send at least ([\d.]+) SOL to (\w+)/)); assert.equal(m[2], dev.publicKey.toBase58()); assert.ok((await health(p)).ready); ok(`empty wallet: asks for ${m[1]} SOL, the site stays up`);
  await drop(dev.publicKey, Number(m[1]) / 3); await sleep(7000); assert.ok(!await live(p)); assert.ok(p.out.match(/send at least/g).length >= 2); ok('a third of it: asks for the rest, spends nothing'); assert.ok(Math.abs(await bal(dev.publicKey) - Number(m[1]) / 3 * 1e9) < 2);
  await drop(dev.publicKey, Number(m[1]) * 0.6667 + 0.0005); const had = await bal(dev.publicKey), t = Date.now(); await until('live', () => live(p)); const { p: P1, f: F1 } = await right(db, dev), left = await bal(dev.publicKey); clean = had - left;
  const size = async (k) => (await c.getAccountInfo(k, 'confirmed')).data.length, F = new FeeProgram(F1), sizes = { storage: [36, await size(dataOf(P1)), await size(new Program(P1).config)], fees: [36, await size(dataOf(F1)), await size(F.config), await size(F.platform), 0] }, rent = (n, per, base) => n.reduce((s, x) => s + base + x * per, 0);
  const locked = rent([...sizes.storage, ...sizes.fees], 6960, 890_880); ok(`exactly that amount was enough. Both programs live in ${((Date.now() - t) / 1000).toFixed(0)}s, cost ${clean / 1e9} SOL here: ${locked / 1e9} rent, ${(clean - locked) / 1e9} network fees`);
  console.log(`     account sizes ${JSON.stringify(sizes)}. At mainnet's rent of 25 December 2026 (329600 + 2575 a byte): storage ${rent(sizes.storage, 2575, 329_600) / 1e9}, fees ${rent(sizes.fees, 2575, 329_600) / 1e9} SOL`);
  noKey(p, dev); p.kill('SIGTERM'); await p.gone;
  p = app('dep1', { DEV_PRIVATE_KEY: secret(dev) }); await until('live again', () => live(p)); await sleep(4000); assert.equal(await bal(dev.publicKey), left); p.kill('SIGTERM'); await p.gone; ok('restart with the same build: nothing sent');
  p = app('dep1'); await until('live without the key', () => live(p)); assert.ok(!/DEV_PRIVATE_KEY/.test(p.out)); p.kill('SIGTERM'); await p.gone; ok('runs normally after the key is taken out');
  const keys = await db.collection('keys').find().toArray(); assert.equal(await db.collection('keys_backup').countDocuments(), keys.length); assert.ok(!keys.some((k) => k.secret === secret(dev))); ok(`${keys.length} keys, each with a backup, the dev key is not among them`);

  const thief = Keypair.generate(); await drop(thief.publicKey, 1); const go = (ix, s) => sendAndConfirmTransaction(c, new Transaction().add(...[ix].flat()), s, { commitment: 'confirmed' });
  // what a front runner could try between deploy and setup, on programs that are not set up
  const spare = await fresh('dep2'), dev2 = Keypair.generate(); await drop(dev2.publicKey, 2); let q = app('dep2', { DEV_PRIVATE_KEY: secret(dev2) });
  await until('first program is on chain', async () => /program is on chain/.test(q.out)); q.kill('SIGKILL'); await q.gone; const id2 = await idOf(spare, 'program'); await sleep(1000);
  if (!await c.getAccountInfo(new Program(id2).config, 'confirmed')) { await assert.rejects(go(new Program(id2).initialize(thief.publicKey, 5), [thief]), /0x0/); ok('killed between deploy and setup: a stranger cannot set it up first'); } else console.log('     (setup was faster than the kill)');
  q = app('dep2', { DEV_PRIVATE_KEY: JSON.stringify([...dev2.secretKey]) }); await until('live', () => live(q)); await right(spare, dev2); q.kill('SIGTERM'); await q.gone; ok('then finished after the restart, with the key as a JSON array');
}
{
  // killed again and again at random moments
  const db = await fresh('dep3'), dev = Keypair.generate(); await drop(dev.publicKey, 2); const had = await bal(dev.publicKey); let kills = 0, p;
  for (;;) { p = app('dep3', { DEV_PRIVATE_KEY: secret(dev) }); const done = await Promise.race([until('live', () => live(p)).then(() => true, () => false), sleep(3000 + Math.random() * (5000 + kills * 700)).then(() => false)]); if (done) break; p.kill('SIGKILL'); await p.gone; await db.collection('state').deleteOne({ _id: 'leader' }); if (++kills > 60) throw new Error('never finished'); }
  await right(db, dev); const cost = had - await bal(dev.publicKey); assert.ok(cost - clean < 3_000_000, `${cost} against ${clean}`); p.kill('SIGTERM'); await p.gone; ok(`killed ${kills} times: finished, cost ${(cost - clean) / 1e9} SOL more than undisturbed, nothing stuck`);
}
{
  // two instances that both think they lead: the lease is removed all the time
  const db = await fresh('dep4'), dev = Keypair.generate(); await drop(dev.publicKey, 3); const had = await bal(dev.publicKey); let on = true;
  const mess = (async () => { while (on) { await db.collection('state').deleteOne({ _id: 'leader' }); await sleep(300); } })(); const a = app('dep4', { DEV_PRIVATE_KEY: secret(dev) }), b = app('dep4', { DEV_PRIVATE_KEY: secret(dev) });
  await until('both live', async () => await live(a) && await live(b)); on = false; await mess; await sleep(6000); await until('buffers back', async () => !await buffers(db), 60_000); await right(db, dev); const cost = had - await bal(dev.publicKey);
  a.kill('SIGTERM'); b.kill('SIGTERM'); await a.gone; await b.gone; assert.ok(cost - clean < 3_000_000, `${cost} against ${clean}`); ok(`two instances fighting: one pair of programs, cost ${(cost - clean) / 1e9} SOL more, nothing stuck`);
}
{
  // an RPC that fails a third of all calls, next to one that is dead
  const db = await fresh('dep5'), dev = Keypair.generate(); await drop(dev.publicKey, 2); const had = await bal(dev.publicKey); let n = 0, bad = 0;
  const px = createServer(async (q, r) => { let body = ''; for await (const x of q) body += x; if (++n % 3 === 0) { bad++; if (n % 2) return void q.socket.destroy(); r.writeHead(n % 4 ? 429 : 502); return void r.end('busy'); } const u = await fetch(RPC, { method: 'POST', headers: { 'content-type': 'application/json' }, body }); r.writeHead(u.status, { 'content-type': 'application/json' }); r.end(await u.text()); }).listen(23099);
  const p = app('dep5', { DEV_PRIVATE_KEY: secret(dev), RPC_URL: 'http://127.0.0.1:23099,http://127.0.0.1:1' }); await until('live', () => live(p), 400_000); await right(db, dev); const cost = had - await bal(dev.publicKey);
  p.kill('SIGTERM'); await p.gone; px.close(); assert.ok(cost - clean < 3_000_000, `${cost} against ${clean}`); ok(`${bad} of ${n} RPC calls failed: finished, cost ${(cost - clean) / 1e9} SOL more`);
}
{
  // an upload of another build is abandoned half way, and the upgrade switch
  const db = await fresh('dep6'), dev = Keypair.generate(); await drop(dev.publicKey, 3); const { Deployer } = await import('../../server/deploy.js'), { Chain } = await import('../../server/chain.js'), { keypair } = await import('../../server/db.js');
  const d = { keys: db.collection('keys'), keys_backup: db.collection('keys_backup') }, chain = new Chain([RPC]), lines = [], old = (n) => { const b = Buffer.from(so(n === 'program' ? 'replicators_program' : 'replicators_fees')); return b; };
  const who = { db: d, chain, dev, operator: await keypair(d, 'operator'), miners: (await keypair(d, 'treasury')).publicKey, project: (await keypair(d, 'fees')).publicKey, log: (l) => lines.push(l) };
  const other = (n) => Buffer.concat([old(n), Buffer.alloc(3000, 7)]); const D = new Deployer({ ...who, files: other }); let cut = false; const real = chain.price.bind(chain); chain.price = async () => { if (cut) throw new Error('cut'); return real(); };
  D.holds = ((h) => function (a, s, o) { cut = true; return h.call(this, a, s, o); })(D.holds); await assert.rejects(D.run(), /cut/); cut = false; assert.equal(await buffers(db), 1); chain.price = real;
  const E = new Deployer({ ...who, files: other }); while (!await E.run()); const b1 = await bal(dev.publicKey); const id = await idOf(db, 'program'), size = async () => (await c.getAccountInfo(dataOf(id), 'confirmed')).data.length, s1 = await size(); assert.equal(await buffers(db), 0);
  const N = new Deployer(who); assert.ok(await N.run()); assert.equal(await bal(dev.publicKey), b1); assert.ok(lines.some((l) => /UPGRADE_PROGRAMS=1/.test(l))); ok('a newer build is only announced');
  const U = new Deployer({ ...who, upgrade: true }); while (!await U.run()); await right(db, dev); ok(`UPGRADE_PROGRAMS=1 replaces both programs, ${s1} to ${await size()} bytes, ${(b1 - await bal(dev.publicKey)) / 1e9} SOL`);
  const b2 = await bal(dev.publicKey); assert.ok(await new Deployer({ ...who, upgrade: true }).run()); assert.equal(await bal(dev.publicKey), b2); ok('with the switch left on nothing more happens');
  const B = new Deployer({ ...who, files: other, upgrade: true }); while (!await B.run()); assert.equal(await size(), s1); ok('and to a larger build');
  const X = new Deployer({ ...who, dev: Keypair.generate(), upgrade: true }); await drop(X.dev.publicKey, 1); await X.run(); assert.equal(await bal(X.dev.publicKey), 1e9); ok('another key cannot replace them and spends nothing');
}
assert.throws(() => readKey('[1,2,3]'), (e) => !/1,2,3/.test(e.message));
console.log('ALL PASSED'); process.exit(0);
