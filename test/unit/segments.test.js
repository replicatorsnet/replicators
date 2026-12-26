import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import bs58 from 'bs58';

process.env.DATA_DIR = mkdtempSync(join(tmpdir(), 'segments-'));
const { Segments } = await import('../../server/segments.js');
const { core: loadCore } = await import('../../lib/node-core.js');
const core = await loadCore(), hash = bs58.encode(Buffer.alloc(32, 7));

function setup(tip, size) {
  const rows = [], rpc = {
    tip, slot: async () => rpc.tip,
    blocks: async (a, b) => Array.from({ length: Math.max(0, b - a + 1) }, (_, i) => a + i),
    block: async (s) => ({ parentSlot: s - 1, blockhash: hash, previousBlockhash: hash, transactions: [{ transaction: [Buffer.alloc(size, 1).toString('base64'), 'base64'] }] }),
  };
  const by = (k) => ({ limit: () => ({ next: async () => [...rows].sort((a, b) => b[k] - a[k])[0] ?? null }) });
  const db = { segments: { find: () => ({ sort: (o) => by(Object.keys(o)[0]) }), insertOne: async (r) => { rows.push(r); } } };
  return { rpc, rows, segments: new Segments({ db, rpc, core, log: () => {} }) };
}

test('new segments come from the tip, however far behind the last one is', async () => {
  const { rpc, rows, segments } = setup(100_000, 60_000);
  await segments.create(10);
  assert.equal(rows[0].first, 100_000 - 64);
  for (const later of [500, 14_000, 19_999, 90_000]) { rpc.tip += later; await segments.create(10); assert.ok(rpc.tip - rows.at(-1).last <= 64, `${later} later`); }
});
test('no block is stored twice, and one that is not final yet is waited for', async () => {
  const { rpc, rows, segments } = setup(100_000, 60_000);
  while (await segments.create(10));
  assert.ok(rows.length > 2);
  rows.sort((a, b) => a.first - b.first).reduce((a, b) => (assert.equal(b.first, a.last + 1), b));
  assert.ok(rows.at(-1).last <= rpc.tip);
});
test('small blocks reach further back, but never into stored ones', async () => {
  const { rpc, rows, segments } = setup(100_000, 5_000);
  await segments.create(10);
  assert.equal(rows[0].first, 100_000 - 500);
  assert.ok(rows[0].blocks > 64);
  rpc.tip += 300; const last = rows[0].last;
  if (await segments.create(10)) assert.ok(rows[1].first > last);
});
