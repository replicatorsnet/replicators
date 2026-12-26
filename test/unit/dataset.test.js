import { test } from 'node:test'; import assert from 'node:assert/strict'; import { randomBytes } from 'node:crypto';
import bs58 from 'bs58'; import { Keypair, SystemProgram, Transaction, ComputeBudgetProgram, TransactionInstruction, PublicKey } from '@solana/web3.js';
import { encode } from '../../lib/base58.js'; import { transactionRow } from '../../lib/dataset.js';
test('base58 gives the same answers as bs58', () => { for (let i = 0; i < 3000; i++) { const b = randomBytes(i % 90); if (i % 4 === 0) b.fill(0, 0, Math.min(b.length, i % 7)); assert.equal(encode(b), bs58.encode(b)); } });
test('a transfer becomes a row with a plain sentence', () => {
  const a = Keypair.generate(), b = Keypair.generate().publicKey, t = new Transaction({ feePayer: a.publicKey, recentBlockhash: bs58.encode(randomBytes(32)) });
  t.add(ComputeBudgetProgram.setComputeUnitLimit({ units: 2000 }), ComputeBudgetProgram.setComputeUnitPrice({ microLamports: 1500 }), SystemProgram.transfer({ fromPubkey: a.publicKey, toPubkey: b, lamports: 1_250_000_000 }), new TransactionInstruction({ programId: new PublicKey('MemoSq4gqABAXKb96qnH8TysNcWxMyWCqXgDLGmfcHr'), keys: [], data: Buffer.from('for lunch') })); t.sign(a);
  const r = transactionRow(t.serialize(), { slot: 7, index: 3, blockhash: 'x' }), s = (k) => `${k.toBase58().slice(0, 4)}...${k.toBase58().slice(-4)}`;
  assert.equal(r.kind, 'transfer'); assert.deepEqual(r.transfers, [{ asset: 'SOL', mint: null, amount: '1.25', raw_amount: '1250000000', from: a.publicKey.toBase58(), to: b.toBase58() }]);
  assert.equal(r.memo, 'for lunch'); assert.equal(r.priority_fee_lamports, 3); assert.equal(r.signature, bs58.encode(t.signature));
  assert.equal(r.text, `In Solana block 7, wallet ${s(a.publicKey)} sends 1.25 SOL to ${s(b)} and writes the note "for lunch".`);
});
