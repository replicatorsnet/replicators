// Reads stored blocks back out of miners' sealed copies, for the site and for apps that speak Solana RPC.
import bs58 from 'bs58';
import { decodeSegment } from '../lib/segment.js';
import { NODE } from '../lib/core.js';
import { RpcError, transactionJson, signaturesOf, versionOf } from '../lib/block-json.js';

const KEEP = 48 * 2 ** 20, BUSY = 12, WAIT = 25_000, MAX_RANGE = 500_000, MAX_BATCH = 20;
const GENESIS = '5eykt4UsFv8P8NJdTREpY1vzqKqZKvdpKuc147dw2N9d';

export class Blocks {
  constructor({ db, hub }) { Object.assign(this, { db, hub, kept: new Map(), size: 0, asking: new Map(), held: null, heldAt: 0 }); }

  // Every block number that a miner online right now can answer for, in order.
  async slots() {
    if (this.held && Date.now() - this.heldAt < 10_000) return this.held;
    const ids = new Set(); for (const c of this.hub.conns.values()) for (const s of c.active.keys()) ids.add(s);
    const rows = await this.db.segments.find({ _id: { $in: [...ids] } }, { projection: { offsets: 1 } }).toArray();
    this.heldAt = Date.now();
    return (this.held = [...new Set(rows.flatMap((s) => s.offsets.map(([x]) => x)))].sort((a, b) => a - b));
  }
  // null when nobody stores it, false when nobody holding it answered.
  async ask(slot) {
    const s = await this.db.segments.findOne({ first: { $lte: slot }, last: { $gte: slot } });
    const at = s?.offsets.find(([x]) => x === slot);
    if (!at) return null;
    const [, o, len] = at, from = Math.floor(o / NODE), to = Math.ceil((o + len) / NODE), parts = [];
    for (let a = from; a < to; a += 1024) { const x = await this.hub.read(s, a, Math.min(to, a + 1024)); if (!x) return false; parts.push(x); }
    const body = Buffer.concat(parts.map((p) => p.plain)).subarray(o - from * NODE, o - from * NODE + len);
    const head = Buffer.alloc(12); head.write('SOLSEG1\0'); head.writeUInt32LE(1, 8);
    const [b] = decodeSegment(new Uint8Array(Buffer.concat([head, body])));
    return { ...b, bytes: len, segment: s._id, segmentRoot: s.root, servedBy: [...new Set(parts.map((p) => p.miner))], ms: parts.reduce((n, p) => n + p.ms, 0) };
  }
  // The same block asked for again within a short while is not taken from a phone twice.
  async read(slot) {
    const k = this.kept.get(slot);
    if (k) { this.kept.delete(slot); this.kept.set(slot, k); return k; }
    if (!this.asking.has(slot)) {
      if (this.asking.size >= BUSY) throw new RpcError(-32005, 'Too many blocks are being read right now, try again in a moment');
      this.asking.set(slot, this.ask(slot).then((b) => { if (b) this.keep(slot, b); return b; }).finally(() => this.asking.delete(slot)));
    }
    let t; const late = new Promise((r) => { t = setTimeout(() => r(false), WAIT); });
    try { return await Promise.race([this.asking.get(slot), late]); } finally { clearTimeout(t); }
  }
  keep(slot, b) {
    if (b.bytes > KEEP / 4 || this.kept.has(slot)) return;
    this.kept.set(slot, b); this.size += b.bytes;
    for (const [s, x] of this.kept) { if (this.size <= KEEP) break; this.kept.delete(s); this.size -= x.bytes; }
  }
}

const bad = (m) => new RpcError(-32602, `Invalid params: ${m}`);
const slotOf = (v, what = 'slot') => { if (!Number.isSafeInteger(v) || v < 0) throw bad(`${what} must be a whole number`); return v; };

