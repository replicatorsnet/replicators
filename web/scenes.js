// The 3D parts of the site. Same phone, glass and light as the pictures.
import { M, clamp, step, mix, rect, lean, circle, show } from '/web/gl.js';
const GREEN = [0.122, 0.941, 0.643], RED = [1, 0.35, 0.42], WHITE = [0.93, 0.93, 1];
// The mark: one bar, two, four.
const W = 0.8, H = 0.21, S = 0.15, G = 0.052;
export const BAR = [1, 2, 4].flatMap((n, r) => Array.from({ length: n }, (_, q) => { const w = (W - G * (n - 1)) / n; return { x: -W / 2 + q * (w + G) + w / 2, y: 0.258 - r * 0.258, w, r }; }));
const parts = (k) => (k.parts ??= {
  body: k.slab(rect(1.5, 3.1, 0.24, 10), 0.18, 0.055, 6), glass: k.slab(rect(1.42, 3.02, 0.2, 10), 0.02, 0.006, 2),
  flat: [0, 1, 3].map((i) => k.slab(lean(BAR[i].w, H, S, 0.006, 2), 0.012, 0.003, 1)), thick: [0, 1, 3].map((i) => k.slab(lean(BAR[i].w, H, S, 0.016, 5), 0.09, 0.014, 4)),
  cube: k.slab(rect(1, 1, 0.13, 7), 0.62, 0.05, 4), line: k.slab(rect(0.62, 0.075, 0.03, 4), 0.02, 0.006, 2), link: k.slab(rect(0.4, 0.07, 0.03, 4), 0.07, 0.015, 2),
  plate: k.slab(lean(1.05, 0.78, 0.26, 0.05, 5), 0.028, 0.008, 2), coin: k.slab(circle(1.25), 0.2, 0.035, 4), face: k.slab(circle(1.1), 0.02, 0.006, 1), sol: [1, -1, 1].map((s) => k.slab(lean(0.92, 0.23, 0.24 * s, 0.01, 2), 0.05, 0.008, 2)),
});
const METAL = { base: [0.03, 0.03, 0.036], metal: 1 };
const inMark = (b) => [b.x, b.y, 1, 0];
const kindOf = (b) => b.r;
function phone(k, m, lit, o = {}) {
  const P = parts(k); k.put(P.body, m, { ...METAL, alpha: o.alpha }); k.put(P.glass, M.mul(m, M.at(0, 0, 0.088)), { alpha: o.alpha });
  BAR.forEach((b, i) => { const g = lit(i); if (g > 0.002) k.put(P.flat[kindOf(b)], M.mul(m, M.at(b.x, b.y, 0.106)), { grad: inMark(b), glow: g, alpha: (o.alpha ?? 1) * clamp(g * 1.4) }); });
}
function coin(k, m, alpha = 1) {
  const P = parts(k); k.put(P.coin, m, { ...METAL, alpha }); k.put(P.face, M.mul(m, M.at(0, 0, 0.098)), { alpha });
  P.sol.forEach((s, i) => k.put(s, M.mul(m, M.at(0, 0.36 - i * 0.36, 0.122)), { grad: [0, 0.3 - i * 0.3, 0.45, 0], glow: 1, alpha }));
}
const spot = (w, h) => (w > 900 ? { from: [0, 0.5, 9.5], shift: [0.42, 0.02], wide: true } : { from: [0, 0.6, 8.6 + 4.2 * clamp((h / w - 0.6) / 1.4)], shift: [0, 0.3], wide: false });

