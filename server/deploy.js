// Puts the programs in ../programs on chain and sets them up, paid by DEV_PRIVATE_KEY. Every step first looks at
// what the chain already has, so it can be cut off anywhere and go on later, also from another instance.
// Once both are set up the key is not needed any more.
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { ComputeBudgetProgram, Keypair, PublicKey, SystemProgram, SYSVAR_CLOCK_PUBKEY, SYSVAR_RENT_PUBKEY, Transaction, TransactionInstruction } from '@solana/web3.js';
import bs58 from 'bs58';
import { config } from './config.js';
import { keypair } from './db.js';
import { Program, readConfig } from '../lib/program.js';
import { FeeProgram, LAUNCHLAB, readFees } from '../lib/fee-program.js';

export const LOADER = new PublicKey('BPFLoaderUpgradeab1e11111111111111111111111');
export const FILES = { program: 'replicators_program.so', 'fees-program': 'replicators_fees.so' };
const HEAD = 37, PART = 900, sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const u32 = (v) => { const b = Buffer.alloc(4); b.writeUInt32LE(v); return b; }, u64 = (v) => { const b = Buffer.alloc(8); b.writeBigUInt64LE(BigInt(v)); return b; };
const m = (pubkey, w = 0, s = 0) => ({ pubkey, isWritable: !!w, isSigner: !!s }), ix = (keys, ...d) => new TransactionInstruction({ programId: LOADER, keys, data: Buffer.concat(d) });
export const dataOf = (id) => PublicKey.findProgramAddressSync([id.toBuffer()], LOADER)[0];
export const closeBuffer = (buffer, to, authority) => ix([m(buffer, 1), m(to, 1), m(authority, 0, 1)], u32(5));
export const closeProgram = (id, to, authority) => ix([m(dataOf(id), 1), m(to, 1), m(authority, 0, 1), m(id, 1)], u32(5));

