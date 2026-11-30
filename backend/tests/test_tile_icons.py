import re
from pathlib import Path

from app.tiles.icons import ICON_KEYS, icon_for

TS = Path(__file__).resolve().parents[2] / "src" / "presentation" / "tileIcons.ts"


def test_table_matches_the_full_page() -> None:
    """Every bundled icon of tileIcons.ts, with its label and aliases, is in the table, and nothing else."""
    if not TS.exists():  # The backend image carries no frontend sources.
        return
    text = TS.read_text(encoding="utf-8")
    found: dict[str, tuple[str, ...]] = {}
    for slug, label, aliases in re.findall(r"icon\('([^']+)', '([^']+)'(?:, \[([^\]]*)\])?", text):
        found[slug] = (label, *re.findall(r"'((?:[^'\\]|\\.)*)'", aliases))
    for slug, label, aliases in re.findall(r"\{ slug: '([^']+)', label: '([^']+)'.*?aliases: \[([^\]]*)\]", text):
        found[slug] = (label, *re.findall(r"'([^']*)'", aliases))
    found = {s: tuple(k.replace("\\'", "'") for k in keys) for s, keys in found.items()}
    assert found == ICON_KEYS


def test_host_labels() -> None:
    assert icon_for("", "https://dahua.example.org/") == "dahua"
    assert icon_for("", "https://cams.dahua.example.org:8443/x") == "dahua"
    assert icon_for("", "https://www.grafana.example.org") == "grafana"
    assert icon_for("", "https://truenasscale.example.org") == "truenas-scale"
    assert icon_for("", "https://pve:8006") == "proxmox"
    # Short keys ("ha", "hp") never match a label.
    assert icon_for("", "https://ha.example.org") is None
    assert icon_for("", "https://yard.example.org") is None
    assert icon_for('', None) is None
    assert icon_for('', '') is None


def test_name_wins_over_host() -> None:
    # As on the full page: the name is tried first, the host only when the name names nothing.
    assert icon_for("Jira", "https://team.atlassian.example.org/") == "jira"
    assert icon_for("Bitwarden · vault", "https://grafana.example.org/") == "bitwarden"
    assert icon_for("Tracker", "https://team.atlassian.example.org/") == "atlassian"
    assert icon_for("TrueNAS SCALE", "") == "truenas-scale"
    assert icon_for("ha", "") == "home-assistant"
    assert icon_for("hawk", "https://yard.example.org") is None
