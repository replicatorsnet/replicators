// Launches the token on Raydium LaunchLab with the first buy in the same transaction. All fee rights go to the fee program.
//   MONGO_URL=... RPC_URL=... DEV_PRIVATE_KEY=... npm run launch -- <first buy in percent of supply> [mint key file]
// The first run saves the mint key in the database. It is never replaced. Add --yes to skip the question.
import { readFileSync } from 'node:fs';
import { createInterface } from 'node:readline/promises';
import { MongoClient } from 'mongodb';
import { ComputeBudgetProgram, Keypair, SystemProgram, Transaction, VersionedTransaction } from '@solana/web3.js';
import bs58 from 'bs58';
import { config, tokenMeta } from '../server/config.js';
import { Chain } from '../server/chain.js';
import { readKey } from '../server/deploy.js';
import { CURVE, FeeProgram, LAUNCHLAB, WSOL, closeToken, curveBuy, curveOf, firstBuy, launchIx, makeTokenAccount, readFees, syncNative, tokenAccount } from '../lib/fee-program.js';
const stop = (m) => { console.error(m); process.exit(1); };
const [percent, file] = process.argv.slice(2).filter((x) => x !== '--yes'), yes = process.argv.includes('--yes');
if (!/^\d+(\.\d{1,2})?$/.test(percent ?? '') || Number(percent) > 50) stop('usage: npm run launch -- <first buy in percent of supply, 0 to 50> [mint key file]');
if (!config.mongo || !config.rpc.length) stop('set MONGO_URL and RPC_URL');
const key = (text) => { try { return readKey(text); } catch (e) { return stop(e.message); } };
const dev = key(process.env.DEV_PRIVATE_KEY) ?? stop('set DEV_PRIVATE_KEY');
const client = new MongoClient(config.mongo, { serverSelectionTimeoutMS: 15_000 }); await client.connect();
const db = client.db(config.dbName), keys = db.collection('keys');
if (file) {
  const k = key(readFileSync(file, 'utf8')), row = { address: k.publicKey.toBase58(), secret: bs58.encode(k.secretKey), created: new Date() };
  if (!row.address.endsWith(config.tokenSymbol)) stop(`${row.address} does not end in ${config.tokenSymbol}`);
  await db.collection('keys_backup').updateOne({ _id: `mint:${row.address}` }, { $setOnInsert: { name: 'mint', ...row } }, { upsert: true });
  await keys.updateOne({ _id: 'mint' }, { $setOnInsert: row }, { upsert: true });
  const had = await keys.findOne({ _id: 'mint' }); if (had.address !== row.address) stop(`another mint is saved already: ${had.address}`);
}
const saved = await keys.findOne({ _id: 'mint' }) ?? stop('give the mint key file the first time');
const mintKey = Keypair.fromSecretKey(bs58.decode(saved.secret)), mint = mintKey.publicKey;
const chain = new Chain(config.rpc), get = (k) => chain.on((c) => c.getAccountInfo(k, 'confirmed'));
if (await get(mint)) stop(`launched already: ${mint.toBase58()}`);
const id = config.feesProgramId || (await keys.findOne({ _id: 'fees-program' }))?.address || stop('start the app with DEV_PRIVATE_KEY first, it puts the fee program on chain');
const f = new FeeProgram(id), s = readFees((await get(f.config))?.data), platform = await get(f.platform);
if (!s || !platform?.owner.equals(LAUNCHLAB)) stop('the fee program is not set up yet. Wait until the app says so');
for (const [k, at] of [['treasury', s.miners], ['fees', s.project]]) if ((await keys.findOne({ _id: k }))?.address !== at.toBase58()) stop(`the ${k} part of the fees would go to ${at.toBase58()}, which is not the wallet the app made`);
const uri = `${config.siteUrl}/token.json`, want = tokenMeta(`${config.siteUrl}/token.png`);
const seen = await fetch(uri).then((r) => r.json()).catch(() => null), picture = await fetch(want.image).then((r) => r.ok && /^image\//.test(r.headers.get('content-type'))).catch(() => false);
if (JSON.stringify(seen) !== JSON.stringify(want) || !picture) stop(`${uri} and ${want.image} have to be online first. Put this version of the site live`);
const part = (CURVE.supply * BigInt(Math.round(Number(percent) * 100))) / 10_000n, me = dev.publicKey, buy = part ? firstBuy(part, config.platformFee + 2500) : null, wsol = tokenAccount(me, WSOL);
const ixs = [launchIx(me, mint, f, { name: want.name, symbol: want.symbol, uri }), ...(buy ? [makeTokenAccount(me, me, mint), makeTokenAccount(me, me, WSOL), SystemProgram.transfer({ fromPubkey: me, toPubkey: wsol, lamports: buy.sol }), syncNative(wsol), curveBuy(me, mint, f, buy.sol, buy.out), closeToken(wsol, me, me)] : [])];
const have = await chain.balance(me), { blockhash } = await chain.on((c) => c.getLatestBlockhash('confirmed'));
const trial = new Transaction({ feePayer: me, recentBlockhash: blockhash }).add(ComputeBudgetProgram.setComputeUnitLimit({ units: 400_000 }), ...ixs);
const sim = await chain.on((c) => c.simulateTransaction(new VersionedTransaction(trial.compileMessage()), { sigVerify: false, replaceRecentBlockhash: true, commitment: 'confirmed', accounts: { encoding: 'base64', addresses: [me.toBase58()] } }));
console.log(`token      ${want.name} ($${want.symbol})\naddress    ${mint.toBase58()}\nfirst buy  ${percent}%${buy ? ` for ${Number(buy.sol) / 1e9} SOL` : ''}\nwallet     ${me.toBase58()} has ${have / 1e9} SOL`);
if (sim.value.err) stop(`the trial run failed, nothing was sent. The wallet needs the first buy plus about 0.03 SOL\n${JSON.stringify(sim.value.err)}\n${(sim.value.logs ?? []).filter((l) => /insufficient|Error|failed/.test(l)).join('\n')}`);
console.log(`all in all ${(have - sim.value.accounts[0].lamports) / 1e9} SOL`);
if (!yes) { const rl = createInterface({ input: process.stdin, output: process.stdout }), a = await rl.question('Type LAUNCH to send it: '); rl.close(); if (a.trim() !== 'LAUNCH') stop('nothing was sent'); }
let sig; try { sig = await chain.send(ixs, [dev, mintKey], { units: 400_000 }); } catch (e) { if (!await get(curveOf(mint))) stop(`not launched: ${e.message}\nRun it again, the same address is used`); }
console.log(`launched   ${sig ? `https://solscan.io/tx/${sig}` : ''}\nhttps://raydium.io/launchpad/token/?mint=${mint.toBase58()}\nNow set TOKEN_CA=${mint.toBase58()}`);
await client.close(); process.exit(0);
