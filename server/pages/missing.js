import { page } from './layout.js';
import { opening } from './parts.js';
export const missing = (ctx, what = 'This page') => page(ctx, { kind: 'missing', title: 'Not found | Replicators', hidden: true, body: opening('gap', 'A phone with one bar of the mark fallen out', `<h1>${what} <span>fell out.</span></h1><p class="lead">The rest of Solana is still here.</p><p class="acts"><a class="btn" href="/">Go home</a><a class="btn ghost" href="/explorer">Explorer</a></p>`) });

