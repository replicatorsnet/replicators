// The files the browser needs, read once, compressed once. All of them share one version tag, which
// changes whenever any of them does, so a visitor never mixes an old file with a new one.
import { readFileSync, readdirSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { brotliCompressSync, gzipSync, constants } from 'node:zlib';
const at = (p) => new URL(`../../${p}`, import.meta.url);
const TYPES = { js: 'text/javascript; charset=utf-8', css: 'text/css; charset=utf-8', svg: 'image/svg+xml', jpg: 'image/jpeg', png: 'image/png', woff2: 'font/woff2', wasm: 'application/wasm' };
const files = new Map();
for (const f of readdirSync(at('web')).sort()) if (TYPES[f.split('.').pop()]) files.set(`/web/${f}`, readFileSync(at(`web/${f}`)));
for (const f of ['core.js', 'miner.js', 'core.wasm']) files.set(`/${f}`, readFileSync(at(`lib/${f}`)));
const h = createHash('sha256');
for (const [k, b] of files) h.update(k).update(b);
export const TAG = h.digest('hex').slice(0, 12);
export const url = (f) => { if (!files.has(`/web/${f}`)) throw new Error(`no such file: ${f}`); return `/web/${f}?v=${TAG}`; };
export const has = (f) => files.has(`/web/${f}`);

// Files that name other files get the same tag written in.
const ready = new Map([...files].map(([k, b]) => {
  const ext = k.split('.').pop(), text = ext === 'js' || ext === 'css';
  const body = text ? Buffer.from(b.toString().replace(/(['"(])(\/(?:web\/)?[\w.-]+\.(?:js|wasm|jpg|png))(?=['")])/g, (m, q, u) => (files.has(u) ? `${q}${u}?v=${TAG}` : m))) : b;
  const small = text || ext === 'svg' || ext === 'wasm';
  return [k, { body, type: TYPES[ext], tag: `"${createHash('sha256').update(body).digest('hex').slice(0, 16)}"`,
    br: small && brotliCompressSync(body, { params: { [constants.BROTLI_PARAM_QUALITY]: 9 } }), gzip: small && gzipSync(body) }];
}));
export function assets(q, r, next) {
  const f = (q.method === 'GET' || q.method === 'HEAD') && ready.get(q.path);
  if (!f) return next();
  r.set({ 'content-type': f.type, etag: f.tag, 'cache-control': q.query.v === TAG ? 'public, max-age=31536000, immutable' : 'no-cache' });
  if (q.headers['if-none-match'] === f.tag) return r.status(304).end();
  const want = f.br && (r.set('vary', 'accept-encoding'), q.acceptsEncodings('br', 'gzip'));
  if (want) r.set('content-encoding', want);
  r.end(want ? f[want] : f.body);
}
export function html(q, r, text, status = 200) {
  r.status(status).set({ 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store', vary: 'accept-encoding' });
  if (q.acceptsEncodings('gzip')) return r.set('content-encoding', 'gzip').end(gzipSync(text));
  r.end(text);
}
