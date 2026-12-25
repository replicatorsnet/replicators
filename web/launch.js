import { $ } from '/web/util.js';
const post = async (path, key) => { let r; try { r = await fetch(`/api/launch/${path}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ key }) }); } catch { throw new Error('No connection. Try again.'); } const j = await r.json().catch(() => ({})); if (!r.ok) throw new Error(j.error ?? 'Something went wrong. Try again.'); return j; };
// Checks first, on Solana itself without sending anything. Then the same button launches.
export default function launch() {
  const key = location.hash.slice(1), go = $('l-go'), err = $('l-err'); let ready = false;
  const step = async () => {
    const send = ready; go.disabled = true; go.textContent = send ? 'Launching' : 'Checking'; err.textContent = '';
    try {
      const p = await post(send ? 'send' : 'plan', key); if (p.mint) { location.href = '/'; return; }
      $('l-what').textContent = `${p.name}, $${p.symbol}, with a first buy of ${p.percent}%.`; $('l-sol').textContent = `${p.allSol.toFixed(3)} SOL`; $('l-have').textContent = `${p.haveSol.toFixed(3)} SOL`;
      $('l-ca').textContent = p.address; $('l-ca').dataset.copy = p.address; $('l-plan').hidden = false; ready = true; go.textContent = 'Launch now';
    } catch (e) { err.textContent = e.message; ready = false; go.textContent = 'Check again'; $('l-plan').hidden = true; } finally { go.disabled = false; }
  };
  go.onclick = step; step();
}
