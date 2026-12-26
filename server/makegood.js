// Pays miners for rounds they could not take part in. MAKE_GOOD names those rounds and how many times over to pay:
// 248-250x2 pays twice what each wallet missed, measured against the last round before them.
// Nothing is sent until the button on the private page is pressed. The link to that page is in the log.
// The list is written down once, before anything is sent, so the same rounds are never paid a second time.
import { randomBytes, timingSafeEqual } from 'node:crypto';
import { Long } from './db.js';
import { config } from './config.js';
import { dayOf, PAGE } from '../lib/payouts.js';

export function parse(text) {
  const m = /^(\d+)-(\d+)x([12])$/.exec(text.trim()); if (!m) throw new Error('MAKE_GOOD must look like 248-250x2');
  const [from, to, times] = m.slice(1).map(Number); if (!from || to < from || to - from > 11) throw new Error('MAKE_GOOD covers 1 to 12 rounds');
  return { from, to, times };
}

// before: the round everything is measured against. rounds: the ones that were missed. Returns [{ to, lamports }], largest first.
export function missed(before, rounds, { times, skip = () => false }) {
  const got = rounds.map((r) => new Map(r.accounts.map((a) => [a.to, BigInt(a.earned)])));
  return before.accounts.map(({ to, earned }) => ({ to, lamports: got.reduce((s, g) => { const d = BigInt(earned) - (g.get(to) ?? 0n); return s + (d > 0n ? d : 0n); }, 0n) * BigInt(times) }))
    .filter((r) => r.lamports > 0n && !skip(r.to)).sort((a, b) => (a.lamports > b.lamports ? -1 : a.lamports < b.lamports ? 1 : a.to < b.to ? -1 : 1));
}

export class MakeGood {
  constructor({ db, chain, epochs, payer, treasury, guard, what, dayLimit, log }) { Object.assign(this, { db, chain, epochs, payer, treasury, guard, what, dayLimit, log, id: `makegood:${what.from}-${what.to}` }); }

  async link() {
    const _id = `${this.id}:link`;
    await this.db.state.updateOne({ _id }, { $setOnInsert: { value: randomBytes(24).toString('hex') } }, { upsert: true });
    this.secret = (await this.db.state.findOne({ _id })).value;
    return `${config.siteUrl}/pay/${this.secret}`;
  }
  knows(key) { const a = Buffer.from(String(key ?? '')), b = Buffer.from(this.secret ?? ''); return b.length > 0 && a.length === b.length && timingSafeEqual(a, b); }
  press() { return this.db.state.updateOne({ _id: `${this.id}:go` }, { $setOnInsert: { at: new Date() } }, { upsert: true }); }
  pressed() { return this.db.state.findOne({ _id: `${this.id}:go` }); }
  // What the private page shows.
  async view() {
    const p = await this.db.state.findOne({ _id: this.id }), { from, to } = this.what;
    if (!p) { const rows = await this.list(); return { from, to, go: !!(await this.pressed()), wallets: rows.length, lamports: Number(rows.reduce((s, r) => s + r.lamports, 0n)), txs: [], problem: this.problem }; }
    const sent = await this.db.payments.find({ _id: { $regex: `^${this.id}:` }, status: 'done', tx: { $ne: null } }).toArray();
    return { from, to, go: true, done: !!p.done, wallets: p.pay.length + p.later.length, later: p.later.length, lamports: p.lamports, pages: Math.ceil(p.pay.length / PAGE), txs: sent.sort((a, b) => a._id.split(':')[2] - b._id.split(':')[2]).map((x) => x.tx) };
  }
  async list() {
    const { from, to, times } = this.what;
    const all = await this.db.epochs.find({ _id: { $gte: from - 1, $lte: to }, status: 'done' }, { projection: { accounts: 1 } }).sort({ _id: 1 }).toArray();
    if (all.length !== to - from + 2) throw new Error('not every one of those rounds is finished');
    return missed(all[0], all.slice(1), { times, skip: (w) => this.guard.refuses(w) });
  }

  // The list, written down inside the same turn that reads and uses up the daily limit.
  plan() {
    const _id = this.id, { times } = this.what;
    return this.epochs.alone(async () => {
      const old = await this.db.state.findOne({ _id }); if (old) return old;
      const rows = await this.list(), total = rows.reduce((s, r) => s + r.lamports, 0n);
      const t = await this.epochs.today(Date.now()), floor = await this.chain.rentMinimum();
      if (BigInt(Math.max(t.spent, t.sent)) + total > BigInt(this.dayLimit)) throw new Error('it does not fit in the daily limit, it will go out tomorrow');
      if (BigInt(await this.chain.balance(this.treasury.publicKey) - floor) < total) throw new Error('the treasury is too low');
      const has = await this.chain.balances(rows.map((r) => r.to));
      // A wallet that is still empty cannot take a small amount. It is added to what that wallet is owed.
      const fits = (r) => BigInt(has.get(r.to).lamports) + r.lamports >= BigInt(floor), text = (r) => ({ to: r.to, lamports: String(r.lamports) });
      await this.db.state.insertOne({ _id, kind: 'makegood', day: t.day ?? dayOf(Date.now()), times, lamports: Number(total), pay: rows.filter(fits).map(text), later: rows.filter((r) => !fits(r)).map(text), txs: [], created: new Date() });
      return this.db.state.findOne({ _id });
    });
  }

  // Adds to what a wallet is owed or was paid, once.
  async book(field, rows) {
    for (const r of rows) {
      await this.db.accounts.updateOne({ _id: r.to }, { $setOnInsert: { owed: Long.ZERO, paid: Long.ZERO, epoch: -1 } }, { upsert: true });
      await this.db.accounts.updateOne({ _id: r.to, credits: { $ne: this.id } }, { $inc: { [field]: Long.fromString(r.lamports) }, $push: { credits: this.id } });
    }
  }

  async run() {
    if (!(await this.pressed())) return null;
    let p; try { p = await this.plan(); this.problem = null; } catch (e) { this.problem = e.message; throw e; }
    const name = `${this.what.from} to ${this.what.to}`;
    if (p.done) return p;
    this.log(`make good for rounds ${name}: ${p.lamports / 1e9} SOL, ${p.pay.length} wallets now, ${p.later.length} added to what they are owed`);
    await this.book('owed', p.later);
    const txs = [];
    for (let i = 0; i * PAGE < p.pay.length; i++) {
      const rows = p.pay.slice(i * PAGE, (i + 1) * PAGE), { tx, skipped } = await this.payer.pay(`${p._id}:${i}`, rows, `replicators make good for rounds ${name}`);
      await this.book('owed', skipped.map((k) => rows[k])); await this.book('paid', rows.filter((_, k) => !skipped.includes(k)));
      if (tx) { txs.push(tx); this.log(`make good page ${i + 1}: ${rows.length - skipped.length} wallets, ${tx}`); }
    }
    await this.db.state.updateOne({ _id: p._id }, { $set: { txs, done: new Date() } });
    this.log(`make good for rounds ${name} is finished: ${txs.length} transactions`);
    return this.db.state.findOne({ _id: p._id });
  }
}
