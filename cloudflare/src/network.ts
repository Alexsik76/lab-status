/**
 * "Is this visitor at home?" without any request from the browser to the home network: the
 * relay compares the visitor's public address (CF-Connecting-IP) with the address home's own
 * connection comes from. Same network means the same IPv4 address (home's NAT) or the same
 * IPv6 /64 prefix.
 *
 * Addresses are reduced to a network and then to a keyed hash (HMAC-SHA-256 with the Worker's
 * secret), so the relay keeps, stores and compares only opaque values; no address is sent to a
 * visitor or written to a log.
 */

/** The network of an address: `4:<address>` or `6:<first four groups>`; null when not an IP. */
export function networkOf(ip: string | null | undefined): string | null {
  if (!ip) return null
  const value = ip.trim().toLowerCase()
  const v4 = ipv4(value)
  if (v4) return `4:${v4}`
  if (!value.includes(':')) return null
  const groups = ipv6Groups(value)
  if (!groups) return null
  // An IPv4 address written as IPv6 (::ffff:a.b.c.d) is that IPv4 address.
  if (groups.slice(0, 5).every((g) => g === 0) && groups[5] === 0xffff) {
    return `4:${groups[6] >> 8}.${groups[6] & 255}.${groups[7] >> 8}.${groups[7] & 255}`
  }
  return `6:${groups.slice(0, 4).map((g) => g.toString(16)).join(':')}`
}

function ipv4(value: string): string | null {
  const parts = value.split('.')
  if (parts.length !== 4) return null
  const bytes = parts.map((p) => (/^\d{1,3}$/.test(p) ? Number(p) : NaN))
  return bytes.every((b) => b >= 0 && b <= 255) ? bytes.join('.') : null
}

/** Eight 16-bit groups of an IPv6 address (zone ids and an embedded IPv4 tail allowed). */
function ipv6Groups(value: string): number[] | null {
  let text = value.split('%')[0]
  const tail = text.match(/:(\d{1,3}(?:\.\d{1,3}){3})$/)
  if (tail) {
    const v4 = ipv4(tail[1])
    if (!v4) return null
    const [a, b, c, d] = v4.split('.').map(Number)
    text = `${text.slice(0, -tail[1].length)}${((a << 8) | b).toString(16)}:${((c << 8) | d).toString(16)}`
  }
  const halves = text.split('::')
  if (halves.length > 2) return null
  const parse = (part: string) => (part ? part.split(':') : [])
  const head = parse(halves[0])
  const rest = halves.length === 2 ? parse(halves[1]) : []
  const missing = 8 - head.length - rest.length
  if (halves.length === 2 ? missing < 1 : missing !== 0) return null
  const all = [...head, ...Array(halves.length === 2 ? missing : 0).fill('0'), ...rest]
  const groups = all.map((g) => (/^[0-9a-f]{1,4}$/.test(g) ? parseInt(g, 16) : NaN))
  return groups.every((g) => Number.isInteger(g)) ? groups : null
}

/** The keyed hash of an address's network, or null when the address is missing or invalid. */
export async function networkKey(ip: string | null | undefined, secret: string): Promise<string | null> {
  const network = networkOf(ip)
  if (!network || !secret) return null
  const encoder = new TextEncoder()
  const key = await crypto.subtle.importKey('raw', encoder.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign'])
  const mac = new Uint8Array(await crypto.subtle.sign('HMAC', key, encoder.encode(network)))
  return Array.from(mac, (b) => b.toString(16).padStart(2, '0')).join('')
}
