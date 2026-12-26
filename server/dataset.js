// Solana as training data: every stored piece as a file of rows, built once and kept.
import { Worker } from 'node:worker_threads';
import { mkdirSync, existsSync, rmSync, createReadStream } from 'node:fs';
import { resolve } from 'node:path';
import { createGunzip } from 'node:zlib';
import { pipeline } from 'node:stream/promises';
import { config } from './config.js';
import { FIELDS } from '../lib/dataset.js';
const KEEP = 120, WAITING = 12; // files kept on disk, files waiting to be built

export class Dataset {
  constructor({ db, segments, log }) { Object.assign(this, { db, segments, log, dir: resolve(config.dataDir, 'dataset'), made: new Map(), making: new Map(), jobs: new Map(), read: new Map(), next: 0, line: Promise.resolve() }); rmSync(this.dir, { recursive: true, force: true }); mkdirSync(this.dir, { recursive: true }); }
  // One worker builds files, another answers questions, so neither waits for the other.
  worker(name) {
    if (this[name]) return this[name];
    const w = (this[name] = new Worker(new URL('./dataset-worker.js', import.meta.url), { resourceLimits: { maxOldGenerationSizeMb: 512 } })); w.unref();
    w.on('message', ({ id, ...r }) => { const j = this.jobs.get(id); this.jobs.delete(id); r.error ? j?.no(new Error(r.error)) : j?.ok(r); });
    const lost = (e) => { if (this[name] === w) this[name] = null; for (const [id, j] of this.jobs) if (j.name === name) { this.jobs.delete(id); j.no(e instanceof Error ? e : new Error('the worker stopped')); } };
    w.on('error', lost); w.on('exit', lost); return w;
  }
  ask(name, job) { const id = this.next++; return new Promise((ok, no) => { this.jobs.set(id, { name, ok, no }); this.worker(name).postMessage({ id, ...job }); }); }
  // The rows of one block that was just read. Asked again within a while, they are still here.
  async rows(b) {
    let r = this.read.get(b.slot); if (r) { this.read.delete(b.slot); } else r = this.ask('reader', { block: { slot: b.slot, blockhash: b.blockhash, transactions: b.transactions } }).then((x) => x.rows);
    this.read.set(b.slot, r); if (this.read.size > 40) this.read.delete(this.read.keys().next().value);
    try { return await r; } catch (e) { this.read.delete(b.slot); throw e; }
  }
  // The file of one piece, built when somebody first asks for it.
  async file(i) {
    const m = this.made.get(i); if (m && existsSync(m.path)) { this.made.delete(i); this.made.set(i, m); return m; }
    if (!this.making.has(i)) {
      if (this.making.size >= WAITING) return false;
      const run = this.line.then(() => this.build(i)); this.line = run.catch(() => {}); this.making.set(i, run.finally(() => this.making.delete(i)));
    }
    return this.making.get(i);
  }
  async build(i) {
    const s = await this.db.segments.findOne({ _id: i }, { projection: { offsets: 0 } }), bytes = s && await this.segments.bytes(i); if (!bytes) return null;
    const path = `${this.dir}/${i}.jsonl.gz`, r = await this.ask('builder', { bytes: new Uint8Array(bytes), path });
    const m = { path, piece: i, first_slot: s.first, last_slot: s.last, blocks: s.blocks, fingerprint: s.root, ...r }; this.made.set(i, m);
    for (const [k, x] of this.made) { if (this.made.size <= KEEP) break; this.made.delete(k); rmSync(x.path, { force: true }); }
    return m;
  }
  // The newest full file is made as soon as its piece exists, so nobody waits for it.
  async fresh() { const [s] = await this.list(1, true); if (s && s._id !== this.latest) { const m = await this.file(s._id); if (m) this.latest = s._id; } }
  // Full pieces, newest first. The two block starter pieces hold the same kind of rows in small.
  async list(n = 1000, full = false) { return this.db.segments.find(full ? { level: config.segmentLevel } : {}, { projection: { offsets: 0 } }).sort({ _id: -1 }).limit(n).toArray(); }
}

export function datasetRoutes(app, { S, limit, wrap }) {
  const site = config.siteUrl, cors = { 'access-control-expose-headers': 'x-rows, x-fingerprint, x-sha256' };
  app.get('/data/index.json', wrap(async (q, r) => {
    if (!S.ready) return r.status(503).json({ error: 'not ready' });
    r.json({ name: 'Solana, one row for every transaction', format: 'JSON lines, gzip', fields: Object.fromEntries(FIELDS), files: (await S.dataset.list()).map((s) => ({ url: `${site}/data/${s._id}.jsonl.gz`, piece: s._id, first_slot: s.first, last_slot: s.last, blocks: s.blocks, fingerprint: s.root })) });
  }));
  app.get(/^\/data\/(\d{1,9}|latest)\.jsonl(\.gz)?$/, limit(30), wrap(async (q, r) => {
    if (!S.ready) return r.status(503).json({ error: 'not ready' });
    const i = q.params[0] === 'latest' ? S.dataset.latest ?? (await S.dataset.list(1, true))[0]?._id : Number(q.params[0]), m = i === undefined ? null : await S.dataset.file(i);
    if (m === false) return r.status(503).set('retry-after', '20').json({ error: 'busy, try again in a moment' });
    if (!m) return r.status(404).json({ error: 'no such file' });
    r.set({ ...cors, 'x-rows': String(m.rows), 'x-fingerprint': m.fingerprint, 'x-sha256': m.sha256, ...(q.params[0] !== 'latest' && { 'cache-control': 'public, max-age=31536000, immutable' }), 'content-disposition': `attachment; filename="solana-${m.first_slot}-${m.last_slot}.jsonl${q.params[1] ?? ''}"` });
    if (q.params[1]) return r.type('application/gzip').sendFile(m.path, { cacheControl: false, dotfiles: 'allow' });
    r.type('application/x-ndjson'); if (q.method === 'HEAD') return r.end();
    await pipeline(createReadStream(m.path), createGunzip(), r).catch(() => {});
  }));
}
