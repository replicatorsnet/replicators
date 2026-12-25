// What the pages read from the database.
export const PER = 24;
export async function lastPayments(S, n = 8) {
  const list = await S.db.payments.find({ status: 'done', tx: { $ne: null } }).sort({ done: -1 }).limit(n).toArray();
  return list.flatMap((p) => p.rows.filter((_, i) => !p.skipped.includes(i)).map((x) => ({ to: x.to, lamports: x.lamports, tx: p.tx, at: p.done, round: roundOf(p._id) || null, first: p._id.startsWith('first:') }))).slice(0, n);
}
const roundOf = (id) => { const m = /^epoch:(\d+):/.exec(id); return m ? Number(m[1]) : null; };

// Pieces of history that miners hold right now, newest first, with who holds them.
export async function pieces(S, page = 1) {
  const r = await S.db.copies.aggregate([
    { $match: { state: 'active', miner: { $in: S.hub.here() } } }, { $group: { _id: '$segment', n: { $sum: 1 }, miners: { $push: '$miner' } } },
    { $set: { miners: { $slice: ['$miners', 6] } } },
    { $sort: { _id: -1 } }, { $facet: { rows: [{ $skip: (page - 1) * PER }, { $limit: PER }], all: [{ $count: 'n' }] } },
  ]).next();
  const rows = r?.rows ?? [], total = r?.all[0]?.n ?? 0;
  const [segs, miners] = await Promise.all([
    S.db.segments.find({ _id: { $in: rows.map((x) => x._id) } }, { projection: { offsets: 0 } }).toArray(),
    S.db.miners.find({ _id: { $in: [...new Set(rows.flatMap((x) => x.miners))] } }).toArray()]);
  const seg = new Map(segs.map((s) => [s._id, s])), pay = new Map(miners.map((m) => [m._id, m.payout]));
  return { total, page, pages: Math.max(1, Math.ceil(total / PER)), rows: rows.filter((x) => seg.has(x._id)).map((x) => ({ ...seg.get(x._id), copies: x.n, by: [...new Set(x.miners.map((m) => pay.get(m)).filter(Boolean))] })) };
}
export async function rounds(S, n = 10) {
  return S.db.epochs.aggregate([{ $match: { _id: { $gt: 0 }, status: { $in: ['paying', 'done'] }, 'results.check': 0 } }, { $sort: { _id: -1 } }, { $limit: n },
    { $project: { created: 1, total: 1, seed: 1, copies: { $size: '$results' }, proven: { $size: { $filter: { input: '$results', cond: { $eq: ['$$this.check', 0] } } } }, wallets: { $size: { $filter: { input: '$accounts', cond: { $ne: ['$$this.paid', '0'] } } } } } }]).toArray();
}
export async function round(S, n) {
  const e = await S.db.epochs.findOne({ _id: n });
  if (!e) return null;
  const [newer, newest, segs] = await Promise.all([
    S.db.epochs.findOne({ _id: n + 1, status: { $in: ['paying', 'done'] } }, { projection: { _id: 1 } }),
    S.db.epochs.find({}, { projection: { _id: 1 } }).sort({ _id: -1 }).limit(1).next(),
    S.db.segments.find({ _id: { $in: [...new Set((e.results ?? []).map((r) => r.segment))] } }, { projection: { offsets: 0 } }).toArray()]);
  const older = n > 1 && await S.db.epochs.findOne({ _id: n - 1, status: { $in: ['paying', 'done'] } }, { projection: { _id: 1 } });
  return { ...e, older: !!older, newer: !!newer, newest: newest._id, segs: new Map(segs.map((s) => [s._id, s])) };
}
export async function person(S, at) {
  const [a, w, miners, list] = await Promise.all([
    S.db.accounts.findOne({ _id: at }), S.db.welcomes.findOne({ _id: at, status: 'paid' }), S.db.miners.find({ payout: at }).sort({ joined: 1 }).limit(50).toArray(),
    S.db.payments.find({ 'rows.to': at, status: 'done', tx: { $ne: null } }).sort({ done: -1 }).limit(100).toArray()]);
  const here = new Set(S.hub.here()), copies = await S.db.copies.find({ miner: { $in: miners.map((m) => m._id).filter((m) => here.has(m)) }, state: 'active' }).toArray();
  const segs = new Map((await S.db.segments.find({ _id: { $in: copies.map((c) => c.segment) } }, { projection: { offsets: 0 } }).toArray()).map((s) => [s._id, s]));
  return { at, paid: BigInt(a?.paid ?? 0) + BigInt(w?.lamports ?? 0), owed: BigInt(a?.owed ?? 0), joined: miners[0]?.joined,
    phones: miners.map((m) => ({ id: m._id, joined: m.joined, online: S.hub.conns.has(m._id), pieces: copies.filter((c) => c.miner === m._id).map((c) => segs.get(c.segment)).filter(Boolean) })),
    payments: list.flatMap((p) => { const i = p.rows.findIndex((r) => r.to === at); return p.skipped.includes(i) ? [] : [{ lamports: p.rows[i].lamports, tx: p.tx, at: p.done, round: roundOf(p._id) || null, first: p._id.startsWith('first:') }]; }) };
}
