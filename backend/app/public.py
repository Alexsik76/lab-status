"""The public view's data (`GET /api/public`): what a visitor from the internet may see.

The document is built from an allow-list, never by filtering the full data:

- `services`: the NetBox services tagged `public` (tag slug, see `PUBLIC_TAG`) that have an
  http(s) `public_url`; each entry carries only a display name (the service's description,
  else its name), that URL and a state (`up` / `down` / `unknown`);
- `counts`: totals without names (machines, guests, containers, checked services and how many
  of them are up).

The state of a public service is the result of its own check when the service is the one
flagged `check`; otherwise the check of its parent's checked service (the application's
health); otherwise `unknown`. Internal addresses, device and VM names, MACs, check error texts
and custom fields never enter the document.
"""

from typing import Any
from urllib.parse import urlsplit

Json = dict[str, Any]

#: Slug of the NetBox tag that marks a service as public.
PUBLIC_TAG = "public"
#: Statuses whose objects are not counted (reserve hardware, as on the Hosts page).
UNCOUNTED_STATUSES = ("inventory",)
GUEST_KINDS = ("KVM", "LXC")
CONTAINER_KIND = "Docker"


def _choice(value: Any) -> str | None:
    if isinstance(value, dict):
        return value.get("value")
    return value


def _status(obj: Json) -> str:
    return str(_choice(obj.get("status")) or "").lower()


def is_public(service: Json) -> bool:
    return any(isinstance(tag, dict) and tag.get("slug") == PUBLIC_TAG for tag in service.get("tags") or [])


def public_url(service: Json) -> str | None:
    """The service's `public_url` field when it is an absolute http(s) URL, trailing `/` removed."""
    value = (service.get("custom_fields") or {}).get("public_url")
    if not isinstance(value, str):
        return None
    value = value.strip().rstrip("/")
    parts = urlsplit(value)
    if parts.scheme not in ("http", "https") or not parts.hostname or parts.username or parts.password:
        return None
    return value


def _parent_key(service: Json) -> tuple[str, Any] | None:
    parent = service.get("parent") or {}
    if not parent.get("id"):
        return None
    return (str(service.get("parent_object_type") or ""), parent["id"])


def build_counts(inventory: Json | None, checks: list[Json]) -> Json:
    devices = (inventory or {}).get("device_list") or []
    vms = (inventory or {}).get("virtual_machine_list") or []

    def kind(vm: Json) -> str | None:
        return (vm.get("virtual_machine_type") or {}).get("name")

    counted = [vm for vm in vms if _status(vm) not in UNCOUNTED_STATUSES]
    return {
        "machines": sum(1 for d in devices if _status(d) not in UNCOUNTED_STATUSES) if inventory else None,
        "guests": sum(1 for vm in counted if kind(vm) in GUEST_KINDS) if inventory else None,
        "containers": sum(1 for vm in counted if kind(vm) == CONTAINER_KIND) if inventory else None,
        "services": {"up": sum(1 for c in checks if c.get("up") is True), "total": len(checks)},
    }


def build_public(
    inventory: Json | None,
    rest_services: list[Json] | None,
    checks: list[Json],
    updated_at: str | None,
) -> Json:
    """The public document. `rest_services` are NetBox REST services (with tags, custom fields
    and parent); `checks` the `services` source's results."""
    services = rest_services or []
    up_by_service: dict[Any, bool] = {c["service_id"]: c.get("up") is True for c in checks if "service_id" in c}
    service_parent = {s.get("id"): _parent_key(s) for s in services}
    up_by_parent: dict[tuple[str, Any], bool] = {}
    for service_id, up in up_by_service.items():
        key = service_parent.get(service_id)
        if key is not None:
            up_by_parent.setdefault(key, up)

    entries: list[Json] = []
    seen: set[str] = set()
    for service in services:
        if not is_public(service):
            continue
        url = public_url(service)
        if url is None or url in seen:
            continue
        seen.add(url)
        up = up_by_service.get(service.get("id"))
        if up is None:
            key = _parent_key(service)
            up = up_by_parent.get(key) if key is not None else None
        name = str(service.get("description") or "").strip() or str(service.get("name") or "").strip() or urlsplit(url).hostname
        entries.append({"name": name, "url": url, "state": "unknown" if up is None else "up" if up else "down"})
    entries.sort(key=lambda e: (e["name"].casefold(), e["url"]))
    return {"services": entries, "counts": build_counts(inventory, checks), "updatedAt": updated_at}
