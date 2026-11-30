// Unit test of the address comparison (no wrangler needed): node --test --experimental-strip-types
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { networkKey, networkOf } from '../src/network.ts'

test('IPv4: the address itself', () => {
  assert.equal(networkOf('203.0.113.7'), '4:203.0.113.7')
  assert.equal(networkOf(' 203.0.113.7 '), '4:203.0.113.7')
  assert.equal(networkOf('::ffff:203.0.113.7'), '4:203.0.113.7')
  assert.equal(networkOf('::ffff:cb00:7107'), '4:203.0.113.7')
  assert.notEqual(networkOf('203.0.113.7'), networkOf('203.0.113.8'))
})

test('IPv6: the /64 prefix, however the address is written', () => {
  const a = networkOf('2001:db8:12:34::1')
  assert.equal(a, '6:2001:db8:12:34')
  assert.equal(networkOf('2001:0DB8:0012:0034:aaaa:bbbb:cccc:dddd'), a)
  assert.equal(networkOf('2001:db8:12:34:1:2:3:4%eth0'), a)
  assert.notEqual(networkOf('2001:db8:12:35::1'), a)
  assert.equal(networkOf('::1'), '6:0:0:0:0')
})

test('not an address', () => {
  for (const bad of [null, undefined, '', 'home', '256.1.1.1', '1.2.3', '2001:db8::1::2', '1:2:3:4:5:6:7:8:9', 'g::1'])
    assert.equal(networkOf(bad), null, String(bad))
})

test('keys: equal for one network, different for another or another secret, opaque', async () => {
  const k1 = await networkKey('2001:db8:12:34::1', 's1')
  assert.equal(await networkKey('2001:db8:12:34::99', 's1'), k1)
  assert.notEqual(await networkKey('2001:db8:12:35::1', 's1'), k1)
  assert.notEqual(await networkKey('2001:db8:12:34::1', 's2'), k1)
  assert.match(k1, /^[0-9a-f]{64}$/)
  assert.ok(!k1.includes('2001'))
  assert.equal(await networkKey('not-an-ip', 's1'), null)
  assert.equal(await networkKey('203.0.113.7', ''), null)
})
