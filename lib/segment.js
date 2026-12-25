// A segment is a run of real Solana blocks in a fixed byte layout, so anyone who
// fetches the same slots from any Solana RPC gets the same bytes and the same root.
//
//   "SOLSEG1\0" | block count u32
//   per block: slot u64 | parent slot u64 | blockhash 32 | previous blockhash 32
//              | transaction count u32 | (length u32 | signed wire transaction)*
//   zero padding to 1024 * 2^level bytes
import bs58 from 'bs58';
import { createPublicKey, verify as edVerify } from 'node:crypto';
import { u32, u64 } from './bytes.js';
import { NODE } from './core.js';

const MAGIC = Buffer.from('SOLSEG1\0');
export const sizeOf = (level) => NODE * 2 ** level;

export function encodeBlock(slot, b) {
  const out = [u64(slot), u64(b.parentSlot), bs58.decode(b.blockhash), bs58.decode(b.previousBlockhash), u32(b.transactions.length)];
  for (const t of b.transactions) {
    const [data, enc] = t.transaction;
    if (enc !== 'base64') throw new Error('expected base64 transactions');
    const raw = Buffer.from(data, 'base64');
    out.push(u32(raw.length), raw);
  }
  return Buffer.concat(out);
}

export function packSegment(blocks, level) {
  const body = Buffer.concat([MAGIC, u32(blocks.length), ...blocks]);
  if (body.length > sizeOf(level)) throw new Error('segment overflow');
  const out = new Uint8Array(sizeOf(level));
  out.set(body);
  return out;
}

export function decodeSegment(bytes) {
  const b = Buffer.from(bytes.buffer, bytes.byteOffset, bytes.length);
  if (!b.subarray(0, 8).equals(MAGIC)) throw new Error('not a segment');
  let o = 8;
  const n32 = () => { const v = b.readUInt32LE(o); o += 4; return v; };
  const n64 = () => { const v = Number(b.readBigUInt64LE(o)); o += 8; return v; };
  const take = (n) => { if (o + n > b.length) throw new Error('segment cut short'); const v = b.subarray(o, o + n); o += n; return v; };
  const blocks = [];
  for (let i = n32(); i > 0; i--) {
    const slot = n64(), parentSlot = n64();
    const blockhash = bs58.encode(take(32)), previousBlockhash = bs58.encode(take(32));
    const transactions = [];
    for (let k = n32(); k > 0; k--) transactions.push(take(n32()));
    blocks.push({ slot, parentSlot, blockhash, previousBlockhash, transactions });
  }
  for (let i = o; i < b.length; i++) if (b[i]) throw new Error('data after the last block');
  return blocks;
}

// Fetches blocks from `from` until the next one no longer fits.
export async function buildSegment(rpc, from, level, { maxSlot = Infinity, onBlock, parallel = 4 } = {}) {
  const limit = sizeOf(level) - 12;
  const blocks = [], slots = [];
  let used = 0, cursor = from;
  while (cursor <= maxSlot) {
    const end = Math.min(maxSlot, cursor + 499);
    const list = await rpc.blocks(cursor, end);
    for (let i = 0; i < list.length; i += parallel) {
      const got = await Promise.all(list.slice(i, i + parallel).map(async (s) => [s, encodeBlock(s, await rpc.block(s))]));
      for (const [s, enc] of got) {
        if (used + enc.length > limit) {
          if (!blocks.length) throw new Error(`block ${s} is larger than a level ${level} segment`);
          return { bytes: packSegment(blocks, level), first: slots[0], last: slots.at(-1), blocks: blocks.length, next: s, used: used + 12 };
        }
        blocks.push(enc); slots.push(s); used += enc.length;
        onBlock?.(s, used / limit);
      }
    }
    cursor = end + 1;
  }
  return null; // not enough finalized blocks yet
}

// Rebuilds a segment from its slot range, for checking against another RPC.
export async function rebuildSegment(rpc, first, last, level, parallel = 4) {
  const slots = [];
  for (let c = first; c <= last; c += 500) slots.push(...await rpc.blocks(c, Math.min(last, c + 499)));
  const blocks = [];
  for (let i = 0; i < slots.length; i += parallel)
    blocks.push(...await Promise.all(slots.slice(i, i + parallel).map(async (s) => encodeBlock(s, await rpc.block(s)))));
  return packSegment(blocks, level);
}

// Proof that needs no RPC: every transaction carries its sender's ed25519 signatures,
// and each block names the hash of the one before it.
export function auditSegment(bytes, { every = 1 } = {}) {
  const blocks = decodeSegment(bytes);
  let checked = 0, bad = 0, seen = 0, links = 0, brokenLinks = 0;
  blocks.forEach((b, i) => {
    if (i && b.parentSlot === blocks[i - 1].slot) { links++; if (b.previousBlockhash !== blocks[i - 1].blockhash) brokenLinks++; }
    for (const raw of b.transactions) if (seen++ % every === 0) { checked++; if (!firstSignatureValid(raw)) bad++; }
  });
  return { blocks: blocks.length, first: blocks[0]?.slot, last: blocks.at(-1)?.slot, transactions: seen, signaturesChecked: checked, badSignatures: bad, links, brokenLinks };
}

const SPKI = Buffer.from('302a300506032b6570032100', 'hex');
const short = (b, o) => { let v = 0, s = 0, c; do { c = b[o++]; v |= (c & 127) << s; s += 7; } while (c & 128); return [v, o]; };
export function firstSignatureValid(raw) {
  try {
    let sig, msg, o;
    if (raw[0] === 0x81) { // version 1: message first, signatures at the end
      const count = raw[1];
      msg = raw.subarray(0, raw.length - 64 * count);
      sig = raw.subarray(raw.length - 64 * count, raw.length - 64 * count + 64);
      return edVerify(null, msg, key(v1FeePayer(raw)), sig);
    }
    const [n, at] = short(raw, 0);
    sig = raw.subarray(at, at + 64);
    msg = raw.subarray(at + 64 * n);
    o = msg[0] & 128 ? 4 : 3;
    const [, k] = short(msg, o);
    return edVerify(null, msg, key(msg.subarray(k, k + 32)), sig);
  } catch { return false; }
}
// version u8 | header [3] | config mask u32 | lifetime [32] | instructions u8 | addresses u8 | addresses
const v1FeePayer = (raw) => raw.subarray(42, 74);
const key = (pk) => createPublicKey({ key: Buffer.concat([SPKI, pk]), format: 'der', type: 'spki' });
