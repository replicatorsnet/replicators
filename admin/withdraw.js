// Moves SOL out of a wallet this app made. For the owner only: it needs the database.
//   MONGO_URL=... RPC_URL=... npm run withdraw -- <fees|treasury|operator> <to> <SOL|all>
import { createInterface } from 'node:readline/promises';
import { MongoClient } from 'mongodb';
import { Keypair, PublicKey } from '@solana/web3.js';
import bs58 from 'bs58';
import { Chain, transfer } from '../server/chain.js';
import { PUBLIC_RPCS } from '../lib/rpc.js';

const [from, to, how] = process.argv.slice(2);
const stop = (m) => { console.error(m); process.exit(1); };
if (!['fees', 'treasury', 'operator'].includes(from) || !to || !(how === 'all' || /^\d+(\.\d{1,9})?$/.test(how ?? ''))) stop('usage: npm run withdraw -- <fees|treasury|operator> <to> <SOL|all>');
const mongo = process.env.MONGO_URL || process.env.MONGODB_URI;
if (!mongo) stop('set MONGO_URL');
let dest; try { dest = new PublicKey(to); } catch { stop('that is not a Solana address'); }
if (!PublicKey.isOnCurve(dest.toBytes())) stop('that address is not a wallet');
const db = new MongoClient(mongo, { serverSelectionTimeoutMS: 15_000 });
await db.connect();
const row = await db.db(process.env.DB_NAME || 'replicators').collection('keys').findOne({ _id: from });
if (!row) stop(`no ${from} wallet in this database`);
const kp = Keypair.fromSecretKey(bs58.decode(row.secret));
const chain = new Chain((process.env.RPC_URL || PUBLIC_RPCS.join(',')).split(',').map((s) => s.trim()).filter(Boolean));
const balance = await chain.balance(kp.publicKey), rent = await chain.rentMinimum();
await chain.price();
chain.pricedAt = Infinity; // the fee shown is the fee paid, however long the question stays open
const fee = 5000 + Math.ceil((1000 * chain.micro) / 1e6); // what sendOnce will pay for 1000 units
const [w, f = ''] = String(how).split('.');
const amount = how === 'all' ? balance - fee : Number(w) * 1e9 + Number(f.padEnd(9, '0'));
const left = balance - fee - amount;
if (amount <= 0 || left < 0) stop(`${from} ${row.address} holds ${balance / 1e9} SOL`);
if (left > 0 && left < rent) stop(`that would leave less than Solana allows in a wallet (${rent / 1e9} SOL). Take less, or "all"`);
console.log(`${from} wallet  ${row.address}\nholds       ${balance / 1e9} SOL\nsending     ${amount / 1e9} SOL\nto          ${dest.toBase58()}`);
const rl = createInterface({ input: process.stdin, output: process.stdout });
const answer = await rl.question('Type yes to send: ');
rl.close();
if (answer.trim() !== 'yes') { await db.close(); stop('nothing was sent'); }
const r = await chain.sendOnce({}, [transfer(kp.publicKey, dest, amount)], [kp], async (x) => { console.log(`transaction ${x.sig}`); return true; }, { units: 1000 });
await db.close();
if (r.failed) stop(`refused, nothing moved: ${r.failed}`);
console.log('done');
process.exit(0);
