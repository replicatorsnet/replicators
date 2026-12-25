#!/usr/bin/env node
import { mkdirSync } from 'node:fs';
import { readFile, writeFile, readdir, rm, rename } from 'node:fs/promises';
import { homedir } from 'node:os';
import { Keypair } from '@solana/web3.js';
import { sign, createPrivateKey } from 'node:crypto';
import bs58 from 'bs58';
import WebSocket from 'ws';
import { core } from '../lib/node-core.js';
import { Miner } from '../lib/miner.js';

export function fileStore(dir) {
  mkdirSync(dir, { recursive: true });
  const f = (k) => `${dir}/${k.replace(':', '-')}`;
  return {
    get: async (k) => { try { return new Uint8Array(await readFile(f(k))); } catch { return null; } },
    set: async (k, b) => { await writeFile(`${f(k)}.tmp`, b); await rename(`${f(k)}.tmp`, f(k)); },
    del: (k) => rm(f(k), { force: true }),
    keys: async () => (await readdir(dir)).filter((x) => /^(sealed|tree)-\d+$/.test(x)).map((x) => x.replace('-', ':')),
  };
}
export function signer(kp) {
  const key = createPrivateKey({ key: Buffer.concat([Buffer.from('302e020100300506032b657004220420', 'hex'), kp.secretKey.subarray(0, 32)]), format: 'der', type: 'pkcs8' });
  return { pub: kp.publicKey.toBytes(), address: kp.publicKey.toBase58(), sign: async (m) => new Uint8Array(sign(null, m, key)) };
}
export async function nodeMiner({ dir, kp, ...opts }) {
  return new Miner({ core: await core(), key: signer(kp), store: fileStore(dir), WebSocket, fetch }, opts);
}

if (process.argv[1] && import.meta.url.endsWith(process.argv[1].split('/').pop())) {
  const [cmd, ...rest] = process.argv.slice(2);
  const o = {};
  for (let i = 0; i < rest.length; i += 2) o[rest[i].replace(/^--/, '')] = rest[i + 1];
  const url = o.url ?? 'https://replicators.network';
  if (cmd === 'mine' && o.payout) {
    const dir = o.dir ?? `${homedir()}/.replicators`;
    mkdirSync(dir, { recursive: true });
    let kp;
    try { kp = Keypair.fromSecretKey(bs58.decode((await readFile(`${dir}/key`, 'utf8')).trim())); }
    catch (e) { if (e.code !== 'ENOENT') throw e; kp = Keypair.generate(); await writeFile(`${dir}/key`, bs58.encode(kp.secretKey), { flag: 'wx', mode: 0o600 }); }
    const m = await nodeMiner({ dir: `${dir}/copies`, kp, url, payout: o.payout, max: Number(o.max) || undefined });
    const say = (s) => console.log(new Date().toLocaleTimeString(), s);
    let shown = -1;
    Object.assign(m.on, {
      ready: (x) => say(`connected as ${kp.publicKey.toBase58()}, ${x.copies.length} copies`),
      download: (s) => say(`segment ${s.index}: Solana slots ${s.first} to ${s.last}, ${s.blocks} blocks`),
      sealing: (s) => { const p = Math.floor(s.done * 10); if (p !== shown) { shown = p; say(`sealing segment ${s.segment}: ${p * 10}%`); } },
      sealed: (s) => say(s.ok ? `segment ${s.segment} accepted, now earning` : `segment ${s.segment}: ${s.reason}`),
      epoch: (e) => say(`epoch ${e.epoch}: ${e.passed ? 'proven' : 'missed'}, earned ${e.earned / 1e9} SOL${e.payment ? `, paid ${e.payment.lamports / 1e9} SOL ${e.payment.tx ?? ''}` : ''}`),
      served: (r) => say(`served part of segment ${r.segment} to a reader`),
      offline: (x) => say(`${x.reason}, reconnecting`),
    });
    process.on('SIGINT', () => { m.stop(); process.exit(0); });
    await m.start().catch((e) => { console.error(e.message); process.exit(1); });
  } else if (cmd === 'verify') {
    const { verifyEpoch } = await import('./verify.js');
    process.exit((await verifyEpoch({ url, rpc: o.rpc, epoch: o.epoch, program: o.program })) ? 0 : 1);
  } else if (cmd === 'check-segment') {
    const { checkSegment } = await import('./verify.js');
    process.exit((await checkSegment({ url, rpc: o.rpc, index: o.segment })) ? 0 : 1);
  } else console.log('replicators mine --payout <wallet> [--max copies] [--dir path]\nreplicators verify [--epoch n] [--rpc url]\nreplicators check-segment --segment n [--rpc url]\n\nAdd --url to use another server.');
}
