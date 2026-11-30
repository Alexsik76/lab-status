import json

from app.public import build_public, is_public, public_url

PUBLIC = {"id": 1, "slug": "public", "name": "public"}
OTHER = {"id": 2, "slug": "monitoring", "name": "monitoring"}

INVENTORY = {
    "device_list": [
        {"id": "1", "name": "core-switch", "status": "active", "primary_ip4": {"address": "192.0.2.2/24"}},
        {"id": "2", "name": "hv-one", "status": "active"},
        {"id": "3", "name": "spare-box", "status": "inventory"},
    ],
    "virtual_machine_list": [
        {"id": "10", "name": "vm-docker", "status": "active", "virtual_machine_type": {"name": "KVM"}},
        {"id": "11", "name": "ct-dns", "status": "active", "virtual_machine_type": {"name": "LXC"}},
        {"id": "12", "name": "grafana", "status": "active", "virtual_machine_type": {"name": "Docker"},
         "custom_fields": {"alias": "grafana", "host": 10}},
        {"id": "13", "name": "wiki", "status": "active", "virtual_machine_type": {"name": "Docker"}},
        {"id": "14", "name": "old", "status": "inventory", "virtual_machine_type": {"name": "Docker"}},
    ],
    "service_list": [],
}


def service(id_, name, parent_id, *, tags=(), public=None, description="", check=False, parent_type="virtualization.virtualmachine"):
    return {
        "id": id_, "name": name, "description": description, "ports": [3000],
        "parent_object_type": parent_type, "parent": {"id": parent_id, "name": f"parent-{parent_id}"},
        "tags": list(tags), "ipaddresses": [{"address": "192.0.2.20/24"}],
        "custom_fields": {"public_url": public, "check": check, "scheme": "http", "note": "internal note"},
    }


SERVICES = [
    # Public and checked itself.
    service(100, "web", 12, tags=[PUBLIC], public="https://grafana.example.org/", description="Grafana", check=True),
    # Public, not checked; its parent's checked service is down.
    service(101, "web", 13, tags=[PUBLIC, OTHER], public="https://wiki.example.org"),
    service(102, "health", 13, check=True),
    # Public, nothing checked on its parent.
    service(103, "ui", 11, tags=[PUBLIC], public="https://dns.example.org"),
    # A public URL without the tag: not public.
    service(104, "admin", 10, tags=[OTHER], public="https://admin.example.org", check=True),
    # The tag without a usable URL: skipped.
    service(105, "bad", 10, tags=[PUBLIC], public="ftp://files.example.org"),
    service(106, "none", 10, tags=[PUBLIC]),
]

CHECKS = [
    {"name": "parent-12/web", "url": "http://192.0.2.20:3000", "up": True, "code": 200, "error": "", "service_id": 100, "public_url": "https://grafana.example.org"},
    {"name": "parent-13/health", "url": "http://192.0.2.21:3000", "up": False, "code": 0, "error": "connection failed", "service_id": 102, "public_url": None},
    {"name": "parent-10/admin", "url": "http://192.0.2.22:3000", "up": True, "code": 200, "error": "", "service_id": 104, "public_url": "https://admin.example.org"},
]


def test_public_services_and_states() -> None:
    doc = build_public(INVENTORY, SERVICES, CHECKS, "2026-01-02T10:00:00Z")
    assert doc["services"] == [
        {"name": "Grafana", "url": "https://grafana.example.org", "state": "up"},
        {"name": "ui", "url": "https://dns.example.org", "state": "unknown"},
        {"name": "web", "url": "https://wiki.example.org", "state": "down"},
    ]
    assert doc["updatedAt"] == "2026-01-02T10:00:00Z"


def test_counts_leave_out_reserve() -> None:
    doc = build_public(INVENTORY, SERVICES, CHECKS, None)
    assert doc["counts"] == {"machines": 2, "guests": 2, "containers": 2, "services": {"up": 2, "total": 3}}


def test_only_allowed_keys() -> None:
    doc = build_public(INVENTORY, SERVICES, CHECKS, None)
    assert set(doc) == {"services", "counts", "updatedAt"}
    assert all(set(entry) == {"name", "url", "state"} for entry in doc["services"])
    assert set(doc["counts"]) == {"machines", "guests", "containers", "services"}
    assert set(doc["counts"]["services"]) == {"up", "total"}


def test_no_private_data_leaks() -> None:
    text = json.dumps(build_public(INVENTORY, SERVICES, CHECKS, None))
    for private in ("192.0.2.", "core-switch", "hv-one", "parent-", "vm-docker", "admin.example.org",
                    "connection failed", "internal note", "monitoring", "ftp://"):
        assert private not in text


def test_missing_inventory() -> None:
    doc = build_public(None, None, [], None)
    assert doc == {"services": [], "counts": {"machines": None, "guests": None, "containers": None,
                                              "services": {"up": 0, "total": 0}}, "updatedAt": None}


def test_public_url_rules() -> None:
    assert public_url({"custom_fields": {"public_url": " https://a.example.org/ "}}) == "https://a.example.org"
    assert public_url({"custom_fields": {"public_url": "https://user:pw@a.example.org"}}) is None
    assert public_url({"custom_fields": {"public_url": "a.example.org"}}) is None
    assert public_url({"custom_fields": {}}) is None
    assert is_public({"tags": [PUBLIC]}) and not is_public({"tags": [OTHER]}) and not is_public({})
