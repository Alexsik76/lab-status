"""The public view's data (`GET /api/public`): what a visitor from the internet may see.

The document is built from an allow-list, never by filtering the full data:

- `tiles`: the Home page's tiles marked public (the tile's `public` flag, on by default),
  read-only: name, icon (a bundled icon's slug or an uploaded image; for a tile without one,
  the slug of the logo its host names, never the host itself), grid cell, whether the
  address is checked, and the check's result reduced to `up`, the response time and since when
  the state holds. The only address is the tile's internet address (`publicUrl`, set in the
  tile editor and checked to be an https address with a public name), for a tile that has one;
  then the status is that of the internet address. Never the tile's own address, an image URL,
  an HTTP code or error text;
- `counts`: totals without names (machines, guests, containers) from the NetBox inventory.

Click counters, pin flags, the storage state, the revision, live widget data (Proxmox,
Portainer, Zigbee, Wi-Fi...), NetBox names and addresses never enter the document.
"""

import re
from typing import Any

from ..tiles.icons import icon_for

Json = dict[str, Any]

#: Statuses whose objects are not counted (reserve hardware, as on the Hosts page).
UNCOUNTED_STATUSES = ("inventory",)
GUEST_KINDS = ("KVM", "LXC")
CONTAINER_KIND = "Docker"

#: The fields of a tile that reach the public view.
TILE_FIELDS = ("id", "name", "col", "row", "check")


def _status(obj: Json) -> str:
    value = obj.get("status")
    if isinstance(value, dict):
        value = value.get("value")
    return str(value or "").lower()


def build_counts(inventory: Json | None) -> Json:
    if not inventory:
        return {"machines": None, "guests": None, "containers": None}
    devices = inventory.get("device_list") or []
    vms = [vm for vm in inventory.get("virtual_machine_list") or [] if _status(vm) not in UNCOUNTED_STATUSES]

    def kind(vm: Json) -> str | None:
        return (vm.get("virtual_machine_type") or {}).get("name")

    return {
        "machines": sum(1 for d in devices if _status(d) not in UNCOUNTED_STATUSES),
        "guests": sum(1 for vm in vms if kind(vm) in GUEST_KINDS),
        "containers": sum(1 for vm in vms if kind(vm) == CONTAINER_KIND),
    }


def public_icon(icon: Any) -> str | None:
    """A bundled icon's slug or an uploaded image; an image URL is an address, so it is left out."""
    if not isinstance(icon, str) or not icon:
        return None
    if icon.startswith("data:image/"):
        return icon
    if re.match(r"^[a-z0-9][a-z0-9-]{0,63}$", icon):
        return icon
    return None


def public_tile(tile: Json, checks: dict[str, Json]) -> Json:
    entry = {key: tile.get(key) for key in TILE_FIELDS}
    entry["check"] = bool(entry["check"])
    # A tile without its own icon: the logo its name or address names, by the full page's rule.
    entry["icon"] = public_icon(tile.get("icon")) if tile.get("icon") else icon_for(tile.get("name"), tile.get("url"))
    public_url = tile.get("publicUrl") or None
    entry["publicUrl"] = public_url
    result = checks.get(str(tile.get("id"))) if entry["check"] else None
    target = tile.get("url")
    if result is not None and public_url:
        # A public service's state is that of the address the public page links to.
        result, target = result.get("public"), public_url
    # A result for an earlier address does not describe this one.
    if result is not None and result.get("url") == target:
        entry["status"] = {"up": result.get("up") is True, "ms": result.get("ms"), "since": result.get("since")}
    else:
        entry["status"] = None
    return entry


def build_public(inventory: Json | None, tiles: list[Json], checks: dict[str, Json], updated_at: str | None) -> Json:
    return {
        "tiles": [public_tile(t, checks) for t in tiles if t.get("public", True) is not False],
        "counts": build_counts(inventory),
        "updatedAt": updated_at,
    }
