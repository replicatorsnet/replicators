// Live connections: login, handing out segments, sealing, proof collection, block reads.
import { WebSocketServer } from 'ws';
import { randomInt, randomBytes, createPublicKey, verify as edVerify } from 'node:crypto';
import bs58 from 'bs58';
import { PublicKey } from '@solana/web3.js';
import { config, proofParams } from './config.js';
import { sha256, hex, unhex, u64 } from '../lib/bytes.js';
import { loginMessage, unframe } from '../lib/miner.js';
import { checkPhone, revocations } from './attest.js';
import { NODE } from '../lib/core.js';
import { dayOf, phonesCounted } from '../lib/payouts.js';

const SPKI = Buffer.from('302a300506032b6570032100', 'hex');
const goodSig = (msg, pub, sig) => { try { return edVerify(null, msg, createPublicKey({ key: Buffer.concat([SPKI, pub]), format: 'der', type: 'spki' }), sig); } catch { return false; } };
// A wallet someone holds the key to. Program addresses and special accounts are refused.
export const wallet = (s) => { try { const b = bs58.decode(s); return b.length === 32 && PublicKey.isOnCurve(b) && !/^(Sysvar|1111)/.test(s); } catch { return false; } };
export const sealSeed = (blockhash, miner, segment) => sha256(Buffer.from('replicators/seal-seed/v1'), bs58.decode(blockhash), bs58.decode(miner), u64(segment));
// One internet connection: an IPv4 address, or the /64 an IPv6 address belongs to.
export const network = (ip) => { const net = String(ip).replace(/^::ffff:/, ''); return net.includes(':') ? net.split(':').slice(0, 4).join(':') : net; };
const asked = (c, counted) => { const all = [...c.active.values()]; return c.verified && !counted.has(c.miner) ? all.slice(0, config.maxCopies) : all; };
export const attestChallenge = (nonce, miner, payout) => sha256(Buffer.from(`replicators.network attestation\n${nonce}\n${miner}\n${payout}`));

export class Hub {
  constructor({ db, guard, segments, verifier, core, chain, salt, log }) {
    Object.assign(this, { db, guard, segments, verifier, core, chain, salt, log, conns: new Map(), ips: new Map(), left: new Map(), reads: new Map(), asked: new Set(), epoch: null });
    this.wss = new WebSocketServer({ noServer: true, maxPayload: 2_000_000, perMessageDeflate: false });
    this.beat = setInterval(() => { for (const ws of this.wss.clients) { if (ws.dead) ws.terminate(); else { ws.dead = true; ws.ping(); } } }, 25_000);
  }
  upgrade(req, socket, head, ip) {
    if (this.closing || (this.ips.get(ip) ?? 0) >= config.maxPerIp) return socket.end('HTTP/1.1 429 Too Many Requests\r\n\r\n');
    this.wss.handleUpgrade(req, socket, head, (ws) => this.open(ws, ip));
  }
  open(ws, ip) {
    this.ips.set(ip, (this.ips.get(ip) ?? 0) + 1);
    const c = { ws, ip, nonce: hex(randomBytes(16)), active: new Map(), sealing: new Map(), tokens: 40, at: Date.now(), queue: Promise.resolve() };
    const early = setTimeout(() => c.miner || ws.close(4000, 'login took too long'), 15_000);
    ws.on('pong', () => { ws.dead = false; });
    ws.on('error', () => {});
    ws.on('close', () => {
      clearTimeout(early);
      const n = this.ips.get(ip) - 1; n ? this.ips.set(ip, n) : this.ips.delete(ip);
      if (this.conns.get(c.miner) === c) { this.conns.delete(c.miner); this.left.set(c.miner, Date.now()); }
    });
    ws.on('message', (data, binary) => {
      const at = Date.now();
      ws.dead = false;
      c.tokens = Math.min(60, c.tokens + (at - c.at) / 100); c.at = at;
      if (--c.tokens < 0) return ws.close(4002, 'too many messages');
      // Proofs are stamped on arrival, everything else runs in order.
      if (binary) { try { this.binary(c, new Uint8Array(data), at); } catch { ws.close(4003, 'bad message'); } return; }
      c.queue = c.queue.then(() => this.json(c, JSON.parse(data))).catch((e) => { if (ws.readyState === 1) ws.close(4003, 'bad message'); if (!(e instanceof SyntaxError) && !e.quiet) this.log(`miner message failed: ${e.message}`); });
    });
    this.send(c, { type: 'hello', nonce: c.nonce, params: proofParams() });
  }
  send(c, o) { if (c.ws.readyState === 1) c.ws.send(JSON.stringify(o)); }

