// Sends SOL from the treasury. Each payment is a row in `payments` and is made at most once,
// whatever crashes in between and whoever else is running.
import { transfer, memo } from './chain.js';

export class Payer {
  constructor({ db, chain, operator, treasury, log }) { Object.assign(this, { db, chain, operator, treasury, log }); }

  // rows: [{ to, lamports }]. Calling it again with the same id continues the first call.
  // Returns { tx, skipped }: rows that could not be paid, by position.
  async pay(id, rows, note) {
    await this.db.payments.updateOne({ _id: id }, { $setOnInsert: { rows: rows.map((r) => ({ to: r.to, lamports: String(r.lamports) })), memo: note, status: 'new', sig: null, skipped: [], tries: 0, created: new Date() } }, { upsert: true });
    for (;;) {
      const p = await this.db.payments.findOne({ _id: id });
      if (p.status === 'done') return { tx: p.tx ?? null, skipped: p.skipped };
      const same = { _id: id, status: 'new', sig: p.sig }; // only the state just read may be changed
      const live = p.rows.map((r, i) => ({ ...r, i, lamports: Number(r.lamports) })).filter((r) => !p.skipped.includes(r.i));
      const finish = (set) => this.db.payments.updateOne(same, { $set: { status: 'done', done: new Date(), ...set } });
      if (!live.length) { await finish({ tx: null }); continue; }
      const floor = await this.chain.rentMinimum();
      if (!p.sig) {
        const left = await this.chain.balance(this.treasury.publicKey) - live.reduce((s, r) => s + r.lamports, 0);
        if (left < 0 || (left > 0 && left < floor)) { this.log(`payment ${id}: the treasury is too low, kept as owed`); await finish({ tx: null, skipped: p.rows.map((_, i) => i) }); continue; }
      }
      const r = await this.chain.sendOnce(p, [memo(p.memo), ...live.map((x) => transfer(this.treasury.publicKey, x.to, x.lamports))], [this.operator, this.treasury],
        async (x) => (await this.db.payments.updateOne(same, { $set: x })).modifiedCount === 1, { units: 30_000 + 600 * live.length });
      if (!r.failed) { await this.db.payments.updateOne({ _id: id, sig: r.sig }, { $set: { status: 'done', tx: r.sig, done: new Date() } }); continue; }
      // A wallet emptied since the list was made cannot take less than the minimum. Only that one is left out.
      const now = await this.chain.balances(live.map((x) => x.to));
      const bad = live.filter((x) => { const b = now.get(x.to); return b.lamports + x.lamports < floor; }).map((x) => x.i);
      const giveUp = !bad.length && p.tries >= 4;
      if (giveUp) this.log(`payment ${id} refused: ${r.failed}`);
      await this.db.payments.updateOne(same, { $set: { sig: null, last: null, skipped: giveUp ? p.rows.map((_, i) => i) : [...p.skipped, ...bad] }, $inc: { tries: bad.length ? 0 : 1 } });
      if (!bad.length) await new Promise((x) => setTimeout(x, 1000));
    }
  }
}
