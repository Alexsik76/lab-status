/**
 * The public page's service on Cloudflare.
 *
 * - Static files: the public build (`dist-public/`), served by Workers static assets without
 *   running this script (free, not counted against the request quota).
 * - `GET /live` (WebSocket): a visitor's live feed, from the relay.
 * - `GET /home` (WebSocket, `Authorization: Bearer <HOME_KEY>`): home's single connection.
 * - `GET /api/public`: the latest document as JSON (first load without WebSocket, and the full
 *   page's check whether the public entrance answers; any origin may read it).
 *
 * Everything else is 404. One relay object (`Relay`, name "main") holds every connection; it
 * uses the WebSocket Hibernation API, so it is not billed for duration while nothing happens.
 */
import { DurableObject } from 'cloudflare:workers'
import { networkKey } from './network'

export interface Env {
  RELAY: DurableObjectNamespace<Relay>
  /** Shared with home (`RELAY_KEY` there); a secret of the Worker, never in the repository. */
  HOME_KEY: string
  /** Optional: the most visitors connected at once (default 200); more get 503. */
  MAX_VIEWERS?: string
}

const DEFAULT_MAX_VIEWERS = 200
/** The largest message home may send (the document is ~5 kB). */
const MAX_HOME_MESSAGE = 256 * 1024
/** The latest document is written to storage at most this often (free plan: 100k rows/day). */
const PERSIST_MS = 60_000
/** How long `/api/public` answers are kept in the edge cache. */
const PUBLIC_CACHE_S = 5

const SECURITY_HEADERS: Record<string, string> = {
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'no-referrer',
}

function plain(status: number, text: string, headers: Record<string, string> = {}): Response {
  return new Response(text, { status, headers: { 'Content-Type': 'text/plain; charset=utf-8', ...SECURITY_HEADERS, ...headers } })
}

function isWebSocketUpgrade(request: Request): boolean {
  return request.method === 'GET' && request.headers.get('Upgrade')?.toLowerCase() === 'websocket'
}

/** Constant-time comparison of the bearer token with the key. */
async function keyMatches(header: string | null, key: string | undefined): Promise<boolean> {
  if (!key || !header?.startsWith('Bearer ')) return false
  const encoder = new TextEncoder()
  const [a, b] = await Promise.all([
    crypto.subtle.digest('SHA-256', encoder.encode(header.slice(7))),
    crypto.subtle.digest('SHA-256', encoder.encode(key)),
  ])
  return crypto.subtle.timingSafeEqual(a, b)
}

function relay(env: Env): DurableObjectStub<Relay> {
  return env.RELAY.get(env.RELAY.idFromName('main'))
}

export default {
  async fetch(request: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
    const url = new URL(request.url)
    switch (url.pathname) {
      case '/live': {
        if (!isWebSocketUpgrade(request)) return plain(426, 'WebSocket only', { Upgrade: 'websocket' })
        // A browser always sends its page's origin; only this site's own page may connect.
        const origin = request.headers.get('Origin')
        if (origin !== null && origin !== url.origin) return plain(403, 'Forbidden')
        return relay(env).fetch('https://relay/viewer', { headers: request.headers })
      }
      case '/home': {
        if (!isWebSocketUpgrade(request)) return plain(426, 'WebSocket only', { Upgrade: 'websocket' })
        if (!(await keyMatches(request.headers.get('Authorization'), env.HOME_KEY))) return plain(401, 'Unauthorized')
        return relay(env).fetch('https://relay/home', { headers: request.headers })
      }
      case '/api/public': {
        if (request.method !== 'GET' && request.method !== 'HEAD') return plain(405, 'Method Not Allowed', { Allow: 'GET' })
        const cacheKey = new Request(url.origin + url.pathname)
        const cached = await caches.default.match(cacheKey)
        if (cached) return cached
        const answer = await relay(env).fetch('https://relay/doc')
        const response = new Response(answer.body, {
          status: answer.status,
          headers: {
            'Content-Type': 'application/json',
            'Cache-Control': `public, max-age=${PUBLIC_CACHE_S}`,
            'Access-Control-Allow-Origin': '*',
            ...SECURITY_HEADERS,
          },
        })
        if (response.ok) ctx.waitUntil(caches.default.put(cacheKey, response.clone()))
        return response
      }
      default:
        return plain(404, 'Not Found')
    }
  },
} satisfies ExportedHandler<Env>

interface Last {
  /** The document as home sent it (JSON text), its time, and whether home was connected. */
  doc: string | null
  sentAt: string | null
  /** When home's connection was lost, while it is. */
  offlineSince: string | null
}

type Role = 'home' | 'viewer'

/**
 * The relay. Messages to visitors (JSON text):
 * - `{"type": "doc", "sentAt", "doc"}`: the latest document (on connect, then on every change);
 * - `{"type": "alive", "sentAt"}`: home is connected and the document did not change;
 * - `{"type": "home", "online", "since"}`: home's connection state (on connect and on change);
 * - `{"type": "here", "home"}`: whether this visitor's public address is home's own network
 *   (see network.ts; on connect and whenever home connects from another address). No address is
 *   ever sent or logged; only keyed hashes of the networks are kept.
 * To home: `{"type": "viewers", "count"}` on connect and whenever the count changes.
 * Visitors are not expected to send anything; one that does is disconnected.
 */
