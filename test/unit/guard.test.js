import { test } from 'node:test'; import assert from 'node:assert/strict';
import { farms, Guard } from '../../server/guard.js';
const phones = (n, chip, pay) => Array.from({ length: n }, (_, i) => ({ _id: `${chip}${i}`, payout: pay(i), chip }));
test('a farm that spreads over many wallets is found', () => {
  const f = farms([...phones(60, 'farm', (i) => `w${i % 20}`), ...phones(3, 'home', () => 'person')], { limit: 10 });
  assert.deepEqual([...f.chips], ['farm']); assert.equal(f.wallets.size, 20); assert.ok(!f.wallets.has('person'));
});
test('people who share a factory batch stay', () => assert.equal(farms(phones(10, 'batch', (i) => `p${i}`), { limit: 10 }).chips.size, 0));
test('mining for a stranger does not get the stranger refused', () => {
  const f = farms([...phones(60, 'farm', () => 'victim'), { _id: 'x', payout: 'victim', chip: '' }], { limit: 10 });
  assert.equal(f.chips.size, 1); assert.equal(f.wallets.size, 0);
  assert.equal(farms(phones(60, 'farm', (i) => `v${Math.floor(i / 2)}`), { limit: 10 }).wallets.size, 0);
});
test('a refused certificate stays refused when it comes back smaller', () => assert.equal(farms(phones(3, 'farm', () => 'new'), { limit: 10, known: new Set(['farm']) }).wallets.size, 1));
test('devices of a farm are sent away and people are not', async () => {
  const rows = [...phones(30, 'farm', (i) => `w${i % 10}`), ...phones(2, 'home', () => 'person')].map((m) => ({ ...m, seen: new Date() })), saved = new Map(), gone = [];
  const db = { blocked: { find: () => ({ toArray: async () => [...saved.values()] }), updateOne: async (q, u) => saved.set(q._id, u.$setOnInsert) }, miners: { find: (q) => ({ toArray: async () => (q.payout ? [] : rows) }) } };
  const g = new Guard({ db, log() {} }), hub = { conns: new Map(rows.map((m) => [m._id, { ...m, ws: { close: () => gone.push(m._id) } }])) };
  await g.sweep(hub); assert.equal(gone.length, 30); assert.equal(saved.size, 11);
  assert.ok(g.refuses('brand new wallet', 'farm')); assert.ok(g.refuses('other', '', { chip: 'farm' })); assert.ok(!g.refuses('person', 'home'));
  const again = new Guard({ db, log() {} }); await again.load(); assert.ok(again.refuses('w3', ''));
});
