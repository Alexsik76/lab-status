"""Which bundled logo a tile without its own icon gets.

The full page picks a logo for such a tile by its name, then by the labels of its host
(src/presentation/tileIcons.ts, `findIcon`). The public page has the name but not the address,
so the same rule runs here, in the same order, and only the logo's slug reaches the public
document: both pages then show the same logo. The table
mirrors the bundled icons' slugs and aliases; tests/test_tile_icons.py keeps the two in step.
"""

import re
from urllib.parse import urlsplit

#: Slug -> the label and aliases of the bundled icon (as in tileIcons.ts).
ICON_KEYS: dict[str, tuple[str, ...]] = {
    "atlassian": ("Atlassian", "confluence"),
    "bistudio": ("BI Studio", "bi-studio", "bi"),
    "bitwarden": ("Bitwarden",),
    "bptracker": ("BP Tracker", "bp-tracker", "меню здоров'я", "контроль тиску", "тиск"),
    "cloudflare": ("Cloudflare",),
    "comfyui": ("ComfyUI", "comfy"),
    "dahua": ("Dahua", "dmss", "камери", "камера"),
    "deye": ("Deye", "deyecloud", "інвертор"),
    "frigate": ("Frigate", "nvr"),
    "glance": ("Glance",),
    "grafana": ("Grafana",),
    "homarr": ("Homarr",),
    "home-assistant": ("Home Assistant", "homeassistant", "hass", "ha"),
    "hp": ("HP",),
    "hpe": ("HPE",),
    "ilo": ("iLO",),
    "jira": ("Jira",),
    "label-studio": ("Label Studio", "labelstudio"),
    "lab-status": ("lab-status", "labstatus"),
    "microsoft": ("Microsoft", "office", "outlook", "azure"),
    "n8n": ("n8n",),
    "netbox": ("NetBox",),
    "netdata": ("Netdata",),
    "nginx-proxy-manager": ("Nginx Proxy Manager", "npm", "nginx", "nginxproxymanager"),
    "plex": ("Plex",),
    "portainer": ("Portainer",),
    "proxmox": ("Proxmox", "pve", "proxmoxve"),
    "qbittorrent": ("qBittorrent", "qbit"),
    "toloka": ("Толока", "toloka", "tolokato"),
    "transmission": ("Transmission",),
    "truenas": ("TrueNAS", "nas"),
    "truenas-scale": ("TrueNAS SCALE", "truenasscale"),
    "uptime-kuma": ("Uptime Kuma", "uptimekuma", "kuma"),
    "vaultwarden": ("Vaultwarden",),
    "victorialogs": ("VictoriaLogs", "vlogs"),
    "victoriametrics": ("VictoriaMetrics", "vmetrics"),
    "windows": ("Windows", "windows11"),
}


def _norm(text: str) -> str:
    """Lower case, letters and digits only."""
    return "".join(ch for ch in text.lower() if ch.isalnum())


_KEYS: dict[str, str] = {}
# Longer keys first, so "truenasscale" wins over "truenas" (as on the full page).
for _key, _slug in sorted(
    ((_norm(k), slug) for slug, keys in ICON_KEYS.items() for k in (slug, *keys)), key=lambda kv: -len(kv[0])
):
    _KEYS.setdefault(_key, _slug)


def icon_for(name: object, url: object) -> str | None:
    """The slug of the bundled icon for a name and address, by the full page's rule (`findIcon`):
    the name (whole, then its start), then the host's labels (three characters or more)."""
    n = _norm(name) if isinstance(name, str) else ""
    if n:
        if n in _KEYS:
            return _KEYS[n]
        for key, slug in _KEYS.items():  # Longest first.
            if len(key) >= 3 and n.startswith(key):
                return slug
    if not isinstance(url, str) or not url:
        return None
    try:
        host = urlsplit(url).netloc
    except ValueError:
        return None
    host = re.sub(r"^www\.", "", host.rsplit("@", 1)[-1])
    for label in re.split(r"[.:]", host):
        key = _norm(label)
        if len(key) >= 3 and key in _KEYS:
            return _KEYS[key]
    return None
