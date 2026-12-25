// Client for the fee program in ../fees-program, and the few Raydium calls the token needs.
import { PublicKey, SystemProgram, TransactionInstruction as Ix } from '@solana/web3.js';
const P = (s) => new PublicKey(s), b = Buffer.from, hex = (s) => Buffer.from(s, 'hex');
const pda = (seeds, id) => PublicKey.findProgramAddressSync(seeds.map((x) => (typeof x === 'string' ? b(x) : x.toBuffer())), id)[0];
const m = (pubkey, w = 0, s = 0) => ({ pubkey, isWritable: !!w, isSigner: !!s });
const u64 = (v) => { const x = Buffer.alloc(8); x.writeBigUInt64LE(BigInt(v)); return x; }, u16 = (v) => { const x = Buffer.alloc(2); x.writeUInt16LE(v); return x; };
const str = (s) => { const x = b(s, 'utf8'), n = Buffer.alloc(4); n.writeUInt32LE(x.length); return Buffer.concat([n, x]); };
export const LAUNCHLAB = P('LanMV9sAd7wArD4vJFi2qDdfnVhFxYSUg6eADduJ3uj'), CPMM = P('CPMMoo8L3F4NbTegBCKVNunggL7H1ZpdTHKxQB5qKP1C'), LOCK = P('LockrWmn6K5twhz3y9w1dQERbmgSaRkfnTeTKbpofwE');
export const WSOL = P('So11111111111111111111111111111111111111112'), TOKEN = P('TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA'), ATA = P('ATokenGPvbdGVxr1b2hvZbsiqW5xWH25efTNsLJA8knL');
const TOKEN_2022 = P('TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb'), MEMO = P('MemoSq4gqABAXKb96qnH8TysNcWxMyWCqXgDLGmfcHr'), LOADER = P('BPFLoaderUpgradeab1e11111111111111111111111'), METAPLEX = P('metaqbxxUerdq28cj1RbAWkYQm3ybzjb6a8bt518x1s'), RENT = P('SysvarRent111111111111111111111111111111111');
export const CURVE_CONFIG = P('6s1xP3hpbAfFoNtUNF8mfHsjr2Bd97JxFJRWLbL6aHuX'); // LaunchLab's settings for coins priced in SOL
const LOCK_AUTH = P('3f7GcQFG397GAaEnv51zR6tsTVihYRydnydDD1cXekxH'), CPMM_AUTH = pda(['vault_and_lp_mint_auth_seed'], CPMM), LL_AUTH = pda(['vault_auth_seed'], LAUNCHLAB), LL_EVENT = pda(['__event_authority'], LAUNCHLAB), PLATFORM_VAULT_AUTH = pda(['platform_fee_vault_auth_seed'], LAUNCHLAB);

export const tokenAccount = (owner, mint) => pda([owner, TOKEN, mint], ATA);
export const makeTokenAccount = (payer, owner, mint) => new Ix({ programId: ATA, data: b([1]), keys: [m(payer, 1, 1), m(tokenAccount(owner, mint), 1), m(owner), m(mint), m(SystemProgram.programId), m(TOKEN)] });
export const curveOf = (mint) => pda(['pool', P(mint), WSOL], LAUNCHLAB);
export const lockOf = (nft) => pda(['locked_liquidity', nft], LOCK);
/** The pool a token trades in after its launch curve. It exists only once the curve is complete. */
export const poolOf = (mint, cfg) => pda(['pool', P(cfg), ...[P(mint), WSOL].sort((x, y) => Buffer.compare(x.toBuffer(), y.toBuffer()))], CPMM);
export function readPool(id, d) {
  const at = (o) => P(d.subarray(o, o + 32)), a = at(168), solIsA = a.equals(WSOL);
  return { id, config: at(8), creator: at(40), vaultA: at(72), vaultB: at(104), lpMint: at(136), mintA: a, mintB: at(200), solIsA, creatorSol: d.readBigUInt64LE(solIsA ? 397 : 405) };
}
export function readFees(d) {
  if (!d || d.length !== 125 || d[0] !== 1) return null;
  const at = (o) => P(d.subarray(o, o + 32));
  return { authority: at(1), miners: at(33), project: at(65), curveShare: d.readUInt16LE(97), poolShare: d.readUInt16LE(99), fromCurve: d.readBigUInt64LE(101), minersGot: d.readBigUInt64LE(109), projectGot: d.readBigUInt64LE(117) };
}