/** Base58 or a JSON array. The error never contains the key. */
export function readKey(text) {
  const t = String(text ?? '').trim().replace(/^['"]|['"]$/g, '').trim();
  if (!t) return null;
  try { const b = t.startsWith('[') ? Uint8Array.from(JSON.parse(t)) : bs58.decode(t); if (b.length === 64) return Keypair.fromSecretKey(b); if (b.length === 32) return Keypair.fromSeed(b); } catch { /* below */ }
  throw new Error('DEV_PRIVATE_KEY is not a Solana private key. Use the base58 text or the JSON array your wallet exports');
}
const build = (name) => readFileSync(new URL(`../programs/${FILES[name]}`, import.meta.url));

export class Deployer {
  /** operator records on chain, miners and project receive the fees. */
  constructor({ db, chain, dev, operator, miners, project, log, upgrade = false, files = build }) { Object.assign(this, { db, chain, dev, operator, miners, project, log, upgrade, files }); this.ready = {}; }
  say(text) { if (text !== this.said || Date.now() - this.saidAt > 600_000) { this.said = text; this.saidAt = Date.now(); this.log(text); } }
  get(k) { return this.chain.on((c) => c.getAccountInfo(k, 'confirmed')); }
  rent(n) { return this.chain.on((c) => c.getMinimumBalanceForRentExemption(n)); }
  /** Fixed addresses from the settings come first, otherwise the app's own. */
  async id(name) { const fixed = name === 'program' ? config.programId : config.feesProgramId; return { fixed: !!fixed, key: fixed ? null : await keypair(this.db, name), at: null, ...(fixed && { at: new PublicKey(fixed) }) }; }

  /** What one program still needs. */
  async look(name) {
    const { fixed, key, at } = await this.id(name), id = at ?? key.publicKey, so = this.files(name);
    const [account, data] = await this.chain.on((c) => c.getMultipleAccountsInfo([id, dataOf(id)], 'confirmed'));
    const live = account?.owner.equals(LOADER) && account.executable && data ? data.data.subarray(45) : null;
    const same = !!live && live.length >= so.length && live.subarray(0, so.length).equals(so) && live.subarray(so.length).every((x) => !x);
    const holder = live && data.data[12] === 1 ? new PublicKey(data.data.subarray(13, 45)).toBase58() : null;
    const settings = live && await this.get(name === 'program' ? new Program(id).config : new FeeProgram(id).config);
    const set = name === 'program' ? readConfig(settings?.data) : readFees(settings?.data);
    return { name, fixed, key, id, so, live: !!live, same, holder, set, sum: createHash('sha256').update(so).digest('hex') };
  }
  bufferName(p) { return `buffer:${p.name}:${p.sum.slice(0, 16)}:${this.dev.publicKey.toBase58().slice(0, 8)}`; }
  replaces(p) { return p.live && !p.same && this.upgrade && !p.fixed && p.holder === this.dev?.publicKey.toBase58(); }

  /** One pass. True when both programs run. Called again until then. act: false only looks. */
  async run(act = true) {
    const list = []; for (const n of Object.keys(FILES)) list.push(await this.look(n));
    for (const p of list) {
      this.ready[p.name] = p.live && (p.name === 'program' ? p.fixed || p.set?.authority === this.operator.publicKey.toBase58() : p.set) ? p.id : null;
      if (p.fixed && !this.ready[p.name]) this.say(`there is no working ${p.name} at ${p.id.toBase58()}. Take ${p.name === 'program' ? 'PROGRAM_ID' : 'FEES_PROGRAM_ID'} out of the settings to let the app put its own on chain`);
      if (p.live && !p.same && !p.fixed && !this.replaces(p) && !this.told) { this.told = true; this.log(`${p.name} on chain is another build than the one here${this.upgrade ? `, and only ${p.holder ?? 'nobody'} can change it` : '. UPGRADE_PROGRAMS=1 puts this one on'}`); }
    }
    if (!await this.get(LAUNCHLAB)) { this.say('this Solana has no Raydium LaunchLab, so the fee program is left out'); list.splice(1); }
    const todo = list.filter((p) => !p.fixed && (!this.ready[p.name] || this.replaces(p)));
    const all = list.every((p) => this.ready[p.name]);
    if (!act) return !todo.length && all;
    if (!this.dev) {
      if (todo.length) this.say(`set DEV_PRIVATE_KEY to put ${todo.map((p) => p.name).join(' and ')} on chain`);
      return !todo.length && all;
    }
    await this.tidy(todo);
    if (!todo.length) return all;
    if (!await this.funded(todo)) return false;
    for (const p of todo) {
      if (!p.live || this.replaces(p)) await this.put(p);
      await this.setUp(p);
    }
    this.log('both programs are on chain and set up');
    return false; // looks once more
  }
  /** Buffers of builds that are not wanted any more give their SOL back. */
  async tidy(todo) {
    const wanted = new Set(todo.filter((p) => !p.live || this.replaces(p)).map((p) => this.bufferName(p)));
    for (const row of await this.db.keys.find({ _id: /^buffer:/ }).project({ address: 1 }).toArray()) {
      if (wanted.has(row._id)) continue;
      const at = new PublicKey(row.address), a = await this.get(at); if (!a || !a.owner.equals(LOADER)) continue;
      const by = a.data[4] === 1 ? new PublicKey(a.data.subarray(5, 37)) : null;
      if (!by?.equals(this.dev.publicKey)) { this.say(`an unfinished upload at ${row.address} holds ${a.lamports / 1e9} SOL. Only ${by?.toBase58() ?? 'nobody'} can take it back`); continue; }
      await this.chain.send(closeBuffer(at, this.dev.publicKey, this.dev.publicKey), [this.dev], { units: 5000 }); this.log(`${a.lamports / 1e9} SOL back from an unfinished upload`);
    }
  }
  async funded(todo) {
    let need = await this.rent(0) + 3_000_000; // stays in the wallet, and network fees
    for (const p of todo) {
      if (!p.live || this.replaces(p)) { const k = await keypair(this.db, this.bufferName(p)); const b = await this.get(k.publicKey); need += Math.max(0, await this.rent(45 + p.so.length) - (b?.lamports ?? 0)); }
      if (!p.live) need += await this.rent(36);
      if (!p.set) need += p.name === 'program' ? await this.rent(168) : 30_000_000 + await this.rent(125);
    }
    const have = await this.chain.balance(this.dev.publicKey);
    if (have >= need) return true;
    this.say(`send at least ${(Math.ceil((need - have) / 1e6) / 1e3).toFixed(3)} SOL to ${this.dev.publicKey.toBase58()} (it has ${have / 1e9}), then the programs go on chain by themselves`);
    return false;
  }
  async upload(p) {
    const me = this.dev.publicKey, key = await keypair(this.db, this.bufferName(p)), buffer = key.publicKey, space = HEAD + p.so.length;
    let have = await this.get(buffer);
    if (!have) {
      const lamports = await this.rent(space);
      await this.chain.send([SystemProgram.createAccount({ fromPubkey: me, newAccountPubkey: buffer, lamports, space, programId: LOADER }), ix([m(buffer, 1), m(me)], u32(0))], [this.dev, key], { units: 10_000 });
      this.log(`uploading ${p.name}, ${p.so.length} bytes`);
    }
    for (let round = 0; ; round++) {
      const { blockhash, lastValidBlockHeight } = await this.chain.on((c) => c.getLatestBlockhash('confirmed'));
      const price = await this.chain.price(), left = new Map();
      let gone = 0; const refresh = async () => { const now = await this.get(buffer); if (now) { have = now; gone = 0; } else if (++gone > 2) throw new Error(`the upload of ${p.name} is not there any more, looking again`); for (const o of left.keys()) if (this.holds(have, p.so, o)) left.delete(o); };
      for (let o = 0; o < p.so.length; o += PART) left.set(o, null);
      await refresh(); if (!left.size && have) return buffer;
      if (round > 8) throw new Error(`the upload of ${p.name} does not finish`);
      for (const o of left.keys()) {
        const part = p.so.subarray(o, o + PART), tx = new Transaction({ feePayer: me, blockhash, lastValidBlockHeight });
        tx.add(ComputeBudgetProgram.setComputeUnitLimit({ units: 6000 }), ComputeBudgetProgram.setComputeUnitPrice({ microLamports: price }), ix([m(buffer, 1), m(me, 0, 1)], u32(1), u32(o), u64(part.length), part));
        tx.sign(this.dev); left.set(o, tx.serialize());
      }
      // The same signed parts are sent until they are in or their blockhash is dead, so no part is paid for twice.
      for (let i = 0; left.size; i++) {
        if (i % 5 === 0) for (const raw of [...left.values()]) { await Promise.all(this.chain.conns.map((c) => c.sendRawTransaction(raw, { skipPreflight: true, maxRetries: 0 }).catch(() => {}))); await sleep(60); }
        await sleep(1500); await refresh();
        if (left.size && i % 5 === 4 && await this.chain.on((c) => c.getBlockHeight('confirmed')) > lastValidBlockHeight) { await sleep(2000); break; }
      }
    }
  }
  holds(a, so, o) { return !!a && Buffer.from(a.data.subarray(HEAD + o, HEAD + Math.min(o + PART, so.length))).equals(so.subarray(o, o + PART)); }
  async put(p) {
    const me = this.dev.publicKey, buffer = await this.upload(p), data = dataOf(p.id), tail = [m(SYSVAR_RENT_PUBKEY), m(SYSVAR_CLOCK_PUBKEY)];
    if (p.live) await this.chain.send(ix([m(data, 1), m(p.id, 1), m(buffer, 1), m(me, 1), ...tail, m(me, 0, 1)], u32(3)), [this.dev], { units: 400_000 });
    else await this.chain.send([SystemProgram.createAccount({ fromPubkey: me, newAccountPubkey: p.id, lamports: await this.rent(36), space: 36, programId: LOADER }), ix([m(me, 1, 1), m(data, 1), m(p.id, 1), m(buffer, 1), ...tail, m(SystemProgram.programId), m(me, 0, 1)], u32(2), u64(p.so.length))], [this.dev, p.key], { units: 400_000 });
    this.log(`${p.name} ${p.live ? 'replaced' : 'is on chain'}: ${p.id.toBase58()}`);
    for (const s = await this.chain.slot(); await this.chain.slot() < s + 2;) await sleep(400); // usable from the next slot on
  }
  // Both programs accept their setup only from the key that deployed them.
  async setUp(p) {
    const me = this.dev.publicKey;
    if (p.name === 'program') {
      const P = new Program(p.id), op = this.operator.publicKey;
      if (p.set && p.set.authority !== me.toBase58()) { if (p.set.authority !== op.toBase58()) throw new Error(`program ${p.id.toBase58()} belongs to another operator wallet, ${p.set.authority}`); return; }
      await this.chain.send([...(p.set ? [] : [P.initialize(me, config.minEpochSlots)]), P.setAuthority(me, op)], [this.dev, this.operator]);
    } else if (!p.set) {
      await this.chain.send(new FeeProgram(p.id).initialize(me, { ...feeSettings(), authority: me, miners: this.miners, project: this.project }), [this.dev], { units: 300_000 });
    } else return;
    this.log(`${p.name} set up`);
  }
}
/** The token's platform on LaunchLab, and the miners' shares. */
export const feeSettings = () => ({ curveShare: config.minerShareCurveBps, poolShare: config.minerSharePoolBps, fee: config.platformFee, bondedConfig: config.bondedConfig, name: 'Replicators', web: config.siteUrl, img: `${config.siteUrl}/token.png` });
