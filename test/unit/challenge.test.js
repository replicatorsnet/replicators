import { test } from 'node:test'; import assert from 'node:assert/strict';
process.env.PROOF_SPREAD_MS = '600'; process.env.PROOF_DEADLINE_MS = '400';
const { Hub } = await import('../../server/hub.js'); const { frame } = await import('../../lib/miner.js');
const root = '11'.repeat(32), db = { segments: { find: () => ({ toArray: async () => [{ _id: 1, root }, { _id: 2, root }] }) }, copies: { deleteOne: async () => {} }, proofs: { updateOne: async () => {} } };
test('miners are asked at different moments, late and early answers do not count, and a new line is used after a reconnect', async () => {
  const hub = new Hub({ db, verifier: { check: async () => 0 }, core: { replicaId: () => new Uint8Array(32) }, log() {} }), asked = new Map(), t0 = Date.now();
  const add = (name, act) => { const c = { miner: name, payout: name, ip: '1.1.1.1', pub: new Uint8Array(32), chip: '', active: new Map([1, 2].map((segment) => [segment, { segment, sealedRoot: root, level: 13, bytes: 8 }])), sealing: new Map() };
    c.ws = { readyState: 1, send: (t) => { const m = JSON.parse(t); if (m.type !== 'challenge') return; asked.set(name, Date.now() - t0); act(c, m); } }; hub.conns.set(name, c); return c; };
  const answer = (c, m) => { for (const s of m.segments) hub.binary(c, frame({ type: 'proof', epoch: m.epoch, segment: s }, new Uint8Array(4)), Date.now()); };
  for (let i = 0; i < 40; i++) add(`m${i}`, (c, m) => setTimeout(() => answer(c, m), 20));
  add('slow', (c, m) => setTimeout(() => answer(c, m), 520)); add('silent', () => {});
  const old = add('moved', () => assert.fail('asked on the old line')), run = hub.challenge(7, new Uint8Array(32));
  hub.binary(hub.conns.get('silent'), frame({ type: 'proof', epoch: 7, segment: 1 }, new Uint8Array(4)), Date.now()); // before it was asked
  hub.conns.delete('moved'); add('moved', (c, m) => setTimeout(() => answer(c, m), 20)); void old;
  const out = await run, of = (n) => out.filter((r) => r.miner === n).map((r) => r.check);
  assert.equal(out.length, 86); assert.equal(out.filter((r) => r.miner.startsWith('m') && r.check === 0).length, 82);
  assert.deepEqual(of('silent'), [255, 255]); assert.ok(of('slow').every((k) => k >= 254));
  const at = [...asked.values()]; assert.ok(Math.max(...at) - Math.min(...at) > 200); hub.close();
});
test('only ten browsers are paid for one wallet, checked phones and other wallets are not touched', async () => {
  const hub = new Hub({ db, verifier: { check: async () => 0 }, core: { replicaId: () => new Uint8Array(32) }, log() {} });
  const add = (name, payout, verified) => { const c = { miner: name, payout, verified, ip: `1.1.1.${name}`, pub: new Uint8Array(32), chip: verified ? name : '', active: new Map([[1, { segment: 1, sealedRoot: root, level: 13, bytes: 8 }]]), sealing: new Map() };
    c.ws = { readyState: 1, send: (t) => { const m = JSON.parse(t); if (m.type === 'challenge') setImmediate(() => hub.binary(c, frame({ type: 'proof', epoch: m.epoch, segment: 1 }, new Uint8Array(4)), Date.now())); } }; hub.conns.set(name, c); };
  for (let i = 0; i < 200; i++) add(`b${i}`, 'whale'); for (let i = 0; i < 10; i++) add(`p${i}`, 'person'); for (let i = 0; i < 3; i++) add(`v${i}`, 'whale', true);
  const out = await hub.challenge(8, new Uint8Array(32)), n = (k) => out.filter((r) => r.miner[0] === k && !r.check).length;
  assert.deepEqual([n('b'), n('p'), n('v')], [10, 10, 3]); hub.close();
});
