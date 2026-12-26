// The address of a visitor. Railway writes it into X-Real-IP on every request and drops whatever was sent there. The end of
// X-Forwarded-For can be one of its own relays, which many people share, so that is read only when X-Real-IP is missing.
// An address of Cloudflare is not a visitor: then it is the one Cloudflare names. Its header counts only then, so nobody
// can make up an address.
import { BlockList, isIP } from 'node:net';
const CLOUDFLARE = new BlockList();
for (const r of '173.245.48.0/20 103.21.244.0/22 103.22.200.0/22 103.31.4.0/22 141.101.64.0/18 108.162.192.0/18 190.93.240.0/20 188.114.96.0/20 197.234.240.0/22 198.41.128.0/17 162.158.0.0/15 104.16.0.0/13 104.24.0.0/14 172.64.0.0/13 131.0.72.0/22 2400:cb00::/32 2606:4700::/32 2803:f800::/32 2405:b500::/32 2405:8100::/32 2a06:98c0::/29 2c0f:f248::/32'.split(' ')) { const [a, n] = r.split('/'); CLOUDFLARE.addSubnet(a, Number(n), a.includes(':') ? 'ipv6' : 'ipv4'); }
const plain = (s) => String(s ?? '').trim().replace(/^::ffff:/, '');
const theirs = (ip) => { const v = isIP(ip); return !!v && CLOUDFLARE.check(ip, v === 6 ? 'ipv6' : 'ipv4'); };
export function visitor(req, hops) {
  const real = hops ? plain(req.headers['x-real-ip']) : '';
  const hop = isIP(real) ? real : plain(hops ? String(req.headers['x-forwarded-for'] ?? '').split(',').map(plain).filter(Boolean).at(-hops) : '') || plain(req.socket.remoteAddress);
  const named = plain(req.headers['cf-connecting-ip']);
  return theirs(hop) && isIP(named) ? named : hop;
}
