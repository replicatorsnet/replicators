import { test } from 'node:test'; import assert from 'node:assert/strict';
import { missed, parse } from '../../server/makegood.js';
const round = (o) => ({ accounts: Object.entries(o).map(([to, n]) => ({ to, earned: String(n) })) });
test('each wallet gets twice what it missed, and what it did earn is taken off', () => {
  const r = missed(round({ a: 100, b: 10, c: 5 }), [round({}), round({ b: 10 }), round({ b: 50, a: 40 })], { times: 2, skip: (w) => w === 'c' });
  assert.deepEqual(r, [{ to: 'a', lamports: 520n }, { to: 'b', lamports: 20n }]);
});
test('only a short range can be named', () => { assert.deepEqual(parse('248-250x2'), { from: 248, to: 250, times: 2 }); for (const t of ['', '5', '250-248x2', '1-99x2', '248-250x9', '0-2x1']) assert.throws(() => parse(t)); });
