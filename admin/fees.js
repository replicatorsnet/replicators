// The owner's side of the fee program. DEV_PRIVATE_KEY signs. Needs MONGO_URL and RPC_URL too.
//   npm run fees -- status | collect | set <curve share %> <pool share %> [miners wallet] [project wallet] | shutdown <wallet>
import { fileURLToPath } from 'node:url';
import { PublicKey } from '@solana/web3.js';
import { MongoClient } from 'mongodb';
import { config } from '../server/config.js';
import { Chain } from '../server/chain.js';
import { readKey } from '../server/deploy.js';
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
  if (!config.mongo || !config.rpc.length) stop('set MONGO_URL and RPC_URL');
  const chain = new Chain(config.rpc), cl = await new MongoClient(config.mongo).connect(), keys = cl.db(config.dbName).collection('keys');
  const id = config.feesProgramId || (await keys.findOne({ _id: 'fees-program' }))?.address, f = new FeeProgram(id ?? stop('no fee program in this database'));
  let dev; try { dev = readKey(process.env.DEV_PRIVATE_KEY); } catch (e) { stop(e.message); }
  const need = () => dev ?? stop('set DEV_PRIVATE_KEY');
  const fees = new Fees({ chain, payer: dev, id, mint: config.tokenCa || (await keys.findOne({ _id: 'mint' }))?.address, log: console.log }), s = readFees((await chain.on((c) => c.getAccountInfo(f.config)))?.data) ?? stop('the fee program is not set up');
  if (what === 'status') { const w = await fees.waiting(); console.log(`program ${f.id.toBase58()}\nauthority ${s.authority.toBase58()}\nminers ${s.miners.toBase58()} got ${Number(s.minersGot) / 1e9} SOL\nproject ${s.project.toBase58()} got ${Number(s.projectGot) / 1e9} SOL\nshares ${s.curveShare / 100}% on the curve, ${s.poolShare / 100}% in the pool\nwaiting ${Number(w.curve + w.creator + w.wrapped + w.loose) / 1e9} SOL`); }
  else if (what === 'collect') { need(); await fees.collect({ all: true }); }
  else if (what === 'set') { const n = a.slice(0, 2).map((x) => Math.round(Number(x) * 100)); if (n.length < 2 || n.some((x) => !(x >= 0 && x <= 10_000))) stop('two shares in percent are needed'); console.log(await chain.send(f.set(need().publicKey, { curveShare: n[0], poolShare: n[1], miners: a[2] ?? s.miners, project: a[3] ?? s.project }), [dev])); }
  else if (what === 'shutdown') { const to = new PublicKey(a[0] ?? stop('to which wallet?')); if (!PublicKey.isOnCurve(to.toBytes())) stop('that is not a wallet'); need(); await shutdown({ chain, f, dev, mint: fees.mint, to, log: console.log }); }
  else stop('status | collect | set <curve %> <pool %> [miners] [project] | shutdown <wallet>');
  process.exit(0);
}
