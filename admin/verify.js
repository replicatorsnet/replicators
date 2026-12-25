// Asks for the "verified build" mark on Solana Explorer and Solscan, once the code is public. DEV_PRIVATE_KEY signs.
//   npm run verify -- <https://github.com/owner/repo> <full commit hash> [folder of this project inside the repo]
// Writes the source of both programs on chain (Solana's verify program), then asks OtterSec's service to build it.
import { MongoClient } from 'mongodb';
import { PublicKey, SystemProgram, TransactionInstruction } from '@solana/web3.js';
import { config } from '../server/config.js';
import { Chain } from '../server/chain.js';
import { dataOf, readKey } from '../server/deploy.js';
const VERIFY = new PublicKey('verifycLy8mB96wd9wqq3WDXQwM4oU6r42Th37Db9fC'), stop = (m) => { console.error(m); process.exit(1); };
const [repo, commit, folder = ''] = process.argv.slice(2);
if (!/^https:\/\/github\.com\/[\w.-]+\/[\w.-]+$/.test(repo ?? '') || !/^[0-9a-f]{40}$/.test(commit ?? '')) stop('usage: npm run verify -- <https://github.com/owner/repo> <full commit hash> [folder]');
let dev; try { dev = readKey(process.env.DEV_PRIVATE_KEY); } catch (e) { stop(e.message); } if (!dev || !config.mongo || !config.rpc.length) stop('set DEV_PRIVATE_KEY, MONGO_URL and RPC_URL');
const keys = (await new MongoClient(config.mongo).connect()).db(config.dbName).collection('keys'), chain = new Chain(config.rpc), service = process.env.VERIFY_SERVICE ?? 'https://verify.osec.io';
const u32 = (n) => { const b = Buffer.alloc(4); b.writeUInt32LE(n); return b; }, str = (s) => Buffer.concat([u32(Buffer.byteLength(s)), Buffer.from(s)]);
for (const [name, fixed, dir, lib] of [['program', config.programId, 'program', 'replicators_program'], ['fees-program', config.feesProgramId, 'fees-program', 'replicators_fees']]) {
  const id = new PublicKey(fixed || (await keys.findOne({ _id: name }))?.address || stop(`no ${name} yet`)), data = (await chain.on((c) => c.getAccountInfo(dataOf(id))))?.data ?? stop(`${name} is not on chain`);
  if (data[12] !== 1 || !new PublicKey(data.subarray(13, 45)).equals(dev.publicKey)) stop(`only the key that can upgrade ${id.toBase58()} counts`);
  const at = PublicKey.findProgramAddressSync([Buffer.from('otter_verify'), dev.publicKey.toBuffer(), id.toBuffer()], VERIFY)[0], had = await chain.on((c) => c.getAccountInfo(at));
  const args = ['--mount-path', [folder, dir].filter(Boolean).join('/'), '--library-name', lib];
  const body = Buffer.concat([Buffer.from(had ? 'dbc858b09e3ffd7f' : 'afaf6d1f0d989bed', 'hex'), str('0.6.2'), str(repo), str(commit), u32(args.length), ...args.map(str), data.subarray(4, 12)]);
  const sig = await chain.send(new TransactionInstruction({ programId: VERIFY, data: body, keys: [{ pubkey: at, isWritable: true, isSigner: false }, { pubkey: dev.publicKey, isWritable: true, isSigner: true }, { pubkey: id, isWritable: false, isSigner: false }, { pubkey: SystemProgram.programId, isWritable: false, isSigner: false }] }), [dev]);
  console.log(`${name} ${id.toBase58()}: source written on chain, ${sig}`);
  if (!service) continue;
  const r = await fetch(`${service}/verify-with-signer`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ program_id: id.toBase58(), signer: dev.publicKey.toBase58(), repository: '', commit_hash: '' }) }).catch((e) => ({ status: e.message, text: async () => '' }));
  console.log(`  service answered ${r.status} ${(await r.text()).slice(0, 300)}\n  result: ${service}/status/${id.toBase58()}`);
}
process.exit(0);
