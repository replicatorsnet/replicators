// One epoch: a new seed on chain, question every copy, publish and record the results, pay.
// Each step is written down before the next, so a restart at any point continues correctly.
// First payments run beside it. Both draw on the same daily limit.
import { randomUUID } from 'node:crypto';
import { config, proofParams, minerEpochLimit } from './config.js';
import { Long } from './db.js';
import { splitEpoch, boostOf, heldOf, payoutTree, proofsRoot, epochBudget, dayOf, PAGE } from '../lib/payouts.js';
import { hex, unhex } from '../lib/bytes.js';
import { CURVE } from '../lib/fee-program.js';

const TIERS = config.boosts.map(([coins, boost]) => [String(BigInt(coins) * 10n ** BigInt(CURVE.decimals)), boost]);

export const pageMemo = (epoch, page) => `replicators epoch ${epoch} page ${page}`;
const WELCOME_MEMO = 'replicators first payment';

export class Epochs {
  constructor({ db, chain, hub, operator, treasury, payer, log }) { Object.assign(this, { db, chain, hub, operator, treasury, payer, log, turn: Promise.resolve() }); }
  // The daily limit is read and used up in one go.
  alone(fn) { const r = this.turn.then(fn); this.turn = r.catch(() => {}); return r; }

  async setup() {
    const cfg = await this.chain.config();
    if (cfg) { if (cfg.authority !== this.operator.publicKey.toBase58()) throw new Error('the program belongs to another operator wallet'); return; }
    await this.chain.send(this.chain.program.initialize(this.operator.publicKey, config.minEpochSlots), [this.operator]);
    this.log('program set up');
  }

  // What today has promised (spent) and what today has sent or is sending (sent).
  async today(now) {
    const day = dayOf(now);
    const sum = async (c, match, field) => Number((await this.db[c].aggregate([{ $match: match }, { $group: { _id: null, n: { $sum: `$${field}` } } }]).next())?.n ?? 0);
    const welcome = await sum('welcomes', { day, status: { $in: ['sending', 'paid'] } }, 'lamports');
    const extra = await sum('state', { kind: 'makegood', day }, 'lamports');
    return { day, welcome, spent: welcome + extra + await sum('epochs', { day }, 'spent'), sent: welcome + extra + await sum('epochs', { day }, 'sent') };
  }
  // Promised to first payments that have not left the treasury yet.
  async unsentWelcomes() { return Number((await this.db.welcomes.aggregate([{ $match: { status: 'sending' } }, { $group: { _id: null, n: { $sum: '$lamports' } } }]).next())?.n ?? 0); }

  // Finishes whatever an earlier process left behind.
  async resume() {
    for (const e of await this.db.epochs.find({ status: { $ne: 'done' } }).sort({ _id: 1 }).toArray()) {
      if (e.status === 'opening' || e.status === 'open') {
        if (e.status === 'opening' && (!e.openTx || await this.chain.outcome(e.openTx, e.openLast) !== 'ok')) { await this.db.epochs.deleteOne({ _id: e._id }); continue; }
        await this.write(e._id, [], await this.chain.config()); // interrupted before the answers were kept
      }
      await this.settle(e._id);
    }
  }

  async run() {
    if (!this.hub.copiesOnline()) return null;
    const cfg = await this.chain.config(), i = cfg.nextEpoch, P = this.chain.program;
    if (cfg.lastOpenSlot && (await this.chain.slot()) < cfg.lastOpenSlot + cfg.minEpochSlots) return null;
    await this.db.epochs.insertOne({ _id: i, status: 'opening', created: new Date() });
    await this.chain.send(P.advertise(this.operator.publicKey), [this.operator], { onSigned: (openTx, openLast) => this.db.epochs.updateOne({ _id: i }, { $set: { openTx, openLast } }) });
    let open;
    for (let t = 0; t < 20 && (open = await this.chain.config()).nextEpoch !== i + 1; t++) await new Promise((r) => setTimeout(r, 300));
    await this.db.epochs.updateOne({ _id: i }, { $set: { status: 'open', slot: open.lastOpenSlot, seed: hex(open.seed) } });
    const results = await this.hub.challenge(i, open.seed);
    await this.write(i, results, open);
    await this.settle(i);
    await this.hub.prune(i);
    return i;
  }

  // Reads the coins in every payout wallet and sets each miner's boost. Starts once the token is on the site.
  // A failed read keeps what the last round saw, so it can never stop a round.
  async boosts(i, rows) {
    const token = config.tokenCa; if (!token || !rows.length) return null;
    const last = await this.db.epochs.findOne({ _id: i - 1, 'params.token': token }, { projection: { 'miners.payout': 1, 'miners.coins': 1 } });
    const before = new Map((last?.miners ?? []).map((m) => [m.payout, m.coins]));
    let now = before;
    try { now = await this.chain.coins([...new Set(rows.map((m) => m.payout))], token); } catch (e) { this.log(`coins could not be read, the last round's are used: ${e.message}`); }
    for (const m of rows) { m.coins = now.get(m.payout) ?? '0'; m.boost = boostOf(heldOf(m.coins, before.get(m.payout)), TIERS); }
    return token;
  }

