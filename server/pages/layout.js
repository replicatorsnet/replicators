// Shared by every page: head, header, footer and the small helpers. Values are written into the HTML here.
import { url } from './assets.js';
import { config } from '../config.js';
export const esc = (s) => String(s).replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
export const short = (s) => `${s.slice(0, 4)}…${s.slice(-4)}`;
export const sol = (l) => (Number(l) / 1e9).toLocaleString('en-US', { maximumFractionDigits: Number(l) < 1e6 ? 6 : Number(l) < 1e9 ? 5 : 3 });
export const num = (n) => Number(n).toLocaleString('en-US');
export const many = (n, one, more = `${one}s`) => `${num(n)} ${Number(n) === 1 ? one : more}`;
export const size = (b) => (b >= 2 ** 30 ? `${(b / 2 ** 30).toFixed(1)} GB` : `${num(Math.round(b / 2 ** 20))} MB`);
export const tx = (s) => `https://solscan.io/tx/${s}`, acc = (s) => `https://solscan.io/account/${s}`;
export const out = (href, text, cls = '') => `<a href="${esc(href)}" target="_blank" rel="noopener"${cls ? ` class="${cls}"` : ''}>${text}</a>`;
// Written in UTC, turned into the visitor's own time when scripts run.
export const when = (d) => { const t = new Date(d); return `<time datetime="${t.toISOString()}">${t.toLocaleString('en-GB', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', timeZone: 'UTC' })} UTC</time>`; };

export const BARS = [[104, 93, 236], [104, 169, 110], [230, 169, 110], [104, 245, 47], [167, 245, 47], [230, 245, 47], [293, 245, 47]];
const bar = ([x, y, w]) => `<path d="M${x} ${y}h${w}l-44 62h${-w}z"/>`;
const defs = '<svg width="0" height="0" class="defs" aria-hidden="true"><defs><linearGradient id="g" gradientUnits="userSpaceOnUse" x1="70" y1="330" x2="340" y2="70"><stop stop-color="#8b4dff"/><stop offset=".52" stop-color="#5c8dff"/><stop offset="1" stop-color="#1ff0a4"/></linearGradient></defs></svg>';
export const mark = (cls = '', bars = BARS) => `<svg class="mark ${cls}" viewBox="56 89 288 222" fill="url(#g)" aria-hidden="true">${bars.map(bar).join('')}</svg>`;
// A still picture with its own crop for phones.
export const art = (name, alt = '', cls = 'art', first = true) => `<picture class="${cls}"><source media="(max-width:900px)" srcset="${url(`${name}-phone.jpg`)}"><img src="${url(`${name}.jpg`)}" alt="${esc(alt)}"${first ? ' fetchpriority="high"' : ' loading="lazy" decoding="async"'}></picture>`;

const buyLink = (t) => `https://raydium.io/launchpad/token/?mint=${t}`;
export function header({ token, symbol, github }, at = '') {
  const links = [['/#story', 'The story'], ['/#how', 'How it works'], ['/explorer', 'Explorer'], ['/live', 'Live'], ['/rpc', 'RPC'], ['/data', 'AI data'], ['/agents', 'Agents'], ['/whitepaper', 'Whitepaper'], ['/download', 'Get the app']];
  const nav = links.map(([h, t]) => `<a href="${h}"${h === at ? ' aria-current="page"' : ''}>${t}</a>`).join('') + (github ? out(github, 'GitHub') : '');
  return `<header><a class="brand" href="/">${mark()}Replicators</a><nav aria-label="Main">${nav}</nav>
<div class="tok">${token ? `<button class="ca" data-copy="${esc(token)}" title="${esc(token)}" aria-label="Copy contract address ${esc(token)}">${esc(short(token))}</button><a class="btn small" href="${esc(buyLink(token))}" target="_blank" rel="noopener">Buy${symbol ? ` $${esc(symbol)}` : ''}</a>` : '<a class="btn small" href="/earn">Start earning</a>'}
<button class="burger" aria-label="Menu" aria-expanded="false" aria-controls="menu"><i></i><i></i></button></div></header>
<div class="menu" id="menu" hidden><nav aria-label="Menu"><a href="/">Home</a><a href="/earn">Start earning</a>${nav}</nav>${token ? `<button class="ca whole" data-copy="${esc(token)}">${esc(token)}</button>` : ''}</div>`;
}
const footer = ({ stats: s, github }) => `<footer class="wrap"><a class="brand" href="/">${mark()}Replicators</a><nav aria-label="Footer"><a href="/earn">Start earning</a><a href="/explorer">Explorer</a><a href="/live">Live</a><a href="/rpc">RPC</a><a href="/data">AI data</a><a href="/agents">Agents</a><a href="/whitepaper">Whitepaper</a><a href="/download">Get the app</a>${s?.program ? out(acc(s.program), 'Program') : ''}${s?.treasury ? out(acc(s.treasury), 'Miners&#39; treasury') : ''}${github ? out(github, 'GitHub') : ''}${out(config.xUrl, 'X')}<!--email_off--><a href="mailto:dev@replicators.network">dev@replicators.network</a><!--/email_off--></nav></footer>`;

const ABOUT = 'Solana planned Replicators in 2019 and never finished them. Now your phone stores a piece of Solana and gets paid in SOL.';
// kind names the script that brings the page to life.
export function page(ctx, { kind, title, about = ABOUT, at, body, top = '', share = 'Keep Solana on your phone', hidden }) {
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover">
<title>${esc(title)}</title><meta name="description" content="${esc(about)}"><meta name="theme-color" content="#000000">${hidden ? '<meta name="robots" content="noindex">' : ''}
<meta property="og:title" content="${esc(share)}"><meta property="og:description" content="${esc(about)}"><meta property="og:image" content="${config.siteUrl}/web/hero.jpg"><meta name="twitter:card" content="summary_large_image"><meta name="twitter:site" content="@replicatorsnet">
<link rel="icon" href="/web/icon.svg" type="image/svg+xml"><link rel="apple-touch-icon" href="/web/icon-180.png"><link rel="manifest" href="/manifest.webmanifest"><meta name="apple-mobile-web-app-title" content="Replicators"><meta name="mobile-web-app-capable" content="yes"><meta name="apple-mobile-web-app-status-bar-style" content="black">
<link rel="preload" href="/web/inter.woff2" as="font" type="font/woff2" crossorigin><link rel="stylesheet" href="${url('style.css')}"><script>document.documentElement.classList.add('js');addEventListener('submit',function(e){var b=e.target.querySelector('button');if(!window.ready&&e.target.id==='mine'){e.preventDefault();window.early=1;b.dataset.was=b.textContent;b.textContent='One moment'}},true)</script></head><body data-page="${kind}">
${defs}<a class="skip" href="#main">Skip to content</a>${top || header(ctx, at)}
<main id="main" tabindex="-1">${body}</main>${footer(ctx)}
<script type="module" src="${url('app.js')}"></script></body></html>`;
}