  async json(c, m) {
    if (!c.miner) { if (m.type === 'login') return this.login(c, m); throw Object.assign(new Error('login first'), { quiet: true }); }
    if (m.type === 'more') return this.assign(c);
    if (m.type === 'commit') return this.commit(c, m);
    if (m.type === 'lost' && Number.isSafeInteger(m.segment)) { c.active.delete(m.segment); await this.db.copies.deleteOne({ _id: `${c.miner}:${m.segment}` }); }
  }

  async login(c, m) {
    const refuse = (why) => c.ws.close(4001, why);
    let pub, sig;
    try { pub = bs58.decode(m.miner); sig = unhex(m.signature); } catch { return refuse('bad login'); }
    if (pub.length !== 32 || sig.length !== 64 || !wallet(m.payout)) return refuse('that is not a Solana wallet address');
    if (!goodSig(loginMessage(c.nonce, m.miner, m.payout), pub, sig)) return refuse('bad signature');
    const known = await this.db.miners.findOne({ _id: m.miner });
    // A device keeps the wallet it last mined for, so a blocked one cannot come back by naming another.
    if (this.guard?.refuses(m.payout, '', known)) return refuse('this wallet cannot mine');
    let verified = known?.verifiedUntil > new Date(), chip = known?.chip ?? '';
    if (m.attestation && config.androidSigner) try {
      const seen = checkPhone(m.attestation, { challenge: attestChallenge(c.nonce, m.miner, m.payout), packageName: config.androidPackage, signer: config.androidSigner, revoked: await revocations() });
      verified = true; chip = hex(sha256(seen.certs[1].publicKey.export({ type: 'spki', format: 'der' }))); // the certificate the phone's chip signs with
      await this.db.miners.updateOne({ _id: m.miner }, { $set: { chip, verifiedUntil: new Date(Date.now() + 7 * 86_400_000) } }, { upsert: true });
    } catch (e) { this.log(`phone check refused: ${e.message}`); }
    if (verified && this.guard?.refuses(m.payout, chip)) return refuse('this device cannot mine');
    // Two more than are paid may stay, so one that just lost its line can come back before the old line is gone.
    if (!verified && !m.attestation) { let n = 0; for (const x of this.conns.values()) if (x.payout === m.payout && !x.verified && x.miner !== m.miner) n++; if (n >= config.browsersPerWallet + 2) return refuse(`${config.browsersPerWallet} browsers already mine for this address`); }
    // The app shows its certificate once a day, and again when it hears it is not checked. A phone whose certificate is not
    // known yet hears that once and signs in again with it. Until it does, it counts like any other device.
    const show = verified && !chip && !this.asked.has(m.miner); if (verified && !chip) { verified = false; this.asked.add(m.miner); }
    await this.db.miners.updateOne({ _id: m.miner }, { $set: { payout: m.payout, seen: new Date() }, $setOnInsert: { joined: new Date() } }, { upsert: true });
    this.conns.get(m.miner)?.ws.close(4001, 'opened somewhere else');
    const ceiling = verified ? config.maxCopiesPhone : config.maxCopies;
    Object.assign(c, { miner: m.miner, pub, payout: m.payout, verified, chip, max: Number.isSafeInteger(m.max) && m.max > 0 ? Math.min(m.max, ceiling) : ceiling });
    const rows = await this.db.copies.find({ miner: m.miner, state: 'active' }).toArray();
    // A copy sealed under older settings cannot be proven under the current ones.
    const live = rows.filter((r) => r.iters === config.iters);
    if (live.length < rows.length) await this.db.copies.deleteMany({ miner: m.miner, iters: { $ne: config.iters } });
    for (const r of live) c.active.set(r.segment, r);
    if (c.ws.readyState !== 1) return;
    this.conns.set(m.miner, c);
    const acct = await this.db.accounts.findOne({ _id: m.payout });
    this.send(c, { type: 'ready', verified, owed: String(acct?.owed ?? 0), copies: live.map((r) => ({ segment: r.segment, sealedRoot: r.sealedRoot })) });
    if (show) setTimeout(() => c.ws.close(4004, 'show your certificate'), 3000).unref();
  }

