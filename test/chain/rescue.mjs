// What happens to the money when something is lost: the app, a key, a receiving wallet, the program's build.
// usage: node test/chain/rescue.mjs <rpc of an EMPTY=1 validator with mainnet.mjs data> <mongo url> <work dir> <old build> <new build> <rescue build>
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { Connection, Keypair, PublicKey, SystemProgram, TransactionInstruction } from '@solana/web3.js';
import { MongoClient } from 'mongodb';
import { Chain } from '../../server/chain.js';
import { keypair } from '../../server/db.js';
import { Deployer, LOADER, dataOf } from '../../server/deploy.js';
import { Fees } from '../../server/fees.js';
import { shutdown } from '../../admin/fees.js';
import { FeeProgram, TOKEN, WSOL, curveBuy, launchIx, makeTokenAccount, readFees, tokenAccount } from '../../lib/fee-program.js';
import { POOL, load, traders } from './raydium.mjs';
const [RPC, mongo, W, ...builds] = process.argv.slice(2), [OLD, NEW, RESCUE] = builds.map((f) => readFileSync(f)), c = new Connection(RPC, 'confirmed'), cl = await new MongoClient(mongo).connect();
const { send, drop, wrap, tokens, poolAt, bond, poolSwap } = traders(c), K = () => Keypair.generate(), ok = (s) => console.log('ok  ', s), num = (l) => (Number(l) / 1e9).toFixed(9), chain = new Chain([RPC]), quiet = () => {};
const bal = (k) => c.getBalance(k, 'confirmed'), acc = (k) => c.getAccountInfo(k, 'confirmed'), RESERVE = await c.getMinimumBalanceForRentExemption(0), storage = readFileSync(new URL('../../programs/replicators_program.so', import.meta.url));
const refused = (p, what) => assert.rejects(p, undefined, what);
async function world(name) {
  const d = cl.db(name); await d.dropDatabase(); const db = { keys: d.collection('keys'), keys_backup: d.collection('keys_backup') }, dev = K(), whale = K(), stranger = K(), mk = K(), mint = mk.publicKey;
  await Promise.all([drop(dev.publicKey, 10e9), drop(whale.publicKey, 5000e9), drop(stranger.publicKey, 5e9)]); const operator = await keypair(db, 'operator'), miners = await keypair(db, 'treasury'), project = await keypair(db, 'fees');
  const files = (so) => (n) => (n === 'program' ? storage : so), who = { db, chain, operator, miners: miners.publicKey, project: project.publicKey, log: quiet }, deploy = async (key, so, upgrade = false) => { const D = new Deployer({ ...who, dev: key, files: files(so), upgrade }); while (!await D.run()); return D.ready['fees-program']; };
  const F = new FeeProgram(await deploy(dev, OLD)); await send([launchIx(dev.publicKey, mint, F, { name: 'x', symbol: 'x', uri: 'x' })], [dev, mk]);
  const buy = (l) => send([...wrap(whale, mint, l), curveBuy(whale.publicKey, mint, F, l, 1)], whale), trade = async (l) => send([...wrap(whale, mint, l), poolSwap(whale, await poolAt(mint), WSOL, l)], whale), anyone = () => new Fees({ chain, payer: stranger, id: F.id, mint, log: quiet, bonded: POOL });
  const S = async () => readFees((await acc(F.config)).data), purse = async (m = miners.publicKey, p = project.publicKey) => BigInt(await bal(m)) + BigInt(await bal(p));
  return { dev, operator, miners, project, mint, F, deploy, buy, trade, anyone, S, purse, whale, stranger };
}
const mover = load(`${W}/mainnet/mover.json`); await drop(mover.publicKey, 20e9);
const w = await world('rescue1'), { F, mint, dev } = w;

