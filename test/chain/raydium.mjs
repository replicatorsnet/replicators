// What Raydium and traders do around the token, for the chain tests.
import { readFileSync } from 'node:fs';
import { AddressLookupTableAccount, AddressLookupTableProgram, ComputeBudgetProgram, Keypair, PublicKey, SystemProgram, Transaction, TransactionInstruction, TransactionMessage, VersionedTransaction } from '@solana/web3.js';
import { ATA, CPMM, CURVE_CONFIG, LAUNCHLAB, LOCK, TOKEN, WSOL, curveOf, lockOf, makeTokenAccount, poolOf, readPool, syncNative, tokenAccount } from '../../lib/fee-program.js';
const pda = (seeds, id) => PublicKey.findProgramAddressSync(seeds.map((x) => (typeof x === 'string' ? Buffer.from(x) : x.toBuffer())), id)[0], m = (pubkey, w = 0, s = 0) => ({ pubkey, isWritable: !!w, isSigner: !!s });
export const POOL = new PublicKey('2LUhdN19zFJU7fUjWyRB5CfHmGSsA32NhL7qHmNj2rnB'), META = new PublicKey('metaqbxxUerdq28cj1RbAWkYQm3ybzjb6a8bt518x1s'), T22 = new PublicKey('TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb'), LOCK_AUTH = new PublicKey('3f7GcQFG397GAaEnv51zR6tsTVihYRydnydDD1cXekxH');
const CP_AUTH = pda(['vault_and_lp_mint_auth_seed'], CPMM), LL_AUTH = pda(['vault_auth_seed'], LAUNCHLAB);
export const load = (f) => Keypair.fromSecretKey(Uint8Array.from(JSON.parse(readFileSync(f))));

