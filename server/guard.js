// Finds phone farms and keeps them out. Every checked phone signs in with the certificate built into its chip. A real
// phone has its own, or shares one with a factory batch spread over the world. Many devices here behind one certificate
// are one phone or one copied certificate pretending to be many.
import { config } from './config.js';
const WEEK = 7 * 86_400_000;

// A phone that was turned away can be on file without a wallet. No wallet is never a wallet to refuse.
const named = (v) => typeof v === 'string' && v !== '' && v !== 'undefined' && v !== 'null';

// miners: [{ _id, payout, chip }]. Which certificates and wallets to refuse. A wallet is refused only when three or more of
// its devices are the farm's and none is anything else, so nobody can get a stranger refused by mining for them.
export function farms(miners, { limit, known = new Set() }) {
  const chips = new Map(); for (const m of miners) if (m.chip && m.recent !== false) chips.set(m.chip, (chips.get(m.chip) ?? 0) + 1);
  const bad = new Set([...known, ...[...chips].filter(([, n]) => n > limit).map(([c]) => c)]), wallets = new Map();
  for (const m of miners) if (named(m.payout)) { const w = wallets.get(m.payout) ?? { farm: 0, other: 0 }; bad.has(m.chip) ? w.farm++ : w.other++; wallets.set(m.payout, w); }
  return { chips: bad, wallets: new Set([...wallets].filter(([, w]) => w.farm >= 3 && !w.other).map(([a]) => a)), largest: Math.max(0, ...chips.values()), certificates: chips.size };
}

export class Guard {
  constructor({ db, log }) { Object.assign(this, { db, log, chips: new Set(), wallets: new Set(config.blockedWallets) }); }
  async load() { for (const b of await this.db.blocked.find().toArray()) if (named(b.value)) (b.kind === 'chip' ? this.chips : this.wallets).add(b.value); }
  refuses(payout, chip, before) { const wallet = (v) => named(v) && this.wallets.has(v), phone = (v) => named(v) && this.chips.has(v); return wallet(payout) || wallet(before?.payout) || phone(chip) || phone(before?.chip); }
  async sweep(hub) {
    await this.load();
    const rows = await this.db.miners.find({ chip: { $gt: '' } }, { projection: { payout: 1, chip: 1, seen: 1 } }).toArray(), old = Date.now() - WEEK;
    const pays = [...new Set(rows.map((m) => m.payout))].filter(named);
    const rest = pays.length ? await this.db.miners.find({ payout: { $in: pays }, chip: { $in: [null, ''] } }, { projection: { payout: 1 } }).toArray() : [];
    const f = farms([...rows.map((m) => ({ ...m, recent: m.seen > old })), ...rest], { limit: config.farmPhones, known: this.chips });
    const fresh = [...[...f.chips].filter((v) => !this.chips.has(v)).map((v) => ({ kind: 'chip', v })), ...[...f.wallets].filter((v) => !this.wallets.has(v)).map((v) => ({ kind: 'wallet', v }))];
    for (const { kind, v } of fresh) {
      const devices = rows.filter((m) => (kind === 'chip' ? m.chip : m.payout) === v).length;
      await this.db.blocked.updateOne({ _id: `${kind}:${v}` }, { $setOnInsert: { kind, value: v, devices, at: new Date() } }, { upsert: true });
      (kind === 'chip' ? this.chips : this.wallets).add(v);
      this.log(`guard: ${kind} ${v} refused, ${devices} devices`);
    }
    let sent = 0; for (const c of hub.conns.values()) if (this.refuses(c.payout, c.chip)) { c.ws.close(4001, 'this device cannot mine'); sent++; }
    if (sent || f.largest !== this.said) { this.said = f.largest; this.log(`guard: ${rows.length} checked phones on ${f.certificates} certificates, at most ${f.largest} on one, ${sent} sent away, ${this.chips.size} certificates and ${this.wallets.size} wallets refused`); }
    return { ...f, sent };
  }
}
