import { $, el } from '/web/util.js';
const post = async (path, key) => { let r; try { r = await fetch(`/api/launch/${path}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ key }) }); } catch { throw new Error('No connection. Try again.'); } const j = await r.json().catch(() => ({})); if (!r.ok) throw new Error(j.error ?? 'Something went wrong. Try again.'); return j; };
// Three steps on one button: a dry run on Solana that sends nothing, the launch, then putting the address on the site.
const WORDS = { plan: ['Dry run', 'Dry run on Solana'], send: ['Launch now', 'Launching'], show: ['Put CA on the site', 'Putting it on the site'], open: ['Open the site', 'Opening'] };
export default function launch() {
  const key = location.pathname.split('/')[2], go = $('l-go'), err = $('l-err'); let next = 'plan';
  const head = (a, b) => $('l-head').replaceChildren(`${a} `, el('span', {}, b)), address = (a) => { $('l-ca').textContent = a; $('l-ca').dataset.copy = a; $('l-plan').hidden = false; };
  const step = async () => {
    if (next === 'open') { location.href = '/'; return; }
    go.disabled = true; go.textContent = WORDS[next][1]; err.textContent = '';
    try {
      const p = await post(next, key);
      if (p.shown) { head('On the site.', 'Everyone sees it now.'); $('l-what').textContent = 'The address and the Buy button are live.'; next = 'open'; }
      else if (p.mint) { address(p.mint); head('Launched.', 'Only you see the address.'); $('l-what').textContent = 'Tap the address to copy it. It is not on the site until you press the button.'; $('l-nums').hidden = true; $('l-see').href = `https://raydium.io/launchpad/token/?mint=${p.mint}`; $('l-see').hidden = false; next = 'show'; }
      else { address(p.address); $('l-what').textContent = `Dry run passed. ${p.name}, $${p.symbol}, first buy ${p.percent}%. Fees go to ${p.feesTo.slice(0, 4)}…${p.feesTo.slice(-4)}.`; $('l-sol').textContent = `${p.allSol.toFixed(3)} SOL`; $('l-have').textContent = `${p.haveSol.toFixed(3)} SOL`; next = 'send'; }
    } catch (e) { err.textContent = e.message; if (next === 'send') next = 'plan'; } finally { go.disabled = false; go.textContent = WORDS[next][0]; }
  };
  go.onclick = step; step();
}
