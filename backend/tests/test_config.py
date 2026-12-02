import pytest

from app.config import Settings

ENV = {
    "ROUTEROS_HOST": "192.0.2.1",
    "ROUTEROS_PORT": "8729",
    "ROUTEROS_USER": "reader",
    "ROUTEROS_PASSWORD": "secret",
    "ROUTEROS_WAN_INTERFACE": " ether1 ",
    "WAN_PERIOD_S": "5",
    "NETBOX_URL": "http://netbox.example/",
    "NETBOX_TOKEN": "nb",
    "NETBOX_PUBLIC_URL": "https://netbox.example.org/",
    "INVENTORY_PERIOD_S": "120",
    "SERVICE_CHECK_EXCLUDE": "host-a/web, host-b/api,,",
    "SERVICES_PERIOD_S": "90",
    "PROXMOX_URL": "https://pve.example:8006/",
    "PROXMOX_TOKEN": "user@pve!id=secret",
    "PROXMOX_METRICS_PERIOD_S": "30",
    "PROXMOX_POOLS": " tank, cold ,tank",
    "PORTAINER_URL": "https://portainer.example:9443",
    "PORTAINER_TOKEN": "ptr",
    "CONTAINERS_PERIOD_S": "600",
    "HA_URL": "http://ha.example:8123/",
    "HA_TOKEN": "ha",
    "TRUENAS_URL": "https://nas.example",
    "TRUENAS_TOKEN": "tn",
    "TRUENAS_USER": "viewer",
    "TILES_DIR": "/mnt/tiles",
    "TILES_REQUIRE_NETWORK_FS": "0",
    "POWER_PV_ENTITY": " sensor.pv ",
    "POWER_BATTERY_SOC_ENTITY": "sensor.soc",
    "POWER_GRID_INVERT": "true",
    "POWER_BATTERY_CAPACITY_WH": "5000",
    "POWER_BATTERY_RESERVE_PCT": "10",
    "RELAY_URL": "wss://public.example/home",
    "RELAY_KEY": "key",
    "RELAY_PERIOD_S": "0.2",
    "STREAM_GRACE_S": "3",
}


def clear(monkeypatch: pytest.MonkeyPatch) -> None:
    for name in ENV:
        monkeypatch.delenv(name, raising=False)
    for name in ("PROXMOX_PERIOD_S", "TRUENAS_PERIOD_S", "TILES_PERIOD_S", "POWER_PERIOD_S"):
        monkeypatch.delenv(name, raising=False)


def test_reads_every_variable(monkeypatch: pytest.MonkeyPatch) -> None:
    clear(monkeypatch)
    for name, value in ENV.items():
        monkeypatch.setenv(name, value)
    s = Settings()
    assert (s.routeros.host, s.routeros.port, s.routeros.user, s.routeros.password) == ("192.0.2.1", 8729, "reader", "secret")
    assert (s.routeros.wan_interface, s.routeros.wan_period_s) == ("ether1", 5.0)
    assert (s.netbox.url, s.netbox.token, s.netbox.public_url, s.netbox.period_s) == (
        "http://netbox.example", "nb", "https://netbox.example.org", 120.0,
    )
    assert s.services.exclude == frozenset({"host-a/web", "host-b/api"})
    assert s.services.period_s == 90.0
    assert (s.proxmox.url, s.proxmox.period_s, s.proxmox.metrics_period_s) == ("https://pve.example:8006", 15.0, 30.0)
    assert s.proxmox.pools == ("tank", "cold")
    assert s.proxmox.enabled and s.portainer.enabled and s.ha.enabled and s.truenas.enabled and s.relay.enabled
    assert s.portainer.period_s == 600.0
    assert s.ha.url == "http://ha.example:8123"
    assert (s.truenas.user, s.truenas.period_s) == ("viewer", 300.0)
    assert (s.tiles.dir, s.tiles.require_network_fs, s.tiles.period_s) == ("/mnt/tiles", False, 60.0)
    entities = s.power.entities
    assert (entities.pv, entities.soc, entities.grid, entities.grid_invert, entities.battery_invert) == (
        "sensor.pv", "sensor.soc", "", True, False,
    )
    assert (entities.grid_min_voltage, entities.battery_capacity_wh, entities.battery_reserve_pct) == (100.0, 5000.0, 10.0)
    assert entities.any
    assert (s.relay.url, s.relay.key, s.relay.period_s) == ("wss://public.example/home", "key", 1.0)
    assert s.stream.grace_s == 3.0


def test_defaults_and_empty_values(monkeypatch: pytest.MonkeyPatch) -> None:
    clear(monkeypatch)
    for name in ("ROUTEROS_PORT", "PROXMOX_PERIOD_S", "TILES_REQUIRE_NETWORK_FS", "SERVICE_CHECK_EXCLUDE", "RELAY_PERIOD_S"):
        monkeypatch.setenv(name, "")
    s = Settings()
    assert s.routeros.port == 8728 and not s.routeros.enabled
    assert s.proxmox.period_s == 15.0 and not s.proxmox.enabled
    assert s.tiles.require_network_fs is True and s.tiles.dir == ""
    assert s.services.exclude == frozenset()
    assert s.relay.period_s == 1.0 and not s.relay.enabled
    assert not s.portainer.enabled and not s.ha.enabled and not s.truenas.enabled
    assert not s.power.entities.any
