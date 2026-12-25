import test from 'node:test'; import assert from 'node:assert/strict';
import { visitor } from '../../server/visitor.js';
const req = (xff, cf, peer = '10.0.0.1') => ({ headers: { 'x-forwarded-for': xff, 'cf-connecting-ip': cf }, socket: { remoteAddress: peer } });
test('a visitor through Cloudflare is the one it names', () => { assert.equal(visitor(req('9.9.9.9, 172.70.1.2', '9.9.9.9'), 1), '9.9.9.9'); assert.equal(visitor(req('172.70.1.2', '2001:db8::1'), 1), '2001:db8::1'); assert.equal(visitor(req('2a06:98c0::5', '9.9.9.9'), 1), '9.9.9.9'); });
test('a made up Cloudflare header changes nothing', () => { assert.equal(visitor(req('1.2.3.4, 5.6.7.8', '9.9.9.9'), 1), '5.6.7.8'); assert.equal(visitor(req(undefined, '9.9.9.9', '::ffff:7.7.7.7'), 1), '7.7.7.7'); assert.equal(visitor(req('172.70.1.2', 'nonsense'), 1), '172.70.1.2'); });
