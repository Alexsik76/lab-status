// Integration test of the service against a running `wrangler dev` (local workerd):
//   printf 'HOME_KEY=test-home-key\n' > ../.dev.vars; npx wrangler dev --port 8787 &; npm test
// Skipped when nothing answers at RELAY_TEST_URL (default http://127.0.0.1:8787).
import assert from 'node:assert/strict'
import { after, before, test } from 'node:test'

const BASE = process.env.RELAY_TEST_URL ?? 'http://127.0.0.1:8787'
const WS = BASE.replace(/^http/, 'ws')
const KEY = process.env.RELAY_TEST_KEY ?? 'test-home-key'

let up = false
before(async () => {
  try {
    up = (await fetch(BASE + '/')).ok
  } catch {
    up = false
  }
})

const sockets = []
after(() => sockets.forEach((ws) => ws.close()))

/** A WebSocket with a queue of received JSON messages. */
function connect(path, headers = {}) {
  const ws = new WebSocket(WS + path, { headers })
  sockets.push(ws)
  const queue = []
  const waiters = []
  ws.addEventListener('message', (event) => {
    const message = JSON.parse(event.data)
    if (process.env.DEBUG_RELAY) console.log(path, message)
    const waiter = waiters.findIndex((w) => w.match(message))
    if (waiter >= 0) waiters.splice(waiter, 1)[0].resolve(message)
    else queue.push(message)
  })
  const opened = new Promise((resolve, reject) => {
    ws.addEventListener('open', () => resolve(ws))
    ws.addEventListener('error', (e) => reject(new Error(`cannot open ${path}: ${e.message ?? e.type}`)))
  })
  const closed = new Promise((resolve) => ws.addEventListener('close', (e) => resolve(e.code)))
  function next(match = () => true, timeoutMs = 3000) {
    const i = queue.findIndex(match)
    if (i >= 0) return Promise.resolve(queue.splice(i, 1)[0])
    return new Promise((resolve, reject) => {
      const waiter = { match, resolve }
      waiters.push(waiter)
      setTimeout(() => {
        const j = waiters.indexOf(waiter)
        if (j >= 0) {
          waiters.splice(j, 1)
          reject(new Error('timed out waiting for a message'))
        }
      }, timeoutMs)
    })
  }
  return { ws, opened, closed, next }
}

const type = (t) => (m) => m.type === t
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

test('home needs the key', async (t) => {
  if (!up) return t.skip('no local service')
  await assert.rejects(connect('/home', { Authorization: 'Bearer wrong' }).opened)
  await assert.rejects(connect('/home').opened)
  assert.equal((await fetch(BASE + '/home')).status, 426)
})

test('relays home documents to visitors and reports the visitor count to home', async (t) => {
  if (!up) return t.skip('no local service')
  const home = connect('/home', { Authorization: `Bearer ${KEY}` })
  await home.opened
  assert.equal((await home.next(type('viewers'))).count, 0)

  const doc = { tiles: [{ id: 'a', name: 'Grafana' }], counts: {}, updatedAt: null, panels: {} }
  home.ws.send(JSON.stringify({ type: 'doc', sentAt: '2026-01-02T10:00:00Z', doc }))
  await sleep(100)

  const viewer = connect('/live')
  await viewer.opened
  assert.deepEqual(await viewer.next(type('home')), { type: 'home', online: true, since: null })
  const first = await viewer.next(type('doc'))
  assert.deepEqual(first.doc, doc)
  assert.equal(first.sentAt, '2026-01-02T10:00:00Z')
  assert.equal((await home.next(type('viewers'))).count, 1)

  const second = connect('/live')
  await second.opened
  assert.deepEqual((await second.next(type('doc'))).doc, doc) // its own greeting
  assert.equal((await home.next(type('viewers'))).count, 2)

  home.ws.send(JSON.stringify({ type: 'doc', sentAt: '2026-01-02T10:00:01Z', doc: { ...doc, tiles: [] } }))
  assert.deepEqual((await viewer.next(type('doc'))).doc.tiles, [])
  assert.deepEqual((await second.next(type('doc'))).doc.tiles, [])
  home.ws.send(JSON.stringify({ type: 'alive', sentAt: '2026-01-02T10:00:11Z' }))
  assert.equal((await viewer.next(type('alive'))).sentAt, '2026-01-02T10:00:11Z')

  // GET /api/public: the latest document, any origin may read it.
  await sleep(5200) // past the edge cache of the earlier 503 answer, if any
  const response = await fetch(BASE + '/api/public')
  assert.equal(response.status, 200)
  assert.equal(response.headers.get('access-control-allow-origin'), '*')
  assert.deepEqual((await response.json()).tiles, [])

  // A visitor that sends anything is disconnected; the count drops.
  second.ws.send('hello')
  assert.equal(await second.closed, 1008)
  assert.equal((await home.next(type('viewers'))).count, 1)

  // Home leaves: visitors are told, with the time.
  home.ws.close(1000)
  const lost = await viewer.next(type('home'))
  assert.equal(lost.online, false)
  assert.ok(!Number.isNaN(Date.parse(lost.since)))

  // Home is back: visitors are told, and get the count.
  const again = connect('/home', { Authorization: `Bearer ${KEY}` })
  await again.opened
  assert.equal((await again.next(type('viewers'))).count, 1)
  assert.equal((await viewer.next(type('home'))).online, true)
})

test('tells each visitor whether it shares home\'s network, without sending addresses', async (t) => {
  if (!up) return t.skip('no local service')
  // wrangler dev passes CF-Connecting-IP through; documentation addresses only.
  const home = connect('/home', { Authorization: `Bearer ${KEY}`, 'CF-Connecting-IP': '2001:db8:12:34::1' })
  await home.opened
  await sleep(100)
  const atHome = connect('/live', { 'CF-Connecting-IP': '2001:db8:12:34:aaaa::5' })
  const away = connect('/live', { 'CF-Connecting-IP': '198.51.100.9' })
  await Promise.all([atHome.opened, away.opened])
  assert.deepEqual(await atHome.next(type('here')), { type: 'here', home: true })
  assert.deepEqual(await away.next(type('here')), { type: 'here', home: false })

  // Home reconnects from another address: every visitor is told again.
  home.ws.close(1000)
  await sleep(100)
  const moved = connect('/home', { Authorization: `Bearer ${KEY}`, 'CF-Connecting-IP': '198.51.100.9' })
  await moved.opened
  assert.deepEqual(await atHome.next(type('here')), { type: 'here', home: false })
  assert.deepEqual(await away.next(type('here')), { type: 'here', home: true })

  // A visitor without a usable address is never at home.
  const unknown = connect('/live', { 'CF-Connecting-IP': 'not-an-address' })
  await unknown.opened
  assert.deepEqual(await unknown.next(type('here')), { type: 'here', home: false })
  moved.ws.close(1000)
})

test('a visitor from another site is refused', async (t) => {
  if (!up) return t.skip('no local service')
  // Node's fetch cannot send an Upgrade header: a WebSocket from a foreign origin is refused instead.
  const foreign = connect('/live', { Origin: 'https://elsewhere.example' })
  await assert.rejects(foreign.opened)
})

test('only the listed routes exist', async (t) => {
  if (!up) return t.skip('no local service')
  for (const path of ['/api/stream', '/api/tiles', '/api/', '/home/x', '/doc', '/viewer']) {
    assert.equal((await fetch(BASE + path)).status, 404, path)
  }
  assert.equal((await fetch(BASE + '/api/public', { method: 'POST' })).status, 405)
  assert.equal((await fetch(BASE + '/live')).status, 426)
})
