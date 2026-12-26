// Turns a stored block into the answer a Solana RPC gives for getBlock.
// A segment keeps signed transactions, not what happened when they ran, so meta,
// blockTime and blockHeight are null, which the RPC format allows.
import { encode } from './base58.js';

export class RpcError extends Error { constructor(code, message, data) { super(message); this.code = code; this.data = data; } }

function reader(raw) {
  let o = 0;
  const take = (n) => { if (o + n > raw.length) throw new Error('transaction cut short'); const v = raw.subarray(o, o + n); o += n; return v; };
  const u8 = () => take(1)[0];
  const short = () => { let v = 0, s = 0, c; do { c = u8(); v |= (c & 127) << s; s += 7; } while (c & 128); return v; };
  return { take, u8, short, u16: () => take(2).readUInt16LE(0), u32: () => take(4).readUInt32LE(0), at: () => o };
}
const times = (n, fn) => Array.from({ length: n }, fn);

export function versionOf(raw) {
  if (raw[0] === 0x81) return 1; // version 1 starts with its version, older ones with a signature count
  const r = reader(raw); r.take(64 * r.short());
  const b = r.u8();
  return b & 128 ? b & 127 : 'legacy';
}
export function signaturesOf(raw) {
  if (raw[0] === 0x81) { const n = raw[1], from = raw.length - 64 * n; return times(n, (_, i) => encode(raw.subarray(from + 64 * i, from + 64 * (i + 1)))); }
  const r = reader(raw); return times(r.short(), () => encode(r.take(64)));
}
// The same few hundred addresses come up again and again.
const known = new Map();
function address(b) { const k = b.latin1Slice(); let s = known.get(k); if (!s) { if (known.size > 50_000) known.clear(); known.set(k, (s = encode(b))); } return s; }
// With `bytes` every instruction also carries its data as it is.
export function transactionJson(raw, { bytes = false } = {}) {
  const r = reader(raw), signatures = signaturesOf(raw), version = versionOf(raw);
  const header = () => { const [a, b, c] = r.take(3); return { numRequiredSignatures: a, numReadonlySignedAccounts: b, numReadonlyUnsignedAccounts: c }; };
  const key = () => address(r.take(32));
  const step = (programIdIndex, accounts, d) => ({ programIdIndex, accounts, data: encode(d), stackHeight: 1, ...(bytes && { bytes: d }) });
  if (version === 1) {
    r.u8(); const h = header(), mask = r.u32(), recentBlockhash = key(), n = r.u8(), accountKeys = times(r.u8(), () => null).map(key);
    const pick = (bit) => (mask >>> bit & 1 ? r.u32() : null);
    if (mask >>> 5) throw new Error('unknown transaction setting');
    const transactionConfig = { priorityFee: mask & 1 ? r.u32() + r.u32() * 2 ** 32 : null, computeUnitLimit: pick(2), loadedAccountsDataSizeLimit: pick(3), heapSize: pick(4) };
    const heads = times(n, () => ({ programIdIndex: r.u8(), accounts: r.u8(), data: r.u16() }));
    const instructions = heads.map((x) => step(x.programIdIndex, [...r.take(x.accounts)], r.take(x.data)));
    return { signatures, message: { header: h, accountKeys, recentBlockhash, instructions, transactionConfig } };
  }
  r.take(64 * r.short());
  if (version !== 'legacy') r.u8();
  const h = header(), accountKeys = times(r.short(), key), recentBlockhash = key();
  const instructions = times(r.short(), () => step(r.u8(), [...r.take(r.short())], r.take(r.short())));
  const message = { header: h, accountKeys, recentBlockhash, instructions };
  if (version !== 'legacy') message.addressTableLookups = times(r.short(), () => ({ accountKey: key(), writableIndexes: [...r.take(r.short())], readonlyIndexes: [...r.take(r.short())] }));
  return { signatures, message };
}
