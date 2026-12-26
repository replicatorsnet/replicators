import { test } from 'node:test';
import assert from 'node:assert/strict';
import { epochBudget, splitEpoch, boostOf, heldOf, payoutTree, phonesCounted } from '../../lib/payouts.js';
const SOL = 1e9, LIMIT = 10 * SOL, MIN5 = 300_000, D = 86_400_000, rich = BigInt(1e6 * SOL);
const day = 20_000 * D;
const at = (o) => epochBudget({ dayLimit: LIMIT, spentToday: 0, treasury: rich, now: day, epochMs: MIN5, ...o });
const EVEN = BigInt(Math.floor(LIMIT / 288));

test('a full treasury pays one even slice at midnight', () => assert.equal(at({}), EVEN));
test('after an idle morning the rest is spread, at most twice an even slice', () => {
  assert.equal(at({ now: day + D / 4 }), BigInt(Math.floor(LIMIT / 216)));
  assert.equal(at({ now: day + D * 0.9 }), BigInt(Math.floor((LIMIT * 2) / 288)));
  assert.equal(at({ now: day + D - 1000 }), BigInt(Math.floor((LIMIT * 2) / 288)));
});
test('nothing left, nothing paid', () => {
  assert.equal(at({ spentToday: LIMIT }), 0n);
  assert.equal(at({ spentToday: LIMIT + 5 }), 0n);
  assert.equal(at({ spentToday: LIMIT - 7, now: day + D - 1 }), 7n);
  assert.equal(at({ treasury: 0n }), 0n);
});
test('a small treasury slows down and never empties', () => {
  let t = BigInt(SOL), first;
  for (let i = 0; i < 288; i++) { const b = at({ treasury: t, now: day + i * MIN5 }); first ??= b; t -= b; }
  assert.equal(first, BigInt(Math.floor(SOL / 288)));
  assert.ok(t > BigInt(0.36 * SOL) && t < BigInt(0.38 * SOL));
});
test('1000 random days stay under 10 SOL and nobody waits for hours', () => {
  let seed = 7; const rnd = () => (seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648;
  for (let k = 0; k < 1000; k++) {
    const miss = rnd() * 0.6; let spent = 0, big = 0, now = day + rnd() * MIN5; const half = [0, 0];
    while (now < day + D) {
      if (rnd() >= miss) { const b = Number(at({ spentToday: spent, now })); spent += b; big = Math.max(big, b); half[now < day + D / 2 ? 0 : 1] += b; assert.ok(b > 0 || spent === LIMIT); }
      if (rnd() < 0.01) spent = Math.min(LIMIT, spent + rnd() * SOL / 10 | 0); // first payments share the limit
      now += MIN5 + rnd() * 3000;
    }
    assert.ok(spent <= LIMIT, `day ${k} spent ${spent}`);
    assert.ok(big <= (2 * LIMIT) / 288);
    assert.ok(half[1] > half[0] * 0.8, `day ${k}: ${half}`);
  }
});
test('no miner earns more than the limit, the rest is not handed to others', () => {
  const rows = [{ id: 'a', bytes: 8, verified: true }, { id: 'b', bytes: 1, verified: true }, { id: 'c', bytes: 8, verified: false }];
  const r = splitEpoch(rows, 900n, 10_000 * 0.8, 100);
  assert.deepEqual([...r], [['a', 100n], ['b', 80n], ['c', 100n]]);
  assert.equal([...splitEpoch(rows, 900n, 8000)].reduce((s, [, v]) => s + v, 0n), 900n);
});
test('splitting data over many keys earns the same', () => {
  const one = splitEpoch([{ id: 'x', bytes: 100 }, { id: 'y', bytes: 100 }], 1000n, 8000).get('x');
  const many = splitEpoch([...Array.from({ length: 10 }, (_, i) => ({ id: `x${i}`, bytes: 10 })), { id: 'y', bytes: 100 }], 1000n, 8000);
  assert.equal([...many].filter(([k]) => k[0] === 'x').reduce((s, [, v]) => s + v, 0n), one);
});
test('an address can be paid once per epoch', () => assert.throws(() => payoutTree(1, [{ to: '11111111111111111111111111111111', lamports: 1n }, { to: '11111111111111111111111111111111', lamports: 1n }]), /twice/));

const TIERS = [['100', 12_500], ['500', 15_000], ['1000', 20_000]];
test('coins held in two rounds in a row set the boost', () => {
  for (const [h, b] of [[0, 10_000], [99, 10_000], [100, 12_500], [999, 15_000], [1000, 20_000], ['99999999999999999999', 20_000]]) assert.equal(boostOf(h, TIERS), b);
  assert.equal(boostOf(heldOf('1000', undefined), TIERS), 10_000);
  assert.equal(boostOf(heldOf('1000', '100'), TIERS), 12_500);
  assert.equal(boostOf(heldOf('0', '1000'), TIERS), 10_000);
});
test('a boost moves shares and never the total', () => {
  let seed = 11; const rnd = (n) => (seed = (seed * 1103515245 + 12345) % 2147483648) % n;
  for (let k = 0; k < 2000; k++) {
    const rows = Array.from({ length: 1 + rnd(40) }, (_, i) => ({ id: `m${i}`, bytes: rnd(5) * 1048576, verified: rnd(2) === 1, boost: [10_000, 12_500, 15_000, 20_000, 30_000][rnd(5)] }));
    const budget = BigInt(rnd(70_000_000)), sum = [...splitEpoch(rows, budget, 8000)].reduce((s, [, v]) => s + v, 0n);
    assert.ok(sum <= budget && (!rows.some((r) => r.bytes) || budget - sum <= 40n));
    assert.ok([...splitEpoch(rows, budget, 8000, 347_222)].reduce((s, [, v]) => s + v, 0n) <= budget);
    const plain = rows.map(({ boost, ...r }) => r);
    assert.deepEqual([...splitEpoch(plain, budget, 8000, 347_222)], [...splitEpoch(plain.map((r) => ({ ...r, boost: 10_000 })), budget, 8000, 347_222)]);
  }
  const two = splitEpoch([{ id: 'a', bytes: 8, boost: 20_000 }, { id: 'b', bytes: 8 }], 900n, 8000);
  assert.deepEqual([...two], [['a', 600n], ['b', 300n]]);
  assert.deepEqual([...splitEpoch([{ id: 'a', bytes: 8, boost: 20_000 }, { id: 'b', bytes: 8 }], 900n, 8000, 100)], [['a', 200n], ['b', 100n]]);
});

test('three checked phones per wallet and per connection draw from the phone share', () => {
  const farm = Array.from({ length: 80 }, (_, i) => ({ id: `f${i}`, payout: 'farm', net: `n${i}` }));
  const same = Array.from({ length: 80 }, (_, i) => ({ id: `s${i}`, payout: `w${i}`, net: 'home' }));
  assert.deepEqual([...phonesCounted(farm, 3)], ['f0', 'f1', 'f2']);
  assert.equal(phonesCounted(same, 3).size, 3);
  // one wallet with many phones leaves room for the people on its connection
  const shared = [...farm.map((p) => ({ ...p, net: 'cafe' })), { id: 'a', payout: 'A', net: 'cafe' }, { id: 'b', payout: 'B', net: 'cafe' }];
  assert.deepEqual([...phonesCounted(shared, 3)].sort(), ['a', 'b', 'f0']);
  assert.equal(phonesCounted([{ id: 'x', payout: 'X', net: '1' }, { id: 'y', payout: 'X', net: '1' }], 3).size, 2);
});

test('many wallets on many connections still count as one phone certificate', () => {
  const farm = Array.from({ length: 90 }, (_, i) => ({ id: `f${i}`, payout: `w${i % 30}`, net: `n${i}`, chip: 'one' }));
  const people = Array.from({ length: 10 }, (_, i) => ({ id: `p${i}`, payout: `p${i}`, net: `h${i}`, chip: `c${i}` }));
  const c = phonesCounted([...farm, ...people], 3);
  assert.equal(c.size, 13); for (const p of people) assert.ok(c.has(p.id));
});
