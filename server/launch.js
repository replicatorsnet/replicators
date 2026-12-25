// Launches the token on Raydium LaunchLab from the site, once, paid by DEV_PRIVATE_KEY. The page opens only with the
// private link that the app writes to its log. The mint key is saved in the database and never replaced.
import { randomBytes, timingSafeEqual } from 'node:crypto';
import { ComputeBudgetProgram, Keypair, SystemProgram, Transaction, VersionedTransaction } from '@solana/web3.js';
import bs58 from 'bs58';
import { config, tokenMeta } from './config.js';
import { readKey } from './deploy.js';
import { CURVE, FeeProgram, LAUNCHLAB, WSOL, closeToken, curveBuy, curveOf, firstBuy, launchIx, makeTokenAccount, readFees, syncNative, tokenAccount } from '../lib/fee-program.js';

export class Refused extends Error {}
const no = (m) => { throw new Refused(m); };

/** What was launched from here: { mint, tx, shown }. shown turns true when the operator puts the address on the site. */
export const launched = (db) => db.state.findOne({ _id: 'token' });

export class Launch {
  constructor({ db, chain, dev, miners, project, log, done }) { Object.assign(this, { db, chain, dev, miners, project, log, done, busy: false }); }
  // MINT_PRIVATE_KEY when it is set, also when it is added later. Otherwise one made and kept here.
  async mint() {
    const { db } = this, given = process.env.MINT_PRIVATE_KEY ? readMint(process.env.MINT_PRIVATE_KEY) : null;
    const row = (k) => ({ address: k.publicKey.toBase58(), secret: bs58.encode(k.secretKey), created: new Date() });
    const save = async (r) => db.keys_backup.updateOne({ _id: `mint:${r.address}` }, { $setOnInsert: { name: 'mint', ...r } }, { upsert: true });
    if (given) { await save(row(given)); return given; }
    let own = await db.keys.findOne({ _id: 'mint' });
    if (!own) { const r = row(Keypair.generate()); await save(r); await db.keys.updateOne({ _id: 'mint' }, { $setOnInsert: r }, { upsert: true }); own = await db.keys.findOne({ _id: 'mint' }); }
    return Keypair.fromSecretKey(bs58.decode(own.secret));
  }
  open() { return !!this.secret && !config.tokenCa; }
  async link() {
    await this.db.state.updateOne({ _id: 'launch-link' }, { $setOnInsert: { value: randomBytes(24).toString('hex') } }, { upsert: true });
    this.secret = (await this.db.state.findOne({ _id: 'launch-link' })).value;
    return `${config.siteUrl}/launch/${this.secret}`;
  }
  knows(key) { const a = Buffer.from(String(key ?? '')), b = Buffer.from(this.secret ?? ''); return b.length > 0 && a.length === b.length && timingSafeEqual(a, b); }
  allowed({ key }) { if (!this.knows(key)) no('Open the launch link from the logs.'); }
  async plan() {
    const { chain, dev, db } = this; if (!dev) no('Set DEV_PRIVATE_KEY first.'); const me = dev.publicKey, get = (k) => chain.on((c) => c.getAccountInfo(k, 'confirmed'));
    const id = config.feesProgramId || (await db.keys.findOne({ _id: 'fees-program' }))?.address || no('The programs are not on Solana yet. Look at the Railway logs.');
    const f = new FeeProgram(id), s = readFees((await get(f.config))?.data), platform = await get(f.platform);
    if (!s || !platform?.owner.equals(LAUNCHLAB)) no('The fee program is still being set up. Look at the Railway logs.');
    if (s.miners.toBase58() !== this.miners.toBase58()) no('The fee program pays another miners wallet than the one made here.');
    const mintKey = await this.mint(), mint = mintKey.publicKey;
    if (await get(curveOf(mint))) return { launched: true, mint };
    const uri = `${config.siteUrl}/token.json`, want = tokenMeta(`${config.siteUrl}/token.png`), soon = () => ({ signal: AbortSignal.timeout(10_000) });
    const seen = await fetch(uri, soon()).then((r) => r.json()).catch(() => null), picture = await fetch(want.image, soon()).then((r) => r.ok && /^image\//.test(r.headers.get('content-type'))).catch(() => false);
    if (JSON.stringify(seen) !== JSON.stringify(want) || !picture) no(`${uri} does not open yet, so the coin would have no picture. Check the domain.`);
    const part = (CURVE.supply * BigInt(Math.round(config.firstBuyPercent * 100))) / 10_000n, buy = part ? firstBuy(part, config.platformFee + 2500) : null, wsol = tokenAccount(me, WSOL);
    const ixs = [launchIx(me, mint, f, { name: want.name, symbol: want.symbol, uri }), ...(buy ? [makeTokenAccount(me, me, mint), makeTokenAccount(me, me, WSOL), SystemProgram.transfer({ fromPubkey: me, toPubkey: wsol, lamports: buy.sol }), syncNative(wsol), curveBuy(me, mint, f, buy.sol, part), closeToken(wsol, me, me)] : [])];
    const have = await chain.balance(me), { blockhash } = await chain.on((c) => c.getLatestBlockhash('confirmed'));
    const trial = new Transaction({ feePayer: me, recentBlockhash: blockhash }).add(ComputeBudgetProgram.setComputeUnitLimit({ units: 400_000 }), ...ixs);
    const sim = await chain.on((c) => c.simulateTransaction(new VersionedTransaction(trial.compileMessage()), { sigVerify: false, replaceRecentBlockhash: true, commitment: 'confirmed', accounts: { encoding: 'base64', addresses: [me.toBase58()] } }));
    if (sim.value.err) {
      this.log(`launch trial: ${JSON.stringify(sim.value.err)} ${(sim.value.logs ?? []).filter((l) => /insufficient|Error|failed/.test(l)).join(' | ')}`);
      no(BigInt(have) < (buy?.sol ?? 0n) + 40_000_000n ? `The dev wallet has ${Number(have) / 1e9} SOL. This needs about ${(Number(buy?.sol ?? 0n) / 1e9 + 0.04).toFixed(3)}.` : 'The trial run did not pass, nothing was sent. The reason is in the Railway logs.');
    }
    return { mint, mintKey, ixs, info: { feesTo: s.project.toBase58(), percent: config.firstBuyPercent, name: want.name, symbol: want.symbol, description: want.description, address: mint.toBase58(), buySol: buy ? Number(buy.sol) / 1e9 : 0, allSol: (Number(have) - sim.value.accounts[0].lamports) / 1e9, haveSol: Number(have) / 1e9 } };
  }
  async send() {
    if (this.busy) no('The launch is on its way.'); this.busy = true;
    try {
      const p = await this.plan(); let tx = '';
      if (!p.launched) try { tx = await this.chain.send(p.ixs, [this.dev, p.mintKey], { units: 400_000 }); } catch (e) {
        this.log(`launch: ${e.message}`);
        if (!await this.chain.on((c) => c.getAccountInfo(curveOf(p.mint), 'confirmed'))) no('Not launched. Press Launch again, the same address is used.');
      }
      const mint = p.mint.toBase58();
      await this.db.state.updateOne({ _id: 'token' }, { $setOnInsert: { mint, tx, at: new Date() } }, { upsert: true });
      this.log(`launched ${mint} ${tx}`); this.done(mint);
      return { mint, tx: (await launched(this.db)).tx };
    } finally { this.busy = false; }
  }
  async show() {
    const t = await launched(this.db) ?? no('Launch first.');
    await this.db.state.updateOne({ _id: 'token' }, { $set: { shown: true } }); config.tokenCa = t.mint; this.log('the address is on the site now');
    return { shown: true };
  }
}
export function readMint(text) { try { return readKey(text); } catch { throw new Refused('MINT_PRIVATE_KEY is not a Solana private key.'); } }

export function launchRoutes(app, { S, json, log }) {
  const route = (path, fn) => app.post(path, json, async (q, r) => {
    if (!S.launch?.open()) return r.status(404).json({ error: 'not found' });
    try { r.json(await fn(q.body ?? {})); } catch (e) { if (!(e instanceof Refused)) log(`launch: ${e.message}`); r.status(400).json({ error: e instanceof Refused ? e.message : 'Something went wrong. Try again.' }); }
  });
  route('/api/launch/plan', async (b) => { S.launch.allowed(b); const t = await launched(S.db); if (t) return { mint: t.mint, tx: t.tx }; const p = await S.launch.plan(); return p.launched ? S.launch.send() : p.info; });
  route('/api/launch/show', async (b) => { S.launch.allowed(b); return S.launch.show(); });
  route('/api/launch/send', async (b) => { S.launch.allowed(b); return S.launch.send(); });
}
