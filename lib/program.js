// Client for the on-chain program in ../program.
import { PublicKey, SystemProgram, TransactionInstruction as Ix, SYSVAR_SLOT_HASHES_PUBKEY } from '@solana/web3.js';
import { u32, u64 } from './bytes.js';
const LOADER = new PublicKey('BPFLoaderUpgradeab1e11111111111111111111111');
const m = (pubkey, w = 0, s = 0) => ({ pubkey, isWritable: !!w, isSigner: !!s });

export class Program {
  constructor(id) {
    this.id = new PublicKey(id);
    this.config = PublicKey.findProgramAddressSync([Buffer.from('config')], this.id)[0];
    this.data = PublicKey.findProgramAddressSync([this.id.toBuffer()], LOADER)[0];
  }
  ix(keys, ...data) { return new Ix({ programId: this.id, keys, data: Buffer.concat(data.map((d) => Buffer.from(d))) }); }
  initialize(auth, minSlots) { return this.ix([m(auth, 1, 1), m(this.config, 1), m(this.data), m(SystemProgram.programId)], [0], u64(minSlots)); }
  registerSegment(auth, s) { return this.ix([m(auth, 0, 1), m(this.config, 1)], [1], u64(s.first), u64(s.last), [s.level], s.root); }
  advertise(auth) { return this.ix([m(auth, 0, 1), m(this.config, 1), m(SYSVAR_SLOT_HASHES_PUBKEY)], [2]); }
  record(auth, i, proofs, payouts, total, payments) { return this.ix([m(auth, 0, 1), m(this.config, 1)], [3], u64(i), proofs, payouts, u64(total), u32(payments)); }
  setAuthority(auth, next) { return this.ix([m(auth, 0, 1), m(this.config, 1), m(next, 0, 1)], [4]); }
}

export function readConfig(d) {
  if (!d || d.length !== 168 || d[0] !== 1) return null;
  const n = (o) => Number(d.readBigUInt64LE(o));
  return { open: d[2] === 1, authority: new PublicKey(d.subarray(4, 36)).toBase58(), nextEpoch: n(36), minEpochSlots: n(44), lastOpenSlot: n(52), segments: n(60), segmentsHash: d.subarray(68, 100).toString('hex'), seed: new Uint8Array(d.subarray(100, 132)), history: d.subarray(132, 164).toString('hex') };
}

// The program's own log lines in a transaction. Lines printed while another program runs are ignored.
export function programLogs(tx, id) {
  const out = [], stack = [];
  for (const l of tx?.meta?.logMessages ?? []) {
    const inv = l.match(/^Program (\w+) invoke \[\d+\]$/);
    if (inv) stack.push(inv[1]);
    else if (/^Program \w+ (success|failed)/.test(l)) stack.pop();
    else if (stack.at(-1) === String(id) && l.startsWith('Program data: ')) out.push(l.slice(14).split(' ').map((x) => Buffer.from(x, 'base64')));
  }
  return out;
}