console.log('\n== 5. another build is put on while money waits everywhere');
{ await w.buy(30e9); await send([makeTokenAccount(w.stranger.publicKey, F.owner, WSOL), F.claimCurve()], w.stranger); await w.buy(20e9); const look = async () => { const x = await w.anyone().waiting(); return { settings: (await acc(F.config)).data.toString('hex'), reserve: await bal(F.owner), claimed: x.wrapped, waiting: x.curve }; }, before = await look(), size = (await acc(F.data)).data.length - 45;
  assert.equal(before.claimed, 825_000_000n); assert.equal(before.waiting, 550_000_000n); assert.ok((await acc(F.data)).data.subarray(45).equals(OLD)); await w.deploy(dev, NEW, true); assert.ok((await acc(F.data)).data.subarray(45).equals(NEW)); assert.deepEqual(await look(), before); ok(`${size} bytes to ${NEW.length} bytes: settings, 0.825 SOL inside the program and 0.55 SOL at Raydium unchanged`);
  const p0 = await w.purse(); await w.anyone().collect({ all: true }); assert.equal(await w.purse() - p0, 1_375_000_000n); const s = await w.S(); assert.equal(s.minersGot, 299_970_000n + 199_980_000n); ok('then a stranger collects: all 1.375 SOL arrive, right shares'); await w.deploy(dev, OLD, true); assert.ok((await acc(F.data)).data.subarray(45).equals(OLD)); assert.equal((await w.S()).minersGot, s.minersGot); ok('and back to the live build the same way'); }

console.log('\n== 1. the app is off: nobody collects on the curve, through the move, and in the pool');
{ const s0 = await w.S(); await w.buy(60e9); await bond(mint, F, mover); await new Promise((r) => setTimeout(r, 3000)); for (let i = 0; i < 5; i++) await w.trade(400e9); const x = await w.anyone().waiting(), p0 = await w.purse(), v0 = BigInt((await c.getTokenSupply(mint, 'confirmed')).value.amount); assert.ok(x.curve > 0n && x.creator > 40_000_000_000n);
  await w.anyone().collect({ all: true }); const got = await w.purse() - p0, y = await w.anyone().waiting(), sure = x.curve + x.creator * 95n / 100n; assert.ok(got >= sure, `${got} ${sure}`); assert.equal(y.curve + y.creator + y.wrapped + y.loose + y.coins, 0n); assert.equal(await bal(F.owner), RESERVE); assert.ok(BigInt((await c.getTokenSupply(mint, 'confirmed')).value.amount) < v0); void s0;
  ok(`waiting: curve ${num(x.curve)}, creator ${num(x.creator)} SOL. One round by a stranger: ${num(got)} SOL in our two wallets (Raydium kept its 5% of the creator fee, the locked liquidity added ${num(got - sure)}), 0 left anywhere`); }

console.log('\n== 4. a receiving wallet that cannot receive');
for (const [what, bad] of [['the token program\'s address', TOKEN], ['a system address', new PublicKey('SysvarRent111111111111111111111111111111111')]]) {
  await send(F.set(dev.publicKey, { miners: w.miners.publicKey, project: bad, curveShare: 3636, poolShare: 4566 }), dev); await w.trade(50e9); const x = await w.anyone().waiting(), p0 = await w.purse(), b0 = await bal(bad); await w.anyone().collect({ all: true }); const y = await w.anyone().waiting();
  if (await bal(bad) !== b0) { console.log(`NOTE ${what} took ${num(await bal(bad) - b0)} SOL`); }
  else { assert.equal(y.creator, x.creator); assert.equal(await w.purse(), p0); assert.equal(await bal(F.owner), RESERVE); ok(`project wallet set to ${what}: nothing moves, ${num(x.creator)} SOL still wait`); }
  await send(F.set(dev.publicKey, { miners: w.miners.publicKey, project: w.project.publicKey, curveShare: 3636, poolShare: 4566 }), dev); if (y.creator) { await w.anyone().collect({ all: true }); const got = await w.purse() - p0; assert.ok(got >= x.creator * 95n / 100n); ok(`receiver put right: ${num(got)} SOL arrive`); } }
{ const empty = K(); await send(F.set(dev.publicKey, { miners: w.miners.publicKey, project: empty.publicKey, curveShare: 3636, poolShare: 4566 }), dev); await send(SystemProgram.transfer({ fromPubkey: w.stranger.publicKey, toPubkey: F.owner, lamports: 1000 }), w.stranger); await refused(send(F.split(w.stranger.publicKey, { miners: w.miners.publicKey, project: empty.publicKey }), w.stranger)); assert.equal(await bal(F.owner), RESERVE + 1000); await w.trade(50e9); await w.anyone().collect({ all: true }); assert.ok(await bal(empty.publicKey) > 0.5e9); ok(`an emptied wallet: 1000 lamports are too little to open it, they wait. With the next fees all of it arrives, ${num(await bal(empty.publicKey))} SOL`); await send(F.set(dev.publicKey, { miners: w.miners.publicKey, project: w.project.publicKey, curveShare: 3636, poolShare: 4566 }), dev); }

