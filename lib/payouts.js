// Who gets what. Integer maths only, so every checker lands on the same lamport.
import bs58 from 'bs58';
import { sha256, u32, u64 } from './bytes.js';
export const PAGE = 16; // transfers in one transaction

// rows: [{ id, bytes, verified }]. Pay follows bytes proven, so splitting one disk
// across many identities earns nothing extra. Verified phones have their own share.
// Nobody earns more than `most` in one epoch; what that holds back stays in the treasury.
// boost, in 1/10,000, is what the payout wallet's coins add. It moves shares inside the same budget and raises
// that miner's own limit with it. The budget never depends on it.
export function splitEpoch(rows, budget, phoneBps, most) {
  budget = BigInt(budget);
  const weight = (r) => BigInt(r.bytes) * BigInt(r.boost ?? 10_000), sum = (a) => a.reduce((x, r) => x + weight(r), 0n);
  const phones = rows.filter((r) => r.verified && r.bytes > 0), open = rows.filter((r) => !r.verified && r.bytes > 0);
  let phonePot = (budget * BigInt(phoneBps)) / 10_000n, openPot = budget - phonePot;
  if (!phones.length) { openPot = budget; phonePot = 0n; }
  if (!open.length) { phonePot = budget; openPot = 0n; }
  const out = new Map();
  for (const [group, pot] of [[phones, phonePot], [open, openPot]]) {
    const total = sum(group);
    if (total) for (const r of group) { const v = (pot * weight(r)) / total, cap = most === undefined ? v : (BigInt(most) * BigInt(r.boost ?? 10_000)) / 10_000n; out.set(r.id, v > cap ? cap : v); }
  }
  return out;
}

// Which checked phones draw from the phone share. phones: [{ id, payout, net, chip }], longest connected first.
// At most `limit` for one wallet, for one internet connection and for one phone certificate. Places go round the
// wallets one at a time, so a wallet with many phones cannot take the places of others next to it.
export function phonesCounted(phones, limit) {
  const wallets = new Map(), nets = new Map(), chips = new Map(), counted = new Set();
  const ranked = phones.map((p, at) => { const rank = wallets.get(p.payout) ?? 0; wallets.set(p.payout, rank + 1); return { ...p, at, rank }; }).filter((p) => p.rank < limit).sort((a, b) => a.rank - b.rank || a.at - b.at);
  for (const p of ranked) { const n = nets.get(p.net) ?? 0, c = p.chip === undefined ? 0 : chips.get(p.chip) ?? 0; if (n < limit && c < limit) { nets.set(p.net, n + 1); if (p.chip !== undefined) chips.set(p.chip, c + 1); counted.add(p.id); } }
  return counted;
}

// tiers: [[coins in the smallest unit, boost]], smallest first. The highest one reached counts.
export const boostOf = (held, tiers = []) => tiers.reduce((b, [need, boost]) => (BigInt(held ?? 0) >= BigInt(need) ? boost : b), 10_000);
// Coins count once they were there in two rounds in a row, so the same coins cannot serve two wallets.
export const heldOf = (now, before) => { const a = BigInt(now ?? 0), b = BigInt(before ?? 0); return a < b ? a : b; };

export function payoutTree(epoch, payouts) {
  // payouts: [{ to: base58, lamports: BigInt }], sorted by address, one row per address
  const rows = [...payouts].sort((a, b) => (a.to < b.to ? -1 : a.to > b.to ? 1 : 0));
  for (let i = 1; i < rows.length; i++) if (rows[i].to === rows[i - 1].to) throw new Error('address listed twice');
  const pages = [];
  for (let i = 0; i < rows.length; i += PAGE) pages.push(rows.slice(i, i + PAGE));
  const total = rows.reduce((s, r) => s + r.lamports, 0n);
  if (!pages.length) return { pages, total, root: new Uint8Array(32) };
  let level = pages.map((p, i) => sha256(Buffer.from([2]), u64(epoch), u32(i), ...p.flatMap((r) => [bs58.decode(r.to), u64(r.lamports)])));
  while (Math.log2(level.length) % 1) level.push(new Uint8Array(32));
  while (level.length > 1) {
    const up = [];
    for (let i = 0; i < level.length; i += 2) up.push(sha256(Buffer.from([3]), level[i], level[i + 1]));
    level = up;
  }
  return { pages, total, root: level[0] };
}

// One leaf per proof result, so the committed root pins every pass and fail.
export function proofsRoot(epoch, results) {
  let level = results.map((r) => sha256(Buffer.from([4]), u64(epoch), bs58.decode(r.miner), u64(r.segment), Buffer.from(r.sealedRoot, 'hex'), Buffer.from(r.proofHash, 'hex'), Buffer.from([r.check])));
  if (!level.length) return new Uint8Array(32);
  while (level.length > 1) {
    const up = [];
    for (let i = 0; i < level.length; i += 2) up.push(sha256(Buffer.from([5]), level[i], level[i + 1] ?? level[i]));
    level = up;
  }
  return level[0];
}

// How much an epoch may hand out. The day's limit is a tap, not a bucket:
//   the part of today's limit still unspent, over the epochs left today,
//   but never more than twice an even slice, so an idle morning cannot turn into one huge payout,
//   and never more than a day's slice of the treasury, so a small treasury slows down instead of emptying.
export function epochBudget({ dayLimit, spentToday, treasury, now, epochMs }) {
  const perDay = BigInt(Math.max(1, Math.floor(86_400_000 / epochMs)));
  const left = BigInt(Math.max(1, Math.ceil((86_400_000 - (now % 86_400_000)) / epochMs)));
  const limit = BigInt(dayLimit), rest = limit - BigInt(spentToday);
  if (rest <= 0n || treasury <= 0n) return 0n;
  return [rest / left, (limit * 2n) / perDay, BigInt(treasury) / perDay].reduce((a, b) => (b < a ? b : a));
}
export const dayOf = (ms) => new Date(ms).toISOString().slice(0, 10);
