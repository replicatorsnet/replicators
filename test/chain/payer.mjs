// Pays at most once, whatever breaks. usage: node test/chain/payer.mjs <rpc> <mongo url>
import assert from 'node:assert/strict';
import { Keypair, Transaction, PublicKey } from '@solana/web3.js';
import { MongoClient } from 'mongodb';
import bs58 from 'bs58';
import { Chain, transfer, memo } from '../../server/chain.js';
import { Payer } from '../../server/payer.js';
const [url, mongo] = process.argv.slice(2);
const chain = new Chain([url]), c = chain.conns[0], cl = new MongoClient(mongo); await cl.connect();
const db = { payments: cl.db('payer_test').collection('payments') }; await db.payments.deleteMany({});
const operator = Keypair.generate(), treasury = Keypair.generate(), log = () => {};
const drop = async (k, l) => c.confirmTransaction(await c.requestAirdrop(k, l), 'confirmed');
await drop(operator.publicKey, 1e9); await drop(treasury.publicKey, 5e9);
const P = () => new Payer({ db, chain, operator, treasury, log });
const people = (n) => Array.from({ length: n }, () => Keypair.generate().publicKey.toBase58());
const bal = (k) => c.getBalance(new PublicKey(k), 'confirmed'), ok = (s) => console.log('ok  ', s), M = 1_000_000n;

{ const w = people(16), r = await P().pay('a', w.map((to) => ({ to, lamports: M })), 'n'); assert.deepEqual(r.skipped, []); for (const x of w) assert.equal(await bal(x), 1e6); ok('16 wallets in one transaction'); 
  assert.equal((await P().pay('a', w.map((to) => ({ to, lamports: M })), 'n')).tx, r.tx); assert.equal(await bal(w[0]), 1e6); ok('asking again pays nothing more'); }
{ const [w] = people(1); const r = await Promise.allSettled(Array.from({ length: 6 }, () => P().pay('b', [{ to: w, lamports: M }], 'n'))); assert.ok(r.some((x) => x.status === 'fulfilled')); await P().pay('b', [], 'n'); assert.equal(await bal(w), 1e6); ok('six senders at the same moment, paid once'); }
{ const w = people(3), rows = [{ to: w[0], lamports: M }, { to: w[1], lamports: 10n }, { to: w[2], lamports: M }]; const r = await P().pay('c', rows, 'n'); assert.deepEqual(r.skipped, [1]); assert.equal(await bal(w[0]), 1e6); assert.equal(await bal(w[1]), 0); assert.equal(await bal(w[2]), 1e6); ok('an emptied wallet is left out, the others are paid'); }
const make = async (to) => { const { blockhash, lastValidBlockHeight } = await c.getLatestBlockhash('confirmed'); const tx = new Transaction({ feePayer: operator.publicKey, blockhash, lastValidBlockHeight }).add(memo('n'), transfer(treasury.publicKey, to, 1e6)); tx.sign(operator, treasury); return { raw: tx.serialize(), sig: bs58.encode(tx.signature), last: lastValidBlockHeight }; };
const died = (id, to, x) => db.payments.insertOne({ _id: id, rows: [{ to, lamports: '1000000' }], memo: 'n', status: 'new', sig: x.sig, last: x.last, skipped: [], tries: 0 });
{ const [w] = people(1), x = await make(w); await c.sendRawTransaction(x.raw); await died('d', w, x); const r = await P().pay('d', [], 'n'); assert.equal(r.tx, x.sig); assert.equal(await bal(w), 1e6); ok('killed after sending: found on chain, not sent again'); }
{ const [w] = people(1), x = await make(w); await died('e', w, x); const t = Date.now(); const late = new Promise((r) => setTimeout(async () => { await c.sendRawTransaction(x.raw, { skipPreflight: true }); r(); }, 8000)); const r = await P().pay('e', [], 'n'); await late; assert.equal(r.tx, x.sig); assert.equal(await bal(w), 1e6); ok(`killed before sending, the old transaction surfaces ${((Date.now() - t) / 1000).toFixed(0)}s later: still paid once`); }
{ const [w] = people(1), x = await make(w), t = Date.now(); await died('f', w, x); const r = await P().pay('f', [], 'n'); assert.notEqual(r.tx, x.sig); await c.sendRawTransaction(x.raw, { skipPreflight: true }).catch(() => {}); await new Promise((r) => setTimeout(r, 3000)); assert.equal(await bal(w), 1e6); ok(`killed before sending: waited ${((Date.now() - t) / 1000).toFixed(0)}s until the old one was dead, then paid once`); }
{ const w = people(2), before = await bal(treasury.publicKey); const r = await P().pay('g', w.map((to) => ({ to, lamports: 4_000_000_000n })), 'n'); assert.deepEqual(r.skipped, [0, 1]); assert.equal(await bal(treasury.publicKey), before); ok('treasury too low: nothing leaves, all of it stays owed'); }
console.log('ALL PASSED'); process.exit(0);
