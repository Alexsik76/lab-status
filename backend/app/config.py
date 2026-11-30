"""Settings read from the environment (stack environment in production, .env.local in development)."""

import os
from dataclasses import dataclass, field

from .power import PowerEntities


def _flag(value: str | None) -> bool:
    return (value or "").strip().lower() in ("1", "true", "yes")


def _csv(value: str | None) -> frozenset[str]:
    return frozenset(part.strip() for part in (value or "").split(",") if part.strip())


@dataclass(frozen=True)
class Settings:
    routeros_host: str = ""
    routeros_port: int = 8728
    routeros_user: str = ""
    routeros_password: str = ""
    netbox_url: str = ""
    netbox_token: str = ""
    #: Base URL of the NetBox web UI used for links on the page; links are omitted when empty.
    netbox_public_url: str = ""
    #: Service check names (`parent/service`) that are never checked.
    service_check_exclude: frozenset[str] = field(default_factory=frozenset)
    #: Proxmox VE API base URL (e.g. https://192.0.2.5:8006) and API token (`user@realm!id=secret`);
    #: the Proxmox sources are off unless both are set. TLS is not verified.
    proxmox_url: str = ""
    proxmox_token: str = ""
    proxmox_period_s: float = 15.0
    proxmox_metrics_period_s: float = 60.0
    #: Portainer base URL (direct, self-signed TLS: not verified) and API key (`X-API-Key`, a
    #: read-only user); the `containers` source is off unless both are set.
    portainer_url: str = ""
    portainer_token: str = ""
    #: Reconcile period of the `containers` source (full re-list of every environment).
    containers_period_s: float = 300.0
    #: Period of the full round of the `services` source (all checks).
    services_period_s: float = 180.0
    #: Period of the `inventory` source (NetBox inventory, check targets, MAC directory, topology).
    inventory_period_s: float = 300.0
    #: Home Assistant base URL and a long-lived access token (read-only use: one WebSocket
    #: connection per cycle, registry lists only);
    #: the `zigbee` source is off unless both are set.
    ha_url: str = ""
    ha_token: str = ""
    #: Seconds the stream sources keep running after the last page disconnected.
    stream_grace_s: float = 10.0
    #: TrueNAS base URL (https), an API key of a read-only user and that user's name (pool
    #: sizes for the TrueNAS tile, JSON-RPC over WebSocket); the `truenas` source is off
    #: unless the URL and key are set. TLS is not verified.
    truenas_url: str = ""
    truenas_token: str = ""
    truenas_user: str = ""
    truenas_period_s: float = 300.0
    #: Directory of the Home page's tiles (`tiles.json` and its backups), meant to be a
    #: network share; the tiles are read-only unless it is set and, with
    #: `tiles_require_network_fs`, on a network file system.
    tiles_dir: str = ""
    tiles_require_network_fs: bool = True
    #: Period of the tiles' reachability checks.
    tiles_period_s: float = 60.0

    #: The router's WAN interface for the `wan` source; empty: the active default route's.
    routeros_wan_interface: str = ""
    wan_period_s: float = 10.0
    #: Home Assistant entities of the inverter for the `power` source (see app/power.py); the
    #: source is off unless HA is configured and at least one entity is set.
    power_entities: PowerEntities = field(default_factory=PowerEntities)
    power_period_s: float = 30.0
    #: The public page's relay (app/relay.py): the Cloudflare service's home endpoint (wss://)
    #: and its shared key; off unless both are set. The document goes out at most once per period.
    relay_url: str = ""
    relay_key: str = ""
    relay_period_s: float = 1.0

    @property
    def proxmox_enabled(self) -> bool:
        return bool(self.proxmox_url and self.proxmox_token)

    @property
    def portainer_enabled(self) -> bool:
        return bool(self.portainer_url and self.portainer_token)

    @classmethod
    def from_env(cls) -> "Settings":
        env = os.environ
        return cls(
            routeros_host=env.get("ROUTEROS_HOST", ""),
            routeros_port=int(env.get("ROUTEROS_PORT") or 8728),
            routeros_user=env.get("ROUTEROS_USER", ""),
            routeros_password=env.get("ROUTEROS_PASSWORD", ""),
            netbox_url=env.get("NETBOX_URL", "").rstrip("/"),
            netbox_token=env.get("NETBOX_TOKEN", ""),
            netbox_public_url=env.get("NETBOX_PUBLIC_URL", "").rstrip("/"),
            service_check_exclude=_csv(env.get("SERVICE_CHECK_EXCLUDE")),
            proxmox_url=env.get("PROXMOX_URL", "").rstrip("/"),
            proxmox_token=env.get("PROXMOX_TOKEN", ""),
            proxmox_period_s=float(env.get("PROXMOX_PERIOD_S") or 15.0),
            proxmox_metrics_period_s=float(env.get("PROXMOX_METRICS_PERIOD_S") or 60.0),
            portainer_url=env.get("PORTAINER_URL", "").rstrip("/"),
            portainer_token=env.get("PORTAINER_TOKEN", ""),
            containers_period_s=float(env.get("CONTAINERS_PERIOD_S") or 300.0),
            services_period_s=float(env.get("SERVICES_PERIOD_S") or 180.0),
            inventory_period_s=float(env.get("INVENTORY_PERIOD_S") or 300.0),
            stream_grace_s=float(env.get("STREAM_GRACE_S") or 10.0),
            ha_url=env.get("HA_URL", "").rstrip("/"),
            ha_token=env.get("HA_TOKEN", ""),
            truenas_url=env.get("TRUENAS_URL", "").rstrip("/"),
            truenas_token=env.get("TRUENAS_TOKEN", ""),
            truenas_user=env.get("TRUENAS_USER", ""),
            truenas_period_s=float(env.get("TRUENAS_PERIOD_S") or 300.0),
            tiles_dir=env.get("TILES_DIR", ""),
            tiles_require_network_fs=env.get("TILES_REQUIRE_NETWORK_FS", "1").strip().lower() not in ("0", "false", "no"),
            tiles_period_s=float(env.get("TILES_PERIOD_S") or 60.0),
            routeros_wan_interface=env.get("ROUTEROS_WAN_INTERFACE", "").strip(),
            wan_period_s=float(env.get("WAN_PERIOD_S") or 10.0),
            power_entities=PowerEntities(
                pv=env.get("POWER_PV_ENTITY", "").strip(),
                grid=env.get("POWER_GRID_ENTITY", "").strip(),
                load=env.get("POWER_LOAD_ENTITY", "").strip(),
                battery=env.get("POWER_BATTERY_ENTITY", "").strip(),
                soc=env.get("POWER_BATTERY_SOC_ENTITY", "").strip(),
                battery_temp=env.get("POWER_BATTERY_TEMP_ENTITY", "").strip(),
                grid_state=env.get("POWER_GRID_STATE_ENTITY", "").strip(),
                grid_invert=_flag(env.get("POWER_GRID_INVERT")),
                battery_invert=_flag(env.get("POWER_BATTERY_INVERT")),
                grid_min_voltage=float(env.get("POWER_GRID_MIN_VOLTAGE") or 100.0),
                battery_capacity_wh=float(env.get("POWER_BATTERY_CAPACITY_WH") or 0.0),
                battery_reserve_pct=float(env.get("POWER_BATTERY_RESERVE_PCT") or 0.0),
            ),
            power_period_s=float(env.get("POWER_PERIOD_S") or 30.0),
            relay_url=env.get("RELAY_URL", ""),
            relay_key=env.get("RELAY_KEY", ""),
            relay_period_s=max(1.0, float(env.get("RELAY_PERIOD_S") or 1.0)),
        )
