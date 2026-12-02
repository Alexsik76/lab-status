"""Settings read from the environment (stack environment in production, .env.local in development).

One class per service; a field's environment variable is the class prefix plus the field name
unless the field names another. An empty variable counts as unset.
"""

from typing import Annotated

from pydantic import BaseModel, ConfigDict, Field, field_validator
from pydantic_settings import BaseSettings, NoDecode, SettingsConfigDict

from .sources.power import PowerEntities


def _group(prefix: str) -> SettingsConfigDict:
    return SettingsConfigDict(
        env_prefix=prefix,
        env_ignore_empty=True,
        populate_by_name=True,
        str_strip_whitespace=True,
        frozen=True,
        extra="ignore",
    )


def _env(name: str, default: object = "") -> object:
    """A field whose variable does not follow the class prefix."""
    return Field(default, validation_alias=name)


class _Group(BaseSettings):
    @field_validator("url", "public_url", check_fields=False)
    @classmethod
    def _no_trailing_slash(cls, value: str) -> str:
        return value.rstrip("/")


class RouterOs(_Group):
    model_config = _group("ROUTEROS_")

    host: str = ""
    port: int = 8728
    user: str = ""
    password: str = ""
    #: The WAN interface for the `wan` source; empty: the active default route's.
    wan_interface: str = ""
    wan_period_s: float = _env("WAN_PERIOD_S", 10.0)

    @property
    def enabled(self) -> bool:
        return bool(self.host)


class NetBox(_Group):
    model_config = _group("NETBOX_")

    url: str = ""
    token: str = ""
    #: Base URL of the NetBox web UI used for links on the page; links are omitted when empty.
    public_url: str = ""
    period_s: float = _env("INVENTORY_PERIOD_S", 300.0)


class Services(_Group):
    model_config = _group("SERVICES_")

    period_s: float = 180.0
    #: Service check names (`parent/service`) that are never checked.
    exclude: Annotated[frozenset[str], NoDecode] = _env("SERVICE_CHECK_EXCLUDE", frozenset())

    @field_validator("exclude", mode="before")
    @classmethod
    def _csv(cls, value: object) -> object:
        if isinstance(value, str):
            return frozenset(part.strip() for part in value.split(",") if part.strip())
        return value


class Proxmox(_Group):
    """API token as `user@realm!id=secret`. TLS is not verified."""

    model_config = _group("PROXMOX_")

    url: str = ""
    token: str = ""
    period_s: float = 15.0
    metrics_period_s: float = 60.0
    #: Names of the ZFS pools (or Proxmox storages) shown on the storage panel (see sources/proxmox.py).
    pools: Annotated[tuple[str, ...], NoDecode] = ()
    pools_period_s: float = 60.0

    @field_validator("pools", mode="before")
    @classmethod
    def _names(cls, value: object) -> object:
        if isinstance(value, str):
            return tuple(dict.fromkeys(part.strip() for part in value.split(",") if part.strip()))
        return value

    @property
    def enabled(self) -> bool:
        return bool(self.url and self.token)


class Portainer(_Group):
    """API key of a read-only user. TLS is not verified."""

    model_config = _group("PORTAINER_")

    url: str = ""
    token: str = ""
    #: Full re-list of every environment.
    period_s: float = _env("CONTAINERS_PERIOD_S", 300.0)

    @property
    def enabled(self) -> bool:
        return bool(self.url and self.token)


class HomeAssistant(_Group):
    """A long-lived access token, used read-only."""

    model_config = _group("HA_")

    url: str = ""
    token: str = ""

    @property
    def enabled(self) -> bool:
        return bool(self.url and self.token)


class TrueNas(_Group):
    """API key of a read-only user and that user's name. TLS is not verified."""

    model_config = _group("TRUENAS_")

    url: str = ""
    token: str = ""
    user: str = ""
    period_s: float = 300.0

    @property
    def enabled(self) -> bool:
        return bool(self.url and self.token)


class Tiles(_Group):
    model_config = _group("TILES_")

    #: Directory of `tiles.json` and its backups; the tiles are read-only unless it is set
    #: and, with `require_network_fs`, on a network file system.
    dir: str = ""
    require_network_fs: bool = True
    period_s: float = 60.0
    #: Local copy of the list kept in Google Drive, served read-only while Drive is unreachable.
    cache_dir: str = ""


class GDrive(_Group):
    """Google Drive as the tiles' storage (app/tiles/drive.py), used instead of `TILES_DIR` when
    set: an OAuth client of the owner's Google Cloud project and its refresh token for the
    `drive.file` scope (scripts/gdrive_token.py), and the name of the folder in My Drive."""

    model_config = _group("GDRIVE_")

    client_id: str = ""
    client_secret: str = ""
    refresh_token: str = ""
    folder: str = "lab-status"

    @property
    def enabled(self) -> bool:
        return bool(self.client_id and self.client_secret and self.refresh_token)


class Power(_Group):
    """Home Assistant entities of the inverter (see app/sources/power.py)."""

    model_config = _group("POWER_")

    pv: str = _env("POWER_PV_ENTITY")
    grid: str = _env("POWER_GRID_ENTITY")
    load: str = _env("POWER_LOAD_ENTITY")
    battery: str = _env("POWER_BATTERY_ENTITY")
    soc: str = _env("POWER_BATTERY_SOC_ENTITY")
    battery_temp: str = _env("POWER_BATTERY_TEMP_ENTITY")
    grid_state: str = _env("POWER_GRID_STATE_ENTITY")
    grid_invert: bool = False
    battery_invert: bool = False
    grid_min_voltage: float = 100.0
    battery_capacity_wh: float = 0.0
    battery_reserve_pct: float = 0.0
    period_s: float = 30.0

    @property
    def entities(self) -> PowerEntities:
        return PowerEntities(**self.model_dump(exclude={"period_s"}))


class Relay(_Group):
    """The public page's relay (app/public/relay.py): the Cloudflare service's home endpoint (wss://)
    and its shared key. The document goes out at most once per period."""

    model_config = _group("RELAY_")

    url: str = ""
    key: str = ""
    period_s: float = 1.0

    @field_validator("period_s")
    @classmethod
    def _at_least_a_second(cls, value: float) -> float:
        return max(1.0, value)

    @property
    def enabled(self) -> bool:
        return bool(self.url and self.key)


class Stream(_Group):
    model_config = _group("STREAM_")

    #: Seconds the stream sources keep running after the last page disconnected.
    grace_s: float = 10.0


class Settings(BaseModel):
    model_config = ConfigDict(frozen=True)

    routeros: RouterOs = Field(default_factory=RouterOs)
    netbox: NetBox = Field(default_factory=NetBox)
    services: Services = Field(default_factory=Services)
    proxmox: Proxmox = Field(default_factory=Proxmox)
    portainer: Portainer = Field(default_factory=Portainer)
    ha: HomeAssistant = Field(default_factory=HomeAssistant)
    truenas: TrueNas = Field(default_factory=TrueNas)
    tiles: Tiles = Field(default_factory=Tiles)
    gdrive: GDrive = Field(default_factory=GDrive)
    power: Power = Field(default_factory=Power)
    relay: Relay = Field(default_factory=Relay)
    stream: Stream = Field(default_factory=Stream)