export class Relay extends DurableObject<Env> {
  private last: Last = { doc: null, sentAt: null, offlineSince: null }
  private persistedAt = 0
  /** The keyed hash of the network home's connection comes from (kept after home disconnects). */
  private homeNet: string | null = null

  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env)
    // Woken from hibernation, the object starts afresh: the latest document comes from storage.
    ctx.blockConcurrencyWhile(async () => {
      this.last = (await ctx.storage.get<Last>('last')) ?? this.last
      this.homeNet = (await ctx.storage.get<string>('homeNet')) ?? null
    })
    // A visitor's text "ping" is answered without waking the object (not billed).
    ctx.setWebSocketAutoResponse(new WebSocketRequestResponsePair('ping', 'pong'))
  }

  private sockets(role: Role): WebSocket[] {
    return this.ctx.getWebSockets(role).filter((ws) => ws.readyState === WebSocket.OPEN)
  }

  private maxViewers(): number {
    const n = Number(this.env.MAX_VIEWERS)
    return Number.isInteger(n) && n > 0 ? n : DEFAULT_MAX_VIEWERS
  }

  private homeMessage(): string {
    const online = this.sockets('home').length > 0
    return JSON.stringify({ type: 'home', online, since: online ? null : this.last.offlineSince })
  }

  private docMessage(): string | null {
    if (!this.last.doc) return null
    return `{"type":"doc","sentAt":${JSON.stringify(this.last.sentAt)},"doc":${this.last.doc}}`
  }

  private hereMessage(ws: WebSocket): string {
    const net = (ws.deserializeAttachment() as { net?: string | null } | null)?.net ?? null
    return JSON.stringify({ type: 'here', home: net !== null && net === this.homeNet })
  }

  private tellHere(): void {
    for (const ws of this.sockets('viewer')) {
      try {
        ws.send(this.hereMessage(ws))
      } catch {
        // Closing; ignored.
      }
    }
  }

  private broadcast(message: string): void {
    for (const ws of this.sockets('viewer')) {
      try {
        ws.send(message)
      } catch {
        // A socket closing meanwhile; its close event cleans up.
      }
    }
  }

  private tellHome(exclude?: WebSocket): void {
    const count = this.sockets('viewer').filter((ws) => ws !== exclude).length
    for (const ws of this.sockets('home')) {
      try {
        ws.send(JSON.stringify({ type: 'viewers', count }))
      } catch {
        // Closing; ignored.
      }
    }
  }

  private async persist(force = false): Promise<void> {
    const now = Date.now()
    if (!force && now - this.persistedAt < PERSIST_MS) return
    this.persistedAt = now
    await this.ctx.storage.put('last', this.last)
  }

  async fetch(request: Request): Promise<Response> {
    const path = new URL(request.url).pathname
    if (path === '/doc') {
      return new Response(this.last.doc ?? 'null', { status: this.last.doc ? 200 : 503 })
    }
    const role: Role | null = path === '/viewer' ? 'viewer' : path === '/home' ? 'home' : null
    if (!role) return new Response('Not Found', { status: 404 })
    if (role === 'viewer' && this.sockets('viewer').length >= this.maxViewers()) {
      return new Response('Too many visitors', { status: 503, headers: { 'Retry-After': '30' } })
    }
    const { 0: client, 1: server } = new WebSocketPair()
    const net = await networkKey(request.headers.get('CF-Connecting-IP'), this.env.HOME_KEY)
    if (role === 'home') {
      // One home: a new connection replaces the old one.
      for (const old of this.sockets('home')) old.close(4000, 'replaced')
      this.ctx.acceptWebSocket(server, ['home'])
      this.last.offlineSince = null
      this.tellHome()
      this.broadcast(this.homeMessage())
      if (net && net !== this.homeNet) {
        this.homeNet = net
        await this.ctx.storage.put('homeNet', net)
        this.tellHere()
      }
    } else {
      this.ctx.acceptWebSocket(server, ['viewer'])
      server.serializeAttachment({ net })
      server.send(this.homeMessage())
      server.send(this.hereMessage(server))
      const doc = this.docMessage()
      if (doc) server.send(doc)
      this.tellHome()
    }
    return new Response(null, { status: 101, webSocket: client })
  }

  async webSocketMessage(ws: WebSocket, message: string | ArrayBuffer): Promise<void> {
    const [role] = this.ctx.getTags(ws)
    if (role !== 'home') {
      ws.close(1008, 'visitors do not send')
      return
    }
    if (typeof message !== 'string' || message.length > MAX_HOME_MESSAGE) return
    let parsed: { type?: unknown; sentAt?: unknown; doc?: unknown }
    try {
      parsed = JSON.parse(message)
    } catch {
      return
    }
    const sentAt = typeof parsed.sentAt === 'string' ? parsed.sentAt : null
    if (parsed.type === 'doc' && parsed.doc && typeof parsed.doc === 'object') {
      this.last = { doc: JSON.stringify(parsed.doc), sentAt, offlineSince: null }
      this.broadcast(this.docMessage()!)
      await this.persist()
    } else if (parsed.type === 'alive') {
      this.broadcast(JSON.stringify({ type: 'alive', sentAt }))
    }
  }

  async webSocketClose(ws: WebSocket, code: number): Promise<void> {
    await this.dropped(ws, code)
  }

  async webSocketError(ws: WebSocket): Promise<void> {
    await this.dropped(ws, 1011)
  }

  private async dropped(ws: WebSocket, code: number): Promise<void> {
    const [role] = this.ctx.getTags(ws)
    try {
      ws.close(code === 1005 || code === 1006 ? 1000 : code, 'closed')
    } catch {
      // Already closed.
    }
    if (role === 'home') {
      if (this.sockets('home').some((other) => other !== ws)) return // replaced by a new one
      this.last.offlineSince = new Date().toISOString()
      this.broadcast(this.homeMessage())
      await this.persist(true)
    } else {
      this.tellHome(ws)
    }
  }
}
