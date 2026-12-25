import { page, BARS, mark } from './layout.js';
import { opening, START } from './parts.js';
import { qrSvg } from './qr.js';
const step = (n, h, p) => `<li>${mark('', BARS.slice(0, [1, 3, 7][n]))}<h3>${h}</h3><p>${p}</p></li>`;
export function download(ctx, { apk, link }) {
  const where = link.replace(/^https?:\/\//, '');
  const inside = apk
    ? `<h1>Replicators <span>for Android.</span></h1><p class="lead">Keep a piece of Solana in your pocket and get paid in SOL.</p><p class="acts"><a class="btn" href="/replicators.apk" download>Download the app</a><span class="dim">${(apk / 2 ** 20).toFixed(1)} MB</span></p><p class="small-print">On an iPhone, <a href="/earn">start in your browser</a>.</p>`
    : `<h1>Replicators <span>on your phone.</span></h1><p class="lead">Keep a piece of Solana in your pocket and get paid in SOL.</p><p class="acts"><a class="btn" href="/earn">${START}</a></p>`;
  const steps = apk
    ? [['Download', 'Tap Download the app and open the file.'], ['Allow', 'Android asks once if this file may install. Say yes.'], ['Earn', 'Open Replicators, paste your wallet, tap Start earning.']]
    : [['Open', 'Open Replicators on your phone.'], ['Install', 'In the browser menu, tap Install app or Add to Home Screen.'], ['Earn', 'Paste your wallet, tap Start earning.']];
  return page(ctx, { kind: 'download', at: '/download', title: 'Get the app | Replicators', share: 'Replicators on your phone', body: `${opening('app', 'A black phone showing the Replicators mark', `${inside}<div class="scan">${qrSvg(link, `QR code for ${where}`)}<p><b>Point your camera here</b>Opens on your phone.</p></div>`, 'get')}
<section class="wrap block-of"><h2>Three steps, <span>one minute.</span></h2><ol class="trio">${steps.map(([h, p], i) => step(i, h, p)).join('')}</ol></section>` });
}

