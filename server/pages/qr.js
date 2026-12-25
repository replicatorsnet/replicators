// A small QR code writer: bytes, error level M, versions 1 to 10. Returns one SVG path.
const EC = [0, [10, 1, 16], [16, 1, 28], [26, 1, 44], [18, 2, 32], [24, 2, 43], [16, 4, 27], [18, 4, 31], [22, 2, 38, 2], [22, 3, 36, 2], [26, 4, 43, 1]]; // check bytes, blocks, data bytes, longer blocks
const ALIGN = [0, [], [6, 18], [6, 22], [6, 26], [6, 30], [6, 34], [6, 22, 38], [6, 24, 42], [6, 26, 46], [6, 28, 50]];
const EXP = [], LOG = [];
for (let i = 0, x = 1; i < 255; i++) { EXP[i] = x; LOG[x] = i; x = (x << 1) ^ (x > 127 ? 0x11d : 0); }
const mul = (a, b) => (a && b ? EXP[(LOG[a] + LOG[b]) % 255] : 0);
function check(data, n) {
  let g = [1];
  for (let i = 0; i < n; i++) g = [...g, 0].map((c, k) => c ^ mul(g[k - 1] ?? 0, EXP[i]));
  const r = [...data, ...Array(n).fill(0)];
  for (let i = 0; i < data.length; i++) { const f = r[i]; if (f) g.forEach((c, k) => { r[i + k] ^= mul(c, f); }); }
  return r.slice(data.length);
}
const bch = (v, poly, len, full) => { let r = v << (full - len); for (let i = full - 1; i >= full - len; i--) if ((r >> i) & 1) r ^= poly << (i - (full - len)); return (v << (full - len)) | r; };

export function qr(text) {
  const bytes = [...Buffer.from(text)];
  const v = EC.findIndex((e, i) => i && bytes.length <= e[1] * e[2] + (e[3] ?? 0) * (e[2] + 1) - (i > 9 ? 3 : 2));
  if (v < 1) throw new Error('too long for a QR code');
  const [ecc, blocks, len, extra = 0] = EC[v], room = blocks * len + extra * (len + 1);
  const bits = [0, 1, 0, 0], put = (x, n) => { for (let i = n - 1; i >= 0; i--) bits.push((x >> i) & 1); };
  put(bytes.length, v > 9 ? 16 : 8); bytes.forEach((b) => put(b, 8));
  for (let i = 0; i < 4 && bits.length < room * 8; i++) bits.push(0);
  while (bits.length % 8) bits.push(0);
  const data = []; for (let i = 0; i < bits.length; i += 8) data.push(parseInt(bits.slice(i, i + 8).join(''), 2));
  for (let p = 0; data.length < room; p++) data.push(p % 2 ? 17 : 236);
  const D = []; for (let i = 0, o = 0; i < blocks + extra; i++) { const n = len + (i >= blocks ? 1 : 0); D.push(data.slice(o, o + n)); o += n; }
  const E = D.map((d) => check(d, ecc)), all = [];
  for (let i = 0; i <= len; i++) for (const d of D) if (i < d.length) all.push(d[i]);
  for (let i = 0; i < ecc; i++) for (const e of E) all.push(e[i]);

  const N = 17 + 4 * v, m = Array.from({ length: N }, () => Array(N).fill(null));
  const set = (x, y, on) => { if (x >= 0 && y >= 0 && x < N && y < N) m[y][x] = on ? 1 : 0; };
  for (const [cx, cy] of [[3, 3], [N - 4, 3], [3, N - 4]]) for (let y = -4; y < 5; y++) for (let x = -4; x < 5; x++) { const d = Math.max(Math.abs(x), Math.abs(y)); set(cx + x, cy + y, d !== 2 && d !== 4); }
  for (const y of ALIGN[v]) for (const x of ALIGN[v]) if (m[y][x] === null) for (let b = -2; b < 3; b++) for (let a = -2; a < 3; a++) set(x + a, y + b, Math.max(Math.abs(a), Math.abs(b)) !== 1);
  for (let i = 8; i < N - 8; i++) { if (m[6][i] === null) set(i, 6, i % 2 === 0); if (m[i][6] === null) set(6, i, i % 2 === 0); }
  const fmt = (mask) => { const f = bch(mask, 0x537, 5, 15) ^ 0x5412, b = (i) => (f >> i) & 1; // level M is 00
    for (let i = 0; i < 6; i++) set(8, i, b(i)); set(8, 7, b(6)); set(8, 8, b(7)); set(7, 8, b(8)); for (let i = 9; i < 15; i++) set(14 - i, 8, b(i));
    for (let i = 0; i < 8; i++) set(N - 1 - i, 8, b(i)); for (let i = 8; i < 15; i++) set(8, N - 15 + i, b(i)); set(8, N - 8, 1); };
  fmt(0);
  if (v > 6) { const f = bch(v, 0x1f25, 6, 18); for (let i = 0; i < 18; i++) { const a = N - 11 + (i % 3), b = Math.floor(i / 3); set(a, b, (f >> i) & 1); set(b, a, (f >> i) & 1); } }
  const free = m.map((r) => r.map((c) => c === null));
  let k = 0, up = true;
  for (let x = N - 1; x > 0; x -= 2, up = !up) { if (x === 6) x--; for (let j = 0; j < N; j++) for (const a of [x, x - 1]) { const y = up ? N - 1 - j : j; if (free[y][a]) { m[y][a] = ((all[k >> 3] ?? 0) >> (7 - (k & 7))) & 1; k++; } } }
  const M = [(x, y) => (x + y) % 2, (x, y) => y % 2, (x) => x % 3, (x, y) => (x + y) % 3, (x, y) => (Math.floor(x / 3) + Math.floor(y / 2)) % 2, (x, y) => ((x * y) % 2) + ((x * y) % 3), (x, y) => (((x * y) % 2) + ((x * y) % 3)) % 2, (x, y) => (((x + y) % 2) + ((x * y) % 3)) % 2];
  const flip = (f) => { for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) if (free[y][x] && !f(x, y)) m[y][x] ^= 1; };
  const cost = () => {
    let s = 0, dark = 0;
    for (const g of [m, m[0].map((_, x) => m.map((r) => r[x]))]) for (const r of g) {
      let run = 1; for (let x = 1; x <= N; x++) { if (r[x] === r[x - 1]) run++; else { if (run > 4) s += run - 2; run = 1; } }
      const t = r.join(''); for (const p of ['10111010000', '00001011101']) for (let i = t.indexOf(p); i >= 0; i = t.indexOf(p, i + 1)) s += 40;
    }
    for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) { dark += m[y][x]; if (x && y && m[y][x] === m[y][x - 1] && m[y][x] === m[y - 1][x] && m[y][x] === m[y - 1][x - 1]) s += 3; }
    return s + 10 * Math.floor(Math.abs((dark * 20) / (N * N) - 10));
  };
  let best = 0, low = Infinity;
  M.forEach((f, i) => { flip(f); fmt(i); const c = cost(); if (c < low) { low = c; best = i; } flip(f); });
  flip(M[best]); fmt(best);
  return { n: N, path: m.flatMap((r, y) => r.map((c, x) => (c ? `M${x} ${y}h1v1h-1z` : ''))).join('') };
}
export const qrSvg = (text, label) => { const { n, path } = qr(text); return `<svg class="qr" viewBox="-3 -3 ${n + 6} ${n + 6}" role="img" aria-label="${label}" shape-rendering="crispEdges"><rect x="-3" y="-3" width="${n + 6}" height="${n + 6}" fill="#fff"/><path d="${path}"/></svg>`; };
