import type { Tile, TileWidget } from '../types/tiles'
import { hostOf } from '../domain/tiles'

/**
 * Logos bundled with the page (public/tile-icons/, from the dashboard-icons set; light variants
 * where the dark background needs them). A tile without its own icon gets the one whose slug
 * or alias matches its name or host; otherwise a coloured letter.
 */
export interface TileIconEntry {
  slug: string
  label: string
  src: string
  aliases: readonly string[]
  /** Dark logo: inverted (hue kept) to read on the dark tile. */
  invert?: boolean
  /** Special live data the logo stands for (see presentation/tileLive.ts). */
  widget?: Exclude<TileWidget, 'none'>
}

const icon = (slug: string, label: string, aliases: string[] = [], extra: Partial<TileIconEntry> = {}): TileIconEntry => ({
  slug,
  label,
  src: `/tile-icons/${slug}.svg`,
  aliases,
  ...extra,
})

export const TILE_ICONS: readonly TileIconEntry[] = [
  icon('atlassian', 'Atlassian', ['confluence']),
  icon('bistudio', 'BI Studio', ['bi-studio', 'bi']),
  icon('bitwarden', 'Bitwarden'),
  icon('bptracker', 'BP Tracker', ['bp-tracker', 'меню здоров\'я', 'контроль тиску', 'тиск']),
  icon('cloudflare', 'Cloudflare'),
  icon('comfyui', 'ComfyUI', ['comfy']),
  icon('dahua', 'Dahua', ['dmss', 'камери', 'камера'], { src: '/tile-icons/dahua.png' }),
  icon('deye', 'Deye', ['deyecloud', 'інвертор'], { src: '/tile-icons/deye.png' }),
  icon('frigate', 'Frigate', ['nvr']),
  icon('glance', 'Glance'),
  icon('grafana', 'Grafana'),
  icon('homarr', 'Homarr'),
  icon('home-assistant', 'Home Assistant', ['homeassistant', 'hass', 'ha'], { widget: 'homeassistant' }),
  icon('hp', 'HP'),
  icon('hpe', 'HPE', [], { invert: true }),
  icon('ilo', 'iLO', [], { invert: true }),
  icon('jira', 'Jira'),
  icon('label-studio', 'Label Studio', ['labelstudio']),
  { slug: 'lab-status', label: 'lab-status', src: '/favicon.png', aliases: ['labstatus'], widget: 'labstatus' },
  icon('microsoft', 'Microsoft', ['office', 'outlook', 'azure']),
  icon('n8n', 'n8n'),
  icon('netbox', 'NetBox', [], { widget: 'netbox' }),
  icon('netdata', 'Netdata'),
  icon('nginx-proxy-manager', 'Nginx Proxy Manager', ['npm', 'nginx', 'nginxproxymanager']),
  icon('plex', 'Plex'),
  icon('portainer', 'Portainer', [], { widget: 'portainer' }),
  icon('proxmox', 'Proxmox', ['pve', 'proxmoxve'], { widget: 'proxmox' }),
  icon('qbittorrent', 'qBittorrent', ['qbit']),
  icon('toloka', 'Толока', ['toloka', 'tolokato'], { src: '/tile-icons/toloka.png' }),
  icon('transmission', 'Transmission'),
  icon('truenas', 'TrueNAS', ['nas'], { widget: 'truenas' }),
  icon('truenas-scale', 'TrueNAS SCALE', ['truenasscale'], { widget: 'truenas' }),
  icon('uptime-kuma', 'Uptime Kuma', ['uptimekuma', 'kuma']),
  icon('vaultwarden', 'Vaultwarden'),
  icon('victorialogs', 'VictoriaLogs', ['vlogs']),
  icon('victoriametrics', 'VictoriaMetrics', ['vmetrics']),
  icon('windows', 'Windows', ['windows11']),
]

const BY_SLUG = new Map(TILE_ICONS.map((e) => [e.slug, e]))

/** Lower case, letters and digits only. */
const norm = (text: string) => text.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '')

const KEYS: readonly { key: string; entry: TileIconEntry }[] = TILE_ICONS.flatMap((entry) =>
  [entry.slug, entry.label, ...entry.aliases].map((k) => ({ key: norm(k), entry })),
)
  // Longer keys first, so "truenasscale" wins over "truenas".
  .sort((a, b) => b.key.length - a.key.length)

export function iconBySlug(slug: string): TileIconEntry | null {
  return BY_SLUG.get(slug) ?? null
}

/** The bundled icon for a name and address: the name (whole, then its start), then the host's labels. */
export function findIcon(name: string, url = ''): TileIconEntry | null {
  const n = norm(name)
  if (n) {
    const exact = KEYS.find((k) => k.key === n)
    if (exact) return exact.entry
    // A prefix of at least three characters: "Bitwarden · vault" -> bitwarden.
    const prefix = KEYS.find((k) => k.key.length >= 3 && n.startsWith(k.key))
    if (prefix) return prefix.entry
  }
  const labels = hostOf(url).split(/[.:]/).map(norm).filter(Boolean)
  for (const label of labels) {
    const match = KEYS.find((k) => k.key.length >= 3 && k.key === label)
    if (match) return match.entry
  }
  return null
}

export type ResolvedIcon =
  | { kind: 'image'; src: string; invert: boolean; entry: TileIconEntry | null }
  | { kind: 'letter'; letter: string; hue: number }

/** A stable hue (0-359) for a tile's letter, from its name. */
export function letterHue(name: string): number {
  let hash = 0
  for (const ch of name) hash = (hash * 31 + ch.codePointAt(0)!) >>> 0
  return hash % 360
}

export function letterIcon(name: string): ResolvedIcon {
  const letter = [...name.trim()][0]?.toUpperCase() ?? '?'
  return { kind: 'letter', letter, hue: letterHue(name) }
}

/** What a tile shows as its logo. */
export function resolveIcon(tile: Pick<Tile, 'name' | 'url' | 'icon'>): ResolvedIcon {
  const value = tile.icon
  if (value && (value.startsWith('data:image/') || /^https?:\/\//i.test(value))) {
    return { kind: 'image', src: value, invert: false, entry: null }
  }
  const entry = value ? iconBySlug(value) : findIcon(tile.name, tile.url)
  if (entry) return { kind: 'image', src: entry.src, invert: !!entry.invert, entry }
  return letterIcon(tile.name)
}

/** The special live data a tile shows: its own choice, or the one its bundled icon stands for. */
export function tileWidget(tile: Pick<Tile, 'name' | 'url' | 'icon' | 'widget'>): Exclude<TileWidget, 'none'> | null {
  if (tile.widget === 'none') return null
  if (tile.widget) return tile.widget
  const resolved = resolveIcon(tile)
  return resolved.kind === 'image' ? resolved.entry?.widget ?? null : null
}
