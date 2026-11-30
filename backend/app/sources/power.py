"""The `power` source: the inverter's power flows for the Home page's power panel, read-only.

The inverter (e.g. a Deye hybrid inverter) is read from Home Assistant, where its integration
already exposes it: one short WebSocket connection per cycle (`POWER_PERIOD_S`, default 30 s)
with the Zigbee source's token, `get_states`, close. Which entities to read is configuration
(`POWER_*_ENTITY`, see the README); none is guessed. Each value is optional: the panel shows
what is configured.

    {"pv": W, "grid": W, "load": W, "battery": W, "soc": %, "batteryTemp": °C,
     "gridUp": bool | None, "gridChangedAt": ISO 8601 | None, "runtimeS": int | None}

Every value may be null (not configured, `unavailable`, not a number). Signs: `grid` is
positive while importing from the grid, `battery` positive while discharging;
`POWER_GRID_INVERT` / `POWER_BATTERY_INVERT` flip an integration that reports the opposite.
Power in kW is converted to W, °F to °C.

`gridUp` comes from `POWER_GRID_STATE_ENTITY`: a binary state (`on` / `off` and the like), or a
voltage (up at `POWER_GRID_MIN_VOLTAGE`, default 100 V, or more); `gridChangedAt` is that
entity's `last_changed` (for a voltage sensor it is exact while the outage reads a steady 0 V).
`runtimeS` estimates how long the battery lasts at the present discharge: the charge above
`POWER_BATTERY_RESERVE_PCT` (default 0) of `POWER_BATTERY_CAPACITY_WH`, divided by the
discharge power; null without a capacity or while not discharging. Errors start with "Power: ".
"""

import asyncio
import logging
from dataclasses import dataclass
from typing import Any

import websockets

from ..stream.polling import PollingSource
from .zigbee import (
    Connect,
    ZigbeeError,
    default_connect,
    read_registries,
    websocket_url,
)

log = logging.getLogger(__name__)

Json = dict[str, Any]

POWER_PERIOD_S = 30.0
TIMEOUT_S = 20.0
ERROR_PREFIX = "Power: "
#: Below this discharge (W) the battery counts as idle: no runtime estimate.
MIN_DISCHARGE_W = 20.0

_ON = {"on", "true", "yes", "connected", "on-grid", "on_grid", "online", "1"}
_OFF = {"off", "false", "no", "disconnected", "off-grid", "off_grid", "offline", "0"}


@dataclass(frozen=True)
class PowerEntities:
    pv: str = ""
    grid: str = ""
    load: str = ""
    battery: str = ""
    soc: str = ""
    battery_temp: str = ""
    grid_state: str = ""
    grid_invert: bool = False
    battery_invert: bool = False
    grid_min_voltage: float = 100.0
    battery_capacity_wh: float = 0.0
    battery_reserve_pct: float = 0.0

    @property
    def any(self) -> bool:
        return any((self.pv, self.grid, self.load, self.battery, self.soc, self.battery_temp, self.grid_state))


def _float(value: Any) -> float | None:
    try:
        number = float(value)
    except (TypeError, ValueError):
        return None
    return number if number == number and abs(number) != float("inf") else None


def _unit(state: Json) -> str:
    attributes = state.get("attributes") if isinstance(state.get("attributes"), dict) else {}
    unit = attributes.get("unit_of_measurement")
    return unit.strip() if isinstance(unit, str) else ""


def power_w(state: Json | None) -> float | None:
    if not state:
        return None
    value = _float(state.get("state"))
    if value is None:
        return None
    unit = _unit(state).lower()
    if unit == "kw":
        value *= 1000
    elif unit == "mw":
        value *= 1_000_000
    return value


def temperature_c(state: Json | None) -> float | None:
    if not state:
        return None
    value = _float(state.get("state"))
    if value is not None and _unit(state) in ("°F", "F"):
        value = (value - 32) * 5 / 9
    return value


def grid_up(state: Json | None, min_voltage: float) -> bool | None:
    if not state:
        return None
    raw = state.get("state")
    text = str(raw).strip().lower() if raw is not None else ""
    if _unit(state) == "V":
        value = _float(raw)
        return None if value is None else value >= min_voltage
    if text in _ON:
        return True
    if text in _OFF:
        return False
    value = _float(raw)
    return None if value is None else value != 0


def _round(value: float | None, digits: int = 0) -> float | int | None:
    if value is None:
        return None
    return round(value) if digits == 0 else round(value, digits)


def build_power(states: Any, entities: PowerEntities) -> Json:
    if not isinstance(states, list):
        raise ZigbeeError("Home Assistant returned an unexpected state list.")
    by_id = {s.get("entity_id"): s for s in states if isinstance(s, dict)}

    def state(entity_id: str) -> Json | None:
        return by_id.get(entity_id) if entity_id else None

    grid = power_w(state(entities.grid))
    battery = power_w(state(entities.battery))
    if grid is not None and entities.grid_invert:
        grid = -grid
    if battery is not None and entities.battery_invert:
        battery = -battery
    soc = _float((state(entities.soc) or {}).get("state"))
    grid_state = state(entities.grid_state)
    runtime = None
    if entities.battery_capacity_wh > 0 and soc is not None and battery is not None and battery >= MIN_DISCHARGE_W:
        usable_wh = max(0.0, soc - entities.battery_reserve_pct) / 100 * entities.battery_capacity_wh
        runtime = round(usable_wh / battery * 3600)
    changed = grid_state.get("last_changed") if grid_state else None
    return {
        "pv": _round(power_w(state(entities.pv))),
        "grid": _round(grid),
        "load": _round(power_w(state(entities.load))),
        "battery": _round(battery),
        "soc": _round(soc),
        "batteryTemp": _round(temperature_c(state(entities.battery_temp)), 1),
        "gridUp": grid_up(grid_state, entities.grid_min_voltage),
        "gridChangedAt": changed if isinstance(changed, str) else None,
        "runtimeS": runtime,
    }


class PowerSource(PollingSource):
    def __init__(
        self,
        ha_url: str,
        ha_token: str,
        entities: PowerEntities,
        connect: Connect = default_connect,
        period_s: float = POWER_PERIOD_S,
    ) -> None:
        super().__init__("power", period_s)
        self._url = ha_url.rstrip("/")
        self._token = ha_token
        self._entities = entities
        self._connect = connect

    async def fetch(self) -> Json:
        async with asyncio.timeout(TIMEOUT_S):
            ws = await self._connect(websocket_url(self._url))
            try:
                (states,) = await read_registries(ws, self._token, ("get_states",))
            finally:
                await ws.close()
        return build_power(states, self._entities)

    def describe_error(self, exc: Exception) -> str:
        if isinstance(exc, ZigbeeError):
            message = str(exc)
        elif isinstance(exc, TimeoutError):
            message = "Home Assistant did not respond in time."
        elif isinstance(exc, websockets.InvalidStatus):
            message = f"Home Assistant responded with HTTP {exc.response.status_code}."
        elif isinstance(exc, websockets.ConnectionClosed):
            message = "Home Assistant closed the connection."
        elif isinstance(exc, (OSError, websockets.InvalidHandshake, websockets.InvalidURI)):
            message = "Home Assistant is unreachable."
        else:
            message = f"unexpected error ({type(exc).__name__})."
        if self._token:
            message = message.replace(self._token, "***")
        return ERROR_PREFIX + message
