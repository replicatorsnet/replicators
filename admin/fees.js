// The owner's side of the fee program. DEV_PRIVATE_KEY signs. Needs RPC_URL, and MONGO_URL or FEES_PROGRAM_ID with TOKEN_CA.
//   npm run fees -- status
//   npm run fees -- collect                    any wallet with a little SOL can do this
//   npm run fees -- set <curve share %> <pool share %> [miners wallet] [project wallet]
//   npm run fees -- shutdown <wallet>          collects, then every fee right and all later fees belong to that wallet
//   npm run fees -- second-key <wallet>        that key may replace the fee program from now on, the dev key no longer
//   npm run fees -- take-over                  only with the rescue build on chain: the replacing key becomes the authority
import { fileURLToPath } from 'node:url';
import { PublicKey, TransactionInstruction } from '@solana/web3.js';
import { MongoClient } from 'mongodb';
import { config } from '../server/config.js';
import { Chain } from '../server/chain.js';
import { LOADER, dataOf, readKey } from '../server/deploy.js';
import { Fees } from '../server/fees.js';
import { FeeProgram, makeTokenAccount, readFees, sendToken, tokenAccount } from '../lib/fee-program.js';

/** Collects what is there, then hands every fee right to `to`. A pool's creator is fixed at Raydium, so the program stays and passes that fee on. */
export async function shutdown({ chain, f, dev, mint, to, log, bonded = config.bondedConfig }) {
  const me = dev.publicKey, fees = new Fees({ chain, payer: dev, id: f.id, mint, log, bonded }), sign = (ix) => f.execute(me, ix), send = (x) => chain.send(x, [dev], { units: 300_000 });
  if (mint) await fees.collect({ all: true });
  await send([f.set(me, { miners: to, project: to, curveShare: 0, poolShare: 0 }), sign(f.platformTo(0, to)), sign(f.platformTo(1, to))]);
  const pool = mint && (await fees.waiting()).pool;
  if (pool) for (const nft of await fees.feeKeys(pool)) await send([makeTokenAccount(me, to, nft), sign(sendToken(tokenAccount(f.owner, nft), nft, tokenAccount(to, nft), f.owner, 1n, 0))]);
  log(`everything goes to ${to.toBase58()} now`);
}
if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const stop = (m) => { console.error(m); process.exit(1); }, [what, ...a] = process.argv.slice(2);
  if (!config.rpc.length || !(config.mongo || config.feesProgramId)) stop('set RPC_URL, and MONGO_URL or FEES_PROGRAM_ID with TOKEN_CA');
  const chain = new Chain(config.rpc), db = config.mongo ? (await new MongoClient(config.mongo, { serverSelectionTimeoutMS: 15_000 }).connect()).db(config.dbName) : null;
  const id = config.feesProgramId || (await db.collection('keys').findOne({ _id: 'fees-program' }))?.address, f = new FeeProgram(id ?? stop('no fee program in this database'));
  let dev; try { dev = readKey(process.env.DEV_PRIVATE_KEY); } catch (e) { stop(e.message); }
  const need = () => dev ?? stop('set DEV_PRIVATE_KEY');
  const fees = new Fees({ chain, payer: dev, id, mint: config.tokenCa || (await db?.collection('state').findOne({ _id: 'token' }))?.mint || (await db?.collection('keys').findOne({ _id: 'mint' }))?.address, log: console.log }), s = readFees((await chain.on((c) => c.getAccountInfo(f.config)))?.data) ?? stop('the fee program is not set up');
  const wallet = (x) => { const to = new PublicKey(x ?? stop('which wallet?')); if (!PublicKey.isOnCurve(to.toBytes())) stop('that is not a wallet'); return to; }, m = (pubkey, w, s) => ({ pubkey, isWritable: !!w, isSigner: !!s });
  if (what === 'status') { const w = await fees.waiting(); console.log(`program ${f.id.toBase58()}\nauthority ${s.authority.toBase58()}\nminers ${s.miners.toBase58()} got ${Number(s.minersGot) / 1e9} SOL\nproject ${s.project.toBase58()} got ${Number(s.projectGot) / 1e9} SOL\nshares ${s.curveShare / 100}% on the curve, ${s.poolShare / 100}% in the pool\nwaiting ${Number(w.curve + w.creator + w.wrapped + w.loose) / 1e9} SOL`); }
  else if (what === 'collect') { need(); await fees.collect({ all: true }); }
  else if (what === 'set') { const n = a.slice(0, 2).map((x) => Math.round(Number(x) * 100)); if (n.length < 2 || n.some((x) => !(x >= 0 && x <= 10_000))) stop('two shares in percent are needed'); console.log(await chain.send(f.set(need().publicKey, { curveShare: n[0], poolShare: n[1], miners: a[2] ?? s.miners, project: a[3] ?? s.project }), [dev])); }
  else if (what === 'shutdown') { const to = wallet(a[0]); need(); if (!fees.mint) stop('set TOKEN_CA'); await shutdown({ chain, f, dev, mint: fees.mint, to, log: console.log }); }
  else if (what === 'second-key') { const to = wallet(a[0]); console.log(await chain.send(new TransactionInstruction({ programId: LOADER, keys: [m(dataOf(f.id), 1), m(need().publicKey, 0, 1), m(to)], data: Buffer.from([4, 0, 0, 0]) }), [dev])); }
  else if (what === 'take-over') console.log(await chain.send(new TransactionInstruction({ programId: f.id, keys: [m(need().publicKey, 0, 1), m(f.config, 1), m(f.owner), m(f.data)], data: Buffer.from([7]) }), [dev]));
  else stop('status | collect | set <curve %> <pool %> [miners] [project] | shutdown <wallet> | second-key <wallet> | take-over');
  process.exit(0);
}
