"""The information panels' data for the public view (the `panels` key of `GET /api/public`).

Built from an allow-list like the rest of the public document: every value is copied field by
field, numbers only, plus TrueNAS pool names and states. No node, guest, storage or entity
name, no address and no error text enters it. A panel whose source is not configured, or has no
data yet, is null.

    {"wan":     {"running", "rxBps", "txBps", "upSince", "rttMs", "loss", "history"} | null,
     "proxmox": {"nodes", "nodesOnline", "guests", "guestsRunning", "cpu", "cores", "mem",
                 "maxmem", "disk", "maxdisk", "cpuHistory", "memHistory"} | null,
     "truenas": {"pools": [{"name", "status", "healthy", "size", "allocated", "disks", "scrubAt"}]} | null,
     "power":   {"pv", "grid", "load", "battery", "soc", "batteryTemp", "gridUp", "gridChangedAt",
                 "runtimeS"} | null}

`proxmox` is the datacenter summary the full page computes itself from the cluster resources
(src/presentation/panels.ts, `datacenterSummary`): CPU of the online nodes weighted by their
cores (0..1), their memory, every available storage (a shared one once), and the last hour of
CPU and memory (fractions) from the nodes' load graphs, aligned at the newest point.
"""

from typing import Any

Json = dict[str, Any]

WAN_FIELDS = ("running", "rxBps", "txBps", "upSince", "rttMs", "loss")
POWER_FIELDS = ("pv", "grid", "load", "battery", "soc", "batteryTemp", "gridUp", "gridChangedAt", "runtimeS")
POOL_FIELDS = ("name", "status", "healthy", "size", "allocated", "disks", "scrubAt")


def _num(value: Any) -> float | None:
    if isinstance(value, bool) or not isinstance(value, int | float):
        return None
    return float(value) if value == value else None


def _scalar(value: Any) -> Any:
    """Numbers, booleans, short strings and null pass; anything else becomes null."""
    if value is None or isinstance(value, bool | int | float):
        return value
    if isinstance(value, str) and len(value) <= 64:
        return value
    return None


def _combined(series: list[list[Json]], value: Any) -> list[float]:
    length = min((len(s) for s in series), default=0)
    out: list[float] = []
    for i in range(length):
        v = value([s[len(s) - length + i] for s in series])
        if v is not None:
            out.append(round(v, 4))
    return out


def datacenter_summary(resources: list[Json], rrd_by_node: dict[str, list[Json]]) -> Json:
    nodes = [r for r in resources if isinstance(r, dict) and r.get("type") == "node"]
    live = [n for n in nodes if n.get("status") == "online"]
    guests = [r for r in resources if isinstance(r, dict) and r.get("type") in ("qemu", "lxc") and not r.get("template")]
    cpu_w = cores = mem = maxmem = 0.0
    for n in live:
        c = _num(n.get("maxcpu")) or 1.0
        cpu_w += max(0.0, min(1.0, _num(n.get("cpu")) or 0.0)) * c
        cores += c
        mem += _num(n.get("mem")) or 0.0
        maxmem += _num(n.get("maxmem")) or 0.0
    seen: set[str] = set()
    disk = maxdisk = 0.0
    for s in resources:
        if not isinstance(s, dict) or s.get("type") != "storage" or s.get("status") != "available":
            continue
        key = f"shared/{s.get('storage')}" if s.get("shared") else f"{s.get('node')}/{s.get('storage')}"
        if key in seen:
            continue
        seen.add(key)
        disk += _num(s.get("disk")) or 0.0
        maxdisk += _num(s.get("maxdisk")) or 0.0

    series = [p for p in (rrd_by_node.get(str(n.get("node"))) or [] for n in live) if len(p) > 1]

    def cpu(points: list[Json]) -> float | None:
        w = c = 0.0
        for p in points:
            v = _num(p.get("cpu")) if isinstance(p, dict) else None
            if v is None:
                continue
            k = _num(p.get("maxcpu")) or 1.0
            w += max(0.0, min(1.0, v)) * k
            c += k
        return w / c if c else None

    def memory(points: list[Json]) -> float | None:
        used = total = 0.0
        for p in points:
            if isinstance(p, dict):
                used += _num(p.get("memused")) or 0.0
                total += _num(p.get("memtotal")) or 0.0
        return used / total if total else None

    return {
        "nodes": len(nodes),
        "nodesOnline": len(live),
        "guests": len(guests),
        "guestsRunning": sum(1 for g in guests if g.get("status") == "running"),
        "cpu": round(cpu_w / cores, 4) if cores else 0,
        "cores": int(cores),
        "mem": int(mem),
        "maxmem": int(maxmem),
        "disk": int(disk),
        "maxdisk": int(maxdisk),
        "cpuHistory": _combined(series, cpu),
        "memHistory": _combined(series, memory),
    }


def build_panels(wan: Any, proxmox: Any, metrics: Any, truenas: Any, power: Any) -> Json:
    """Each argument is that source's latest data (None when absent)."""
    wan_doc = None
    if isinstance(wan, dict):
        wan_doc = {key: _scalar(wan.get(key)) for key in WAN_FIELDS}
        wan_doc["history"] = [
            [int(p[0]), int(p[1]), int(p[2])]
            for p in wan.get("history") or []
            if isinstance(p, list) and len(p) == 3 and all(_num(v) is not None for v in p)
        ]
    pools = None
    if isinstance(truenas, dict) and isinstance(truenas.get("pools"), list):
        pools = {
            "pools": [{key: _scalar(p.get(key)) for key in POOL_FIELDS} for p in truenas["pools"] if isinstance(p, dict)]
        }
    return {
        "wan": wan_doc,
        "proxmox": datacenter_summary(proxmox, metrics if isinstance(metrics, dict) else {})
        if isinstance(proxmox, list)
        else None,
        "truenas": pools,
        "power": {key: _scalar(power.get(key)) for key in POWER_FIELDS} if isinstance(power, dict) else None,
    }