  write(i, results, open) { return this.alone(() => this.#write(i, results, open)); }
  async #write(i, results, open) {
    const now = Date.now(), t = await this.today(now);
    const balance = await this.chain.balance(this.treasury.publicKey), floor = await this.chain.rentMinimum();
    const old = await this.db.accounts.find({ owed: { $gt: 0 } }).toArray();
    const owedAll = old.reduce((s, a) => s + BigInt(a.owed), 0n);
    const free = BigInt(balance - floor - await this.unsentWelcomes()) - owedAll;
    const rule = { dayLimit: config.dayLimit, spentToday: t.spent, treasury: String(free > 0n ? free : 0n), now, epochMs: config.epochSeconds * 1000 };
    const budget = epochBudget({ ...rule, treasury: BigInt(rule.treasury) }), most = minerEpochLimit();

    const miners = new Map();
    for (const r of results) {
      const m = miners.get(r.miner) ?? { id: r.miner, payout: r.payout, verified: r.verified, bytes: 0 };
      if (r.check === 0) m.bytes += r.bytes;
      miners.set(r.miner, m);
    }
    const rows = [...miners.values()];
    const token = await this.boosts(i, rows);
    const earned = splitEpoch(rows, budget, config.phoneShareBps, most);
    const acc = new Map(old.map((a) => [a._id, { before: BigInt(a.owed), earned: 0n }]));
    for (const m of rows) {
      m.earned = earned.get(m.id) ?? 0n;
      const a = acc.get(m.payout) ?? { before: 0n, earned: 0n };
      a.earned += m.earned;
      acc.set(m.payout, a);
    }
    // Pay every balance large enough for its wallet, oldest debts and largest first, inside today's limit.
    const list = [...acc].map(([to, a]) => ({ to, due: a.before + a.earned })).filter((a) => a.due > 0n).sort((a, b) => (a.due > b.due ? -1 : a.due < b.due ? 1 : a.to < b.to ? -1 : 1));
    const wallets = await this.chain.balances(list.map((a) => a.to));
    let room = BigInt(Math.min(config.dayLimit - t.sent, balance - floor));
    const pay = [];
    for (const { to, due } of list) {
      const has = wallets.get(to).lamports;
      if (due < BigInt(has >= floor ? config.minPayout : Math.max(floor - has, config.minPayout)) || due > room) continue;
      room -= due;
      pay.push({ to, lamports: due });
    }
    const paid = new Map(pay.map((p) => [p.to, p.lamports])), tree = payoutTree(i, pay);
    await this.db.epochs.updateOne({ _id: i }, { $set: {
      status: 'proven', slot: open.lastOpenSlot, seed: hex(open.seed), treasury: this.treasury.publicKey.toBase58(),
      params: { ...proofParams(), phoneShareBps: config.phoneShareBps, phonesPerWallet: config.phonesPerWallet, minerLimit: most, pageSize: PAGE, ...(token && { token, boosts: TIERS }) }, rule, budget: String(budget), results,
      miners: rows.map((m) => ({ miner: m.id, payout: m.payout, verified: m.verified, bytes: m.bytes, earned: String(m.earned), ...(token && { coins: String(m.coins), boost: m.boost }) })),
      accounts: [...acc].filter(([to, a]) => a.earned > 0n || paid.has(to)).map(([to, a]) => ({ to, before: String(a.before), earned: String(a.earned), paid: String(paid.get(to) ?? 0n) })),
      proofsRoot: hex(proofsRoot(i, results)), payoutsRoot: hex(tree.root), total: String(tree.total), pages: tree.pages.length,
      day: t.day, spent: Number([...acc.values()].reduce((s, a) => s + a.earned, 0n)), sent: Number(tree.total), recorded: new Date(),
    } });
  }

  async settle(i) {
    const e = await this.db.epochs.findOne({ _id: i }), P = this.chain.program;
    if (e.status === 'proven') {
      // The filter makes this safe to repeat.
      if (e.accounts.length) await this.db.accounts.bulkWrite(e.accounts.flatMap((a) => [
        { updateOne: { filter: { _id: a.to }, update: { $setOnInsert: { owed: Long.ZERO, paid: Long.ZERO, epoch: -1 } }, upsert: true } },
        { updateOne: { filter: { _id: a.to, epoch: { $lt: i } }, update: { $inc: { owed: Long.fromString(String(BigInt(a.earned) - BigInt(a.paid))), paid: Long.fromString(a.paid) }, $set: { epoch: i } } } },
      ]));
      const waits = async () => { const c = await this.chain.config(); return c.open && c.nextEpoch === i + 1; };
      if (await waits()) await this.chain.send(P.record(this.operator.publicKey, i, unhex(e.proofsRoot), unhex(e.payoutsRoot), BigInt(e.total), e.accounts.filter((a) => a.paid !== '0').length), [this.operator], { onSigned: (recordTx) => this.db.epochs.updateOne({ _id: i }, { $set: { recordTx } }) })
        .catch(async (x) => { if (await waits()) throw x; });
      await this.db.epochs.updateOne({ _id: i }, { $set: { status: 'paying' } });
    }
    const tree = payoutTree(i, e.accounts.filter((a) => a.paid !== '0').map((a) => ({ to: a.to, lamports: BigInt(a.paid) })));
    const paidTo = new Map(), back = [];
    const page = async (p) => {
      const rows = tree.pages[p], { tx, skipped } = await this.payer.pay(`epoch:${i}:${p}`, rows, pageMemo(i, p));
      for (const k of skipped) {
        const { to, lamports } = rows[k], v = Long.fromString(String(lamports));
        await this.db.accounts.updateOne({ _id: to, returned: { $ne: i } }, { $inc: { owed: v, paid: v.negate() }, $push: { returned: { $each: [i], $slice: -50 } } });
        back.push(to);
      }
      rows.forEach((r, k) => skipped.includes(k) || paidTo.set(r.to, { lamports: String(r.lamports), tx }));
      await this.db.epochs.updateOne({ _id: i }, { $set: { [`payTxs.${p}`]: tx } });
    };
    for (let p = 0; p < tree.pages.length; p += 8) await Promise.all(tree.pages.slice(p, p + 8).map((_, k) => page(p + k)));
    await this.db.epochs.updateOne({ _id: i }, { $set: { status: 'done', done: new Date(), returned: back } });
    if (back.length) this.log(`epoch ${i}: ${back.length} wallets could not be paid, the amounts stay owed`);
    const owed = new Map((await this.db.accounts.find({ _id: { $in: e.miners.map((m) => m.payout) } }).toArray()).map((a) => [a._id, String(a.owed)]));
    for (const m of e.miners) this.hub.tell(m.miner, { type: 'epoch', epoch: i, passed: m.bytes > 0, bytes: m.bytes, earned: m.earned, ...(m.boost > 10_000 && { boost: m.boost }), owed: owed.get(m.payout) ?? '0', payment: paidTo.get(m.payout) ?? null });
    if (e.results.length) this.log(`epoch ${i}: ${e.results.filter((r) => !r.check).length} of ${e.results.length} copies proven, ${[...paidTo.values()].reduce((s, x) => s + Number(x.lamports), 0) / 1e9} SOL to ${paidTo.size} wallets`);
  }

  // First payments, a few seconds after a miner's first copy is accepted.
  async welcome() {
    await this.alone(() => this.#pickWelcomes());
    for (const batch of await this.db.welcomes.distinct('batch', { status: 'sending' })) {
      const rows = await this.db.welcomes.find({ batch }).sort({ _id: 1 }).toArray();
      const { tx, skipped } = await this.payer.pay(`first:${batch}`, rows.map((w) => ({ to: w._id, lamports: w.lamports })), WELCOME_MEMO);
      for (const [k, w] of rows.entries()) {
        const paid = !skipped.includes(k);
        const r = await this.db.welcomes.updateOne({ _id: w._id, status: 'sending' }, { $set: paid ? { status: 'paid', tx, paid: new Date() } : { status: 'missed' } });
        if (paid && r.modifiedCount) this.hub.tell(w.miner, { type: 'first-payment', lamports: String(w.lamports), tx });
      }
      if (tx) this.log(`first payment to ${rows.length - skipped.length} new wallets: ${tx}`);
    }
  }
  async #pickWelcomes() {
    const fresh = await this.db.welcomes.find({ status: 'new' }).sort({ created: 1 }).limit(PAGE).toArray();
    if (!fresh.length) return;
    const amount = await this.chain.rentMinimum(), t = await this.today(Date.now());
    const free = await this.chain.balance(this.treasury.publicKey) - amount - await this.unsentWelcomes();
    if (free < amount) return; // they wait until the treasury has money
    const n = Math.floor(Math.min(config.welcomeDayLimit - t.welcome, config.dayLimit - Math.max(t.spent, t.sent), free) / amount);
    const go = [], no = [], ips = new Map();
    for (const w of fresh) {
      if (!w.verified) {
        if (!ips.has(w.ip)) ips.set(w.ip, await this.db.welcomes.countDocuments({ ip: w.ip, verified: false, status: { $in: ['sending', 'paid'] } }));
        if (ips.get(w.ip) >= config.welcomePerIp) { no.push(w._id); continue; }
      }
      if (go.length >= n) break; // today's part is used up, they are next in line tomorrow
      if (!w.verified) ips.set(w.ip, ips.get(w.ip) + 1);
      go.push(w._id);
    }
    if (no.length) await this.db.welcomes.updateMany({ _id: { $in: no }, status: 'new' }, { $set: { status: 'missed' } });
    if (go.length) await this.db.welcomes.updateMany({ _id: { $in: go }, status: 'new' }, { $set: { status: 'sending', batch: randomUUID(), day: t.day, lamports: amount } });
  }
}