// Scroll through the story. p counts the steps: 0 seven ideas, 1 one is dropped, 2 it lands in a phone, 3 keep, 4 prove, 5 earn.
const FLOOR = -1.86;
function story(k, p, w, h) {
  const c = spot(w, h); k.begin({ ...c, look: [0, 0.02, 0], fov: 32 });
  const P = parts(k), big = 2.9;
  const away = step(p, 1.28, 1.62), fall = step(p, 0.5, 0.92), back = step(p, 1.5, 1.95), up = step(p, 1.32, 1.74);
  // the seven bars
  if (p < 2.2) BAR.forEach((b, i) => {
    const on = step(p, -0.62 + i * 0.07, -0.3 + i * 0.07), glow = step(p, -0.42 + i * 0.07, -0.28 + i * 0.07);
    if (i < 6) return k.put(P.thick[b.r], M.at(b.x * big, b.y * big + 0.2 + away * 0.6, -away * 5 - (1 - on) * 3, 0, mix(-0.3, 0.04, clamp(p + 0.5)), 0, big), { grad: inMark(b), glow: glow * mix(1, 0.62, fall), sheen: 0.5, alpha: on * (1 - away) });
    if (back >= 1) return;
    const land = 1 - Math.abs(Math.sin(step(p, 0.9, 1.04) * Math.PI)) * 0.0, x0 = b.x * big, y0 = b.y * big + 0.2;
    let x = mix(x0, x0 + 0.25, fall), y = mix(y0, FLOOR + 0.13, fall * fall) * land, z = mix(0, 1.3, fall), rx = -1.42 * fall, rz = 0.5 * fall, ry = mix(-0.3, 0.04, clamp(p + 0.5)), s = big;
    const yaw = -0.42, tx = (b.x * Math.cos(yaw) + 0.13 * Math.sin(yaw)) * 1.3, tz = (-b.x * Math.sin(yaw) + 0.13 * Math.cos(yaw)) * 1.3, arc = Math.sin(back * Math.PI);
    x = mix(x, tx, back); y = mix(y, 0.2 + b.y * 1.3, back) + arc * 0.5; z = mix(z, tz, back) + arc * 1.1; rx *= 1 - back; rz *= 1 - back; ry = mix(ry, yaw, back); s = mix(s, 1.3, back);
    const g = Math.max(glow * (1 - 0.84 * step(p, 0.6, 1)), step(p, 1.36, 1.56));
    k.put(P.thick[2], M.at(x, y, z, rx, ry, rz, s), { grad: inMark(b), glow: g, sheen: 0.7, alpha: on });
    k.light([x, y, z], 1.5 * s / big + 0.4, g * 0.55 * step(p, 0.4, 0.6));
  });
  k.light([0, 0.2, -1.6], [4.4, 3.2], 0.62 * step(p, -0.4, 0.1) * (1 - away) * mix(1, 0.6, fall));
  if (p > 1.3) {
    const keep = step(p, 2.32, 2.66), prove = step(p, 3.4, 3.72), earn = step(p, 4.36, 4.7);
    const yaw = mix(mix(mix(-0.42, 0.36, keep), 0.98, prove), -0.36, earn), px = mix(0, c.wide ? -1.15 : -0.8, prove * (1 - earn)), py = mix(-5.2, 0.2, up), size = mix(1.3, 1.12, prove * (1 - earn));
    const m = M.at(px, py, 0, 0, yaw, 0, size);
    const seal = clamp((p - 2.92) / 0.36) * 7, pulse = Math.sin(clamp((p - 4.72) / 0.5) * Math.PI) * 0.35;
    const lit = (i) => (p < 2.4 ? (i === 6 ? (back >= 1 ? 1 : 0) : step(p, 1.92 + i * 0.03, 2.0 + i * 0.03)) : p < 2.9 ? 1 - step(p, 2.42, 2.6) * 0.93 : 0.07 + 0.93 * clamp(seal - i)) + pulse;
    phone(k, m, lit);
    k.light([px, py, -1.2], [3.3, 3.9], 0.5 * up); const all = BAR.reduce((n, _, i) => n + lit(i), 0) / 7; k.light([px + Math.sin(yaw) * 0.3, py, 0.5], [1.7, 1.3], 0.2 * all);
    // Solana's blocks go by, one of them leaves the line
    const line = step(p, 2.3, 2.55) * (1 - step(p, 3.36, 3.6));
    if (line > 0.004) for (let j = -9; j < 10; j++) {
      const x = j * 1.6 + 1.9 - (p - 2.3) * 5.2 + 1.72, mine = j === 0, take = mine ? step(p, 2.56, 2.94) : 0, edge = 1 - step(Math.abs(x), c.wide ? (x < 0 ? 1.9 : 3.6) : 2.6, c.wide ? (x < 0 ? 3.1 : 5.2) : 4.4);
      if (edge <= 0.004 || take >= 1) continue;
      const q = 1 - step(take, 0.72, 1), bx = mix(x, 0.02, take), by = mix(0.2, 0.2, take) + Math.sin(take * Math.PI) * 0.25, bz = mix(-1.9, 0.25, take) + Math.sin(take * Math.PI) * 1.5, s = mix(1.12, 0.3, take), bm = M.at(bx, by, bz, 0.1 * take, 0.34 + take * 0.02, 0, s), a = line * edge * q;
      k.put(P.cube, bm, { alpha: a, sheen: mine ? 1 : 0.5 }); for (let t = 0; t < 4; t++) k.put(P.line, M.mul(bm, M.at(0, 0.27 - t * 0.18, 0.318)), { grad: [x * 0.12, 0.2 - t * 0.12, 0.6, 0], glow: mine ? 1 : 0.55, alpha: a });
      if (!mine && j !== -1) k.put(P.link, M.at(x + 0.8, 0.2, -1.9, 0, 0, 0, 1), { base: [0.05, 0.05, 0.07], metal: 1, alpha: a });
      if (mine) k.light([bx, by, bz], 1.5 * s + 0.3, 0.6 * a);
    }
    // the piece opens up: thin plates, random ones are asked for
    const open = prove * (1 - step(p, 4.3, 4.6));
    if (open > 0.01) for (let i = 0; i < 15; i++) {
      const pm = M.mul(m, M.at(0, 0, 0.12 + (i + 0.4) * (c.wide ? 0.17 : 0.125) * open)), q = [2, 6, 9, 13].indexOf(i), ask = q < 0 ? 0 : step(p, 3.74 + q * 0.05, 3.8 + q * 0.05), ans = q < 0 ? 0 : step(p, 3.98 + q * 0.06, 4.05 + q * 0.06);
      k.put(P.plate, pm, { sheen: 0.55, glow: q < 0 ? 0.05 : ask * 0.95, grad: [0, 0, 0.5, 0], tint: WHITE.map((v, z) => mix(v, GREEN[z], ans)), tinted: q < 0 ? 0 : ask, alpha: clamp(open * 3) * (q < 0 ? 0.86 : 1) });
      if (q >= 0) { const at = [pm[12], pm[13], pm[14]]; k.light(at, [1.5, 1.2], 0.3 * ask, [0.5, 0.5, 0.7], ans > 0.5 ? GREEN : [0.7, 0.7, 0.9]); }
    }
    // SOL arrives
    if (p > 4.45) [[2.6, 0], [1.62, 1, 1.5, -1.2, 0.9], [3.1, 0], [-1.7, 1, -1.36, -1.22, 1.05], [2.2, 0], [2.9, 1, 1.62, 0.95, -0.2]].forEach(([sx, stay, ex, ey, ez], j) => {
      const t = step(p, 4.42 + j * 0.045, 4.76 + j * 0.045); if (t <= 0 || (!stay && t >= 1)) return;
      const x = mix(sx + 1.4, stay ? ex : 0, t), y = mix(3.9, stay ? ey : 0.2, t) + Math.sin(t * Math.PI) * 0.4, z = mix(2.4, stay ? ez : 0.3, t), s = mix(0.4, stay ? 0.42 : 0.1, t);
      coin(k, M.at(c.wide ? x : x * 0.74, y, z, 0, (1 - t) * 6.28 + (stay ? [-0.55, -0.55, 0, 0.42, 0, -0.5][j] : -0.36), stay ? (1 - t) + 0.08 : 0, s), clamp(t * 6) * (stay ? 1 : 1 - step(t, 0.86, 1)));
      if (stay) k.light([c.wide ? x : x * 0.74, y, z - 0.3], 1.0, 0.42 * t);
    });
  }
  k.end({ floor: FLOOR });
}
// `at()` gives the step from the scroll position. The picture glides to it.
export function storyScene(box, at) {
  let p, fixed, last = 0; const v = show(box, (k, w, h, now) => { const to = fixed ?? at(), pace = 1 - Math.exp(-Math.min(0.12, last ? (now - last) / 1000 : 0.016) * 11); last = now; p = p === undefined || fixed !== undefined ? to : Math.abs(to - p) < 0.002 ? to : p + (to - p) * pace; story(k, p, w, h); if (p === to) last = 0; return p !== to; });
  if (v) box.goTo = (x) => { fixed = x; v.wake(); }; // for taking the still pictures
  return v;
}