const METHODS = {
  getHealth: async (b) => { if (!(await b.slots()).length) throw new RpcError(-32005, 'Node is unhealthy'); return 'ok'; },
  getGenesisHash: async () => GENESIS,
  getSlot: async (b) => { const l = await b.slots(); if (!l.length) throw new RpcError(-32005, 'Node is unhealthy'); return l.at(-1); },
  getFirstAvailableBlock: async (b) => (await b.slots())[0] ?? 0,
  minimumLedgerSlot: async (b) => (await b.slots())[0] ?? 0,
  async getBlocks(b, [from, to]) {
    const end = to === undefined || to === null || typeof to === 'object' ? null : slotOf(to, 'end slot'); slotOf(from, 'start slot');
    if (end !== null && end < from) return [];
    if (end !== null && end - from > MAX_RANGE) throw bad(`Slot range too large; max ${MAX_RANGE}`);
    return (await b.slots()).filter((s) => s >= from && s <= (end ?? from + MAX_RANGE));
  },
  async getBlocksWithLimit(b, [from, n]) {
    slotOf(from, 'start slot'); slotOf(n, 'limit'); if (n > MAX_RANGE) throw bad(`Limit too large; max ${MAX_RANGE}`);
    return (await b.slots()).filter((s) => s >= from).slice(0, n);
  },
  async getBlock(b, [slot, how], seen) {
    slotOf(slot);
    const c = typeof how === 'string' ? { encoding: how } : how ?? {};
    if (typeof c !== 'object' || Array.isArray(c)) throw bad('expected a configuration object');
    const { encoding = 'json', transactionDetails = 'full', maxSupportedTransactionVersion: max } = c;
    if (!['json', 'base64', 'base58'].includes(encoding)) throw bad(`encoding ${String(encoding).slice(0, 20)} is not offered here, use json or base64`);
    if (!['full', 'signatures', 'none'].includes(transactionDetails)) throw bad(`transactionDetails ${String(transactionDetails).slice(0, 20)} is not offered here, use full, signatures or none`);
    if (max !== undefined && max !== null && !(Number.isInteger(max) && max >= 0 && max <= 255)) throw bad('maxSupportedTransactionVersion must be a whole number');
    const x = await b.read(slot);
    if (x === null) throw new RpcError(-32009, `Slot ${slot} was skipped, or missing in long-term storage`);
    if (!x) throw new RpcError(-32004, `Block not available for slot ${slot}`);
    seen.push(x);
    const out = { blockHeight: null, blockTime: null, blockhash: x.blockhash, parentSlot: x.parentSlot, previousBlockhash: x.previousBlockhash };
    if (transactionDetails === 'none') return out;
    if (transactionDetails === 'signatures') return { ...out, signatures: x.transactions.map((t) => signaturesOf(t)[0]) };
    return { ...out, transactions: x.transactions.map((raw) => {
      const v = versionOf(raw);
      if (v !== 'legacy' && !(max >= v)) throw new RpcError(-32015, `Transaction version (${v}) is not supported by the requesting client. Please try the request again with the following configuration parameter: "maxSupportedTransactionVersion": ${v}`);
      const transaction = encoding === 'json' ? transactionJson(raw) : [encoding === 'base64' ? raw.toString('base64') : bs58.encode(raw), encoding];
      return { meta: null, transaction, ...(max >= 0 && max !== null && { version: v }) };
    }) };
  },
};

async function one(blocks, q, allow, seen, log) {
  const id = q && typeof q === 'object' && !Array.isArray(q) && ['string', 'number'].includes(typeof q.id) ? q.id : null;
  const fail = (code, message, data) => ({ jsonrpc: '2.0', error: { code, message, ...(data !== undefined && { data }) }, id });
  if (!q || typeof q !== 'object' || Array.isArray(q) || q.jsonrpc !== '2.0' || typeof q.method !== 'string') return fail(-32600, 'Invalid request');
  if (!Object.hasOwn(METHODS, q.method)) return fail(-32601, 'Method not found');
  const params = q.params ?? [];
  if (!Array.isArray(params)) return fail(-32602, 'Invalid params: expected a list');
  if (!allow(q.method === 'getBlock')) return fail(429, 'Too many requests, try again in a minute');
  try { return { jsonrpc: '2.0', result: await METHODS[q.method](blocks, params, seen), id }; }
  catch (e) { if (e instanceof RpcError) return fail(e.code, e.message, e.data); log(`rpc ${q.method}: ${e.message}`); return fail(-32603, 'Internal error'); }
}

// Solana's JSON RPC over HTTP, answered from the miners' copies.
export function rpcRoute(app, { S, json, who, log, perMinute = 240, blocksPerMinute = 60 }) {
  const used = new Map(); setInterval(() => used.clear(), 60_000).unref();
  const cors = { 'access-control-allow-methods': 'POST, GET, OPTIONS', 'access-control-allow-headers': '*', 'access-control-max-age': '86400', 'access-control-expose-headers': 'x-served-by, x-segment' };
  app.options('/rpc', (q, r) => r.set(cors).status(204).end());
  app.post('/rpc', json, async (q, r) => {
    r.set(cors);
    const err = (status, code, message) => r.status(status).json({ jsonrpc: '2.0', error: { code, message }, id: null });
    if (!S.ready) return err(503, -32005, 'Node is unhealthy');
    const k = who(q), u = used.get(k) ?? { all: 0, blocks: 0 }; used.set(k, u);
    const allow = (block) => ++u.all <= perMinute && (!block || ++u.blocks <= blocksPerMinute);
    const many = Array.isArray(q.body), seen = [];
    if (many && !q.body.length) return err(200, -32600, 'Invalid request');
    if (many && q.body.length > MAX_BATCH) return err(200, -32600, `At most ${MAX_BATCH} requests at once`);
    const out = []; for (const x of many ? q.body : [q.body]) out.push(await one(S.blocks, x, allow, seen, log));
    if (out.every((x) => x.error?.code === 429)) r.status(429).set('retry-after', '30');
    if (seen.length) r.set({ 'x-served-by': [...new Set(seen.flatMap((x) => x.servedBy))].slice(0, 20).join(','), 'x-segment': [...new Set(seen.map((x) => x.segment))].join(',') });
    r.json(many ? out : out[0]);
  });
  app.use('/rpc', (e, q, r, next) => (q.method === 'POST' ? r.set(cors).status(e.type === 'entity.too.large' ? 413 : 400).json({ jsonrpc: '2.0', error: { code: -32700, message: 'Parse error' }, id: null }) : next(e)));
}
