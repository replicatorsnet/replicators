// Android hardware key attestation: proves a login came from our app, unmodified, on a real
// phone with a locked bootloader. The phone's secure chip signs the statement and the
// certificate chain ends at Google's published roots.
import { X509Certificate } from 'node:crypto';
import { readFileSync } from 'node:fs';
const ROOTS = new Set(JSON.parse(readFileSync(new URL('./google-roots.json', import.meta.url))).map((p) => new X509Certificate(p).publicKey.export({ type: 'spki', format: 'der' }).toString('base64')));
const OID = Buffer.from('060a2b06010401d679020111', 'hex');
const no = (why) => { throw new Error(why); };

function der(b, o = 0) {
  if (o + 2 > b.length) no('certificate data cut short');
  let tag = b[o] & 31, cls = b[o] >> 6, p = o + 1;
  if (tag === 31) { tag = 0; do { tag = tag * 128 + (b[p] & 127); } while (b[p++] & 128 && p < b.length); }
  let len = b[p++];
  if (len & 128) { let n = len & 127; if (!n || n > 4) no('bad length'); for (len = 0; n--; ) len = len * 256 + b[p++]; }
  if (!(p + len <= b.length)) no('certificate data cut short');
  return { tag, cls, body: b.subarray(p, p + len), start: o, end: p + len };
}
const list = (b) => { const r = []; for (let o = 0; o < b.length; ) { const x = der(b, o); r.push(x); o = x.end; } return r; };
const int = (x) => { let v = 0; for (const c of x.body) v = v * 256 + c; return v; };

function description(cert) {
  // Walk the real extension list. Searching raw bytes would let a planted copy win.
  const tbs = list(der(cert.raw).body)[0];
  const ext = list(tbs.body).find((x) => x.cls === 2 && x.tag === 3);
  if (!ext) return null;
  for (const e of list(der(ext.body).body)) {
    const f = list(e.body);
    if (e.body.subarray(f[0].start, f[0].end).equals(OID)) return der(f.at(-1).body).body;
  }
  return null;
}

export function readAttestation(chain) {
  if (!Array.isArray(chain) || chain.length < 2 || chain.length > 8) no('bad certificate chain');
  const certs = chain.map((c) => new X509Certificate(typeof c === 'string' && !c.startsWith('-----') ? Buffer.from(c, 'base64') : c));
  // The statement must sit in the leaf only. A key made on the phone could otherwise
  // sign a further certificate carrying a forged statement.
  if (certs.slice(1).some((c) => description(c))) no('statement not in the leaf certificate');
  const d = description(certs[0]);
  if (!d) no('no hardware statement');
  for (let i = 0; i < certs.length - 1; i++) if (!certs[i].verify(certs[i + 1].publicKey)) no('broken certificate chain');
  const root = certs.at(-1);
  if (!ROOTS.has(root.publicKey.export({ type: 'spki', format: 'der' }).toString('base64')) || !root.verify(root.publicKey)) no('chain does not end at Google');
  const f = list(d);
  const auth = (x) => new Map(list(x.body).map((t) => [t.tag, t.body]));
  const soft = auth(f[6]), hard = auth(f[7]);
  const out = { serials: certs.map((c) => c.serialNumber.toLowerCase().replace(/^0+(?=.)/, '')), certs, level: Math.min(int(f[1]), int(f[3])), challenge: f[4].body, packages: [], signers: [] };
  if (hard.has(704)) { const r = list(der(hard.get(704)).body); out.locked = r[1].body[0] !== 0; out.boot = int(r[2]); }
  if (soft.has(709)) {
    const [pk, sg] = list(der(der(soft.get(709)).body).body);
    out.packages = list(pk.body).map((x) => list(x.body)[0].body.toString());
    out.signers = list(sg.body).map((x) => x.body.toString('hex'));
  }
  return out;
}

let revoked = null, fetched = 0;
export async function revocations() {
  if (revoked && Date.now() - fetched < 6 * 3600_000) return revoked;
  const r = await fetch('https://android.googleapis.com/attestation/status', { signal: AbortSignal.timeout(15_000) });
  if (!r.ok) { if (revoked) return revoked; no('revocation list unavailable'); }
  revoked = new Set(Object.keys((await r.json()).entries).map((k) => k.toLowerCase()));
  fetched = Date.now();
  return revoked;
}

export function checkPhone(chain, { challenge, packageName, signer, revoked: list, now = Date.now() }) {
  const a = readAttestation(chain);
  if (a.serials.some((s) => list.has(s) || list.has(BigInt(`0x${s}`).toString()))) no('certificate revoked');
  // Many real phones ship with an expired factory leaf, so dates are enforced above the leaf only.
  for (const c of a.certs.slice(1)) if (now < Date.parse(c.validFrom) - 86_400_000) no('certificate from the future');
  if (a.level < 1) no('not backed by hardware');
  if (!a.locked || a.boot !== 0) no('phone is not in its original locked state');
  if (!a.challenge.equals(Buffer.from(challenge))) no('statement is for another login');
  if (a.packages.length !== 1 || a.packages[0] !== packageName) no('not our app');
  if (a.signers.length !== 1 || a.signers[0] !== signer) no('app was modified');
  return a;
}
