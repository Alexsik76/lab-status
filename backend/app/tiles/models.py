"""A tile of the Home page and the list the page sends: each tile is a link with a name, an
optional icon, a cell on the page's grid (shared by every device), a click counter, a pin flag,
and whether the backend checks its address."""

import json
import re
from typing import Annotated, Any, Literal

from pydantic import (
    BaseModel,
    ConfigDict,
    Field,
    StringConstraints,
    field_validator,
    model_validator,
)

#: Largest icon given inline as a `data:` URL (the page scales uploads down to 96 px first).
MAX_ICON_DATA_BYTES = 256 * 1024
MAX_TILES = 500
GRID_COLUMNS = 64
GRID_ROWS = 200

#: Special live data a tile can show (from sources the dashboard already reads); `none` turns
#: it off, a missing value lets the page pick one from the tile's icon.
WIDGETS = ("none", "portainer", "proxmox", "homeassistant", "netbox", "labstatus", "truenas")


TileId = Annotated[str, StringConstraints(pattern=r"^[A-Za-z0-9_-]{1,40}$")]


class Tile(BaseModel):
    model_config = ConfigDict(extra="ignore")

    id: TileId
    name: Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=80)]
    url: Annotated[str, StringConstraints(strip_whitespace=True, max_length=2000)]
    #: null: picked by name from the page's icon set; a slug of that set; an http(s) image URL;
    #: or an uploaded image as a `data:image/...` URL.
    icon: str | None = None
    col: int = Field(ge=0, lt=GRID_COLUMNS)
    row: int = Field(ge=0, lt=GRID_ROWS)
    clicks: int = Field(default=0, ge=0)
    pinned: bool = False
    check: bool = True
    #: Shown on the public page (the public port).
    public: bool = True
    widget: Literal[WIDGETS] | None = None  # type: ignore[valid-type]

    @field_validator("url")
    @classmethod
    def _http_url(cls, value: str) -> str:
        if not re.match(r"^https?://[^\s/?#]+", value, re.IGNORECASE):
            raise ValueError("must be an http:// or https:// address")
        return value

    @field_validator("icon")
    @classmethod
    def _icon(cls, value: str | None) -> str | None:
        if value is None or value == "":
            return None
        if value.startswith("data:"):
            if not re.match(r"^data:image/(png|jpeg|webp|gif|svg\+xml);base64,[A-Za-z0-9+/=]+$", value):
                raise ValueError("must be a base64 data:image URL")
            if len(value) > MAX_ICON_DATA_BYTES:
                raise ValueError("uploaded icon is too large")
            return value
        if re.match(r"^https?://", value, re.IGNORECASE):
            if len(value) > 2000:
                raise ValueError("icon URL is too long")
            return value
        if not re.match(r"^[a-z0-9][a-z0-9-]{0,63}$", value):
            raise ValueError("must be an icon name, an image URL or a data:image URL")
        return value


class TileList(BaseModel):
    """Body of `PUT /api/tiles`: the whole list, and the revision it was edited from."""

    revision: int = Field(ge=0)
    tiles: list[Tile] = Field(max_length=MAX_TILES)

    @model_validator(mode="after")
    def _unique(self) -> "TileList":
        ids, cells = set(), set()
        for tile in self.tiles:
            if tile.id in ids:
                raise ValueError(f"duplicate tile id {tile.id}")
            if (tile.col, tile.row) in cells:
                raise ValueError(f"two tiles in cell {tile.col},{tile.row}")
            ids.add(tile.id)
            cells.add((tile.col, tile.row))
        return self


SCHEMA_VERSION = 1


def parse_document(text: str) -> dict[str, Any]:
    """The stored list (`tiles.json`) checked and normalised; ValueError when it is not one."""
    raw = json.loads(text)
    if not isinstance(raw, dict) or not isinstance(raw.get("tiles"), list):
        raise ValueError("not a tiles document")
    try:
        revision = int(raw.get("revision") or 0)
    except TypeError as exc:
        raise ValueError("revision is not a number") from exc
    tiles = TileList(revision=revision, tiles=raw["tiles"])
    return {
        "version": SCHEMA_VERSION,
        "revision": tiles.revision,
        "updatedAt": raw.get("updatedAt"),
        "tiles": [t.model_dump() for t in tiles.tiles],
    }
