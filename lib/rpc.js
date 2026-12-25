// JSON RPC over several endpoints: spaced requests, backoff, moves on when one fails.
export const PUBLIC_RPCS = ['https://api.mainnet-beta.solana.com', 'https://solana-rpc.publicnode.com'];
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

export class Rpc {
  constructor(urls = PUBLIC_RPCS, { gap = 0, timeout = 30_000, tries = 8 } = {}) {
    this.ends = urls.filter(Boolean).map((url) => ({ url, free: 0, rest: 0 }));
    if (!this.ends.length) throw new Error('no RPC endpoint');
    Object.assign(this, { gap, timeout, tries });
  }
  async call(method, params = []) {
    let last;
    for (let t = 0; t < this.tries; t++) {
      const now = Date.now();
      const e = [...this.ends].sort((a, b) => Math.max(a.rest, a.free) - Math.max(b.rest, b.free))[0];
      const wait = Math.max(e.rest, e.free) - now;
      e.free = Math.max(now, e.free, e.rest) + this.gap;
      if (wait > 0) await sleep(wait);
      try {
        const r = await fetch(e.url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }), signal: AbortSignal.timeout(this.timeout) });
        if (r.status === 429 || r.status >= 500 || r.status === 403) throw new Error(`HTTP ${r.status}`);
        const j = await r.json();
        if (j.error) { const x = new Error(`${method}: ${j.error.message}`); x.code = j.error.code; x.data = j.error.data; throw x; }
        return j.result;
      } catch (err) {
        // A definite answer from the node. Another endpoint may still hold the block.
        if (err.code !== undefined && ![-32004, -32005, -32014, -32001, -32011, -32603].includes(err.code)) throw err;
        last = err;
        e.rest = Date.now() + Math.min(20_000, 700 * 2 ** t);
      }
    }
    throw last;
  }
  slot(commitment = 'finalized') { return this.call('getSlot', [{ commitment }]); }
  blocks(a, b) { return this.call('getBlocks', [a, b, { commitment: 'finalized' }]); }
  async block(slot) {
    const b = await this.call('getBlock', [slot, { encoding: 'base64', transactionDetails: 'full', rewards: false, commitment: 'finalized', maxSupportedTransactionVersion: 1 }]);
    if (!b) throw new Error(`no block at slot ${slot}`);
    return b;
  }
}