export class FeeProgram {
  constructor(id) {
    this.id = P(id);
    this.config = pda(['config'], this.id); this.owner = pda(['owner'], this.id); this.data = pda([this.id], LOADER);
    this.platform = pda(['platform_config', this.owner], LAUNCHLAB);
    this.curveVault = pda(['platform_fee_vault_seed', this.platform, WSOL], LAUNCHLAB);
    this.wsol = tokenAccount(this.owner, WSOL);
  }
  ix(tag, keys, ...data) { return new Ix({ programId: this.id, keys, data: Buffer.concat([b([tag]), ...data]) }); }
  receivers({ miners, project, curveShare, poolShare }) { return [P(miners).toBuffer(), P(project).toBuffer(), u16(curveShare), u16(poolShare)]; }
  /** fee is the platform's part of the trading fee on the curve, in millionths. All liquidity is locked and its fee key comes to the program. */
  initialize(payer, o) {
    const make = Buffer.concat([hex('b05ac4affd71dc14'), u64(1_000_000), u64(0), u64(0), u64(o.fee), str(o.name), str(o.web), str(o.img), u64(0), u64(0)]);
    return this.ix(0, [m(payer, 1, 1), m(this.config, 1), m(this.owner, 1), m(this.data), m(SystemProgram.programId), m(LAUNCHLAB), m(this.platform, 1), m(P(o.bondedConfig))], P(o.authority).toBuffer(), ...this.receivers(o), make);
  }
  claim(program, keys, data) { return this.ix(1, [m(this.config, 1), m(this.owner, 1), m(program), ...keys], data); }
  /** Fees of the launch curve. */
  claimCurve() { return this.claim(LAUNCHLAB, [m(this.owner, 1), m(PLATFORM_VAULT_AUTH), m(this.platform), m(this.curveVault, 1), m(this.wsol, 1), m(WSOL), m(TOKEN), m(SystemProgram.programId), m(ATA)], hex('75f1c6a8f8da501d')); }
  /** Creator fee of the pool. */
  claimPool(p) { return this.claim(CPMM, [m(this.owner, 1), m(CPMM_AUTH), m(p.id, 1), m(p.config), m(p.vaultA, 1), m(p.vaultB, 1), m(p.mintA), m(p.mintB), m(tokenAccount(this.owner, p.mintA), 1), m(tokenAccount(this.owner, p.mintB), 1), m(TOKEN), m(TOKEN), m(ATA), m(SystemProgram.programId), m(pda(['creator_fee_share', this.owner, p.config], CPMM))], hex('1416567bc61cdb84')); }
  /** Trading fees of the locked liquidity. The liquidity itself stays locked. */
  claimLock(p, nft) { return this.claim(LOCK, [m(LOCK_AUTH), m(this.owner), m(tokenAccount(this.owner, nft), 1), m(lockOf(nft), 1), m(CPMM), m(CPMM_AUTH), m(p.id, 1), m(p.lpMint, 1), m(tokenAccount(this.owner, p.mintA), 1), m(tokenAccount(this.owner, p.mintB), 1), m(p.vaultA, 1), m(p.vaultB, 1), m(p.mintA), m(p.mintB), m(tokenAccount(LOCK_AUTH, p.lpMint), 1), m(TOKEN), m(TOKEN_2022), m(MEMO)], Buffer.concat([hex('081e33c7d1b8f785'), Buffer.alloc(8, 255)])); }
  split(caller, { miners, project }) { return this.ix(2, [m(caller, 1, 1), m(this.config, 1), m(this.owner, 1), m(miners, 1), m(project, 1), m(this.wsol, 1), m(TOKEN), m(SystemProgram.programId)]); }
  burn(mint) { return this.ix(3, [m(this.config), m(this.owner), m(mint, 1), m(tokenAccount(this.owner, mint), 1), m(TOKEN)]); }
  set(authority, o) { return this.ix(4, [m(authority, 0, 1), m(this.config, 1), m(this.owner)], ...this.receivers(o)); }
  /** The program's address signs `ix`. Only for the authority. */
  execute(authority, ix) { return this.ix(5, [m(authority, 0, 1), m(this.config), m(this.owner, 1), m(ix.programId), ...ix.keys.map((k) => m(k.pubkey, k.isWritable))], ix.data); }
  close(authority, to) { return this.ix(6, [m(authority, 0, 1), m(this.config, 1), m(this.owner, 1), m(this.wsol, 1), m(to, 1), m(TOKEN), m(SystemProgram.programId)]); }
  /** Everything the platform can pay out goes to `to` from now on: 0 fee wallet, 1 holder of new fee keys, 11 creator of new pools. */
  platformTo(what, to) { return new Ix({ programId: LAUNCHLAB, keys: [m(this.owner, 0, 1), m(this.platform, 1)], data: Buffer.concat([hex('c33c4c81922d438f'), b([what]), P(to).toBuffer()]) }); }
}
export const sendToken = (from, mint, to, owner, amount, decimals) => new Ix({ programId: TOKEN, keys: [m(from, 1), m(mint), m(to, 1), m(owner, 0, 1)], data: Buffer.concat([b([12]), u64(amount), b([decimals])]) });
export const closeToken = (account, to, owner) => new Ix({ programId: TOKEN, keys: [m(account, 1), m(to, 1), m(owner, 0, 1)], data: b([9]) });
export const syncNative = (account) => new Ix({ programId: TOKEN, keys: [m(account, 1)], data: b([17]) });

