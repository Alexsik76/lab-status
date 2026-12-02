import type { Tile, TileCheck } from '../types/tiles'

/**
 * A published service (a tile with an internet address) is shown only by that address, in
 * every view: the link, the check result and the domain under the name are the internet
 * address's; the tile's own address is not used on the page.
 */

/** How a tile is marked: a published service checked by home (`own`), one that is not checked (`foreign`), or an internal one (null: the usual dot). */
export type TileGlobe = 'own' | 'foreign' | null

export function tileGlobe(tile: Pick<Tile, 'check' | 'publicUrl'>): TileGlobe {
  if (!tile.publicUrl) return null
  return tile.check ? 'own' : 'foreign'
}

/** The address the tile opens: its internet address when it has one. */
export function tileTarget(tile: Pick<Tile, 'url' | 'publicUrl'>): string {
  return tile.publicUrl || tile.url
}

/** The check result that describes the tile's target: the internet address's when it has one. */
export function targetCheck(tile: Pick<Tile, 'publicUrl'>, check: TileCheck | undefined): TileCheck | undefined {
  if (!tile.publicUrl) return check
  return check?.public ? { ...check.public } : undefined
}

/** The domain shown under a published service's name. */
export function targetDomain(url: string): string {
  try {
    return new URL(url).host.replace(/^www\./, '')
  } catch {
    return ''
  }
}
