import { $, calm } from '/web/util.js';
export default function () {
  const ends = [], on = (t, n, f, o) => { t.addEventListener(n, f, o); ends.push(() => t.removeEventListener(n, f, o)); };
  // The posts sit on top of each other and swap as you scroll. After the last one the phones are left in full view, then the page moves on.
  const hero = document.querySelector('.hero'), track = hero.querySelector('.track'), stage = hero.querySelector('.stage'), cards = [...hero.querySelectorAll('.card')], narrow = matchMedia('(max-width:900px)');
  let at = -1;
  function swap() {
    const r = (narrow.matches ? track : hero).getBoundingClientRect(), room = r.height - innerHeight;
    const now = Math.min(cards.length, Math.max(0, Math.floor((-r.top / room) * (cards.length + 0.35) + 0.25)));
    if (now === at) return; at = now;
    cards.forEach((c, i) => { c.style.setProperty('--k', Math.min(3, i - now)); c.classList.toggle('gone', i < now); c.classList.toggle('front', i === now); c.inert = i !== now; });
    settle(); stage.classList.toggle('clear', now === cards.length);
  }
  // Cards waiting behind always peek out under the front one, whatever their heights are.
  function settle() {
    const front = cards[at]; if (!front) return;
    const seen = (c, k) => c.offsetHeight * (parseFloat(c.style.getPropertyValue('--s')) || 1) * (1 - k * 0.05);
    cards.forEach((c, i) => { const k = Math.min(3, i - at); if (k >= 0) c.style.setProperty('--y', `${k && (narrow.matches ? Math.max(0, seen(front, 0) - seen(c, k)) : (seen(front, 0) - seen(c, k)) / 2) + k * 20}px`); });
  }
  function fit() {
    const room = hero.querySelector('.deck').offsetHeight - 40;
    for (const c of cards) { const f = c.querySelector('iframe'), h = c.offsetHeight; if (f && f.offsetHeight > 200) c.classList.add('ready'); if (h) c.style.setProperty('--s', Math.min(1, room / h)); }
    settle();
  }
  on(window, 'scroll', swap, { passive: true }); on(window, 'resize', () => { at = -1; fit(); swap(); });
  if ('ResizeObserver' in window) { const size = new ResizeObserver(fit); cards.forEach((c) => size.observe(c)); ends.push(() => size.disconnect()); }
  fit(); swap();
  if (window.twttr?.widgets) window.twttr.widgets.load(hero); else if (!document.querySelector('script[data-x]')) { const s = document.createElement('script'); s.src = 'https://platform.twitter.com/widgets.js'; s.async = true; s.dataset.x = '1'; document.head.append(s); }

  // The ride: words scroll, the scene behind them follows.
  const ride = $('ride'), beats = [...ride.querySelectorAll('.beat')], says = beats.map((b) => b.querySelector('.say')), names = [...ride.querySelectorAll('.seven li')];
  let scene, gone = false;
  const where = () => {
    const mid = innerHeight / 2, c = beats.map((b) => { const r = b.getBoundingClientRect(); return r.top + r.height / 2 - mid; });
    if (c[0] > 0) return Math.max(-0.8, -c[0] / (beats[0].offsetHeight || 1));
    for (let i = 1; i < c.length; i++) if (c[i] > 0) return i - 1 + -c[i - 1] / (c[i] - c[i - 1]);
    return c.length - 1 + Math.min(0.4, -c[c.length - 1] / (beats[0].offsetHeight || 1));
  };
  const move = () => {
    const p = where(); says.forEach((s, i) => { const d = Math.abs(p - i), last = (i === 0 && p < 0) || (i === says.length - 1 && p > i); s.style.opacity = last ? 1 : Math.max(0, Math.min(1, (0.52 - d) / 0.16)); s.style.visibility = !last && d > 0.52 ? 'hidden' : ''; });
    names.forEach((n, i) => n.classList.toggle('lit', p > -0.42 + i * 0.07)); scene?.wake();
  };
  const begin = async () => {
    if (calm()) return;
    const { storyScene } = await import('/web/scenes.js').catch(() => ({})); if (gone || !storyScene) return;
    scene = storyScene($('view'), where); if (!scene) return;
    ride.classList.add('on'); scene.canvas.addEventListener('webglcontextlost', () => { ride.classList.remove('on'); says.forEach((s) => { s.style.cssText = ''; }); });
    on(window, 'scroll', () => ride.classList.contains('on') && move(), { passive: true }); on(window, 'resize', () => ride.classList.contains('on') && move()); move();
  };
  // Fetched when the visitor gets close, so the first screen is quick on a slow line.
  const near = 'IntersectionObserver' in window ? new IntersectionObserver((e) => { if (e.some((x) => x.isIntersecting)) { near.disconnect(); begin(); } }, { rootMargin: '150% 0%' }) : null;
  near ? (near.observe(ride), ends.push(() => near.disconnect())) : begin();
  if ($('ask')) import('/web/explorer.js').then((m) => { if (!gone) m.default(); }).catch(() => {});
  return () => { gone = true; scene?.stop(); ends.forEach((f) => f()); };
}