// The launch curve, with the same whole number steps as LaunchLab's program.
export const CURVE = { decimals: 6, supply: 1_000_000_000_000_000n, sell: 793_100_000_000_000n, raise: 85_000_000_000n };
const up = (a, d) => (a + d - 1n) / d;
/** What `tokens` cost at the start of the curve. rate is the whole trading fee in millionths. */
export function firstBuy(tokens, rate) {
  const { supply, sell, raise } = CURVE, rest = supply - sell, den = (raise * sell) / rest - raise, A = (raise * sell * sell) / rest / den, B = (raise * raise) / den, r = BigInt(rate);
  let sol = up(up(B * tokens, A - tokens) * 1_000_000n, 1_000_000n - r);
  for (;; sol++) { const net = sol - up(sol * r, 1_000_000n), out = (net * A) / (B + net); if (out >= tokens) return { sol, out }; }
}
const vaultOf = (pool, mint) => pda(['pool_vault', pool, mint], LAUNCHLAB);
/** Makes the token. Raydium's creator fee and all other rights belong to the fee program. */
export function launchIx(payer, mint, f, { name, symbol, uri }) {
  const pool = curveOf(mint);
  return new Ix({ programId: LAUNCHLAB, keys: [m(payer, 1, 1), m(f.owner), m(CURVE_CONFIG), m(f.platform), m(LL_AUTH), m(pool, 1), m(mint, 1, 1), m(WSOL), m(vaultOf(pool, mint), 1), m(vaultOf(pool, WSOL), 1), m(pda(['metadata', METAPLEX, mint], METAPLEX), 1), m(TOKEN), m(TOKEN), m(METAPLEX), m(SystemProgram.programId), m(RENT), m(LL_EVENT), m(LAUNCHLAB)],
    data: Buffer.concat([hex('4399af27da102620'), b([CURVE.decimals]), str(name), str(symbol), str(uri), b([0]), u64(CURVE.supply), u64(CURVE.sell), u64(CURVE.raise), b([1]), u64(0), u64(0), u64(0), b([0])]) });
}
function curveTrade(tag, user, mint, f, give, least) {
  const pool = curveOf(mint);
  return new Ix({ programId: LAUNCHLAB, keys: [m(user, 1, 1), m(LL_AUTH), m(CURVE_CONFIG), m(f.platform), m(pool, 1), m(tokenAccount(user, mint), 1), m(tokenAccount(user, WSOL), 1), m(vaultOf(pool, mint), 1), m(vaultOf(pool, WSOL), 1), m(mint), m(WSOL), m(TOKEN), m(TOKEN), m(LL_EVENT), m(LAUNCHLAB), m(SystemProgram.programId), m(f.curveVault, 1), m(pda(['creator_fee_vault_seed', f.owner, WSOL], LAUNCHLAB), 1)], data: Buffer.concat([hex(tag), u64(give), u64(least), u64(0)]) });
}
export const curveBuy = (user, mint, f, sol, least) => curveTrade('faea0d7bd59c13ec', user, mint, f, sol, least);
export const curveSell = (user, mint, f, tokens, least) => curveTrade('9527de9bd37c981a', user, mint, f, tokens, least);
