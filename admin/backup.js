// Saves every wallet key of this app into a new file on this computer. Keep it somewhere safe and offline.
//   MONGO_URL=... npm run backup -- <new file>
import { writeFileSync } from 'node:fs';
import { Keypair } from '@solana/web3.js';
import { MongoClient } from 'mongodb';
import bs58 from 'bs58';
import { config } from '../server/config.js';
const stop = (m) => { console.error(m); process.exit(1); }, file = process.argv[2] ?? stop('usage: npm run backup -- <new file>');
if (!config.mongo) stop('set MONGO_URL');
const db = (await new MongoClient(config.mongo, { serverSelectionTimeoutMS: 15_000 }).connect()).db(config.dbName), rows = new Map();
for (const name of ['keys_backup', 'keys']) for (const k of await db.collection(name).find().toArray()) rows.set(k.address, { name: name === 'keys' ? k._id : k.name ?? k._id, address: k.address, secret: k.secret });
if (!rows.size) stop('there are no keys in this database');
for (const k of rows.values()) if (Keypair.fromSecretKey(bs58.decode(k.secret)).publicKey.toBase58() !== k.address) stop(`the key of ${k.name} does not match its address`);
try { writeFileSync(file, JSON.stringify([...rows.values()], null, 1), { flag: 'wx', mode: 0o600 }); } catch (e) { stop(e.code === 'EEXIST' ? `${file} exists already, choose a new name` : e.message); }
console.log(`${rows.size} keys saved to ${file}, each checked against its address`); process.exit(0);