  async assign(c) {
    c.idle = false;
    if (c.active.size + c.sealing.size >= c.max) return this.send(c, { type: 'full', copies: c.active.size });
    const held = [...c.active.keys(), ...c.sealing.keys()];
    const s = (!held.length && await this.segments.pick(held, true)) || await this.segments.pick(held, false);
    if (!s) { c.idle = true; return this.send(c, { type: 'waiting' }); }
    this.send(c, { type: 'assign', segment: { index: s._id, level: s.level, root: s.root, first: s.first, last: s.last, blocks: s.blocks } });
  }
  wake() { for (const c of this.conns.values()) if (c.idle) this.assign(c).catch(() => {}); }

  async commit(c, m) {
    if (!Number.isSafeInteger(m.segment) || !/^[0-9a-f]{64}$/.test(m.sealedRoot ?? '')) throw new Error('bad commit');
    const now = Date.now();
    c.commits = (c.commits ?? []).filter((t) => now - t < 600_000);
    if (c.commits.length >= config.maxCopiesPhone + 8) return this.send(c, { type: 'sealed', segment: m.segment, ok: false, reason: 'try again later', retryIn: 60_000 });
    c.commits.push(now);
    if (c.active.has(m.segment) || c.active.size + c.sealing.size >= c.max) return;
    const s = await this.db.segments.findOne({ _id: m.segment }, { projection: { offsets: 0 } });
    if (!s) throw new Error('unknown segment');
    // The questions come from a blockhash that did not exist when the copy was committed.
    const slot = await this.chain.slot();
    c.sealing.set(m.segment, null);
    const b = await this.chain.blockhashAfter(slot);
    const job = { s, sealedRoot: m.sealedRoot, commitSlot: slot, seedSlot: b.slot, blockhash: b.blockhash, seed: sealSeed(b.blockhash, c.miner, m.segment) };
    job.timer = setTimeout(() => { if (c.sealing.get(m.segment) === job) { c.sealing.delete(m.segment); this.send(c, { type: 'sealed', segment: m.segment, ok: false, reason: 'too slow', retryIn: 5000 }); } }, config.sealDeadlineMs);
    c.sealing.set(m.segment, job);
    this.send(c, { type: 'seal-challenge', segment: m.segment, seed: hex(job.seed), opens: config.sealOpens, labels: config.sealOpens });
  }

  binary(c, data, at) {
    const [h, body] = unframe(data);
    if (!c.miner) throw new Error('login first');
    if (h.type === 'proof') {
      const want = this.epoch?.index === h.epoch && this.epoch.want.get(`${c.miner}:${h.segment}`);
      if (want?.sent && want.conn === c && !want.proof) { want.proof = body.slice(); want.ms = at - want.sent; }
    } else if (h.type === 'seal-proof') {
      const job = c.sealing.get(h.segment);
      if (job?.seed && !job.busy) { job.busy = true; clearTimeout(job.timer); this.finishSeal(c, h.segment, job, body.slice()).catch((e) => this.log(`seal check failed: ${e.message}`)); }
    } else if (h.type === 'read') {
      const r = this.reads.get(h.req);
      if (r?.conn === c) r.done(body.slice());
    }
  }