// Turns with the finger or the mouse, and settles when let go.
function turning(box, wake, most = 0.55) {
  let to = 0, now = 0, tip = 0, tipNow = 0, from = null;
  box.addEventListener('pointermove', (e) => { if (e.pointerType !== 'mouse' && !from) return; const r = box.getBoundingClientRect(); to = clamp((e.clientX - (from ? from[0] : r.left + r.width / 2)) / (r.width / 2), -1, 1) * most; tip = e.pointerType === 'mouse' ? clamp((e.clientY - r.top) / r.height * 2 - 1, -1, 1) * 0.12 : 0; wake(); });
  box.addEventListener('pointerdown', (e) => { if (e.pointerType !== 'mouse') from = [e.clientX]; });
  for (const n of ['pointerup', 'pointercancel', 'pointerleave']) box.addEventListener(n, () => { from = null; to = tip = 0; wake(); });
  return () => { now += (to - now) * 0.12; tipNow += (tip - tipNow) * 0.12; const still = Math.abs(to - now) < 0.001 && Math.abs(tip - tipNow) < 0.001; if (still) { now = to; tipNow = tip; } return [now, tipNow, !still]; };
}

// The big mark on the earn page. It fills as the copy is sealed, answers with a sweep of light, and catches SOL.
export function markScene(box) {
  let fill = 0, now = 0, sweep = 0, drops = [], v, last;
  let turn = () => [0, 0, false];
  v = show(box, (k, w, h, t) => {
    const dt = last ? Math.min(0.05, (t - last) / 1000) : 0.016; last = t;
    now += (fill - now) * Math.min(1, dt * 9); if (Math.abs(fill - now) < 0.002) now = fill;
    if (sweep) { sweep += dt / 1.5; if (sweep >= 2) sweep = 0; }
    const [ry, rx, moving] = turn(), P = parts(k), tall = h > w * 0.8, s = 2.9;
    k.begin({ from: [0, 0.25, tall ? 9.4 : 7.4], look: [0, 0, 0], fov: 32 });
    const root = M.at(0, 0.12, 0, rx + 0.04, ry - 0.2, 0, s);
    BAR.forEach((b, i) => { const g = clamp(now * 7 - i), beat = sweep ? Math.max(0, 1 - Math.abs((sweep - 0.5) * 2.4 - b.y - b.x * 0.5) * 3) * 0.6 : 0; k.put(P.thick[b.r], M.mul(root, M.at(b.x, b.y, 0)), { grad: inMark(b), glow: g + beat, sheen: 0.5 }); });
    k.light([0, 0.1, -1.4], [3.4, 2.5], 0.1 + 0.36 * now + (sweep ? 0.12 * Math.sin(clamp(sweep / 2) * Math.PI) : 0));
    drops = drops.filter((d) => (d.t += dt / 1.3) < 1);
    for (const d of drops) { const e = step(d.t, 0, 1); coin(k, M.at(mix(d.x, 0, e), mix(3.2, 0.1, e), mix(2.6, 0.2, e), 0, (1 - e) * 9 - 0.2, 0, mix(0.4, 0.08, step(d.t, 0.55, 1))), clamp(d.t * 6) * (1 - step(d.t, 0.9, 1))); }
    k.end({ floor: -1.36 });
    const more = moving || now !== fill || sweep || drops.length; if (!more) last = 0; return more;
  });
  if (!v) return null;
  turn = turning(box, v.wake, 0.6);
  return { set(x) { fill = x; v.wake(); }, ask() { sweep ||= 0.001; v.wake(); }, pay() { if (drops.length < 4) drops.push({ t: 0, x: 1.6 - 3.2 * Math.random() }); v.wake(); }, stop: v.stop };
}

