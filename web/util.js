export const $ = (id) => document.getElementById(id);
export const el = (tag, props = {}, ...kids) => { const e = document.createElement(tag); for (const [k, v] of Object.entries(props)) k in e && k !== 'list' ? (e[k] = v) : e.setAttribute(k, v); e.append(...kids); return e; };
export const keep = (k, v) => { try { return v === undefined ? localStorage.getItem(k) : v === null ? localStorage.removeItem(k) : localStorage.setItem(k, v); } catch { return null; } };
export const sol = (l) => { const n = Number(l); return (n / 1e9).toLocaleString('en-US', { maximumFractionDigits: n < 1e6 ? 6 : n < 1e9 ? 5 : 3 }); };
export const num = (n) => Number(n).toLocaleString('en-US');
export const short = (s) => `${s.slice(0, 4)}…${s.slice(-4)}`;
export const calm = () => matchMedia('(prefers-reduced-motion:reduce)').matches;
const A = '123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz';
export const b58 = (b) => { let n = 0n, s = ''; for (const x of b) n = n * 256n + BigInt(x); while (n) { s = A[Number(n % 58n)] + s; n /= 58n; } for (const x of b) { if (x) break; s = '1' + s; } return s; };
export const unb58 = (s) => { let n = 0n; for (const c of s) n = n * 58n + BigInt(A.indexOf(c)); const out = []; while (n) { out.unshift(Number(n & 255n)); n >>= 8n; } return Uint8Array.from([...Array(s.match(/^1*/)[0].length).fill(0), ...out]); };
const isWallet = (s) => /^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(s) && unb58(s).length === 32;
// Reads what someone pasted. Returns { to } or { why }, with wipe when it must not stay on screen.
export function readWallet(text) {
  const t = String(text).trim();
  if (!t) return { why: 'Paste your Solana wallet address first.' };
  const words = t.split(/\s+/);
  if ((words.length >= 12 && words.every((w) => /^[a-z]+$/i.test(w))) || /[1-9A-HJ-NP-Za-km-z]{80,90}/.test(t) || /^\[\s*\d+\s*(,\s*\d+\s*){31,}\]$/.test(t)) return { why: 'That is a secret key. Never share it with anyone. Paste your public address instead.', wipe: true };
  const hit = t.replace(/\s+/g, '').match(/[1-9A-HJ-NP-Za-km-z]{32,44}/g)?.find((x) => isWallet(x)) ?? words.map((w) => w.match(/[1-9A-HJ-NP-Za-km-z]{32,44}/)?.[0]).find((x) => x && isWallet(x));
  if (hit && (t.length < 60 || /solana|solscan|phantom/i.test(t))) return { to: hit };
  if (/^0x[0-9a-f]{40}$/i.test(t)) return { why: 'That is an Ethereum address. Paste a Solana one.' };
  if (/\.(sol|skr|bonk)$/i.test(t)) return { why: 'Paste the full address, not the name.' };
  return { why: 'That does not look like a Solana address.' };
}
export async function copy(text) {
  try { await navigator.clipboard.writeText(text); return true; } catch {}
  const t = el('textarea', { value: text, readOnly: true }); t.style.cssText = 'position:fixed;opacity:0;font-size:16px'; document.body.append(t); t.select(); t.setSelectionRange(0, text.length);
  let ok = false; try { ok = document.execCommand('copy'); } catch {} t.remove(); return ok;
}
