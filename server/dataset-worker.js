// Builds dataset files away from the main thread, so nothing a miner is waiting for is held up.
import { parentPort } from 'node:worker_threads';
import { createHash } from 'node:crypto';
import { gzipSync } from 'node:zlib';
import { writeFileSync, renameSync } from 'node:fs';
import { decodeSegment } from '../lib/segment.js';
import { blockRows } from '../lib/dataset.js';
parentPort.on('message', ({ id, bytes, path, block }) => {
  try {
    if (block) return parentPort.postMessage({ id, rows: blockRows({ ...block, transactions: block.transactions.map((t) => Buffer.from(t.buffer, t.byteOffset, t.length)) }) });
    const rows = decodeSegment(bytes).flatMap((b) => blockRows(b)), z = gzipSync(rows.map((r) => `${JSON.stringify(r)}\n`).join(''), { level: 6 });
    const kinds = {}; for (const r of rows) kinds[r.kind] = (kinds[r.kind] ?? 0) + 1;
    writeFileSync(`${path}.tmp`, z); renameSync(`${path}.tmp`, path);
    parentPort.postMessage({ id, rows: rows.length, kinds, size: z.length, sha256: createHash('sha256').update(z).digest('hex') });
  } catch (e) { parentPort.postMessage({ id, error: e.message }); }
});