console.log('\n== 2. operator key lost, only the dev key is left');
{ await w.trade(300e9); const safe = K().publicKey, x = await w.anyone().waiting(), p0 = await w.purse(); await shutdown({ chain, f: F, dev, mint, bonded: POOL, to: safe, log: quiet }); const got = await w.purse() - p0; assert.ok(got >= x.creator * 95n / 100n); await w.trade(100e9); const y = await w.anyone().waiting(); await w.anyone().collect({ all: true }); assert.ok(BigInt(await bal(safe)) >= y.creator * 95n / 100n); const nft = (await poolAt(mint)) && 1; void nft; ok(`dev key alone: ${num(got)} SOL collected, all rights moved to a new wallet, the next ${num(await bal(safe))} SOL go there`); }

console.log('\n== 3. dev key lost');
{ const v = await world('rescue2'), G = v.F; await v.buy(100e9); await bond(v.mint, G, mover); await new Promise((r) => setTimeout(r, 3000)); await v.trade(200e9); const cold = K(); await drop(cold.publicKey, 3e9);
  // done while the dev key still exists: a second key may change the program
  await send(new TransactionInstruction({ programId: LOADER, keys: [{ pubkey: dataOf(G.id), isWritable: true, isSigner: false }, { pubkey: v.dev.publicKey, isWritable: false, isSigner: true }, { pubkey: cold.publicKey, isWritable: false, isSigner: false }], data: Buffer.from([4, 0, 0, 0]) }), v.dev);
  const x = await v.anyone().waiting(), p0 = await v.purse(); await v.anyone().collect({ all: true }); const got = await v.purse() - p0; assert.ok(got >= x.curve + x.creator * 95n / 100n); ok(`the money goes on: ${num(got)} SOL collected by a stranger into the two wallets whose keys are in the database`);
  const out = K().publicKey, have = await bal(v.project.publicKey); await send(SystemProgram.transfer({ fromPubkey: v.project.publicKey, toPubkey: out, lamports: have - 5000 }), v.project); assert.equal(await bal(out), have - 5000); ok(`and out of them: ${num(have)} SOL`);
  const op = v.operator; await drop(op.publicKey, 1e9); for (const ix of [G.set(op.publicKey, { miners: out, project: out, curveShare: 0, poolShare: 0 }), G.execute(op.publicKey, G.platformTo(0, out)), G.close(op.publicKey, out)]) await refused(send(ix, op)); ok('the operator key cannot change receivers or rights');
  await v.trade(200e9); await v.deploy(cold, RESCUE, true); assert.ok((await acc(G.data)).data.subarray(45).equals(RESCUE)); const ix = (who) => new TransactionInstruction({ programId: G.id, data: Buffer.from([7]), keys: [{ pubkey: who, isWritable: false, isSigner: true }, { pubkey: G.config, isWritable: true, isSigner: false }, { pubkey: G.owner, isWritable: false, isSigner: false }, { pubkey: G.data, isWritable: false, isSigner: false }] });
  await refused(send(ix(v.stranger.publicKey), v.stranger)); await send(ix(cold.publicKey), cold); assert.ok((await v.S()).authority.equals(cold.publicKey)); const safe = K().publicKey, y = await v.anyone().waiting(), p1 = await v.purse(); await shutdown({ chain, f: G, dev: cold, mint: v.mint, bonded: POOL, to: safe, log: quiet }); assert.ok(await v.purse() - p1 >= y.creator * 95n / 100n); await v.trade(100e9); await v.anyone().collect({ all: true }); assert.ok(await bal(safe) > 1.5e9); ok(`second key puts on the rescue build, becomes the authority, takes all rights: ${num(await bal(safe))} SOL of new fees in the new wallet`); void tokens; void tokenAccount; }
console.log('\nALL PASSED'); process.exit(0);