// One sealed piece, opened. Every plate that shines is a place the chain asked for.
export function pieceScene(box, places) {
  const N = 44, marks = new Map(); places.forEach((f, i) => { const at = Math.min(N - 1, Math.floor(f * N)); marks.set(at, [...(marks.get(at) ?? []), i]); });
  const state = places.map(() => 0), seen = places.map(() => 0);
  let v, open = 0, turn = () => [0, 0, false];
  v = show(box, (k, w, h) => {
    open += (1 - open) * 0.07; if (open > 0.998) open = 1;
    let busy = open < 1; state.forEach((s, i) => { if (Math.abs(s - seen[i]) > 0.01) { seen[i] += (s - seen[i]) * 0.2; busy = true; } else seen[i] = s; });
    const [ry, rx, moving] = turn(), P = parts(k), narrow = w < 560, len = narrow ? 4.4 : 7.2;
    k.begin({ from: [0, 1.5, narrow ? 11.4 : 9.6], look: [0, -0.02, 0], fov: 30 });
    const root = M.at(0, 0, 0, rx, 0.98 + ry, 0, 1.55);
    for (let i = 0; i < N; i++) {
      const m = M.mul(root, M.at(0, 0, ((i / (N - 1)) * 2 - 1) * len * 0.5 * open / 1.55 * 1.12)), q = marks.get(i), s = q ? Math.max(...q.map((x) => seen[x])) : 0, bad = q?.some((x) => state[x] === -1), g = q ? Math.abs(q.reduce((n, x) => (Math.abs(seen[x]) > Math.abs(n) ? seen[x] : n), 0)) : 0;
      k.put(P.plate, m, { sheen: 0.5, grad: [0, (i / N - 0.5) * 0.9, 0.3, 0], glow: q ? mix(0.7, 0.98, g) : 0.045, tint: bad ? RED : GREEN, tinted: q ? g : 0, alpha: q ? 1 : 0.84 });
      if (q) k.light([m[12], m[13], m[14]], [1.15, 1.0], 0.11 + 0.14 * g, bad ? RED : s > 0.5 ? GREEN : [0.45, 0.3, 1], bad ? RED : s > 0.5 ? GREEN : [0.36, 0.55, 1]);
    }
    k.end({ floor: -0.86 });
    return busy || moving;
  });
  if (!v) return null;
  turn = turning(box, v.wake, 0.5);
  return { set(i, s) { state[i] = s; v.wake(); }, all(s) { state.fill(s); v.wake(); }, stop: v.stop };
}
