// Finds a token address with a chosen ending and saves its key in the database, where the launch takes it from.
//   MONGO_URL=... node admin/grind.js REPL
// Only the address is printed. A mint key that is saved already is never replaced.
import { Worker, isMainThread, parentPort, workerData } from 'node:worker_threads';
import { availableParallelism } from 'node:os';
import { createPrivateKey, createPublicKey, randomFillSync } from 'node:crypto';
const A = '123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz';
if (isMainThread) {
  const { MongoClient } = await import('mongodb'), { Keypair } = await import('@solana/web3.js'), { default: bs58 } = await import('bs58'), { config } = await import('../server/config.js');
  const end = process.argv[2] ?? config.tokenSymbol; if (!end || end.length > 5 || [...end].some((c) => !A.includes(c))) throw new Error('usage: node admin/grind.js <ending>');
  const client = new MongoClient(config.mongo, { serverSelectionTimeoutMS: 20_000 }); await client.connect(); const db = client.db(config.dbName);
  const finish = async (m) => { console.log(m); await client.close(); process.exit(0); };
  const had = await db.collection('keys').findOne({ _id: 'mint' }); if (had) await finish(`an address is saved already: ${had.address}`);
  const cpus = availableParallelism(), t = Date.now(); let tried = 0, found = false; console.log(`looking for ...${end} on ${cpus} processors`);
  const tell = setInterval(() => console.log(`${(tried / 1e6).toFixed(1)} million tried, ${Math.round(tried / (Date.now() - t))} thousand a second`), 10_000);
  for (let i = 0; i < cpus; i++) new Worker(new URL(import.meta.url), { workerData: end }).on('message', async (x) => {
    if (typeof x === 'number') { tried += x; return; }
    const k = Keypair.fromSeed(Uint8Array.from(x)), row = { address: k.publicKey.toBase58(), secret: bs58.encode(k.secretKey), created: new Date() };
    if (found || !row.address.endsWith(end)) return; found = true; clearInterval(tell);
    await db.collection('keys_backup').updateOne({ _id: `mint:${row.address}` }, { $setOnInsert: { name: 'mint', ...row } }, { upsert: true });
    await db.collection('keys').updateOne({ _id: 'mint' }, { $setOnInsert: row }, { upsert: true });
    await finish(`found and saved: ${(await db.collection('keys').findOne({ _id: 'mint' })).address} after ${Math.round((Date.now() - t) / 1000)} s`);
  });
} else {
  const m = 58 ** workerData.length, want = [...workerData].reduce((v, c) => v * 58 + A.indexOf(c), 0);
  const der = Buffer.concat([Buffer.from('302e020100300506032b657004220420', 'hex'), Buffer.alloc(32)]), seed = der.subarray(16);
  for (let n = 1; ; n++) {
    randomFillSync(seed);
    const pub = createPublicKey(createPrivateKey({ key: der, format: 'der', type: 'pkcs8' })).export({ format: 'der', type: 'spki' });
    let r = 0; for (let i = 12; i < 44; i += 2) r = (r * 65536 + pub.readUInt16BE(i)) % m;
    if (r === want) parentPort.postMessage([...seed]);
    if (n % 5000 === 0) parentPort.postMessage(5000);
  }
}
