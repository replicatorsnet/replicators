// Copies what the chain tests need from Solana mainnet: Raydium's programs and their settings, and which
// features mainnet has not switched on. usage: node test/chain/mainnet.mjs <bin dir> <work dir> [rpc]
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { Connection, Keypair, PublicKey } from '@solana/web3.js';
const [bin, W, rpc = 'https://api.mainnet-beta.solana.com'] = process.argv.slice(2), D = `${W}/mainnet`;
if (existsSync(`${D}/done`)) process.exit(0);
const c = new Connection(rpc, 'confirmed'), LOADER = new PublicKey('BPFLoaderUpgradeab1e11111111111111111111111');
mkdirSync(`${D}/accounts`, { recursive: true });
for (const id of ['LanMV9sAd7wArD4vJFi2qDdfnVhFxYSUg6eADduJ3uj', 'CPMMoo8L3F4NbTegBCKVNunggL7H1ZpdTHKxQB5qKP1C', 'LockrWmn6K5twhz3y9w1dQERbmgSaRkfnTeTKbpofwE', 'metaqbxxUerdq28cj1RbAWkYQm3ybzjb6a8bt518x1s', 'verifycLy8mB96wd9wqq3WDXQwM4oU6r42Th37Db9fC']) {
  const a = await c.getAccountInfo(PublicKey.findProgramAddressSync([new PublicKey(id).toBuffer()], LOADER)[0]);
  writeFileSync(`${D}/${id}.so`, a.data.subarray(45)); console.log(id, a.data.length - 45, 'bytes');
}
const save = (k, a, data = a.data) => writeFileSync(`${D}/accounts/${k}.json`, JSON.stringify({ pubkey: k, account: { lamports: a.lamports, data: [data.toString('base64'), 'base64'], owner: a.owner.toBase58(), executable: false, rentEpoch: 0, space: data.length } }));
const CURVE = '6s1xP3hpbAfFoNtUNF8mfHsjr2Bd97JxFJRWLbL6aHuX';
for (const k of ['2LUhdN19zFJU7fUjWyRB5CfHmGSsA32NhL7qHmNj2rnB', 'So11111111111111111111111111111111111111112', 'DNXgeM9EiiaAbaWvwjHj9fQQLAX5ZsfHyvmYUNRAdNC8', '3f7GcQFG397GAaEnv51zR6tsTVihYRydnydDD1cXekxH', '7NrevmQXcRTRGsgruwTCwWkn9qwA29rXcMwfenWunHP']) { const a = await c.getAccountInfo(new PublicKey(k)); if (a) save(k, a); }
// Raydium's own wallet moves a finished curve to its pool. That one field is replaced by a key of the test.
const mover = Keypair.generate(); writeFileSync(`${D}/mover.json`, JSON.stringify([...mover.secretKey]));
const g = await c.getAccountInfo(new PublicKey(CURVE)), at = g.data.indexOf(new PublicKey('RAYpQbFNq9i3mu6cKpTKKRwwHFDeK5AuZz8xvxUrCgw').toBuffer());
if (at !== 211) throw new Error('the LaunchLab settings account has another layout'); mover.publicKey.toBuffer().copy(g.data, at); save(CURVE, g);
const off = execFileSync(`${bin}/solana`, ['feature', 'status', '-u', rpc], { encoding: 'utf8' }).split('\n').filter((l) => / \| inactive /.test(l)).map((l) => l.split(' ')[0]);
writeFileSync(`${D}/features`, off.map((f) => `--deactivate-feature ${f}`).join('\n')); writeFileSync(`${D}/done`, ''); console.log(off.length, 'features are off on mainnet');
