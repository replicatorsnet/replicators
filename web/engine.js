// The miner as the pages see it. It lives as long as the tab does, whatever page is open.
import { keep, sol } from '/web/util.js';
const off = { on: false, phase: 'off', seal: 0, pull: 0, held: 0, owed: '0', earned: '0', boost: 0, next: 0, extra: null, note: '', error: '', other: false, to: '', feed: [] };
export const state = { ...off };
const ears = new Set();
export const listen = (fn) => { ears.add(fn); return () => ears.delete(fn); };
const chan = 'BroadcastChannel' in self ? new BroadcastChannel('replicators') : null;
let worker, awake, seconds = 300, tries = 0, again;
const tell = (event) => { for (const f of ears) f(state, event); };
const set = (o, event) => { Object.assign(state, o); tell(event); if (worker && !state.other) chan?.postMessage({ state: { ...state }, event }); };
const log = (text, tx) => { state.feed = [{ text, tx, at: Date.now() }, ...state.feed].slice(0, 4); };

chan && (chan.onmessage = ({ data }) => {
  if (data.stop) return worker && quit(false);
  if (data.who && worker && !state.other) return chan.postMessage({ state: { ...state } });
  if (data.state && state.other) { const { note, ...rest } = data.state; Object.assign(state, rest, { other: true, on: true }); tell(data.event); }
});
const stayOn = async () => { try { if (worker && !document.hidden) awake = await navigator.wakeLock?.request('screen'); } catch {} };
export const refresh = async () => {
  const to = state.to; if (!to) return;
  try {
    const [w, s] = await Promise.all([`/api/wallets/${to}`, '/api/stats'].map((u) => fetch(u).then((r) => (r.ok ? r.json() : null)).catch(() => null)));
    if (to !== state.to) return;
    if (s?.epochSeconds) seconds = s.epochSeconds;
    set({ ...(w && { earned: w.paidLamports, owed: w.owedLamports, boost: w.boost ?? 0, payments: w.payments }), ...(s?.nextRoundInMs && state.next < Date.now() && { next: Date.now() + s.nextRoundInMs }) }, 'wallet');
  } catch {}
};
const rest = () => ({ phase: state.held ? 'resting' : 'connected' });
const on = {
  ready: (d) => { tries = 0; set({ held: d.copies, owed: d.owed, ...(state.phase === 'sealing' && !d.copies ? {} : { phase: d.copies ? 'resting' : 'connected' }) }); refresh(); },
  download: () => set(state.held ? { extra: 0 } : { phase: 'download', pull: 0 }),
  pulling: (d) => state.held || set({ pull: d.done }),
  sealing: (d) => set(state.held ? { extra: d.done } : { phase: 'sealing', seal: d.done }),
  sealed: (d) => { if (d.ok) { if (state.held) log('Sealed another copy'); set({ held: state.held + 1, extra: null, phase: 'resting', seal: 1 }, 'sealed'); } else if (d.reason === 'the copy is damaged') { set({ held: Math.max(0, state.held - 1), extra: null }); set(rest()); } else if (!state.held) set({ phase: 'again' }); else set({ extra: null }); },
  challenge: () => { set({ next: Date.now() + seconds * 1000 }, 'ask'); },
  epoch: (d) => {
    if (d.passed) log(`Proved round ${Number(d.epoch).toLocaleString('en-US')}`);
    if (d.payment?.tx) paid(d.payment.lamports, d.payment.tx);
    set({ owed: d.owed, boost: (d.boost ?? 0) / 10_000 }, 'epoch'); if (d.payment?.tx) refresh();
  },
  'first-payment': (d) => { paid(d.lamports, d.tx); refresh(); },
  served: () => { if (!state.feed.length || state.feed[0].text !== 'Sent a Solana block to someone') log('Sent a Solana block to someone'); set({}, 'served'); },
  waiting: () => state.held || set({ phase: 'waiting' }),
  full: () => {},
  offline: () => set({ phase: 'offline', next: 0 }),
  error: () => state.held || set({ phase: 'offline' }),
  memory: () => set({ note: 'memory' }),
  busy: () => { set({ other: true, phase: 'other' }); chan?.postMessage({ who: 1 }); },
  mine: () => { set({ other: false, phase: 'connecting', feed: [] }); stayOn(); },
  failed: (d) => {
    const r = d.reason;
    if (/not a Solana wallet/.test(r)) return quit(true, 'That address cannot receive SOL here. Use your own wallet address.');
    if (r === 'opened somewhere else') return quit(true, 'Your phone is already mining in another window.');
    if (/browsers already mine/.test(r)) return quit(true, 'This wallet already has 10 browsers mining. Add phones with the app to earn more.');
    if (r === 'old browser') return quit(true, 'This browser is too old. Update it, or use Chrome or Safari.');
    if (tries++ < 5) { set({ phase: 'offline' }); worker?.terminate(); worker = null; again = setTimeout(() => begin(state.to), 2000 * tries); return; }
    quit(false, 'Could not start. Please try again.');
  },
};
function paid(lamports, tx) { log(`${sol(lamports)} SOL sent to you`, tx); state.just = { lamports: String(lamports), tx }; tell('paid'); set({}, null); if (!state.other) chan?.postMessage({ state: { ...state }, event: 'paid' }); }
function begin(to) {
  clearTimeout(again);
  try { worker = new Worker('/web/worker.js', { type: 'module' }); } catch { return quit(false, 'This browser is too old. Update it, or use Chrome or Safari.'); }
  const mineOnly = worker;
  worker.onmessage = ({ data: [k, d] }) => { if (worker === mineOnly) on[k]?.(d); };
  worker.onerror = (e) => { e.preventDefault?.(); if (worker === mineOnly) on.failed({ reason: 'stopped' }); };
  worker.postMessage({ payout: to }); stayOn();
}
// `by` is true when a person pressed the button, which moves the work here from any other tab.
export function start(to, by) {
  if (worker && state.to === to && !state.other) return;
  if (by) chan?.postMessage({ stop: 1 });
  if (worker) { worker.postMessage({ stop: 1 }); worker = null; }
  tries = 0; Object.assign(state, off, { on: true, to, phase: 'connecting', feed: [] }); keep('to', to); keep('mining', '1');
  begin(to); tell('start'); refresh();
}
function quit(forget, error = '') {
  clearTimeout(again); const w = worker; worker = null; if (w) { w.postMessage({ stop: 1 }); setTimeout(() => w.terminate(), 1500); } awake?.release?.().catch?.(() => {}); awake = null;
  if (forget) keep('mining', null);
  Object.assign(state, off, { to: state.to, error, feed: [] }); tell('stop');
}
export function stop() { chan?.postMessage({ stop: 1 }); quit(true); }
export const resume = () => { const to = keep('to'); if (to && keep('mining')) start(to); };

const look = () => { if (!worker) return; if (!document.hidden) { stayOn(); worker.postMessage({ check: 1 }); refresh(); } };
document.addEventListener('visibilitychange', look); addEventListener('online', look);
addEventListener('pageshow', (e) => { if (e.persisted && worker) look(); });
setInterval(() => { if (state.on && !document.hidden && state.next && state.next < Date.now() - 20_000) { state.next = 0; refresh(); } }, 10_000);
