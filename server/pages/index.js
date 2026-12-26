// Page routes. Every page is built for each visit and never kept.
import { statSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { config } from '../config.js';
import { wallet as isWallet } from '../hub.js';
import { assets, html, TAG } from './assets.js';
import * as data from './data.js';
import { home } from './home.js';
import { earn } from './earn.js';
import { explorer } from './explorer.js';
import { round } from './round.js';
import { wallet } from './wallet.js';
import { download } from './download.js';
import { missing } from './missing.js';
import { launch } from './launch.js';
import { pay } from './pay.js';
import { whitepaper } from './whitepaper.js';
import { rpc } from './rpc.js';
import { live } from './live.js';
import { dataset } from './dataset.js';
import { agents, llms, skill } from './agents.js';
export { assets };

const APK = fileURLToPath(new URL('../../web/replicators.apk', import.meta.url));
const apkSize = () => { try { return statSync(APK).size; } catch { return 0; } };
const whole = (v) => (/^\d{1,12}$/.test(v ?? '') ? Number(v) : null);
const MANIFEST = { id: '/earn', name: 'Replicators', short_name: 'Replicators', description: 'Keep a piece of Solana on your phone and get paid in SOL.', start_url: '/earn', scope: '/', display: 'standalone', background_color: '#000000', theme_color: '#000000',
  icons: [192, 512].map((n) => ({ src: `/web/icon-${n}.png`, sizes: `${n}x${n}`, type: 'image/png', purpose: 'any' })).concat({ src: '/web/icon-mask.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' }) };
// Keeps nothing. It only answers when there is no connection, so an old version can never be shown.
const SW = `self.addEventListener('install',()=>self.skipWaiting());self.addEventListener('activate',(e)=>e.waitUntil(self.clients.claim()));
self.addEventListener('fetch',(e)=>{if(e.request.mode!=='navigate')return;e.respondWith(fetch(e.request).catch(()=>new Response(${JSON.stringify(`<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Replicators</title><style>html{background:radial-gradient(60% 50% at 20% 100%,#4a1fb0a8,#0000),radial-gradient(60% 50% at 80% 100%,#077a5c9c,#0000),#000;color:#fff;font:400 18px/1.5 Inter,system-ui,sans-serif;height:100%}body{margin:0;min-height:100vh;display:grid;place-content:center;padding:24px;text-align:center}h1{font-size:44px;line-height:1.05;letter-spacing:-.04em;font-weight:600;margin:0 0 12px}h1 span{display:block;font-weight:250}button{margin-top:26px;border:0;border-radius:12px;background:#fff;color:#000;font:600 16px system-ui;padding:18px 26px}</style><h1>You are offline. <span>Your copy is safe.</span></h1><p>It carries on when you are back.</p><p><button onclick="location.reload()">Try again</button></p><script>addEventListener('online',()=>location.reload())</script></html>`)},{status:503,headers:{'content-type':'text/html; charset=utf-8','cache-control':'no-store'}})))});`;

// S is the running app, stats() its numbers.
export function pages(app, { S, stats, log }) {
  const context = async () => {
    let s = null;
    if (S.ready) try { s = await stats(); } catch (e) { log(`page: ${e.message}`); }
    return { stats: s && { ...s }, apk: apkSize() > 0, token: config.tokenCa, symbol: config.tokenSymbol, github: config.githubUrl, ours: config.ourPost, proofsKept: config.proofsKept };
  };
  // A page still opens when something behind it fails, with what is known.
  const get = async (fn, other) => { if (!S.ready) return other; try { return await fn(); } catch (e) { log(`page: ${e.message}`); return other; } };
  const route = (path, fn) => app.get(path, async (q, r, next) => { try { await fn(q, r, await context()); } catch (e) { log(`${q.path}: ${e.message}`); next(e); } });
  const lost = (q, r, ctx, what) => html(q, r, missing(ctx, what), 404);

  route('/', async (q, r, ctx) => {
    const payments = await get(() => data.lastPayments(S), []);
    if (ctx.stats?.copies) ctx.stats.heldSlot = (await get(() => data.pieces(S), null))?.rows[0]?.last;
    html(q, r, home(ctx, { payments }));
  });
  route('/whitepaper', async (q, r, ctx) => html(q, r, whitepaper(ctx)));
  route('/live', async (q, r, ctx) => html(q, r, live(ctx)));
  route('/rpc', async (q, r, ctx) => html(q, r, rpc(ctx)));
  route('/data', async (q, r, ctx) => html(q, r, dataset(ctx, await get(() => S.dataset.list(1000, true), []))));
  route('/agents', async (q, r, ctx) => html(q, r, agents(ctx)));
  app.get('/llms.txt', (q, r) => r.type('text/plain').send(llms()));
  app.get('/skill.md', (q, r) => r.type('text/markdown').send(skill()));
  route('/earn', async (q, r, ctx) => html(q, r, earn(ctx)));
  route('/pay/:key', async (q, r, ctx) => {
    if (!S.good?.knows(q.params.key)) return lost(q, r, ctx);
    const v = await S.good.view(); if (v.go && !v.done) r.set('Refresh', '4');
    r.set('Referrer-Policy', 'no-referrer'); html(q, r, pay(ctx, v));
  });
  app.post('/pay/:key', async (q, r) => { try { if (!S.good?.knows(q.params.key)) return r.status(404).end(); await S.good.press(); r.redirect(303, q.originalUrl); } catch { r.status(503).send('Try again.'); } });
  route('/launch/:key', async (q, r, ctx) => (S.launch?.open() && S.launch.knows(q.params.key) ? html(q, r, launch(ctx)) : lost(q, r, ctx)));
  route('/download', async (q, r, ctx) => {
    const apk = apkSize(), host = /^[\w.-]+(:\d+)?$/.test(q.headers.host ?? '') ? q.headers.host : 'replicators.network';
    html(q, r, download(ctx, { apk, link: `${q.protocol === 'https' ? 'https' : 'http'}://${host}${apk ? '/download' : '/earn'}` }));
  });
  route('/explorer', async (q, r, ctx) => {
    const at = Math.max(1, whole(q.query.page) ?? 1), block = whole(q.query.block);
    let held = await get(() => data.pieces(S, at), null);
    if (held?.total && at > held.pages) return r.redirect(302, `/explorer?page=${held.pages}`);
    html(q, r, explorer(ctx, { held, rounds: await get(() => data.rounds(S), []), block }));
  });
  route('/explorer/:round', async (q, r, ctx) => {
    const n = whole(q.params.round), e = n === null ? null : await get(() => data.round(S, n), null);
    e ? html(q, r, round(ctx, e, whole(q.query.page) ?? 1)) : lost(q, r, ctx, 'This round');
  });
  route('/wallet/:address', async (q, r, ctx) => {
    const at = q.params.address;
    if (at.length > 44 || !isWallet(at)) return lost(q, r, ctx, 'This wallet');
    html(q, r, wallet(ctx, await get(() => data.person(S, at), { at, paid: 0n, owed: 0n, phones: [], payments: [] })));
  });
  app.get('/replicators.apk', (q, r, next) => (apkSize() ? r.type('application/vnd.android.package-archive').set('content-disposition', 'attachment; filename="replicators.apk"').sendFile(APK, (e) => { if (e && !r.headersSent) next(); }) : next()));
  app.get('/manifest.webmanifest', (q, r) => r.type('application/manifest+json').send(JSON.stringify(MANIFEST)));
  app.get('/sw.js', (q, r) => r.type('text/javascript').send(SW));
  app.get('/robots.txt', (q, r) => r.type('text/plain').send('User-agent: *\nDisallow: /api/\nDisallow: /wallet/\n'));
  app.get('/favicon.ico', (q, r) => r.redirect(302, `/web/icon-192.png?v=${TAG}`));
}
// Last in line: anything nobody answered, and anything that broke.
export function rest(app, { S, stats, log }) {
  const ctx = async () => { const s = S.ready ? await stats().catch(() => null) : null; return { stats: s, token: config.tokenCa, symbol: config.tokenSymbol, github: config.githubUrl }; };
  app.use(async (q, r) => { if (q.method !== 'GET' && q.method !== 'HEAD') return r.status(404).json({ error: 'not found' }); html(q, r, missing(await ctx()), 404); });
  app.use(async (e, q, r, _next) => {
    const code = e.status >= 400 && e.status < 500 ? 404 : 500;
    if (code === 500) log(`${q.method} ${q.path}: ${e.message}`);
    if (r.headersSent) return r.end();
    q.path.startsWith('/api') ? r.status(code).json({ error: code === 404 ? 'not found' : 'something went wrong' }) : html(q, r, missing(await ctx()), code);
  });
}
