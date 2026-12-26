import { MongoClient, Long } from 'mongodb';
import { randomUUID } from 'node:crypto';
import { Keypair } from '@solana/web3.js';
import bs58 from 'bs58';
import { config } from './config.js';
export { Long };
export const holder = randomUUID();

export async function openDb() {
  const client = new MongoClient(config.mongo, { serverSelectionTimeoutMS: 15_000 });
  await client.connect();
  const db = client.db(config.dbName);
  const c = Object.fromEntries(['segments', 'miners', 'copies', 'epochs', 'accounts', 'keys', 'keys_backup', 'state', 'welcomes', 'payments', 'proofs', 'blocked'].map((n) => [n, db.collection(n)]));
  await c.copies.createIndex({ segment: 1, state: 1 });
  await c.copies.createIndex({ miner: 1 });
  await c.miners.createIndex({ payout: 1 });
  await c.miners.createIndex({ chip: 1 });
  await c.segments.createIndex({ first: 1, last: 1 });
  await c.epochs.createIndex({ status: 1 });
  await c.epochs.createIndex({ day: 1 });
  await c.proofs.createIndex({ epoch: 1, at: -1 });
  await c.payments.createIndex({ 'rows.to': 1 });
  await c.welcomes.createIndex({ miner: 1 }, { unique: true });
  await c.welcomes.createIndex({ status: 1, created: 1 });
  await c.welcomes.createIndex({ day: 1, ip: 1 });
  return { client, ...c };
}

// Insert only. A key that exists is never replaced, and two instances starting
// together end up with the same one.
export async function keypair(db, name) {
  let row = await db.keys.findOne({ _id: name });
  if (!row) {
    const k = Keypair.generate();
    const fresh = { _id: name, address: k.publicKey.toBase58(), secret: bs58.encode(k.secretKey), created: new Date() };
    await db.keys_backup.insertOne({ ...fresh, _id: `${name}:${fresh.address}`, name });
    try { await db.keys.insertOne(fresh); } catch (e) { if (e.code !== 11000) throw e; }
    row = await db.keys.findOne({ _id: name });
  }
  const k = Keypair.fromSecretKey(bs58.decode(row.secret));
  if (k.publicKey.toBase58() !== row.address) throw new Error(`stored key ${name} does not match its address`);
  await db.keys_backup.updateOne({ _id: `${name}:${row.address}` }, { $setOnInsert: { name, address: row.address, secret: row.secret, created: row.created } }, { upsert: true });
  return k;
}

// One instance acts at a time, also while an old and a new deploy overlap.
const TTL = 20_000;
export async function lead(db) {
  const now = new Date();
  try {
    const r = await db.state.findOneAndUpdate({ _id: 'leader', $or: [{ holder }, { until: { $lt: now } }] }, { $set: { holder, until: new Date(now.getTime() + TTL) } }, { upsert: true, returnDocument: 'after' });
    return (r?.value ?? r)?.holder === holder;
  } catch (e) { if (e.code === 11000) return false; throw e; }
}
export const resign = (db) => db.state.deleteOne({ _id: 'leader', holder });
