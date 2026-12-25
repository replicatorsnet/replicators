import { readFileSync } from 'node:fs';
import { loadCore } from './core.js';
let p;
export const core = () => (p ??= loadCore(readFileSync(new URL('./core.wasm', import.meta.url))));
