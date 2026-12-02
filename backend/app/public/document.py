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
- `counts`: totals without names (machines, guests, stopped guests, containers), counted by the
  lab view's rules (src/domain/tree.ts) from the NetBox inventory and the Proxmox resources.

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
#: Devices with this role are the machines of the Hosts page (MACHINE_ROLE in src/domain/tree.ts).
MACHINE_ROLE = "server"

#: The fields of a tile that reach the public view.
TILE_FIELDS = ("id", "name", "col", "row", "check")


def _status(obj: Json) -> str:
    value = obj.get("status")
    if isinstance(value, dict):
        value = value.get("value")
    return str(value or "").lower()


def _host_id(vm: Json) -> str | None:
    """The guest a Docker container runs in (custom field `host`), as parseHostId reads it."""
    host = (vm.get("custom_fields") or {}).get("host")
    if isinstance(host, bool):
        return None
    if isinstance(host, int) or (isinstance(host, str) and host.strip()):
        return str(host)
    return None


def _ref_id(obj: Json, key: str) -> str | None:
    ref = obj.get(key)
    return str(ref["id"]) if isinstance(ref, dict) and ref.get("id") is not None else None


def build_counts(inventory: Json | None, resources: list[Json] | None = None) -> Json:
    """The lab view's header totals (countTree in src/domain/tree.ts): the machines are the
    servers, the guests those placed on a server, the containers those placed in such a guest or
    directly on a server. Objects in reserve are left out with what belongs to them.

    A guest counts as stopped when Proxmox lists it by name as not running, when Proxmox does not
    list it and NetBox marks it offline, or when its server's Proxmox node is offline. (The lab
    view also weighs service checks and the router's ARP table; those are not used here.)"""
    if not inventory:
        return {"machines": None, "guests": None, "stoppedGuests": None, "containers": None}
    devices = [d for d in inventory.get("device_list") or [] if _status(d) not in UNCOUNTED_STATUSES]
    device_ids = {str(d.get("id")) for d in devices}
    vms = [
        vm
        for vm in inventory.get("virtual_machine_list") or []
        if _status(vm) not in UNCOUNTED_STATUSES and (_ref_id(vm, "device") is None or _ref_id(vm, "device") in device_ids)
    ]

    def kind(vm: Json) -> str | None:
        return (vm.get("virtual_machine_type") or {}).get("name")

    machines = [d for d in devices if (d.get("role") or {}).get("slug") == MACHINE_ROLE]
    machine_ids = {str(d.get("id")) for d in machines}
    guests = [vm for vm in vms if kind(vm) in GUEST_KINDS and _ref_id(vm, "device") in machine_ids]
    guest_ids = {str(g.get("id")) for g in guests}
    containers = [
        vm
        for vm in vms
        if kind(vm) == CONTAINER_KIND
        and (
            _host_id(vm) in guest_ids
            if _host_id(vm) is not None
            else _ref_id(vm, "device") in machine_ids
        )
    ]

    resources = resources or []
    proxmox_guests = {
        r.get("name"): r for r in resources if r.get("type") in ("qemu", "lxc") and r.get("name")
    }
    offline_nodes = {
        r.get("node") for r in resources if r.get("type") == "node" and str(r.get("status") or "").lower() == "offline"
    }
    machine_names = {str(d.get("id")): d.get("name") for d in machines}

    def stopped(guest: Json) -> bool:
        if machine_names.get(_ref_id(guest, "device") or "") in offline_nodes:
            return True
        found = proxmox_guests.get(guest.get("name"))
        if found is not None:
            return str(found.get("status") or "").lower() != "running"
        return _status(guest) == "offline"

    return {
        "machines": len(machines),
        "guests": len(guests),
        "stoppedGuests": sum(1 for g in guests if stopped(g)),
        "containers": len(containers),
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


def build_public(
    inventory: Json | None,
    tiles: list[Json],
    checks: dict[str, Json],
    updated_at: str | None,
    resources: list[Json] | None = None,
) -> Json:
    return {
        "tiles": [public_tile(t, checks) for t in tiles if t.get("public", True) is not False],
        "counts": build_counts(inventory, resources),
        "updatedAt": updated_at,
    }