  async finishSeal(c, segment, job, proof) {
    const id = this.core.replicaId(c.pub, unhex(job.s.root), config.iters);
    const check = await this.verifier.check({ proof, segmentRoot: unhex(job.s.root), sealedRoot: unhex(job.sealedRoot), id, seed: job.seed, level: job.s.level, iters: config.iters, opens: config.sealOpens, labels: config.sealOpens });
    c.sealing.delete(segment);
    if (check !== 0) return this.send(c, { type: 'sealed', segment, ok: false, reason: 'the copy did not pass', retryIn: 30_000 });
    const row = { miner: c.miner, segment, sealedRoot: job.sealedRoot, iters: config.iters, level: job.s.level, bytes: NODE * 2 ** job.s.level, state: 'active', commitSlot: job.commitSlot, seedSlot: job.seedSlot, blockhash: job.blockhash, proofHash: hex(sha256(proof)), created: new Date() };
    await this.keep('seal', c.miner, segment, proof);
    await this.db.copies.updateOne({ _id: `${c.miner}:${segment}` }, { $set: row }, { upsert: true });
    c.active.set(segment, row);
    this.send(c, { type: 'sealed', segment, ok: true });
    await this.welcome(c);
  }

  // Puts a miner's payout wallet in line for its first payment. The unique keys allow one per
  // wallet and one per miner, ever. Addresses are kept only as a salted hash that changes daily.
  async welcome(c) {
    if (c.welcomed) return;
    c.welcomed = true;
    const net = c.ip.replace(/^::ffff:/, '');
    const ip = hex(sha256(this.salt, Buffer.from(`${dayOf(Date.now())} ${net.includes(':') ? net.split(':').slice(0, 4).join(':') : net}`)));
    const own = !!c.verified && !!c.chip && await this.db.miners.countDocuments({ chip: c.chip }) <= config.phonesPerWallet; // one phone set up again and again is not many phones
    await this.db.welcomes.insertOne({ _id: c.payout, miner: c.miner, verified: own, ip, status: 'new', created: new Date() }).catch((e) => { if (e.code !== 11000) throw e; });
  }

  // Miners that are here, or left so shortly ago that they may only be reconnecting.
  here() {
    for (const [m, at] of this.left) if (this.conns.has(m) || Date.now() - at > 60_000) this.left.delete(m);
    return [...this.conns.keys(), ...this.left.keys()];
  }
  copiesOnline() { let n = 0; for (const c of this.conns.values()) n += c.active.size; return n; }