export function traders(c) {
  const send = async (ixs, signers) => {
    signers = [signers].flat(); const { blockhash, lastValidBlockHeight } = await c.getLatestBlockhash('confirmed');
    const tx = new Transaction({ feePayer: signers[0].publicKey, blockhash, lastValidBlockHeight }).add(...[ixs].flat()); tx.sign(...signers);
    const sig = await c.sendRawTransaction(tx.serialize()); const r = await c.confirmTransaction({ signature: sig, blockhash, lastValidBlockHeight }, 'confirmed');
    if (r.value.err) throw new Error(`${sig} ${JSON.stringify(r.value.err)}`); return sig;
  };
  const drop = async (k, lamports) => { for (let left = lamports; left > 0; left -= 400e9) await c.confirmTransaction(await c.requestAirdrop(k, Math.min(left, 400e9)), 'confirmed'); };
  const wrap = (who, mint, lamports) => [makeTokenAccount(who.publicKey, who.publicKey, WSOL), makeTokenAccount(who.publicKey, who.publicKey, mint), SystemProgram.transfer({ fromPubkey: who.publicKey, toPubkey: tokenAccount(who.publicKey, WSOL), lamports }), syncNative(tokenAccount(who.publicKey, WSOL))];
  const tokens = async (account) => BigInt((await c.getTokenAccountBalance(account, 'confirmed').catch(() => ({ value: { amount: 0 } }))).value.amount);
  const poolAt = async (mint) => { const id = poolOf(mint, POOL), a = await c.getAccountInfo(id, 'confirmed'); return a && readPool(id, a.data); };
  // Raydium's keeper: the full curve becomes a pool, its liquidity is locked and the fee key goes to the platform.
  async function bond(mint, f, mover) {
    const pool = curveOf(mint), cp = poolOf(mint, POOL), lp = pda(['pool_lp_mint', cp], CPMM), nft = Keypair.generate(), v = (x) => pda(['pool_vault', pool, x], LAUNCHLAB), cv = (x) => pda(['pool_vault', cp, x], CPMM), RENT = new PublicKey('SysvarRent111111111111111111111111111111111');
    const [a, b] = [mint, WSOL].sort((x, y) => Buffer.compare(x.toBuffer(), y.toBuffer()));
    const ix = new TransactionInstruction({ programId: LAUNCHLAB, data: Buffer.from('885cc8671cda908c', 'hex'), keys: [m(mover.publicKey, 1, 1), m(mint, 1), m(WSOL), m(f.platform), m(CPMM), m(cp, 1), m(CP_AUTH), m(lp, 1), m(cv(mint), 1), m(cv(WSOL), 1), m(POOL), m(new PublicKey('DNXgeM9EiiaAbaWvwjHj9fQQLAX5ZsfHyvmYUNRAdNC8'), 1), m(pda(['observation', cp], CPMM), 1), m(LOCK), m(LOCK_AUTH), m(tokenAccount(LOCK_AUTH, lp), 1), m(LL_AUTH, 1), m(pool, 1), m(CURVE_CONFIG, 1), m(v(mint), 1), m(v(WSOL), 1), m(tokenAccount(LL_AUTH, lp), 1), m(TOKEN), m(T22), m(ATA), m(SystemProgram.programId), m(RENT), m(META),
      m(f.owner, 1), m(nft.publicKey, 1, 1), m(tokenAccount(f.owner, nft.publicKey), 1), m(lockOf(nft.publicKey), 1), m(pda(['metadata', META, nft.publicKey], META), 1), m(f.owner, 1), m(pda(['permission', LL_AUTH], CPMM)), m(f.owner, 1), m(pda(['support_mint', a], CPMM)), m(pda(['support_mint', b], CPMM))] });
    // Too many accounts for a plain transaction, so it goes through a lookup table, like Raydium's.
    const list = [...new Map(ix.keys.filter((k) => !k.isSigner).map((k) => [k.pubkey.toBase58(), k.pubkey])).values()], slot = await c.getSlot('confirmed'); let table;
    for (let i = 1; ; i++) { const [make, at] = AddressLookupTableProgram.createLookupTable({ authority: mover.publicKey, payer: mover.publicKey, recentSlot: slot - i }); try { await send(make, mover); table = at; break; } catch (e) { if (i > 20) throw e; } }
    for (let i = 0; i < list.length; i += 20) await send(AddressLookupTableProgram.extendLookupTable({ lookupTable: table, authority: mover.publicKey, payer: mover.publicKey, addresses: list.slice(i, i + 20) }), mover);
    for (const s = await c.getSlot('confirmed'); await c.getSlot('confirmed') < s + 2;) await new Promise((r) => setTimeout(r, 300));
    const { blockhash, lastValidBlockHeight } = await c.getLatestBlockhash('confirmed'), state = AddressLookupTableAccount.deserialize((await c.getAccountInfo(table, 'confirmed')).data);
    const tx = new VersionedTransaction(new TransactionMessage({ payerKey: mover.publicKey, recentBlockhash: blockhash, instructions: [ComputeBudgetProgram.setComputeUnitLimit({ units: 900_000 }), ix] }).compileToV0Message([new AddressLookupTableAccount({ key: table, state })])); tx.sign([mover, nft]);
    const sig = await c.sendTransaction(tx), r = await c.confirmTransaction({ signature: sig, blockhash, lastValidBlockHeight }, 'confirmed'); if (r.value.err) throw new Error(JSON.stringify(r.value.err));
    return nft.publicKey;
  }
  const poolSwap = (who, p, from, amount) => { const to = from.equals(WSOL) ? (p.solIsA ? p.mintB : p.mintA) : WSOL, v = (x) => (x.equals(p.mintA) ? p.vaultA : p.vaultB), d = Buffer.alloc(24); Buffer.from('8fbe5adac41e33de', 'hex').copy(d); d.writeBigUInt64LE(BigInt(amount), 8);
    return new TransactionInstruction({ programId: CPMM, data: d, keys: [m(who.publicKey, 1, 1), m(CP_AUTH), m(p.config), m(p.id, 1), m(tokenAccount(who.publicKey, from), 1), m(tokenAccount(who.publicKey, to), 1), m(v(from), 1), m(v(to), 1), m(TOKEN), m(TOKEN), m(from), m(to), m(pda(['observation', p.id], CPMM), 1)] }); };
  // Since August 2026 anyone can push a pool's creator fees to the creator's own token accounts.
  const sweep = (who, p, creator) => new TransactionInstruction({ programId: CPMM, data: Buffer.from('caca2253e27a91e5', 'hex'), keys: [m(who, 1, 1), m(creator), m(CP_AUTH), m(p.id, 1), m(p.vaultA, 1), m(p.vaultB, 1), m(p.mintA), m(p.mintB), m(tokenAccount(creator, p.mintA), 1), m(tokenAccount(creator, p.mintB), 1), m(TOKEN), m(TOKEN), m(ATA), m(SystemProgram.programId), m(p.config), m(pda(['creator_fee_share', creator, p.config], CPMM))] });
  return { send, drop, wrap, tokens, poolAt, bond, poolSwap, sweep };
}
