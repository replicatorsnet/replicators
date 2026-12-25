import { Connection, PublicKey, Transaction, ComputeBudgetProgram, SystemProgram, TransactionInstruction, VersionedTransaction } from '@solana/web3.js';
import bs58 from 'bs58';
import { Program, readConfig } from '../lib/program.js';
import { tokenAccount } from '../lib/fee-program.js';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

export class Chain {
  constructor(urls, programId) {
    this.conns = urls.map((u) => new Connection(u, { commitment: 'confirmed', disableRetryOnRateLimit: true }));
    if (programId) this.program = new Program(programId);
  }
  // Tries each endpoint, then again after a pause.
  async on(fn) {
    let last;
    for (let t = 0; t < 4; t++) {
      for (const c of this.conns) try { return await fn(c); } catch (e) { last = e; if (e.fatal) throw e; }
      await sleep(400 * 2 ** t);
    }
    throw last;
  }
  // Sends until confirmed or the blockhash is dead, so a retry can never land twice.
  // onSigned runs before the first send, for callers that record the signature.
  async send(ixs, signers, { onSigned, units = 200_000 } = {}) {
    const { blockhash, lastValidBlockHeight } = await this.on((c) => c.getLatestBlockhash('confirmed'));
    const tx = new Transaction({ feePayer: signers[0].publicKey, blockhash, lastValidBlockHeight });
    tx.add(ComputeBudgetProgram.setComputeUnitLimit({ units }), ComputeBudgetProgram.setComputeUnitPrice({ microLamports: await this.price() }), ...[ixs].flat());
    tx.sign(...signers);
    const sig = bs58.encode(tx.signature), raw = tx.serialize();
    await onSigned?.(sig, lastValidBlockHeight);
    let refused;
    for (let i = 0; ; i++) {
      if (i % 4 === 0) await Promise.all(this.conns.map((c) => c.sendRawTransaction(raw, { skipPreflight: i > 0, maxRetries: 0 }).catch((e) => { if (e.logs?.length || /custom program error/.test(e.message)) refused = e; })));
      const s = await this.status(sig);
      if (s === 'ok') return sig;
      if (s) throw Object.assign(new Error(`transaction ${sig} failed: ${s}`), { sig, failed: true });
      if (refused && i > 4) throw Object.assign(new Error(refused.message), { sig, failed: true });
      if (i % 5 === 4 && (await this.on((c) => c.getBlockHeight('confirmed'))) > lastValidBlockHeight) {
        await sleep(2000);
        if ((await this.status(sig)) === 'ok') return sig;
        throw Object.assign(new Error(`transaction ${sig} expired`), { sig, expired: true });
      }
      await sleep(500);
    }
  }
  async price() {
    if (Date.now() - (this.pricedAt ?? 0) > 60_000) {
      this.pricedAt = Date.now();
      try {
        const f = (await this.conns[0].getRecentPrioritizationFees()).map((x) => x.prioritizationFee).sort((a, b) => a - b);
        this.micro = Math.min(200_000, Math.max(1000, f[Math.floor(f.length * 0.6)] ?? 1000));
      } catch { this.micro ??= 10_000; }
    }
    return this.micro ?? 10_000; // still asking, for another transaction
  }
  // 'ok', an error string, or null when unknown.
  async status(sig) {
    const { value: [s] } = await this.on((c) => c.getSignatureStatuses([sig], { searchTransactionHistory: true }));
    if (!s) return null;
    if (s.err) return JSON.stringify(s.err);
    return s.confirmationStatus === 'confirmed' || s.confirmationStatus === 'finalized' ? 'ok' : null;
  }
  async config() { return readConfig((await this.on((c) => c.getAccountInfo(this.program.config)))?.data); }
  balance(k) { return this.on((c) => c.getBalance(new PublicKey(k), 'confirmed')); }
  async balances(addresses) {
    const out = new Map();
    for (let i = 0; i < addresses.length; i += 100) {
      const part = addresses.slice(i, i + 100);
      const r = await this.on((c) => c.getMultipleAccountsInfo(part.map((a) => new PublicKey(a))));
      part.forEach((a, k) => out.set(a, r[k] ? { lamports: r[k].lamports, size: r[k].data.length } : { lamports: 0, size: 0 }));
    }
    return out;
  }
  // How much of a token each wallet holds, in the smallest unit, as text.
  async coins(owners, mint) {
    const out = new Map(), token = new PublicKey(mint);
    for (let i = 0; i < owners.length; i += 100) {
      const part = owners.slice(i, i + 100), r = await this.on((c) => c.getMultipleAccountsInfo(part.map((o) => tokenAccount(new PublicKey(o), token)), 'confirmed'));
      part.forEach((o, k) => out.set(o, r[k]?.data.length >= 72 ? String(r[k].data.readBigUInt64LE(64)) : '0'));
    }
    return out;
  }
  async rentMinimum() { return (this.rent ??= await this.on((c) => c.getMinimumBalanceForRentExemption(0))); }
  // A blockhash from a slot after `slot`, so nobody could have known it earlier.
  async blockhashAfter(slot) {
    for (;;) {
      const r = await this.on((c) => c.getLatestBlockhashAndContext('confirmed'));
      if (r.context.slot > slot) return { slot: r.context.slot, blockhash: r.value.blockhash };
      await sleep(250);
    }
  }
  slot() { return this.on((c) => c.getSlot('confirmed')); }
  // Moves money at most once per job. A refusal is only believed when nothing was ever sent
  // (the simulation failed) or the failure is final on chain. Otherwise the old transaction has to be
  // dead, past its last block on finalized height with no trace on any endpoint, before a new one is made.
  // save({ sig, last }) must be durable and return true, or nothing is sent.
  // Returns { sig } when paid, { failed } when refused.
  async sendOnce(job, ixs, signers, save, { units = 100_000 } = {}) {
    if (job.sig) {
      const o = await this.outcome(job.sig, job.last);
      if (o !== 'dead') return o === 'ok' ? { sig: job.sig } : { failed: o, sig: job.sig };
    }
    const { blockhash, lastValidBlockHeight: last } = await this.on((c) => c.getLatestBlockhash('confirmed'));
    const tx = new Transaction({ feePayer: signers[0].publicKey, blockhash, lastValidBlockHeight: last });
    tx.add(ComputeBudgetProgram.setComputeUnitLimit({ units }), ComputeBudgetProgram.setComputeUnitPrice({ microLamports: await this.price() }), ...ixs);
    const sim = await this.on((c) => c.simulateTransaction(new VersionedTransaction(tx.compileMessage()), { sigVerify: false, replaceRecentBlockhash: true, commitment: 'confirmed' }));
    if (sim.value.err) return { failed: JSON.stringify(sim.value.err) };
    tx.sign(...signers);
    const sig = bs58.encode(tx.signature), raw = tx.serialize();
    if (!(await save({ sig, last }))) throw new Error('another instance is sending this payment');
    const o = await this.outcome(sig, last, () => Promise.all(this.conns.map((c) => c.sendRawTransaction(raw, { skipPreflight: true, maxRetries: 0 }).catch(() => {}))));
    if (o === 'dead') throw new Error(`payment ${sig} never landed, it will be sent again`);
    return o === 'ok' ? { sig } : { failed: o, sig };
  }
  // 'ok', 'dead', or the error the chain settled on. push() resends while it waits.
  async outcome(sig, last, push) {
    const look = async () => {
      const all = await Promise.allSettled(this.conns.map((c) => c.getSignatureStatuses([sig], { searchTransactionHistory: true })));
      if (all.every((r) => r.status === 'rejected')) throw all[0].reason;
      const found = all.map((r) => r.value?.value[0]).filter(Boolean);
      const done = found.find((x) => !x.err && x.confirmationStatus !== 'processed');
      if (done) return 'ok';
      const bad = found.find((x) => x.err && x.confirmationStatus === 'finalized');
      return bad ? JSON.stringify(bad.err) : found.length ? 'waiting' : null;
    };
    for (let i = 0; ; i++) {
      if (push && i % 4 === 0) await push();
      const s = await look();
      if (s && s !== 'waiting') return s;
      if (!s && i % 4 === 3) {
        // Every endpoint has to be past the last block, so one that lags cannot hide a payment.
        const h = await Promise.allSettled(this.conns.map((c) => c.getBlockHeight('finalized')));
        const seen = h.filter((r) => r.status === 'fulfilled').map((r) => r.value);
        if (seen.length && Math.min(...seen) > last && (await look()) === null) return 'dead';
      }
      await sleep(500);
    }
  }
}
export const memo = (text) => new TransactionInstruction({ programId: new PublicKey('MemoSq4gqABAXKb96qnH8TysNcWxMyWCqXgDLGmfcHr'), keys: [], data: Buffer.from(text) });
export const transfer = (from, to, lamports) => SystemProgram.transfer({ fromPubkey: from, toPubkey: new PublicKey(to), lamports });
