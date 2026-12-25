// Runs against a local validator that has the program loaded as upgradeable.
// usage: node test/chain/program.mjs <rpc> <program id> <authority key file>
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { Connection, Keypair, SystemProgram, Transaction, sendAndConfirmTransaction as send } from '@solana/web3.js';
import { Program, readConfig, programLogs } from '../../lib/program.js';

const [url, id, file] = process.argv.slice(2);
const c = new Connection(url, 'confirmed');
const auth = Keypair.fromSecretKey(Uint8Array.from(JSON.parse(readFileSync(file)))), P = new Program(id);
const go = (ixs, signers = [auth]) => send(c, new Transaction().add(...[ixs].flat()), signers, { commitment: 'confirmed' });
const fails = async (name, p, code) => {
  try { await p; } catch (e) {
    const s = `${e.message} ${(e.logs ?? e.transactionLogs ?? []).join(' ')}`;
    if (code !== undefined) assert.match(s, new RegExp(`custom program error: 0x${code.toString(16)}\\b`), `${name}: ${s.slice(0, 400)}`);
    console.log('blocked  ', name); return;
  }
  assert.fail(`${name} was allowed`);
};
const ok = (n) => console.log('ok       ', n);
const cfg = async () => readConfig((await c.getAccountInfo(P.config)).data);
const drop = async (k, sol) => c.confirmTransaction(await c.requestAirdrop(k, sol * 1e9), 'confirmed');
const wait = async (slots) => { const s = await c.getSlot('confirmed'); while (await c.getSlot('confirmed') < s + slots) await new Promise((r) => setTimeout(r, 150)); };
const thief = Keypair.generate(), root = new Uint8Array(32).fill(1), MIN = 5;
await drop(auth.publicKey, 100); await drop(thief.publicKey, 10);

await fails('stranger sets the program up first', go(P.initialize(thief.publicKey, MIN), [thief]), 0);
await go(SystemProgram.transfer({ fromPubkey: thief.publicKey, toPubkey: P.config, lamports: 1_000_000 }), [thief]);
await go(P.initialize(auth.publicKey, MIN)); ok('setup by the deployer, with lamports already sitting on the address');
await fails('setup run twice', go(P.initialize(auth.publicKey, 1)));
await go(P.registerSegment(auth.publicKey, { first: 1, last: 9, level: 13, root: new Uint8Array(32).fill(5) }));
const h1 = (await cfg()).segmentsHash;
await go(P.registerSegment(auth.publicKey, { first: 10, last: 19, level: 13, root: new Uint8Array(32).fill(6) }));
assert.equal((await cfg()).segments, 2); assert.notEqual((await cfg()).segmentsHash, h1); ok('segments chain into one hash');
await fails('stranger registers a segment', go(P.registerSegment(thief.publicKey, { first: 1, last: 9, level: 13, root }), [thief]), 0);
await fails('segment that ends before it starts', go(P.registerSegment(auth.publicKey, { first: 9, last: 1, level: 13, root })));

await fails('results before any epoch', go(P.record(auth.publicKey, 0, root, root, 5, 1)), 3);
await fails('stranger opens an epoch', go(P.advertise(thief.publicKey), [thief]), 0);
const sig = await go(P.advertise(auth.publicKey));
const f = programLogs(await c.getTransaction(sig, { commitment: 'confirmed', maxSupportedTransactionVersion: 0 }), id)[0];
assert.equal(f[0].toString(), 'epoch'); assert.deepEqual(new Uint8Array(f[3]), (await cfg()).seed); assert.ok(f[3].some(Boolean)); ok('seed comes from SlotHashes and is logged');
await fails('second epoch opened at once to fish for a nicer seed', go(P.advertise(auth.publicKey)), 2);
await wait(MIN); const fake = P.advertise(auth.publicKey); fake.keys[2].pubkey = thief.publicKey;
await fails('fake SlotHashes account', go(fake), 1);
await fails('stranger records results', go(P.record(thief.publicKey, 0, root, root, 5, 1), [thief]), 0);
await fails('results for another epoch', go(P.record(auth.publicKey, 1, root, root, 5, 1)), 3);
await go(P.record(auth.publicKey, 0, root, root, 5, 1)); const h = (await cfg()).history; assert.notEqual(h, '00'.repeat(32)); ok('results recorded');
await fails('results changed afterwards', go(P.record(auth.publicKey, 0, root, new Uint8Array(32), 9, 1)), 3);
await go(P.advertise(auth.publicKey)); await go(P.record(auth.publicKey, 1, root, root, 0, 0)); assert.notEqual((await cfg()).history, h); assert.equal((await cfg()).nextEpoch, 2); ok('records chain into one hash');
const other = new Program(Keypair.generate().publicKey); const x = P.advertise(auth.publicKey); x.keys[1].pubkey = other.config; await fails('config of another program', go(x));
for (let tag = 5; tag < 256; tag += 50) await fails(`unknown instruction ${tag}`, go(P.ix([{ pubkey: auth.publicKey, isSigner: true, isWritable: true }, { pubkey: P.config, isWritable: true, isSigner: false }], [tag])));
const next = Keypair.generate(); const y = P.setAuthority(auth.publicKey, next.publicKey); y.keys[2].isSigner = false;
await fails('authority handed over without the new key signing', go(y));
await go(P.setAuthority(auth.publicKey, next.publicKey), [auth, next]);
await fails('old authority after handover', go(P.registerSegment(auth.publicKey, { first: 1, last: 9, level: 13, root })), 0); ok('authority handover');
console.log('ALL PASSED');
