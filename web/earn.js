import { $, el, sol, num, calm, copy } from '/web/util.js';
import { state, listen, stop, refresh } from '/web/engine.js';
import { local, install, useInstall } from '/web/app.js';
const copies = (n) => `${num(n)} ${n === 1 ? 'copy' : 'copies'}`;
const inApp = /Twitter|Telegram|Instagram|FBAN|FBAV|Line\/|; wv\)/.test(navigator.userAgent), ios = /iPhone|iPad|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1), alone = matchMedia('(display-mode:standalone)').matches || navigator.standalone;
const SAY = {
  connecting: ['Connecting', 'This takes a few seconds.'], connected: ['Connected', 'Picking your piece of Solana.'], waiting: ['You are in', 'The next piece of Solana is yours. Keep this page open.'],
  download: ['Taking your piece', 'Real Solana blocks, checked by your phone.'], sealing: ['Sealing your copy', 'Nobody else in the world has this one.'], again: ['Trying again', 'Your phone is taking another piece.'],
  resting: ['You are a Replicator', 'Keep this page open. It does the rest.'], offline: ['Reconnecting', 'Leave this page open. It carries on by itself.'], other: ['You are a Replicator', 'Mining in your other tab.'],
};
export default function () {
  const orb = $('orb'), bars = [...orb.querySelectorAll('path')]; let scene, gone = false, was = '', timer;
  const fill = (x) => { bars.forEach((b, i) => b.classList.toggle('lit', x >= (i + 1) / 7 - 1e-6)); scene?.set(x); };
  const stat = (id, v) => { $(id).hidden = !v; if (v) $(id).querySelector('dd').textContent = v; };
  const clock = () => { const t = Math.ceil((state.next - Date.now()) / 1000); stat('r3', state.on && state.held && t > 0 && t < 36_000 ? `${Math.floor(t / 60)}:${String(t % 60).padStart(2, '0')}` : ''); };
  const pct = (x) => (x >= 0.01 ? `${Math.floor(x * 100)}%` : '');
  function paint(s, event) {
    if (gone) return;
    $('app').dataset.state = s.on ? 'on' : 'new'; $('enter').hidden = s.on; $('run').hidden = !s.on;
    if (!s.on) { $('err').textContent = s.error || ''; $('history').hidden = true; fill(1); return; }
    const [head, sub] = SAY[s.held && s.phase !== 'offline' && s.phase !== 'other' ? 'resting' : s.phase] ?? SAY.connecting, key = head + sub;
    if (key !== was) { was = key; const [a, ...b] = head.split(' '); $('head').replaceChildren(b.length ? head.split(' ').slice(0, -1).join(' ') : a, ' ', ...(b.length ? [el('span', {}, b.at ? b.at(-1) : b[b.length - 1])] : [])); $('sub').textContent = sub; }
    const x = s.held || s.phase === 'resting' ? 1 : s.phase === 'sealing' ? s.seal : 0, busy = s.phase === 'download' ? s.pull : s.phase === 'sealing' ? s.seal : s.held && s.extra ? s.extra : null;
    fill(x); $('meter').hidden = busy === null; if (busy !== null) $('bar').style.transform = `scaleX(${busy})`;
    $('meter').dataset.at = busy === null ? '' : pct(busy);
    stat('r1', Number(s.earned) > 0 && `${sol(s.earned)} SOL`); stat('r2', s.held && (s.extra ? `${copies(s.held)}, sealing one more` : copies(s.held))); stat('r4', Number(s.owed) > 0 && `${sol(s.owed)} SOL`); stat('r5', s.boost > 1 && `${s.boost}x`); clock();
    $('why').hidden = !(Number(s.owed) > 0 && Number(s.owed) < 890_880 && !(Number(s.earned) > 0));
    const note = $('note'), text = inApp ? 'You are inside another app. Open this page in your own browser to keep your copy.' : s.note === 'memory' ? 'This browser window forgets your copy when you close it. A normal window keeps it.' : ''; note.hidden = !text;
    if (text && note.dataset.t !== text) { note.dataset.t = text; note.replaceChildren(text); if (inApp) { const b = el('button', { className: 'quiet' }, 'Copy the link'); b.onclick = async () => { b.textContent = await copy(`${location.origin}/earn#to=${state.to}`) ? 'Copied' : location.host + '/earn'; }; note.append(' ', b); } }
    $('mine-page').href = `/wallet/${s.to}`;
    const feed = $('feed'), fk = JSON.stringify(s.feed); feed.hidden = !s.feed.length;
    if (feed.dataset.k !== fk) { feed.dataset.k = fk; feed.replaceChildren(...s.feed.map((f) => el('li', {}, f.tx ? el('a', { href: `https://solscan.io/tx/${f.tx}`, target: '_blank', rel: 'noopener' }, f.text) : f.text))); }
    const pays = s.payments ?? []; $('history').hidden = !pays.length;
    const pk = `${pays.length}${pays[0]?.tx}`, list = $('list');
    if (pays.length && list.dataset.k !== pk) { list.dataset.k = pk; list.replaceChildren(...pays.slice(0, 20).map((p) => { const t = el('time'); t.dateTime = p.at; return el('li', {}, el('b', {}, `${sol(p.lamports)} SOL`), el('span', {}, p.first ? 'First payment' : 'For your proofs'), el('span', { className: 'dim' }, t), el('a', { className: 'go', href: `https://solscan.io/tx/${p.tx}`, target: '_blank', rel: 'noopener' }, 'See on Solscan')); })); local(list); }
    if (event === 'ask') scene?.ask(); if (event === 'paid') scene?.pay();
  }
  // On Android the button at the top leads to the real app. A saved page looks the same, but stops when it is closed.
  const app = $('getapp'), android = /Android/.test(navigator.userAgent) && !!app; if (app) app.hidden = !android;
  const canAdd = () => { $('install').hidden = !!alone || inApp || android || !(install || ios); };
  $('install').onclick = async () => { const i = useInstall(); if (i) { i.prompt(); await i.userChoice.catch(() => {}); canAdd(); } else if (ios) $('how-ios').hidden = !$('how-ios').hidden; };
  $('stop').onclick = () => { stop(); $('to').focus({ preventScroll: true }); };
  addEventListener('can-install', canAdd); canAdd();
  const unlisten = listen(paint); paint(state); timer = setInterval(clock, 500); if (state.on) refresh();
  if (!calm()) import('/web/scenes.js').then(({ markScene }) => { if (gone) return; scene = markScene(orb); fill(!state.on || state.held ? 1 : state.phase === 'sealing' ? state.seal : 0); }).catch(() => {});
  return () => { gone = true; unlisten(); clearInterval(timer); scene?.stop(); removeEventListener('can-install', canAdd); };
}
