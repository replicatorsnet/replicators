import test from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import { mcpRoute } from '../../server/mcp.js';

async function start(slot) {
  const app = express(), blocks = { slots: async () => [100, 105, 110], read: async (s) => ({ blockhash: 'h', parentSlot: s - 1, transactions: [], servedBy: ['m'], segmentRoot: 'r' }) };
  const S = { ready: true, blocks, segments: { rpc: { slot } }, dataset: { rows: async () => [], list: async () => [] } };
  mcpRoute(app, { S, stats: async () => ({ minersOnline: 1, paidLamports: '0' }), json: express.json(), who: () => 'a', log: () => {} });
  const server = app.listen(0); await new Promise((ok) => server.once('listening', ok));
  const call = async (name, args = {}) => (await (await fetch(`http://127.0.0.1:${server.address().port}/mcp`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } }) })).json()).result;
  return { call, stop: () => server.close() };
}
test('every answer about blocks says how far behind Solana it is', async () => {
  let asked = 0; const { call, stop } = await start(async () => { asked++; return 400; });
  for (const [n, a] of [['latest_blocks'], ['read_block', { slot: 105 }], ['find_transactions', { kind: 'trade' }], ['busiest_programs'], ['check_block', { slot: 105, blockhash: 'h' }], ['network_stats']]) {
    const r = await call(n, a); assert.deepEqual(r.structuredContent.freshness, { newest_slot: 110, solana_slot: 400, slots_behind: 290, sampled: true }, n); assert.deepEqual(JSON.parse(r.content[0].text), r.structuredContent);
  }
  assert.equal(asked, 1); assert.equal((await call('dataset_files')).structuredContent.freshness, undefined); stop();
});
test('when Solana cannot be asked the answer still comes and makes nothing up', async () => {
  for (const slot of [async () => { throw new Error('down'); }, () => new Promise(() => {})]) {
    const { call, stop } = await start(slot), r = await call('latest_blocks');
    assert.equal(r.structuredContent.newest, 110); assert.deepEqual(r.structuredContent.freshness, { newest_slot: 110, solana_slot: null, slots_behind: null, sampled: true }); stop();
  }
});
