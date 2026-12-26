// Runs on every page: the header, copy buttons, the form that starts mining, and moving between pages
// without stopping the miner.
import { $, el, keep, copy, readWallet, sol } from '/web/util.js';
import { state, listen, start, resume } from '/web/engine.js';

const local = (root) => { for (const t of root.querySelectorAll('time')) { const d = new Date(t.dateTime); if (!isNaN(d)) t.textContent = d.toLocaleString(undefined, { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }); } };
export { local };
const LIFE = { home: () => import('/web/home.js'), earn: () => import('/web/earn.js'), explorer: () => import('/web/explorer.js'), rpc: () => import('/web/explorer.js'), live: () => import('/web/live.js'), data: () => import('/web/ai.js'), agents: () => import('/web/ai.js'), round: () => import('/web/round.js'), launch: () => import('/web/launch.js') };
let leave = [], here = 0;

function form() {
  const f = $('mine'); if (!f) return;
  const box = $('to'), err = $('err'), b = f.querySelector('button');
  const from = new URLSearchParams(location.hash.slice(1)).get('to'), last = from ?? keep('to'); if (last && !box.value && readWallet(last).to) box.value = last;
  const go = async () => {
    const r = readWallet(box.value);
    if (!r.to) { err.textContent = r.why; if (r.wipe) box.value = ''; box.setAttribute('aria-invalid', 'true'); box.focus(); return; }
    err.textContent = ''; box.removeAttribute('aria-invalid'); box.value = r.to; b.textContent = b.dataset.was ?? b.textContent; start(r.to, true);
    if (document.body.dataset.page !== 'earn') await visit('/earn', true); else scrollTo({ top: 0, behavior: 'instant' });
  };
  f.addEventListener('submit', (e) => { e.preventDefault(); go(); });
  box.addEventListener('input', () => { err.textContent = ''; box.removeAttribute('aria-invalid'); });
  if (window.early) { window.early = 0; go(); }
}

async function arrive() {
  const id = ++here, page = document.body.dataset.page;
  local(document.body); form(); strip();
  const m = LIFE[page] && await LIFE[page]().catch(() => null);
  if (m && id === here) { const end = m.default(); if (end) leave.push(end); }
}

// While mining, links swap the page inside this tab, so the copy in memory and the connection stay.
const path = () => location.pathname + location.search;
let at = path(), trip = 0, stopTrip, soft = false;
const toast = (t) => { document.querySelector('.toast')?.remove(); const e = el('p', { className: 'toast', role: 'status' }, t); document.body.append(e); setTimeout(() => e.remove(), 4000); };
async function visit(url, push, y = 0) {
  const u = new URL(url, location.href), mine = ++trip; stopTrip?.abort(); // the last tap wins
  document.documentElement.classList.add('going');
  try {
    const stop = (stopTrip = new AbortController()), t = setTimeout(() => stop.abort(), 20_000), r = await fetch(u, { headers: { accept: 'text/html' }, signal: stop.signal }); clearTimeout(t);
    if (!r.headers.get('content-type')?.includes('text/html') || r.status >= 500) throw new Error('no page');
    const d = new DOMParser().parseFromString(await r.text(), 'text/html'); if (mine !== trip) return; if (!d.getElementById('main')) throw new Error('no page');
    for (const f of leave) try { f(); } catch {} leave = [];
    if (push) { history.replaceState({ y: scrollY }, ''); history.pushState({ y: 0 }, '', r.redirected ? r.url : u); }
    soft = true; at = path(); document.title = d.title; document.body.dataset.page = d.body.dataset.page; document.body.classList.remove('menu-open');
    for (const s of d.body.querySelectorAll('script')) s.remove();
    document.body.replaceChildren(...d.body.childNodes); // the file scripts have run already
    const mark = u.hash && document.getElementById(u.hash.slice(1)); mark ? mark.scrollIntoView({ behavior: 'instant' }) : scrollTo({ top: y, behavior: 'instant' });
    $('main')?.focus({ preventScroll: true });
    await arrive(); if (y && mine === trip) scrollTo({ top: y, behavior: 'instant' });
  } catch { if (mine === trip) push ? toast('No connection. You are still mining. Try again.') : location.reload(); } finally { if (mine === trip) document.documentElement.classList.remove('going'); }
}
addEventListener('popstate', (e) => { if (path() === at) { trip++; stopTrip?.abort(); document.documentElement.classList.remove('going'); return; } if (soft || state.on) visit(location.href, false, e.state?.y ?? 0); });

document.addEventListener('click', async (e) => {
  const c = e.target.closest('[data-copy]');
  if (c) { const was = c.dataset.was ?? (c.dataset.was = c.textContent); c.textContent = await copy(c.dataset.copy) ? 'Copied' : 'Hold to copy'; clearTimeout(c.t); c.t = setTimeout(() => { c.textContent = was; }, 1400); return; }
  const m = e.target.closest('.burger'); if (m) return menu($('menu').hidden);
  const a = e.target.closest('a[href]'); if (!a) return;
  if (a.dataset.start) keep('to', a.dataset.start);
  if (a.closest('#menu')) menu(false);
  if (!state.on || e.defaultPrevented || e.button || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || a.target || a.hasAttribute('download') || a.origin !== location.origin || /\.\w+$/.test(a.pathname)) return;
  if (a.pathname + a.search === path() && a.hash) return;
  e.preventDefault(); visit(a.href, true);
});
function menu(open) { const m = $('menu'), b = document.querySelector('.burger'); if (!m) return; m.hidden = !open; b.setAttribute('aria-expanded', open); b.setAttribute('aria-label', open ? 'Close menu' : 'Menu'); document.body.classList.toggle('menu-open', open); if (open) m.querySelector('a').focus({ preventScroll: true }); else if (m.contains(document.activeElement)) b.focus(); }
addEventListener('keydown', (e) => { if (e.key === 'Escape' && $('menu') && !$('menu').hidden) { menu(false); document.querySelector('.burger').focus(); } });
matchMedia('(min-width:901px)').addEventListener?.('change', () => $('menu') && menu(false));

// A strip at the bottom of the other pages while mining.
const WORDS = { resting: 'You are a Replicator', sealing: 'Sealing your copy', download: 'Taking your piece', offline: 'Reconnecting', other: 'You are a Replicator' };
function strip() {
  let s = $('strip');
  if (!state.on || document.body.dataset.page === 'earn') { s?.remove(); document.body.classList.remove('mining'); return; }
  if (!s) { s = el('a', { id: 'strip', href: '/earn' }, el('b'), el('span')); document.body.append(s); document.body.classList.add('mining'); }
  s.firstChild.textContent = `${WORDS[state.phase] ?? 'Connecting'}${state.phase === 'sealing' && state.seal >= 0.01 ? ` ${Math.floor(state.seal * 100)}%` : ''}`;
  s.lastChild.textContent = Number(state.earned) > 0 ? `${sol(state.earned)} SOL` : 'Open';
}
listen(strip);

export let install = null;
addEventListener('beforeinstallprompt', (e) => { e.preventDefault(); install = e; dispatchEvent(new Event('can-install')); });
addEventListener('appinstalled', () => { install = null; dispatchEvent(new Event('can-install')); });
export const useInstall = () => { const i = install; install = null; return i; };
if ('serviceWorker' in navigator) addEventListener('load', () => navigator.serviceWorker.register('/sw.js', { updateViaCache: 'none' }).catch(() => {}));
if (history.scrollRestoration && state.on) history.scrollRestoration = 'auto';
window.ready = 1; resume(); arrive();
