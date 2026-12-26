import { mkdirSync, existsSync } from 'node:fs';
import { readFile, writeFile, rename } from 'node:fs/promises';
import { buildSegment, rebuildSegment, decodeSegment } from '../lib/segment.js';
import { rootOf, NODE } from '../lib/core.js';
import { hex } from '../lib/bytes.js';
import { config } from './config.js';

export class Segments {
  constructor({ db, rpc, core, log }) {
    Object.assign(this, { db, rpc, core, log, loading: new Map() });
    this.dir = `${config.dataDir}/segments`;
    mkdirSync(this.dir, { recursive: true });
  }
  file(i) { return `${this.dir}/${i}.seg`; }

  async write(i, bytes) {
    const tmp = `${this.file(i)}.${process.pid}.${Math.random().toString(36).slice(2)}`;
    await writeFile(tmp, bytes);
    await rename(tmp, this.file(i));
  }
  // Local copy if there is one, otherwise rebuilt from Solana and checked against the stored root.
  bytes(i) {
    if (!this.loading.has(i)) this.loading.set(i, this.#load(i).finally(() => this.loading.delete(i)));
    return this.loading.get(i);
  }
  async #load(i) {
    const s = await this.db.segments.findOne({ _id: i });
    if (!s) return null;
    if (existsSync(this.file(i))) {
      const b = new Uint8Array(await readFile(this.file(i)));
      if (b.length === NODE * 2 ** s.level && hex(rootOf(this.core.tree(b))) === s.root) return b;
    }
    this.log(`segment ${i}: rebuilding from Solana, slots ${s.first} to ${s.last}`);
    const b = await rebuildSegment(this.rpc, s.first, s.last, s.level);
    if (hex(rootOf(this.core.tree(b))) !== s.root) throw new Error(`segment ${i} rebuilt with a different root`);
    await this.write(i, b);
    return b;
  }

  async create(level) {
    const tip = await this.rpc.slot('finalized');
    const top = await this.db.segments.find().sort({ last: -1 }).limit(1).next();
    // Always the newest blocks, never one that is stored already. In quiet minutes 64 slots do not fill a segment, then it starts earlier.
    const next = top ? top.last + 1 : 0, start = (back) => Math.max(next, tip - back);
    let s = await buildSegment(this.rpc, start(64), level, { maxSlot: tip });
    if (!s && start(500) < start(64)) s = await buildSegment(this.rpc, start(500), level, { maxSlot: tip });
    if (!s) return null;
    const root = hex(rootOf(this.core.tree(s.bytes)));
    const newest = await this.db.segments.find().sort({ _id: -1 }).limit(1).next();
    const index = newest ? newest._id + 1 : 0;
    await this.write(index, s.bytes);
    const row = { _id: index, first: s.first, last: s.last, level, root, blocks: s.blocks, created: new Date(), tx: null, ...blockIndex(s.bytes) };
    await this.db.segments.insertOne(row); // unique _id: a second instance cannot take the same number
    this.log(`segment ${index}: ${s.blocks} blocks, slots ${s.first} to ${s.last}, root ${root}`);
    return row;
  }

  // Fewest copies first. Starter segments go to miners that hold nothing yet.
  async pick(held, starter) {
    const level = starter ? config.starterLevel : config.segmentLevel;
    const [r] = await this.db.segments.aggregate([
      { $match: { level, _id: { $nin: held } } },
      { $sort: { _id: -1 } }, { $limit: 500 },
      { $lookup: { from: 'copies', let: { s: '$_id' }, pipeline: [{ $match: { $expr: { $eq: ['$segment', '$$s'] }, state: { $in: ['active', 'sealing'] } } }, { $count: 'n' }], as: 'c' } },
      { $addFields: { n: { $ifNull: [{ $first: '$c.n' }, 0] } } }, { $sort: { n: 1, _id: 1 } }, { $limit: 1 },
    ]).toArray();
    return r ?? null;
  }
  async needMore(level) {
    const r = await this.db.segments.aggregate([
      { $match: { level } }, { $sort: { _id: -1 } }, { $limit: 500 },
      { $lookup: { from: 'copies', let: { s: '$_id' }, pipeline: [{ $match: { $expr: { $eq: ['$segment', '$$s'] }, state: 'active' } }, { $count: 'n' }], as: 'c' } },
      { $match: { $or: [{ c: [] }, { 'c.n': { $lt: config.replicaTarget } }] } }, { $count: 'n' },
    ]).toArray();
    // Enough open segments that a miner filling every slot always finds one it lacks.
    return (r[0]?.n ?? 0) < (level === config.starterLevel ? 1 : Math.max(2, config.maxCopies));
  }
}
// Where each block sits, so one block can be read without the whole segment.
function blockIndex(bytes) {
  let o = 12;
  return { offsets: decodeSegment(bytes).map((b) => { const len = 84 + b.transactions.reduce((n, t) => n + 4 + t.length, 0); const r = [b.slot, o, len]; o += len; return r; }) };
}