  // Asks every connected copy, each miner at a random moment that it is not told, and returns one result per copy.
  async challenge(index, seed) {
    const want = new Map();
    // Checked phones past the limit are asked and paid like any other device.
    const phones = [...this.conns.values()].filter((c) => c.verified && c.active.size), counted = phonesCounted(phones.map((c) => ({ id: c.miner, payout: c.payout, net: network(c.ip), chip: c.chip })), config.phonesPerWallet);
    if (phones.length > counted.size) this.log(`round ${index}: ${phones.length} checked phones, ${counted.size} draw from the phone share, most behind one certificate ${Math.max(...Object.values(Object.groupBy(phones, (c) => c.chip)).map((l) => l.length))} of ${new Set(phones.map((c) => c.chip)).size}`);
    const seats = new Map(), paid = (c) => { if (c.verified) return true; const n = (seats.get(c.payout) ?? 0) + (c.active.size ? 1 : 0); seats.set(c.payout, n); return n <= config.browsersPerWallet; };
    for (const c of this.conns.values()) if (paid(c)) for (const r of asked(c, counted)) want.set(`${c.miner}:${r.segment}`, { conn: c, copy: r, proof: null, sent: 0 });
    this.epoch = { index, want };
    const each = new Map(); for (const w of want.values()) each.set(w.conn, [...(each.get(w.conn) ?? []), w]);
    const line = [...each].map(([c, ws]) => ({ c, ws, at: randomInt(config.askSpreadMs + 1) })).sort((a, b) => a.at - b.at), start = Date.now();
    for (const { c, ws, at } of line) {
      const early = start + at - Date.now(); if (early > 0) await new Promise((r) => setTimeout(r, early));
      // Whoever reconnected in between is asked on the new line.
      const to = this.conns.get(c.miner) ?? c, now = Date.now(), segs = ws.map((w) => { w.conn = to; w.sent = now; return w.copy.segment; });
      this.send(to, { type: 'challenge', epoch: index, seed: hex(seed), opens: config.opens, labels: config.labels, segments: segs, deadlineMs: config.deadlineMs });
    }
    await new Promise((r) => setTimeout(r, config.deadlineMs + 250));
    this.epoch = null;
    const roots = new Map((await this.db.segments.find({ _id: { $in: [...new Set([...want.values()].map((w) => w.copy.segment))] } }, { projection: { root: 1 } }).toArray()).map((s) => [s._id, s.root]));
    let room = config.proofsPerEpoch;
    const out = await Promise.all([...want.values()].map(async (w) => {
      const { conn: c, copy } = w;
      const row = { miner: c.miner, payout: c.payout, verified: counted.has(c.miner), segment: copy.segment, sealedRoot: copy.sealedRoot, level: copy.level, bytes: copy.bytes, ms: w.ms ?? null, check: 255, proofHash: '00'.repeat(32) };
      if (!w.proof) return row;
      row.proofHash = hex(sha256(w.proof));
      if (w.ms > config.deadlineMs) return { ...row, check: 254 };
      const root = unhex(roots.get(copy.segment));
      row.check = await this.verifier.check({ proof: w.proof, segmentRoot: root, sealedRoot: unhex(copy.sealedRoot), id: this.core.replicaId(c.pub, root, config.iters), seed, level: copy.level, iters: config.iters, opens: config.opens, labels: config.labels });
      if (row.check) { // the copy is damaged or was never whole
        c.active.delete(copy.segment);
        await this.db.copies.deleteOne({ _id: `${c.miner}:${copy.segment}` });
        this.send(c, { type: 'sealed', segment: copy.segment, ok: false, reason: 'the copy is damaged', retryIn: 30_000 });
      } else if (room-- > 0) row.kept = await this.keep(index, c.miner, copy.segment, w.proof);
      return row;
    }));
    return out.sort((a, b) => (a.miner < b.miner ? -1 : a.miner > b.miner ? 1 : a.segment - b.segment));
  }
  // Proofs live in the database, so they are still there after a new version goes live.
  keep(epoch, miner, segment, proof) {
    return this.db.proofs.updateOne({ _id: `${epoch}:${miner}:${segment}` }, { $set: { epoch, proof: Buffer.from(proof), at: new Date() } }, { upsert: true }).then(() => true, (e) => { this.log(`proof not kept: ${e.message}`); return false; });
  }
  async prune(newest) {
    await this.db.proofs.deleteMany({ epoch: { $lt: newest - config.proofsKept } });
    const [old] = await this.db.proofs.find({ epoch: 'seal' }, { projection: { at: 1 } }).sort({ at: -1 }).skip(config.sealProofsKept).limit(1).toArray();
    if (old) await this.db.proofs.deleteMany({ epoch: 'seal', at: { $lte: old.at } });
  }
  async proof(epoch, miner, segment) {
    const row = await this.db.proofs.findOne({ _id: `${epoch === 'seal' ? 'seal' : Number(epoch)}:${miner}:${Number(segment)}` }).catch(() => null);
    return row && Buffer.from(row.proof.buffer);
  }

  // Reads nodes of a segment from a miner's sealed copy. Every byte is checked against the
  // segment fingerprint, so a miner cannot return anything but the real data.
  async read(segment, from, to) {
    const holders = [...this.conns.values()].filter((c) => c.active.has(segment._id)).sort(() => Math.random() - 0.5).slice(0, 4);
    for (const conn of holders) {
      const req = hex(randomBytes(8));
      const t = Date.now();
      const served = await new Promise((done) => { this.reads.set(req, { conn, done }); setTimeout(() => done(null), 15_000); this.send(conn, { type: 'read', req, segment: segment._id, from, to }); });
      this.reads.delete(req);
      const plain = served && this.core.checkServed(served, unhex(segment.root), segment.level, from);
      if (plain && plain.length === (to - from) * NODE) return { plain, miner: conn.miner, ms: Date.now() - t };
    }
    return null;
  }
  tell(miner, o) { const c = this.conns.get(miner); if (c) this.send(c, o); }
  close() { this.closing = true; clearInterval(this.beat); for (const ws of this.wss.clients) ws.close(1012, 'restarting'); }
}
