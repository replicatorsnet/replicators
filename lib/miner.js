// The miner itself: login, download, seal, prove, serve. Runs in browsers, phones and Node.
// Everything platform specific comes in through `env`:
//   env.core      loadCore() result
//   env.key       { pub: Uint8Array(32), address: base58, sign(bytes) => Uint8Array(64) }
//   env.store     { get(k), set(k, bytes), del(k), keys() }   async, bytes only
//   env.WebSocket, env.fetch
import { rootOf } from './core.js';
const hex = (b) => Array.from(b, (x) => x.toString(16).padStart(2, '0')).join('');
const unhex = (s) => Uint8Array.from(s.match(/../g).map((x) => parseInt(x, 16)));
const text = new TextEncoder();
const later = (ms) => new Promise((r) => setTimeout(r, ms));

export const loginMessage = (nonce, address, payout) => text.encode(`replicators.network login\nnonce ${nonce}\nminer ${address}\npayout ${payout}`);

// Binary message: u32 header length | JSON header | body
export function frame(head, body) {
  const h = text.encode(JSON.stringify(head));
  const out = new Uint8Array(4 + h.length + body.length);
  new DataView(out.buffer).setUint32(0, h.length, true);
  out.set(h, 4); out.set(body, 4 + h.length);
  return out;
}
export function unframe(b) {
  if (b.length < 4) throw new Error('short frame');
  const n = new DataView(b.buffer, b.byteOffset, b.length).getUint32(0, true);
  if (n > 4096 || 4 + n > b.length) throw new Error('bad frame');
  return [JSON.parse(new TextDecoder().decode(b.subarray(4, 4 + n))), b.subarray(4 + n)];
}

export class Miner {
  constructor(env, { url, payout, attestation, max }) {
    Object.assign(this, { env, url: url.replace(/\/$/, ''), payout, attestation, max, copies: new Map(), tries: {}, running: false, on: {} });
  }
  emit(name, data) { this.on[name]?.(data); this.on.any?.(name, data); }

  async start() {
    this.running = true;
    let wait = 500;
    while (this.running) {
      const t = Date.now();
      try { await this.session(); } catch (e) { this.emit('offline', { reason: e.message }); if (e.fatal) { this.running = false; throw e; } }
      if (!this.running) break;
      wait = Date.now() - t > 30_000 ? 500 : Math.min(15_000, wait * 2);
      await later(wait * (0.5 + Math.random()));
    }
  }
  stop() { this.running = false; this.ws?.close(); }

  session() {
    return new Promise((resolve, reject) => {
      const ws = (this.ws = new this.env.WebSocket(this.url.replace(/^http/, 'ws') + '/ws'));
      ws.binaryType = 'arraybuffer';
      ws.onerror = () => reject(new Error('connection failed'));
      ws.onclose = (e) => { this.live = false; if (e.code === 4001) reject(Object.assign(new Error(e.reason || 'refused'), { fatal: true })); else resolve(); };
      ws.onmessage = (m) => { this.handle(JSON.parse(m.data)).catch((e) => this.emit('error', { reason: e.message })); };
    });
  }
  send(o) { if (this.ws.readyState === 1) this.ws.send(JSON.stringify(o)); }
  sendBin(h, b) { if (this.ws.readyState === 1) this.ws.send(frame(h, b)); }

