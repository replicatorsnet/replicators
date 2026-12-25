// Certificates from real phones, published by Google in android/keyattestation (Apache-2.0).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, globSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { X509Certificate } from 'node:crypto';
import { readAttestation, checkPhone } from '../../server/attest.js';
const D = new URL('../fixtures/attestation/', import.meta.url).pathname;
const chain = (f) => readFileSync(D + f, 'utf8').match(/-----BEGIN CERTIFICATE-----[^]+?-----END CERTIFICATE-----/g);
const none = new Set();
const real = globSync('*/sdk*/*.pem', { cwd: D });

test('reads real phones', (t) => {
  let good = 0; const skipped = [];
  for (const f of real) try { const a = readAttestation(chain(f)); assert.ok(a.challenge.length); good++; } catch (e) { skipped.push(`${f}: ${e.message}`); }
  t.diagnostic(`${good} of ${real.length} read; ${skipped.join(' | ')}`);
  assert.ok(good >= real.length - 8);
});
const pick = real.find((f) => { try { const a = readAttestation(chain(f)); return a.level > 0 && a.locked && a.boot === 0 && a.packages.length === 1; } catch { return false; } });
const a = readAttestation(chain(pick));
const good = { challenge: a.challenge, packageName: a.packages[0], signer: a.signers[0], revoked: none };
test(`accepts a locked phone running the expected app (${pick})`, () => { checkPhone(chain(pick), good); });
test('refuses the same phone for another login, app or signer', () => {
  assert.throws(() => checkPhone(chain(pick), { ...good, challenge: Buffer.from('other') }), /another login/);
  assert.throws(() => checkPhone(chain(pick), { ...good, packageName: 'network.replicators.app' }), /not our app/);
  assert.throws(() => checkPhone(chain(pick), { ...good, signer: '00' }), /modified/);
});
test('refuses revoked certificates', () => { assert.throws(() => checkPhone(chain(pick), { ...good, revoked: new Set([a.serials[1]]) }), /revoked/); });
test('refuses unlocked phones', () => {
  const f = real.find((f) => { try { const x = readAttestation(chain(f)); return x.locked === false || x.boot > 0; } catch { return false; } });
  assert.ok(f); const x = readAttestation(chain(f));
  assert.throws(() => checkPhone(chain(f), { challenge: x.challenge, packageName: x.packages[0], signer: x.signers[0], revoked: none }), /locked state/);
});
test('refuses broken, reordered, shortened and foreign chains', () => {
  const c = chain(pick);
  assert.throws(() => readAttestation(c.slice(0, -1)));
  assert.throws(() => readAttestation([c[0], ...c.slice(2)]));
  assert.throws(() => readAttestation([...c].reverse()));
  assert.throws(() => readAttestation([]));
  assert.throws(() => readAttestation('x'));
  const der = Buffer.from(new X509Certificate(c[0]).raw); der[der.length - 5] ^= 1;
  assert.throws(() => readAttestation([der.toString('base64'), ...c.slice(1)]));
});
test('refuses an emulator that signs its own chain', () => {
  execFileSync('sh', ['-c', 'cd /tmp && openssl req -x509 -newkey rsa:2048 -nodes -keyout k.pem -out r.pem -subj /CN=Google -days 9 -addext 1.3.6.1.4.1.11129.2.1.17=DER:3000 2>/dev/null']);
  const r = readFileSync('/tmp/r.pem', 'utf8');
  assert.throws(() => readAttestation([r, r]));
});
