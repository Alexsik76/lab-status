import json

import pytest

from app.sources.power import PowerEntities, PowerSource, build_power, grid_up

TOKEN = "ha-test-token-power"  # invented

ENTITIES = PowerEntities(
    pv="sensor.inv_pv_power",
    grid="sensor.inv_grid_power",
    load="sensor.inv_load_power",
    battery="sensor.inv_battery_power",
    soc="sensor.inv_battery_soc",
    battery_temp="sensor.inv_battery_temp",
    grid_state="binary_sensor.inv_grid",
    battery_capacity_wh=5000,
    battery_reserve_pct=10,
)


def st(entity_id: str, state: str, unit: str | None = None, changed: str = "2026-01-10T10:20:00+00:00") -> dict:
    attributes = {"unit_of_measurement": unit} if unit else {}
    return {"entity_id": entity_id, "state": state, "attributes": attributes, "last_changed": changed}


STATES = [
    st("sensor.inv_pv_power", "0.31", "kW"),
    st("sensor.inv_grid_power", "0", "W"),
    st("sensor.inv_load_power", "540", "W"),
    st("sensor.inv_battery_power", "230", "W"),
    st("sensor.inv_battery_soc", "64", "%"),
    st("sensor.inv_battery_temp", "16.04", "°C"),
    st("binary_sensor.inv_grid", "off"),
    st("sensor.other", "1"),
]


def test_builds_the_flows() -> None:
    assert build_power(STATES, ENTITIES) == {
        "pv": 310,
        "grid": 0,
        "load": 540,
        "battery": 230,
        "soc": 64,
        "batteryTemp": 16.0,
        "gridUp": False,
        "gridChangedAt": "2026-01-10T10:20:00+00:00",
        # (64 - 10) % of 5000 Wh at 230 W
        "runtimeS": round(2700 / 230 * 3600),
    }


def test_unconfigured_and_unavailable_values_are_null() -> None:
    data = build_power([st("sensor.inv_pv_power", "unavailable", "W")], PowerEntities(pv="sensor.inv_pv_power"))
    assert data["pv"] is None and data["gridUp"] is None and data["runtimeS"] is None


def test_inverted_signs_and_charging_has_no_runtime() -> None:
    entities = PowerEntities(grid="g", battery="b", soc="s", grid_invert=True, battery_invert=True, battery_capacity_wh=5000)
    data = build_power([st("g", "-120", "W"), st("b", "300", "W"), st("s", "50", "%")], entities)
    assert data["grid"] == 120
    assert data["battery"] == -300
    assert data["runtimeS"] is None


@pytest.mark.parametrize(
    ("state", "unit", "up"),
    [("on", None, True), ("off", None, False), ("Connected", None, True), ("229.5", "V", True), ("0", "V", False), ("unknown", None, None)],
)
def test_grid_state(state: str, unit: str | None, up: bool | None) -> None:
    assert grid_up(st("x", state, unit), 100) is up


class FakeWs:
    def __init__(self, states: list) -> None:
        self.states = states
        self.queue = [json.dumps({"type": "auth_required"})]
        self.sent: list[dict] = []
        self.closed = False

    async def send(self, message: str) -> None:
        request = json.loads(message)
        self.sent.append(request)
        if request["type"] == "auth":
            self.queue.append(json.dumps({"type": "auth_ok"}))
        else:
            self.queue.append(json.dumps({"id": request["id"], "type": "result", "success": True, "result": self.states}))

    async def recv(self) -> str:
        return self.queue.pop(0)

    async def close(self) -> None:
        self.closed = True


async def test_source_reads_states_only() -> None:
    ws = FakeWs(STATES)

    async def connect(url: str) -> FakeWs:
        assert url == "ws://ha.example.test:8123/api/websocket"
        return ws

    s = PowerSource("http://ha.example.test:8123", TOKEN, ENTITIES, connect=connect)  # type: ignore[arg-type]
    await s.cycle()
    assert s.state == "live"
    assert [m["type"] for m in ws.sent] == ["auth", "get_states"]
    assert s.data["load"] == 540
    assert ws.closed


async def test_errors_never_carry_the_token() -> None:
    async def connect(url: str):
        raise OSError(f"failed with {TOKEN}")

    s = PowerSource("http://ha.example.test:8123", TOKEN, ENTITIES, connect=connect)
    await s.cycle()
    assert s.error == "Power: Home Assistant is unreachable."
