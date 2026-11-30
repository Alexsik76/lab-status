const PROXMOX_PLATFORM = 'Proxmox VE'

export interface HostDomainLinkOptions {
  proxmoxWebUrl?: string | null
  domainUrls?: Readonly<Record<string, string>>
}

/**
 * Primary (domain, reverse-proxied) URL for a server header.
 * - Proxmox VE nodes: the shared Proxmox Web UI with the node preselected via hash anchor.
 * - Other servers: an explicit entry from the domain map.
 * Returns null when no domain is known; the caller decides on a fallback.
 */
export function resolveHostDomainUrl(
  machine: { name: string; platform: string | null },
  options: HostDomainLinkOptions = {},
): string | null {
  const proxmoxWebUrl = options.proxmoxWebUrl ?? null
  const domainUrls = options.domainUrls ?? {}

  const explicit = domainUrls[machine.name]
  if (explicit) return explicit

  if (machine.platform?.trim() === PROXMOX_PLATFORM && proxmoxWebUrl) {
    return `${proxmoxWebUrl.replace(/\/+$/, '')}/#v1:0:=node/${encodeURIComponent(machine.name)}`
  }

  return null
}

/** Host part of a URL for tooltips (`https://pve.example.org/#…` → `pve.example.org`). */
export function urlHostLabel(url: string | null): string | undefined {
  if (!url) return undefined
  try {
    return new URL(url).host
  } catch {
    return url
  }
}
