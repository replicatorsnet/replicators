import { config } from '../config.js';
import { FIELDS } from '../../lib/dataset.js';
import { page, esc, num } from './layout.js';
import { opening, numbers, closing, code } from './parts.js';
export function dataset(ctx, files) {
  const s = ctx.stats, site = config.siteUrl, latest = `${site}/data/latest.jsonl.gz`;
  const load = `from datasets import load_dataset\n\nrows = load_dataset(\n    "json",\n    data_files="${latest}",\n    split="train",\n)\n\nprint(rows[0]["text"])`;
  const duck = `SELECT kind, count(*) FROM read_json_auto('${latest}')\nGROUP BY kind ORDER BY 2 DESC;`;
  return page(ctx, { kind: 'data', at: '/data', title: 'Solana training data for AI | Replicators', about: 'Real Solana transactions as clean rows, each with a plain sentence your model can read. Free, and growing with every block our miners store.', share: 'Teach your AI model Solana', body: `${opening('proof', 'Light passing through pieces of Solana', `<h1>Teach your AI <span>how Solana works.</span></h1><p class="lead">Real Solana transactions as clean rows, each with a plain sentence your model can read.</p><p class="acts"><a class="btn" href="/data/latest.jsonl.gz" download>Get the newest file</a><button class="btn ghost" data-copy="${esc(latest)}">Copy the link</button></p>`)}
<section class="wrap block-of">${numbers([[s?.blocks && num(s.blocks), 'Solana blocks'], [files.length && num(files.length), 'files to download'], [s?.minersOnline > 1 && num(s.minersOnline), 'miners keeping it']])}</section>
<section class="wrap block-of stream" id="stream" hidden><h2>Read it <span>as it arrives.</span></h2><p class="lead" id="from"></p><ol class="lines" id="lines"></ol></section>
<section class="wrap block-of two"><div><h2>One line <span>to load it.</span></h2><p class="lead">Every file is JSON lines, so Hugging Face, pandas and DuckDB open it straight from the link.</p></div><div>${code(load)}${code(duck)}</div></section>
<section class="wrap block-of"><h2>What is <span>in a row.</span></h2><dl class="calls">${FIELDS.map(([k, t]) => `<div><dt><code>${esc(k)}</code></dt><dd>${esc(t)}.</dd></div>`).join('')}</dl><p class="small-print">A row holds what the signer asked for, taken from the signed transaction itself. Every file carries the fingerprint of the piece it came from, so you can check it against the one on Solana.</p></section>
${files.length ? `<section class="wrap block-of"><h2>Every file <span>so far.</span></h2><ul class="rows files">${files.slice(0, 12).map((f) => `<li><b>Blocks ${num(f.first)} to ${num(f.last)}</b><span>${num(f.blocks)} blocks</span><a class="go" href="/data/${f._id}.jsonl.gz" download>Download</a></li>`).join('')}</ul><p class="acts"><a class="btn ghost" href="/data/index.json">See the full list</a></p></section>` : ''}
<section class="wrap block-of made"><h2>Or let your agent <span>read it live.</span></h2><p class="lead">The same rows come through one link that AI agents can use on their own.</p><p class="acts"><a class="btn" href="/agents">Connect an agent</a></p></section>${closing()}` });
}
