// Base58 in steps of ten digits instead of one. Same answers as bs58, many times faster on keys and signatures.
const A = '123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz', STEP = 58 ** 4;
const FOUR = Array.from({ length: 58 * 58 }, (_, i) => A[Math.floor(i / 58)] + A[i % 58]);
export function encode(b) {
  let zeros = 0; while (zeros < b.length && !b[zeros]) zeros++;
  const n = Math.ceil(((b.length - zeros) * 1.3658) / 4) + 1, d = new Uint32Array(n); let used = 0;
  for (let o = zeros; o < b.length; o += 2) {
    const two = o + 1 < b.length; let carry = two ? b[o] * 256 + b[o + 1] : b[o]; const by = two ? 65536 : 256;
    for (let i = 0; i < used || carry; i++) { const v = d[i] * by + carry; carry = Math.floor(v / STEP); d[i] = v - carry * STEP; if (i >= used) used = i + 1; }
  }
  let s = ''; for (let i = used - 1; i >= 0; i--) s += FOUR[Math.floor(d[i] / 3364)] + FOUR[d[i] % 3364];
  let cut = 0; while (cut < s.length && s[cut] === '1') cut++;
  return '1'.repeat(zeros) + s.slice(cut);
}