  async handle(m) {
    const { core, key } = this.env;
    if (m.type === 'hello') {
      this.params = m.params;
      this.send({ type: 'login', miner: key.address, payout: this.payout, attestation: this.attestation, max: this.max, signature: hex(await key.sign(loginMessage(m.nonce, key.address, this.payout))) });
    } else if (m.type === 'ready') {
      this.live = true;
      this.emit('ready', m);
      const mine = new Set(m.copies.map((c) => c.segment));
      for (const c of m.copies) if (!(await this.load(c))) { mine.delete(c.segment); this.send({ type: 'lost', segment: c.segment }); }
      // A copy that was finished while the connection was down is handed in now, not made again.
      const done = [];
      for (const k of await this.env.store.keys()) {
        const s = Number(k.split(':')[1]);
        if (mine.has(s) || s === this.sealing || done.includes(s)) continue;
        const tries = (this.tries[s] = (this.tries[s] ?? 0) + 1), kept = tries < 4 && (this.copies.get(s) ?? (mine.size ? null : await this.revive(s)));
        if (kept) { done.push(s); this.send({ type: 'commit', segment: s, sealedRoot: hex(rootOf(kept.sealedTree)) }); } else { this.copies.delete(s); await this.env.store.del(k); }
      }
      if (!done.length) this.send({ type: 'more' });
    } else if (m.type === 'assign') {
      if (this.sealing === undefined) { this.sealing = m.segment.index; let bad; try { await this.take(m.segment); } catch (e) { bad = e; this.emit('error', { reason: e.message }); } finally { this.sealing = undefined; } if (bad) { await later(5000); if (this.running) this.send({ type: 'more' }); } }
    } else if (m.type === 'seal-challenge') {
      const c = this.copies.get(m.segment);
      if (!c) return;
      this.sendBin({ type: 'seal-proof', segment: m.segment }, core.prove({ ...c, seed: unhex(m.seed), opens: m.opens, labels: m.labels }));
    } else if (m.type === 'sealed') {
      this.emit('sealed', m);
      if (!m.ok) { this.copies.delete(m.segment); await this.forget(m.segment); if (m.retryIn) await later(m.retryIn); }
      this.send({ type: 'more' });
    } else if (m.type === 'challenge') {
      this.emit('challenge', m);
      for (const s of m.segments) {
        const c = this.copies.get(s);
        if (c) this.sendBin({ type: 'proof', epoch: m.epoch, segment: s }, core.prove({ ...c, seed: unhex(m.seed), opens: m.opens, labels: m.labels }));
      }
    } else if (m.type === 'read') {
      const c = this.copies.get(m.segment);
      if (c && m.to - m.from <= 1024) { this.sendBin({ type: 'read', req: m.req }, core.serve({ ...c, iters: this.params.iters, from: m.from, to: m.to })); this.emit('served', m); }
    } else this.emit(m.type, m);
  }

  async load(c) {
    if (this.copies.has(c.segment)) return true;
    const [sealed, plainTree] = [await this.env.store.get(`sealed:${c.segment}`), await this.env.store.get(`tree:${c.segment}`)];
    if (!sealed || !plainTree) return false;
    const sealedTree = this.env.core.tree(sealed);
    if (hex(rootOf(sealedTree)) !== c.sealedRoot) return false;
    this.copies.set(c.segment, { sealed, sealedTree, plainTree, id: this.id(rootOf(plainTree)) });
    return true;
  }
  async revive(s) {
    const [sealed, plainTree] = [await this.env.store.get(`sealed:${s}`), await this.env.store.get(`tree:${s}`)];
    if (!sealed || !plainTree) return null;
    const c = { sealed, sealedTree: this.env.core.tree(sealed), plainTree, id: this.id(rootOf(plainTree)) };
    this.copies.set(s, c);
    return c;
  }
  id(root) { return this.env.core.replicaId(this.env.key.pub, root, this.params.iters); }
  async forget(s) { await this.env.store.del(`sealed:${s}`); await this.env.store.del(`tree:${s}`); }

  async take(seg) {
    const { core } = this.env;
    this.emit('download', seg);
    const r = await this.env.fetch(`${this.url}/api/segments/${seg.index}/data`);
    if (!r.ok) throw new Error(`segment ${seg.index} not available (${r.status})`);
    const plain = new Uint8Array(await r.arrayBuffer());
    const plainTree = core.tree(plain);
    // The miner checks the data itself, so a tampered download is refused.
    if (hex(rootOf(plainTree)) !== seg.root) throw new Error(`segment ${seg.index} does not match its fingerprint`);
    const id = this.id(rootOf(plainTree));
    let last = 0;
    const sealed = await core.seal(plain, id, this.params.iters, async (done) => {
      if (Date.now() - last > 60 || done === 1) { last = Date.now(); this.emit('sealing', { segment: seg.index, done }); await later(0); }
    }, 4);
    const sealedTree = core.tree(sealed);
    await this.env.store.set(`sealed:${seg.index}`, sealed);
    await this.env.store.set(`tree:${seg.index}`, plainTree);
    this.copies.set(seg.index, { sealed, sealedTree, plainTree, id });
    this.send({ type: 'commit', segment: seg.index, sealedRoot: hex(rootOf(sealedTree)) });
  }
}
