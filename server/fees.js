// Moves the token's fees on: claims what waits on Raydium into the fee program, lets the program split it between
// the miners' treasury and the project's wallet, and burns the coins that come with it. The program does the
// counting on chain in the same transaction, so nothing can be split twice, whoever sends this and however often.
// Does nothing until the token exists. Anyone can call all of it: npm run fees -- collect
import { PublicKey } from '@solana/web3.js';
import { config } from './config.js';
import { CPMM, FeeProgram, LOCK, TOKEN, WSOL, lockOf, makeTokenAccount, poolOf, readFees, readPool, tokenAccount } from '../lib/fee-program.js';
export { poolOf };
const amountOf = (a) => (a && a.data.length >= 72 ? a.data.readBigUInt64LE(64) : 0n);

export class Fees {
  /** payer pays the network fees and can be any wallet. */
  constructor({ chain, payer, id, mint, log, worth = config.feesWorth, lockEvery = config.lockEvery * 1000, bonded = config.bondedConfig }) {
    Object.assign(this, { chain, payer, log, worth: BigInt(worth), lockEvery, bonded, mint: mint ? new PublicKey(mint) : null, program: new FeeProgram(id), keys: [], locked: 0 });
  }
  get(list) { return this.chain.on((c) => c.getMultipleAccountsInfo(list, 'confirmed')); }
  async settings() { return readFees((await this.get([this.program.config]))[0]?.data); }
  /** What waits where, in lamports and in the coin's smallest unit. */
  async waiting() {
    const p = this.program, mint = this.mint, at = mint && poolOf(mint, this.bonded);
    const [config, vault, wsol, owner, pool, coins] = await this.get([p.config, p.curveVault, p.wsol, p.owner, ...(mint ? [at, tokenAccount(p.owner, mint)] : [])]);
    const x = pool?.owner.equals(CPMM) ? readPool(at, pool.data) : null, reserve = await this.chain.rentMinimum();
    return { settings: readFees(config?.data), curve: amountOf(vault), pool: x, creator: x?.creator.equals(p.owner) ? x.creatorSol : 0n, wrapped: amountOf(wsol), loose: BigInt(Math.max(0, (owner?.lamports ?? 0) - reserve)), coins: amountOf(coins) };
  }
  /** The fee keys of the token's pool. Anyone can send this address any token, so each one is checked. */
  async feeKeys(pool) {
    if (this.keys.length) return this.keys;
    let one;
    try { one = (await this.chain.on((c) => c.getTokenAccountsByOwner(this.program.owner, { programId: TOKEN }, 'confirmed').catch((e) => { throw Object.assign(e, { fatal: this.chain.conns.at(-1) === c }); }))).value.filter((x) => amountOf(x.account) === 1n).map((x) => new PublicKey(x.account.data.subarray(0, 32))); }
    catch { // not every RPC lists accounts. The fee key was handed out in the transaction that made the pool's share token
      const list = await this.chain.on((c) => c.getSignaturesForAddress(pool.lpMint, { limit: 1000 }, 'confirmed')), found = new Set();
      for (const x of list.filter((t) => !t.err).slice(-5)) for (const t of (await this.chain.on((c) => c.getTransaction(x.signature, { commitment: 'confirmed', maxSupportedTransactionVersion: 0 })))?.meta?.postTokenBalances ?? []) if (t.owner === this.program.owner.toBase58() && t.uiTokenAmount.decimals === 0 && t.uiTokenAmount.amount === '1') found.add(t.mint);
      one = [...found].map((k) => new PublicKey(k));
    }
    for (let i = 0; i < one.length; i += 100) {
      const part = one.slice(i, i + 100), at = await this.get(part.map(lockOf));
      part.forEach((n, j) => { if (at[j]?.owner.equals(LOCK) && at[j].data.includes(pool.id.toBuffer())) this.keys.push(n); });
    }
    return this.keys;
  }
  async step(what, ixs, units) {
    try { const sig = await this.chain.send(ixs, [this.payer], { units }); this.log(`fees: ${what}: ${sig}`); return [sig]; }
    catch (e) { this.log(`fees: ${what} did not go through: ${e.message.slice(0, 300)}`); return []; }
  }
  /** One round. all: also amounts that are not worth the network fee yet. Returns the transactions. */
  async collect({ all = false } = {}) {
    const w = await this.waiting(), s = w.settings; if (!s) return [];
    const p = this.program, me = this.payer.publicKey, worth = all ? 1n : this.worth, sol = (l) => `${Number(l) / 1e9} SOL`, sigs = [];
    const wsol = makeTokenAccount(me, p.owner, WSOL), split = p.split(me, s);
    // The wrapped SOL account is made and closed again in the same transaction, so its rent comes back.
    if (w.curve >= worth) sigs.push(...await this.step(`${sol(w.curve)} from the launch curve`, [wsol, p.claimCurve(), split], 200_000));
    if (w.pool) {
      const both = [wsol, makeTokenAccount(me, p.owner, this.mint)];
      if (w.creator >= worth) sigs.push(...await this.step(`${sol(w.creator)} of pool fees`, [...both, p.claimPool(w.pool), split], 300_000));
      if (all || Date.now() - this.locked >= this.lockEvery) {
        const nfts = await this.feeKeys(w.pool).catch((e) => { this.log(`fees: the fee key of the pool was not found: ${e.message}`); return []; });
        for (const nft of nfts) sigs.push(...await this.step('fees of the locked liquidity', [...both, p.claimLock(w.pool, nft), p.burn(this.mint), split], 400_000));
        if (nfts.length) this.locked = Date.now();
      }
    }
    // Pool fees that somebody else sent in, or SOL that was sent to the program.
    const left = await this.waiting();
    if (left.wrapped + left.loose >= worth) sigs.push(...await this.step(`split ${sol(left.wrapped + left.loose)}`, [split], 100_000));
    if (left.coins > 0n) sigs.push(...await this.step('burned coins', [p.burn(this.mint)], 60_000));
    return sigs;
  }
}
