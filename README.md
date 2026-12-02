# lab-status

Status page of the home lab. Vue 3 + Vite + TypeScript single-page app, served by
nginx, plus a small FastAPI backend (`backend/`). The backend alone talks to NetBox, Proxmox,
Portainer, Home Assistant, TrueNAS and the router, so no credential reaches the browser; nginx
serves the page and proxies the backend. A second nginx port serves a reduced public page
(see [Public view](#public-view)).

The page shows the lab as a tree, machine -> guest -> stack -> container, from these
independent sources:
1. **NetBox inventory**: machines, guests, containers, and services, read by the backend and sent
   as `inventory` events of `GET /api/stream`;
2. **HTTP service checks**: run by the backend against the NetBox services that have the
   custom field `check` set and an `http`/`https` `scheme` (one per parent: the service that
   represents the application's health), sent as `services` events of `GET /api/stream`. Only `http`/`https`
   services are ever links; `rtsp`/`webrtc` services are not clickable (their port may still
   be shown). The service flagged `check` is the one shown on the node's tile. When the
   service has the custom field `public_url` (type URL, e.g. `https://app.example.com`) set,
   the entry also carries it as `public_url` (trailing `/` removed; `null` when unset): the
   tile then links to the domain and shows the direct address as a secondary link (the field
   is read with the services on the inventory cycle; a failed read keeps the last known
   targets and their links);
3. **Docker container states**: followed by the backend through Portainer's Docker events and sent
   as `containers` events of `GET /api/stream`;
4. **Proxmox**: live guest states, node status, and CPU/memory load graphs, polled by the backend
   and sent as `proxmox` / `metrics` events of `GET /api/stream`;
5. **Router ARP table**: a live mirror streamed by the backend as `arp` events of `GET /api/stream`;
6. **Router CAPsMAN (Wi-Fi)**: wireless networks, access points and clients, polled by the backend
   and sent as `wifi` events of `GET /api/stream` (shown on the Topology page);
7. **Home Assistant (Zigbee)**: the Zigbee2MQTT devices, read over the WebSocket API, sent as
   `zigbee` events of `GET /api/stream` (shown on the Topology page).

A second page, `#/topology`, draws the physical network from NetBox cabling (see
[Topology](#topology)).

The Home page, `#/` (the page that opens first; the older `#/home` still works), shows link tiles in place of a browser's bookmark folder (see
[Home page (tiles)](#home-page-tiles)).

A third page, `#/arp`, lists the router's ARP table live, each entry matched to the
NetBox object owning its MAC, with three views: unknown (no NetBox match), active, and
disconnected (`failed` / `incomplete`).

The tree appears immediately: the last successfully loaded inventory is cached in the
browser's local storage (with schema versioning), so the page renders instantly on open
and survives NetBox being unreachable. Refreshing never blanks what is on screen.

The page makes exactly two kinds of requests besides its static files: the stream
(`GET /api/stream`) and, on the Refresh button, `POST /api/refresh`.

**Refresh block.** The right end of the header is one button, as tall as the Hosts | Topology | ARP
switch (`--header-control-height`) and styled like it: a binary clock on top and the local time
of the last inventory update (HH:MM:SS) below. The clock is the age in whole seconds of the
NetBox inventory (`updatedAt` of the `inventory` source, the data Refresh re-reads), counting
up, one diamond per bit (one inline SVG; half-diagonal 3 px, centres 7 px apart), most
significant left. The bit count is the smallest that holds the inventory period (`periodS`: 9
bits for 300 s); past 511 s every bit stays lit. Lit bits change colour with the fraction of
the period elapsed, linearly in RGB: green `rgb(52,211,84)` at 0, yellow `rgb(245,204,30)` at
half, orange-red `rgb(240,78,38)` at the end and after; any source in state `error` makes them
orange-red. It ticks once per second from real time and stops while the stream is paused for
a hidden tab. A click anywhere on the block sends `POST /api/refresh` (the backend re-reads
NetBox, Proxmox and the container lists and re-runs every service check; answered 202). A
request that does not reach the backend (a network error, a timeout or a 5xx from the proxy:
Firefox now and then closes its HTTP/3 connection to home, and a request in flight is lost
with it) is sent again up to three times, 1 s apart.
The clock returns to zero at the click: the age counts from the request, not from the answer,
until a newer `updatedAt` arrives. The button is not dimmed meanwhile; a click while the
request is being sent is ignored. The tooltip starts with the full
date and time of the inventory, then lists every source: its age for polling sources, `live`
or the connection state for `arp` and `containers`, and the error, if any. Its label for
assistive technology is "Refresh, data N s old, updated HH:MM:SS".

## Event stream

The page holds one Server-Sent Events connection, `GET /api/stream`; the SSE `event:`
field names the source of each message (`arp`, `inventory`, `services`, `proxmox`, `metrics`, `containers`, `wifi`, `zigbee`). The backend runs its sources
only while at least one page is connected: the first subscriber starts them, and when the
last one leaves they keep running for `STREAM_GRACE_S` seconds (default 10) and stop only
if nobody reconnected, so a page reload reuses the running sessions. A new subscriber, and
a client that fell too far behind, first receives each source's current state.
While it has nothing else to send, the stream sends `event: ping` (`data: {}`) every 2 s: a
named event, because an `EventSource` never sees SSE comments. The page counts a connection
(or a connection attempt) without any event for 5 s, two missed beats, as lost and reopens it;
the browser's `offline` event counts as a loss at once, and `online`, a Network Information
`change` and the tab coming back from the background check at once. The page closes a failed
connection itself rather than wait for the browser's own retry (5 s, the backend's `retry:`): one
that had been open for at least 2 s is reopened at once, anything else after 2 s, doubling to
30 s. A loss is reported (the "no connection" banner, unknown states, and the one page's
automatic exit) only when no connection has opened again for 10 s, at the time the connection
was lost; a short drop, such as Firefox breaking the stream when the page sends another
request to home (the clock's refresh), goes unnoticed. A stream lives at most
two minutes: then the backend sends `event: reconnect` and ends it, and the page opens a new one
at once without showing anything (the new connection re-sends each source's state), so a
connection nobody watches cannot hold the sources running.
`GET /api/health` reports the subscriber count and each source's state.

Polling sources (`inventory`, `proxmox`, `metrics`, `wifi`, `zigbee`; `containers` and `services` alike) publish two kinds of events: `{"type": "data", "data": ...}`
only when the data changed, and `{"type": "status", "state", "error", "updatedAt", "periodS"}`
whenever the state, the error or the time of the last successful fetch (`updatedAt`, ISO 8601
UTC) changes. A failed poll keeps the last data and reports the error; polling goes on (`wifi`
alone publishes an empty snapshot instead, so the page never shows stale wireless clients).
`state` describes the published data: `error` means the last poll produced none, while
`live` with a non-null `error` means it succeeded only in part.

Error texts are short, fixed messages that name the failing system and the kind of failure
(e.g. `Wi-Fi: cannot connect to the router`, `Portainer is unreachable.`, a service check's
`timed out`); they never carry the router's address or the text of an exception. The details
(addresses, the operating system's error, the router's own reply) go to the server log only.

| Source | Upstream | Period | `data` |
|---|---|---|---|
| `inventory` | NetBox: the page's GraphQL query and REST services, virtual machines, devices, MAC addresses, cables, interfaces, VLANs; all concurrently, each data set once | 300 s (`INVENTORY_PERIOD_S`) | the GraphQL `data` object unchanged, plus the key `topology` (below) |
| `proxmox` | `cluster/resources` | 15 s (`PROXMOX_PERIOD_S`) | the Proxmox `data` array unchanged |
| `truenas` (from Proxmox) | for each name in `PROXMOX_POOLS`: the ZFS pool of that name on an online node (`nodes/<node>/disks/zfs` and `nodes/<node>/disks/zfs/<pool>`), else the Proxmox storage of that name from the `proxmox` source's cluster resources; only without a configured TrueNAS | 60 s (`PROXMOX_POOLS_PERIOD_S`) | `{pools}` as the TrueNAS source's; from a storage, `disks` and `scrubAt` null |
| `metrics` | `nodes/<node>/rrddata?timeframe=hour&cf=AVERAGE` for every node of the latest cluster resources, concurrently | 60 s (`PROXMOX_METRICS_PERIOD_S`), and at once when the node set changes | `{node: points}`; a node that fails gets `[]` |
| `wifi` | RouterOS API: `print` of six legacy CAPsMAN menus on one short session (see [Wi-Fi source](#wi-fi-source)) | 15 s, and at once when the NetBox MAC directory or device names change | `{networks, aps, radios, clients}` |
| `zigbee` | Home Assistant: one short WebSocket connection (see [Zigbee source](#zigbee-source)) | 60 s, and at once when the coordinator's NetBox device changes | `{coordinator, devices}` |

The `inventory` cycle is the backend's only NetBox read: the service checks take
their targets (with their public URLs) from it, and the ARP mirror its MAC directory (a changed
directory re-sends the ARP snapshot). A part that fails keeps its previous value; if only the
page's inventory failed the status is `error`, otherwise `live` with the failure in `error`
(parts in the order inventory, targets, MAC directory, topology). A failed topology read
is named `Topology: <message>`, so the page can tell that only the cabling is stale; the last
topology is kept and still published.

The `topology` key of the `inventory` data (`null` until NetBox cabling was first read):

```
{ "vlans":  [{ "vid", "name" }],
  "ports":  [{ "id", "deviceId", "name", "order", "type", "speedKbps", "mode", "untagged", "tagged": [vid], "mgmtOnly" }],
  "cables": [{ "id", "type", "a": portId, "b": portId }] }
```

Only connected cables with a single interface on each end are kept, and none that touches a
device with status `inventory` (reserve hardware, hidden on the Hosts page too). Only ports
that terminate a kept cable are listed; `order` is the interface's index in NetBox's natural
order within its device. Ids are strings, like the GraphQL ids.

`POST /api/refresh` runs every polling source at once, reconciles the container lists and
starts a full round of service checks.

The `services` source checks every target (SERVICE_CHECK_EXCLUDE applied; at most 16 at a
time, each with a 3 s timeout and one retry; any answer below HTTP 500 is up) in a full round
every 180 s (`SERVICES_PERIOD_S`), when the inventory cycle brings a different target list,
and on refresh. Between rounds, events re-check only the affected targets and the merged list
is published (only when something changed):

| Event | Targets | Action |
|---|---|---|
| ARP: the target's address becomes `failed` / `incomplete` | the host's (by the address in the URL) | down at once, error `Host does not answer ARP`, no check |
| ARP: the address is removed while active | the host's | one check now (the router also drops idle hosts) |
| ARP: the address becomes active after being absent or failed | the host's | checks after 5, 15, 30 and 60 s |
| Container: a known container stops (any state but `running`) | the services of its NetBox container | down at once, error `Container is not running` |
| Container: it runs again | the same | checks after 5, 15 and 30 s |

ARP noise (`reachable` <-> `stale` and the like) and `permanent` entries cause nothing; the
full round covers them. A container entry maps to its NetBox container as on the page: the
Docker VM whose `alias` is the entry name; with several, the one whose host VM is named like
the environment. A newer event of the same host or container replaces its pending checks.
The backend still answers `GET /api/service-status` with the source's latest list (after a
round when there is none younger than the period); nginx no longer exposes it, so it is
reachable only inside the stack network.

The `containers` source follows every Portainer Docker environment that is up: it lists the
containers, then holds the environment's Docker event stream open (`type=container` only,
uncompressed). Events that cannot change the state or the status text, such as health checks'
`exec_*`, are dropped by the backend rather than by a server-side filter: Portainer buffers the
proxied stream until enough bytes accumulate, and a filtered, quiet stream leaves the last
events of a burst stuck. Each kept event re-reads that one container through the list endpoint
filtered by id (only the list endpoint gives the status text, e.g. `Up 4 days (healthy)`); an
empty answer removes it (`destroy`). The same container is re-read again 3 s and 15 s after
its last event, in case a later event is still delayed. Every 300 s (`CONTAINERS_PERIOD_S`), and on refresh, all environments are
re-listed, which corrects missed events. Its events have the same shape as the polling
sources', except that `status` is sent only when the state or the error changes (a container
event or a re-list that only moves `updatedAt` sends none; `GET /api/health` and a new
subscriber get the current time); `data` is `[{"env", "name", "state", "status"}]` sorted by environment and name
(`env` is the Portainer environment name), `periodS` the re-list period. An environment that
fails keeps its entries and reconnects after 2 s, doubling to 60 s; it is reported as
`"<env>: <error>"` in `error` (several joined by `; `), with `state` staying `live` while
another environment is live. `GET /api/health` lists each environment's state, error,
`updatedAt` and container count.

A tab hidden for longer than 10 s closes the stream and reopens it when shown again; the
data on screen stays until fresh events replace it.
If the server answers the stream request with an HTTP error (e.g. 502 while the backend
restarts), the browser gives up on it; the page then reopens it itself after 2 s, doubling
the delay up to 30 s. In the backend, a source that crashes is restarted after 2 s while
pages are connected.

## Topology

`#/topology` is a physical network diagram: devices are cards, the ports of routers, switches
and access points are jacks, cables are orthogonal lines. Nothing is placed by hand; the page
lays the graph out with [elkjs](https://github.com/kieler/elkjs). Guests, containers and
services are not drawn: the Hosts page shows them. The page and elkjs load as a separate
chunk on the first visit.

**Data.** The backend reads `dcim/cables/`, `dcim/interfaces/` and `ipam/vlans/` on the
inventory cycle (devices come from the same cycle's `dcim/devices/`) and publishes the compact
`topology` structure inside the `inventory` payload (see [Event stream](#event-stream)). The
NetBox fields that drive the picture:

| NetBox field | Effect |
|---|---|
| cable `status` = `connected`, both ends interfaces | the cable is drawn |
| device `status` = `inventory` | the device and its cables are left out |
| device `status` = `offline` | the card is dimmed |
| device role slug `router` | root of the diagram (top) |
| device role slug `router`, `switch`, `access-point` | ports drawn as a jack row in NetBox order |
| device role slug `server` | a Hosts machine: summary line, link to its tile |
| interface `mode` (`tagged`, `tagged-all`) or `tagged_vlans` | trunk cable (light, with a dark core) |
| interface `untagged_vlan` | access cable in the VLAN's colour |
| interface `speed`, else the nominal speed of its `type` | line width (10G / 2.5G / 1G / 100M) and a speed tag on everything but 1G |

A cable is a trunk when either end is tagged, otherwise an access cable in the untagged VLAN
of either end, otherwise grey ("no VLAN data"). A VLAN is never guessed from addresses. A cable
takes the lower speed of its two ends. VLAN colours are tokens `--color-vlan-<vid>` in
`tokens.css` for vids 1, 10, 20 … 100 and 61; any other vid gets a colour derived from its
number (hue stepped by the golden angle, one of three lightness levels), stable and different
for every vid. The legend lists only what the diagram shows, in one strip above the diagram
(groups of entries wrap on a narrow page), so it never covers a card.

**Layout.** Rows follow the depth of connection, like a tree: the router on top, then one band
per hop. Switches, routers and access points sit in the first row of their band; every other
device is in a compact block right under the device it hangs from (a role group under its
common upstream, else the first cable into it), sorted by tier (`TIER_BY_ROLE` in
`src/domain/topology.ts`: servers, then client devices and unknown roles, then cameras, hubs,
coordinators and IoT), and the block wraps onto more rows of the band when it is wider than
its parent or about five cards (`MAX_BLOCK_WIDTH`). A band is as tall as its tallest block.
Inside a group the members wrap at four cards (`MAX_GROUP_ROW_WIDTH`). The rows (`layerRows`,
`blockRows` in `src/presentation/topologyLayout.ts`) reach ELK as each top-level card's
starting y with `elk.layered.layering.strategy: INTERACTIVE`, cards top-aligned in their row
(`elk.alignment: TOP`); ELK ignores starting positions inside a group, so an invisible link
from a member of the row above holds each wrapped member in its row (no cable has its id,
nothing is drawn). Each cable runs from the shallower device in a BFS over the cables from the
router (port on its SOUTH side) to the deeper one (NORTH side). ELK `layered`, direction
`DOWN`, orthogonal edge routing, node placement `NETWORK_SIMPLEX` (each card as close as it can be to
the cards it is cabled to: a switch sits over its devices, its downlinks drop almost straight;
`BRANDES_KOEPF` on a synthetic lab of five switches, four hypervisors and seven cameras: 1.9x
the cable length, 56 bends instead of 50, 18 % taller), node spacing 20. Measured on
the live lab: about 3350 x 1320 px (the earlier role tiers: about 3500 x 1800 px with a band of
empty space under the access points; `SIMPLE` placement: twice the cable length and bends). No post-compaction: it pulls every
card up on its own and breaks the rows into stairs. Switch-like devices keep their port order (`FIXED_ORDER`, pitch 42 px, card width
max(330, ports x 42 + 40)); one with at most one SOUTH port (an access point, a single-uplink
switch) is as wide as an ordinary card (190 px). Other devices fix only the side
(`FIXED_SIDE`). Port names longer than the pitch are cut, the full name is in the tooltip. The
layout runs again only when devices, ports, cables, card rows or groups change, not on status
or metrics events (a machine gaining or losing Proxmox metrics adds or drops its load row).

**Groups.** Some devices are laid out together inside one dashed rectangle, defined by a list
(`GROUP_DEFINITIONS` in `src/domain/topology.ts`; a new group is one entry), tried in order,
a device belonging to at most one group, at least two members per group:

| Group | Rule |
|---|---|
| Cameras | role `camera`, every cable to one and the same device; one group per such upstream device |
| Proxmox nodes | platform `Proxmox VE`, wherever they are cabled |

In ELK a group is a parent node with its members as children (`elk.hierarchyHandling:
INCLUDE_CHILDREN` on the root, padding top 28 / sides and bottom 12); the cables stay declared
at the root, and member positions are converted back to absolute coordinates. The rectangle is
drawn under the cables and cards; its label (`groupLabel` in `src/presentation/groupLabel.ts`)
sits on a small page-coloured chip above the
cables, at the bottom-left corner and centred on the bottom border, away from the top edge
where the cables enter the group. The VLAN part appears when all the members' cables are access
cables of one VLAN. Proxmox nodes: name, member count, VLAN (`Proxmox nodes · 2 · VLAN 20 lab`).
Cameras: VLAN first, then the composition (`VLAN 10 cams · 4 cameras + 1 NVR`, or `3 cameras`
without a recorder); a member counts as a recorder (NVR) when its device type's model contains
the word `NVR`, and when some member is neither a camera nor a recorder only the total is shown
(`9 devices`). Border and label take that VLAN's colour, else a neutral one. Member cards keep their
links, focus and highlight; offline members stay dimmed.

**Jacks.** The ports of switch-like devices are drawn by interface type as inline SVG
(`TopologyJack.vue`): copper (`*base-t`, `*base-tx`) as an RJ45 port seen from the front:
housing, cavity with the latch notch and five contact pins (30 x 22), the SFP family (`*-sfp`, `*-sfpp`, `*-sfp28`, `*-qsfp*`, `*base-x-*`) as a cage with
its opening (36 x 18), anything else as a plain rectangle (24 x 12); each is centred on the
card edge, its notch or opening towards the cable, coloured like its cable. The jack band
inside the card (half the tallest jack, a gap and the port name) is part of the card height.
Cables are an SVG layer under absolutely positioned HTML cards; the diagram is scaled to the
page width, never above 1 and not below 0.3 ("Whole", the default), or drawn at full size
("Detail", the page scrolls); the button before the layer switches toggles the two and the
choice is remembered in local storage.

**Cards.** A stack of single-line rows of fixed height: icon and name, model (else role),
primary IP. The state sits beside the name as a coloured dot on every card (the word in its
tooltip and for screen readers), so the name of an ordinary 190 px card stays readable. Hosts machines show their state there and add a row with guest and
container counts and, when Proxmox reports them, a row with current CPU / memory. Other
devices show the router's ARP presence (online / unreachable) beside the name when the router
knows one of their MACs. The
height given to ELK is computed from the same rows (`cardLines`, `CARD_LINE_HEIGHT`), so a card
never overflows its box.

**Hover trace.** Pointing at a jack traces only its cable (a radio: its Wi-Fi lines): the cable,
the devices at both ends and the jacks at both ends stand out; moving off the jack goes back to
the device. Pointing at a card (mouse or pen; a tap only follows the link) or focusing it
from the keyboard traces that device, one hop: its cables are drawn on top at full opacity with
a soft glow in their own colour, the devices at their other ends get the same brighter border
as the pointed card, the jacks at both ends glow and their port names stand out, and the speed
tags of those cables stay. Everything else is toned down, not hidden: other cables to 25 %,
other cards, the untraced jacks of a traced card, other speed tags and the group frames and
labels to 45 %. Leaving or blurring the card restores the view; the transitions (150 ms) are
off with `prefers-reduced-motion`. The neighbours come from the pure `traceOf(graph, deviceId)`
in `src/domain/topology.ts`; the page keeps one traced device id.

**Wi-Fi in the diagram.** Wireless devices are part of the diagram, fed by the `wifi` event
(`src/domain/wifiGraph.ts`):
- every radio of an access point on the diagram (one per AP x SSID) is a `radio` port on its
  card, SOUTH after the copper ports, labelled `<SSID> · <channel>` on two lines; a disabled or
  down radio keeps its port, dimmed, labelled `· off` / `· down`, without lines;
- a client whose NetBox device is already on the diagram gets a NORTH `radio` port (`wlan`) on
  its card; any other client becomes a card of its own (name, address row, one `wlan` port),
  linking to Hosts exactly when its device is a Hosts machine;
- one Wi-Fi edge per client, from the access point's radio port to the client's port, coloured
  by the network's VLAN, no speed tag;
- the Wi-Fi-only clients of one radio, from two on, are packed into a frame (dashed, VLAN
  colour, label chip "<SSID> · <channel> · <count>" on the bottom border): their compact cards
  (name, address, a Wi-Fi glyph, no port) in a grid of at most two columns by name, computed by
  the page; ELK gets the frame as one node of that size, and one Wi-Fi line runs from the radio
  port to the frame's top edge. A single client keeps its own card and line; a wired device on
  Wi-Fi is never moved into a frame. Pointing at the access point lights the frame and its
  members, pointing at a member lights its access point and the frame's line.

Wi-Fi client cards are 150 wide (wired cards 190). An access point's radio ports add to its
width by the port pitch, but do not make it a 330-wide jack-row card (that minimum is for two
or more copper / SFP ports).

Radio ports are a pill-shaped housing with a Wi-Fi glyph (same box as RJ45). Wi-Fi lines go
through ELK with the cables; each straight segment of the route is drawn as a run of quadratic
half-waves (amplitude 3.4, half-wavelength 7, stroke 1.5; a segment shorter than one half-wave
stays straight), and where ELK merged the routes of one radio port a small dot marks the branch.

Stability: the layout is fed a *plan*, the radios plus every client seen since the page was
opened, each on the radio it was laid out on (`useWifiPlan`). A client that disconnects keeps
its place until reload (card dimmed, line removed, no relayout; a frame's line goes only when
none of its members is connected). A client joining or leaving a frame resizes it: structural. A new client, a client on
another radio, or a change in the radios is a structural change and lays the diagram out again,
but at most once every 10 s (changes in between are collected and applied together). Channels,
signal, radio states, names and addresses never cause a relayout.

**Wi-Fi grid.** Under the diagram, collapsed by default behind its "Wi-Fi" title (click to open;
remembered in local storage): a grid built without ELK, access points as columns (in the order
of their cards, then by name), networks (SSID + band) as rows tinted in the VLAN colour with
the SSID, band and "VLAN <id> <name>" at their head; a cell is empty, "radio disabled", or the
channel in MHz (marked "down") with client chips (tooltip: MAC, IP, signal, uptime; a Hosts
machine links to its tile) or "no clients".

**Layers.** In the strip above the diagram, before the legend, one button per layer (`LAYERS` in `src/presentation/layers.ts`;
a new layer is one entry), each cycling shown -> grey -> hidden, remembered in local storage
(default: all shown). Grey is 20 % opacity and greyscale.
- Wired: cables, copper jacks and wired-only devices. While it is grey, cards with a radio port
  (access points, wired devices also on Wi-Fi, Wi-Fi clients) stay fully visible, only their
  copper jacks fade; hidden keeps the drawing's space but draws none of it.
- Wi-Fi: radio ports (also a wired device's `wlan` port), Wi-Fi lines and Wi-Fi client cards.
  Hidden takes them out of the layout: the diagram returns to its wired-only size.
- Zigbee: the coordinator's port, the bead line and the Zigbee frame; hidden takes them out of
  the layout.

**Wi-Fi cameras.** A device of a grouped role (Cameras) that is on the diagram only as a Wi-Fi
client becomes a regular member of that group's frame: a card like the other members, its radio
port on the top edge (no label, so the card keeps their size) and its own wavy line from the
access point; never in a Wi-Fi client frame. The group label keeps its VLAN only while every
member's link (cable or Wi-Fi) is an access link of that VLAN. With the Wi-Fi layer hidden the
camera leaves the diagram and the member count follows.

**Zigbee.** The coordinator (the NetBox device with a service named `zigbee-socket`) gets one
SOUTH `zigbee` port, a hexagonal housing with a zigzag in `--color-zigbee`, labelled "Zigbee".
All Zigbee devices sit in one frame "Zigbee · <count>" in that colour (compact cards like Wi-Fi
clients, two columns, by name: name, then area or model; unavailable ones dimmed; not links),
and one line of round beads (3.4 wide, 8 apart) runs from the port to the frame's top edge. The
real mesh routes are not shown (the frame's label says so in its title). Without the coordinator
on the diagram the frame is shown without a line. Stability as for Wi-Fi: a device that
disappears stays dimmed until reload, new devices or another coordinator lay out again at most
once per 10 s, availability never does. The trace runs coordinator <-> frame and members.

The hover trace treats Wi-Fi lines like cables: pointing at an access point emphasises its
wireless clients and their lines, pointing at a client its access point. The legend shows the
wavy Wi-Fi line and the radio port while the Wi-Fi layer is not hidden, and the beads and the
coordinator port while the Zigbee layer is not hidden.

**Navigation.** A Hosts machine's card links to `#/hosts?focus=<deviceId>` (an older `#/?focus=<deviceId>` link still opens Hosts). Such a card carries a
small permanent `↗` in its top-right corner; on hover or keyboard focus the card lifts by 3 px
with a shadow, its name and the mark turn amber, and the mark blinks three times quickly, then
pulses while the hover lasts. The border stays normal and the cursor stays the default arrow (no
hand); with `prefers-reduced-motion` there is no lift and no animation. A machine tile on the
Hosts page has a "Show on topology" button (only when the device is on the diagram) to
`#/topology?focus=<deviceId>`. On arrival the target is scrolled into view, centred, and
pulses in the accent colour for 1.6 s (a static outline with `prefers-reduced-motion`), then
the `focus` parameter is removed with `history.replaceState`, so reload and Back do not replay
it. An unknown id is ignored. The focus wins over the page's restored scroll position.

## Wi-Fi source

The `wifi` source (`backend/app/sources/wifi.py`) uses the router connection settings of the ARP mirror
(`ROUTEROS_*`, no new variables) and reads, on one session per cycle, `/caps-man/interface`,
`/caps-man/configuration`, `/caps-man/datapath`, `/caps-man/remote-cap`, `/caps-man/radio` and
`/caps-man/registration-table` (the legacy CAPsMAN). `/caps-man/security` is never read, and no
passphrase or security profile is copied into the event. Its `data`:

```
{ "networks": [{ "ssid", "band": "2.4" | "5" | null, "vlan" }],
  "aps":      [{ "id", "name", "deviceId" }],
  "radios":   [{ "apId", "ssid", "band", "channel", "state": "running" | "disabled" | "down" }],
  "clients":  [{ "apId", "ssid", "band", "mac", "name", "deviceId", "ip", "signal", "uptime" }] }
```

- One radio entry per CAPsMAN interface; a slave (virtual) interface belongs to its master's
  radio (same access point, channel and band, its own SSID). `channel` is the frequency in MHz;
  `band` comes from it, or for a disabled radio from the configuration / channel profile name.
  `state`: `disabled` (the interface or its master); `running` when CAPsMAN reports the
  interface broadcasting (`current-state` `running-ap` and the like, a slave without its own
  taking its master's), whatever the `running` flag says (it is off on an AP with no clients),
  or when the flag is set; else `down`.
- SSID -> VLAN: configuration -> datapath -> `vlan-id` (an inline `datapath.vlan-id` wins).
- Access point -> NetBox device: a CAP base / radio / interface MAC in the NetBox MAC directory,
  else a NetBox device named like the CAP identity, else none (`name` = identity).
- Client `name`: the NetBox object owning its MAC, else the DHCP lease comment, else the lease
  host name (both from the ARP mirror), else the MAC; `ip` from the lease / ARP table, else the
  CAP's `last-ip`; `signal` in dBm; `uptime` as RouterOS shows it, without fractions of a second.
- If the menus are absent or the read fails, the source publishes an empty snapshot and a
  status error starting with `Wi-Fi: `; nothing else depends on it.

## Zigbee source

The `zigbee` source (`backend/app/sources/zigbee.py`) reads Home Assistant, read-only, through the
WebSocket API, which a non-admin user may use (`POST /api/template` is admin-only). Once per
cycle it opens one connection to `{HA_URL}/api/websocket` (`ws://` or `wss://` after the scheme
of `HA_URL`), authenticates with the token, sends `config/device_registry/list`,
`config/entity_registry/list`, `config/area_registry/list` and `get_states`, and closes it. No
service is called, nothing is subscribed to, no registry is changed. It keeps the Zigbee2MQTT
bridge (manufacturer `Zigbee2MQTT`) and every device whose `via_device_id` is the bridge. Its
`data`:

```
{ "coordinator": { "deviceId": string | null, "version": string | null },
  "devices":     [{ "id", "name", "manufacturer", "model", "area", "available" }] }
```

`name` is the user's name, else the device name; `area` is the name of the device's area;
`available` is true when at least one of the device's entities has a state other than
`unavailable`; `version` is the bridge's software version when
exposed; `coordinator.deviceId` is the NetBox device with a service named `zigbee-socket` (from
the inventory cycle), else null. Errors start with `Zigbee: `; the token is only sent in the
`auth` message and never appears in a message, log line or event (the WebSocket library's frame
log is kept above DEBUG for this reason). Without `HA_URL` and
`HA_TOKEN` the source is off: its status says so and the data is empty.

## ARP mirror

The `arp` source talks to the RouterOS API (port 8728) only while the stream is active:
it opens one session (`/ip/arp/print` for the initial state, `/ip/arp/listen` for every
later change, on one connection) and closes it when the hub stops it. There is no polling.
Its events are `status`, `snapshot`, `upsert` and `remove`.

- Presence: `reachable`, `stale`, `delay`, `probe`, `permanent` -> active;
  `failed`, `incomplete` -> disconnected.
- Matching to NetBox is by MAC only (`dcim/mac-addresses`, read on the inventory cycle).
- On the main page, machines and guests whose MAC is in the ARP table take their state
  from it (active -> up, disconnected -> down, or stopped when NetBox/Proxmox say so);
  everything else keeps its previous sources. Containers are not affected (they share
  their host's MAC).

## Interface language

Both pages are in Ukrainian or English, switched with the "укр · eng" switch, always the last
item at the right end of the header on every page (`src/components/LangSwitch.vue`). It is the
same switch as the view switch (`src/components/SlideSwitch.vue`): a click, a drag or the
keyboard. The choice is kept in this browser
(`localStorage`, key `lab-status.lang`); the first visit follows the browser's language
(Ukrainian for `uk`, `ru` and `be`, English otherwise). The texts are in two dictionaries of the
same shape, `src/i18n/uk.ts` (the reference) and `src/i18n/en.ts`; the type checker and a test
make sure every text exists in both. Numbers use the language's decimal separator; dates in
tooltips use its weekday and month names. Tile names, product names and messages from the
servers are shown as they are.

## Layout

| Path | Purpose |
|---|---|
| `src/api/` | validation of the stream payloads (inventory, service checks, container list), the refresh request, typed errors |
| `src/domain/` | pure logic: normalizing NetBox data, building the tree, state rules, ARP presence, the topology graph |
| `src/composables/` | the shared stream (`useEventStream`) and one reader per source (`useInventory`, `useStatuses`, `useContainerStatuses`, `useProxmox`, `useArp`, `useSourceStatuses`), combined in `useLab`; the ELK layout (`useTopologyLayout`) and the focus jump (`useFocusTarget`) |
| `src/components/` | render-only components: the tree, the Topology page (cards, cables, legend), the ARP page, the refresh clock, error page, skeleton |
| `src/presentation/` | display helpers: layout, links, platform icons, hardware text, the clock's bits and colours, routes, the topology's ELK input and drawing |
| `src/__fixtures__/` | synthetic responses covering all topology cases, used by the tests |
| `backend/app/` | FastAPI: stream hub and polling base, ARP mirror, inventory cycle (NetBox), Proxmox, Portainer container states, service checks |
| `backend/app/*/` | The layout: `config.py` (settings, a class per service), `assembly.py` (builds and wires the parts), `api/` (routes), `stream/` (hub, polling base), `clients/` (RouterOS, NetBox, Portainer), `sources/` (one module per stream source), `tiles/` (models, store, storage on a share or in Google Drive, checks, icons), `public/` (the public document, its panels, the relay) |
| `backend/tests/` | pytest suite |
| `nginx/default.conf.template` | nginx config: the page and the backend's endpoints; it needs no variables |
| `Dockerfile` | stage 1: Node builds the app; stage 2: `nginx:alpine` serves `dist/` |
| `backend/Dockerfile` | Python 3.13 + uv, `uvicorn` on port 8000 |
| `docker-compose.yml` | services `web` (`lab-status`, port `8081:80`) and `api` (`lab-status-api`, internal) |
| `CLAUDE.md` | standing instructions for coding agents (reports in the PR, no live data in the repository) |

## Configuration

| Variable | Used by | Meaning |
|---|---|---|
| `NETBOX_URL` | api | NetBox base URL, e.g. `http://192.0.2.10:8000` (no trailing slash) |
| `NETBOX_TOKEN` | api | API token of a read-only NetBox user (GraphQL and REST); it needs view rights on devices, virtual machines, services, IP addresses, MAC addresses, cables, interfaces, and VLANs |
| `INVENTORY_PERIOD_S` | api | optional: period of the NetBox cycle, default `300` |
| `ROUTEROS_HOST` | api | Router address for the API service |
| `ROUTEROS_PORT` | api | API port, default `8728` |
| `ROUTEROS_USER` / `ROUTEROS_PASSWORD` | api | RouterOS user in a group with `read,api` policies (ARP mirror and the CAPsMAN menus of the Wi-Fi source; `sensitive` is not needed) |
| `PROXMOX_URL` | api | Proxmox VE base URL, e.g. `https://192.0.2.11:8006` (TLS is not verified: self-signed certificates work) |
| `PROXMOX_TOKEN` | api | Proxmox API token, e.g. `user@realm!token=uuid`; Proxmox data is off unless both are set |
| `PROXMOX_PERIOD_S` / `PROXMOX_METRICS_PERIOD_S` | api | optional: polling periods, default `15` / `60` |
| `PROXMOX_POOLS` | api | optional: names of ZFS pools on the Proxmox nodes (or of Proxmox storages), comma-separated, shown on the storage panel (and on a tile with the storage widget) where the pools live on a Proxmox node. A ZFS pool shows the whole pool's size, use and health, its disks and its last scrub; this needs the token's `Sys.Audit` on the node (the `PVEAuditor` role has it). A name that no node has as a ZFS pool is read as a storage: size and use are its `maxdisk` and `disk` (for a directory storage on a ZFS dataset, only that dataset's use plus the pool's free space), a storage that is not `available` is shown as failed. Ignored while a TrueNAS is configured (`TRUENAS_URL` and `TRUENAS_TOKEN`) |
| `PROXMOX_POOLS_PERIOD_S` | api | optional: the pools' polling period, default `60` |
| `NETBOX_PUBLIC_URL` | api | optional: NetBox UI base URL, for links on the ARP page |
| `SERVICE_CHECK_EXCLUDE` | api | optional: comma-separated check names (`parent/service`) never checked |
| `SERVICES_PERIOD_S` | api | optional: period of the full round of service checks, default `180` |
| `PORTAINER_URL` | api | Portainer base URL, direct, e.g. `https://192.0.2.20:9443` (TLS is not verified: self-signed certificates work) |
| `PORTAINER_TOKEN` | api | API key (`X-API-Key`) of a Portainer user with read-only access to the Docker environments; container states are off unless both are set |
| `CONTAINERS_PERIOD_S` | api | optional: period of the full container re-list, default `300` |
| `TRUENAS_URL` | api | optional: TrueNAS base URL over https, e.g. `https://nas.example.lan` (TLS is not verified; plain http is refused, because TrueNAS revokes an API key sent over it) |
| `TRUENAS_TOKEN` | api | optional: API key of a read-only TrueNAS user (role `READONLY_ADMIN`); the backend logs in over the JSON-RPC WebSocket `/api/current` and calls `pool.query` (TrueNAS 25.x refuses the deprecated REST API for such keys); the `truenas` source is off unless URL and key are set |
| `TRUENAS_USER` | api | optional: that user's name, for `auth.login_ex`; without it the older `auth.login_with_api_key` is used |
| `TRUENAS_PERIOD_S` | api | optional: pool polling period, default `300` |
| `HA_URL` | api | optional: Home Assistant base URL, e.g. `http://192.0.2.30:8123` |
| `HA_TOKEN` | api | optional: Home Assistant long-lived access token (a non-admin user is enough), used for read-only WebSocket registry reads; the `zigbee` source is off unless both are set |
| `STREAM_GRACE_S` | api | optional: seconds the stream sources keep running after the last page disconnected, default `10` |
| `ROUTEROS_WAN_INTERFACE` | api | optional: the router's WAN interface for the link panel (`wan` source); default: the interface of the active default route. The `wan` source runs whenever `ROUTEROS_HOST` is set |
| `WAN_PERIOD_S` | api | optional: link sampling period, default `10` |
| `POWER_PV_ENTITY`, `POWER_GRID_ENTITY`, `POWER_LOAD_ENTITY`, `POWER_BATTERY_ENTITY` | api | optional: Home Assistant entity ids of the inverter's solar, grid, house load and battery power (W or kW) for the power panel (`power` source); the source is off unless `HA_URL`, `HA_TOKEN` and at least one `POWER_*_ENTITY` are set |
| `POWER_BATTERY_SOC_ENTITY`, `POWER_BATTERY_TEMP_ENTITY` | api | optional: battery charge (%) and temperature entities |
| `POWER_GRID_STATE_ENTITY` | api | optional: grid presence: a binary entity (`on` / `off`) or a grid voltage sensor (V); its `last_changed` is the start of an outage |
| `POWER_GRID_INVERT`, `POWER_BATTERY_INVERT` | api | optional: `1` when the integration reports grid power positive on export, or battery power positive on charge (the page expects import / discharge positive) |
| `POWER_GRID_MIN_VOLTAGE` | api | optional: voltage from which the grid counts as present, default `100` |
| `POWER_BATTERY_CAPACITY_WH`, `POWER_BATTERY_RESERVE_PCT` | api | optional: battery capacity and the charge kept in reserve (default `0`), for the outage runtime estimate; no estimate without a capacity |
| `POWER_PERIOD_S` | api | optional: power polling period, default `30` |
| `SITE_PUBLIC_URL` | web | optional: the public page's address, see [Switching views](#switching-views) |
| `SITE_PROXMOX_URL` | web | optional: the shared Proxmox Web UI (`https`); the server headers of Proxmox VE nodes link there with the node preselected |
| `SITE_HOST_URLS` | web | optional: primary addresses of other servers, `<NetBox device>=<https address>` pairs, comma-separated; a server without one links to its raw service address |
| `RELAY_URL`, `RELAY_KEY` | api | optional: the public page's relay (`wss://<public domain>/home`) and its key, see [Public view](#public-view) |
| `RELAY_PERIOD_S` | api | optional: the relay sends the document at most once per this many seconds, default and minimum `1` |
| `BACKEND_URL` | dev server | optional: where the backend runs, default `http://127.0.0.1:8000` |

The browser calls its own origin only:
- `GET /api/stream`, `POST /api/refresh` -> the backend (`http://api:8000`)

In nginx and the Vite dev server, requests are strictly limited to the required endpoints and methods.
The environment variables have no `VITE_` prefix: they are never bundled into client assets.

## Information panels

The Home page (`#/`) shows a band of four panels above the tiles; each appears only when
its source runs. The public page shows the same panels, read-only (see [Public view](#public-view)).

| Panel | Source | Shows |
|---|---|---|
| External link | `wan` (backend/app/sources/wan.py): RouterOS API, every 10 s, all the time | state, current receive / send rate, the last hour per minute, time since the link came up |
| Proxmox datacenter | `proxmox` + `metrics` (no new reads) | CPU (weighted by cores), memory and storage arcs as Proxmox's datacenter summary counts them (a shared storage once), the hour's CPU and memory lines, nodes and running guests |
| TrueNAS storage | `truenas` (`pool.query`) | every pool's fill (warning colour from 80 %, alarm from 90 %), disks, state, the oldest pool's last scrub |
| Power | `power` (backend/app/sources/power.py): Home Assistant `get_states`, every 30 s | flows sun / grid / battery / house; during an outage its length and how long the battery lasts at the present discharge |

The `wan` source samples even with no page open, on one RouterOS API session kept between
cycles, so the hour's graph is complete when a page opens. It reads the router's counters
over the local network only; nothing is sent over the external link. Its data:
`{"running", "rxBps", "txBps", "upSince", "history": [[epoch_s, rx, tx]]}`.
The `power` source's: `{"pv", "grid", "load", "battery", "soc", "batteryTemp", "gridUp",
"gridChangedAt", "runtimeS"}` (W, %, °C; grid positive on import, battery positive on
discharge). The TrueNAS pools also carry `disks` and `scrubAt`.

`GET /api/public` carries the panels under `panels`, built from an allow-list
(backend/app/public/panels.py): numbers, states and pool names only; Proxmox as a summary without
node, guest or storage names. Without an open page the panel sources are polled for the public
document at most once per their period.

## Local development

```sh
cp .env.example .env.local   # git-ignored; fill in all variables
npm install
(cd backend && uv sync && uv run --env-file ../.env.local uvicorn app.main:app --port 8000) &
npm run dev
```

`npm run build` type-checks (`vue-tsc`) and builds the full page into `dist/` and the public
page into `dist-public/`. `npm run dev:public` serves the public page alone (port 5174).
`npm test` runs the frontend tests (Vitest); `cd backend && uv run pytest` runs the backend tests.

## Deployment

Production runs as a **Portainer Git stack** (Docker Compose) built from this repository:

| Setting | Value |
|---|---|
| Repository / reference | this repository, `refs/heads/main` |
| Compose file | `docker-compose.yml` |
| Images | built on the Docker host at deploy time (`build:`), nothing is pulled from a registry |
| Environment | the variables from [Configuration](#configuration), set in the stack (not in the repository) |
| Exposed ports | `web` on host port `8081` (full page, internal network only); `api` is reachable only inside the stack network. The public page is on Cloudflare ([Public view](#public-view)) |
| Automatic updates | off: a push to `main` changes nothing until the stack is redeployed |

Flow:
1. Merge into `main` and push.
2. Redeploy the stack: in Portainer **Pull and redeploy** (re-pull the repository and rebuild),
   or via the API:
   ```
   PUT /api/stacks/<id>/git/redeploy?endpointId=<endpointId>
   {"repositoryReferenceName": "refs/heads/main", "env": [...], "pullImage": true, "prune": false}
   ```
   The API call replaces the stack environment with `env`: send the stack's current `Env` back unchanged.
3. Verify: containers `lab-status` and `lab-status-api` are running without restarts, the
   stack's deployed commit (`GitConfig.ConfigHash`) equals the merge commit, and the page loads
   with data.

The full page's address is served by an internal reverse proxy in front of host port `8081` (e.g.
`https://status.example.com` -> `http://192.0.2.20:8081`). It must not buffer
`/api/stream` (Server-Sent Events); nginx sends `X-Accel-Buffering: no` for it.

The router must accept API connections from the stack's host: the API service's
`available-from`, the user's `address`, and the router firewall.

Locally:
```sh
docker compose --env-file .env.local up --build
```


## Public view

The public page is not served from home. It is a separate build (`src/public/`, built into
`dist-public/` by `npm run build:public`), deployed with a small Cloudflare service
(`cloudflare/`: a Worker with static assets and one Durable Object). Home keeps one outgoing
WebSocket to that service and nothing from the internet connects to home: no tunnel route,
no open port. Port `8081` (the full page) is never put into a tunnel.

```
visitors ──wss /live──▶ Cloudflare (static page + relay object) ◀──wss /home── home (api)
```

- **Static files** (`dist-public/`, with a `_headers` file the build writes: content security
  policy, `nosniff`, no referrer, no framing, `no-cache` for the page, immutable assets) are
  served by Workers static assets without running the script.
- **`/live`** (WebSocket, only from the page's own origin): a visitor's feed. On connect the
  relay sends home's state and the latest document at once, then every change. A visitor that
  sends anything is disconnected. At most `MAX_VIEWERS` (default 200) at once; more get 503.
- **`/home`** (WebSocket, `Authorization: Bearer <HOME_KEY>`): home's single connection
  (`app/public/relay.py`). A new one replaces the old.
- **`GET /api/public`**: the latest document as JSON (`Access-Control-Allow-Origin: *`, kept in
  the edge cache for 5 s), for a first load without WebSocket and for the full page's check
  whether the public entrance answers. Everything else is 404.

**Load on home does not depend on the number of visitors.** The relay tells home how many
visitors are connected; home sends one document stream, only when the document changed and at
most once per `RELAY_PERIOD_S` (default 1 s, not less), whatever that number. With no visitors
home holds no subscription to its stream hub, so its sources stop exactly as when no page is
open; with any number of visitors it costs what one open full page costs. A visitor's tab
hidden for 30 s closes its feed (a forgotten phone tab is not a visitor); shown again, it
reopens.

**Home not connected.** When home's connection drops, the relay tells the visitors at once;
when home is silent for 30 s (it sends at least a heartbeat every 10 s while there are
visitors), the page decides so itself. It then keeps the last data in place, with every
tile's state unknown (grey dot); no banner is shown, so nothing on the page moves. The relay writes the latest document to its storage at most once a minute (and when home
leaves), so the page has data after the object was evicted.

**Cloudflare free plan** (as documented in November 2026; daily limits reset at 00:00 UTC; over
a limit the requests of that kind fail until then, home is not affected):

| Item | Free allowance | This service |
| --- | --- | --- |
| Static asset requests | free, unlimited | page, scripts, icons |
| Worker requests | 100,000 / day | one per visitor connection (`/live`) or `/api/public` miss, plus home's reconnects |
| Durable Object requests | 100,000 / day | one per connection; home's messages count 20:1 (one per second all day: ~4,300); outgoing messages to visitors are free |
| Durable Object duration | 13,000 GB-s / day | 128 MB while awake: ~101,000 s/day, more than a whole day; idle with hibernation is not billed |
| SQLite rows written | 100,000 / day | at most ~1,500 (one per minute) |
| Requests per object | soft limit 1,000 / s | far below |

The weakest point is the Worker request quota: a flood of connections can use it up and stop
the live page until midnight UTC (home still sees no extra load). A Cloudflare rate limiting
rule on `/live` (the free plan includes one) limits each address.

**Deploying** (outside this repository; the settings live in Cloudflare and in the stack):

1. Cloudflare dashboard, Workers & Pages, create a Worker from this Git repository: build
   command `npm ci && npm run build:public && cd cloudflare && npm ci`, deploy command
   `npx wrangler deploy`, build variable `SITE_FULL_URL` (the full page).
2. The Worker's settings: the secret `HOME_KEY` (a long random string) and the custom domain of
   the public page.
3. The stack: `RELAY_URL=wss://<public domain>/home`, `RELAY_KEY=<the same key>`,
   `SITE_PUBLIC_URL=https://<public domain>`.

The Worker's settings are `wrangler.jsonc` at the repository root (its code is in `cloudflare/`), so
Wrangler finds them from the root and from `cloudflare/`. Local run: `npm run build:public`, put
`HOME_KEY=...` into `.dev.vars` at the root, then in `cloudflare/` run `npx wrangler dev`;
`npm test` there runs the integration tests against it.

**What is public.** The Home page's tiles whose "Публічна" flag is set in the tile editor
(the tile field `public`; tiles saved before the flag existed count as public), for viewing
only: icon, name and state. The tile's own address never appears (not in the text, a tooltip
or the page's markup, not in the data). The one exception is a tile's internet address
(`publicUrl`, "Адреса в інтернеті" in the editor): an address that is open from the internet
anyway, given by hand for that tile, and carried in the document with its own check result.

**Raised and flat tiles** (one rule for the public page and the full page's Home,
`src/styles/raised.css`, `src/presentation/tileTarget.ts`): a raised tile is a link.

- *A published service* (a tile with an internet address) is shown only by that address, in
  every view: it opens it, its state is that address's check, and the domain is shown under its
  name. In the status dot's place it has a globe 1.5 times the dot: light blue when home checks
  it (red when it does not answer, grey when unknown), and on the public page it glows once
  after each round of checks (not with reduced motion); dim blue when it is not checked (a
  service that is not home's). It stays a link while home is not connected (the relay keeps the
  last document).
- *An internal tile* has the usual dot. In the public view it lies flat; in the lab view and on
  the full page it links to its own address.
- A checked tile that does not answer lies flat and dim, with "недоступна · N хв"; a click
  still opens it, since a check can be wrong. While home is not connected the public view shows
  every state as unknown (grey), as the document is not current.

No editing, import or export, no other
pages. The header shows the totals. A tile whose logo is found only by its address (not by its
name) shows a letter there; choose the icon in the editor to fix that. Icons given as an image
URL are not shown (a letter instead); uploaded images and bundled icons are.

**The document** (`GET /api/public`) is built from an allow-list (`backend/app/public/document.py`):

```
{ "tiles":     [{ "id", "name", "icon", "col", "row", "check", "publicUrl",
                  "status": { "up", "ms", "since" } | null }],
  "counts":    { "machines", "guests", "stoppedGuests", "containers" },
  "updatedAt": ISO time of the last tile check round, or null,
  "panels":    see [Information panels](#information-panels) }
```

`counts` follows the lab view's header (servers, the guests on them, the containers placed in
those guests or on a server; objects in reserve left out), so the line under the title is the
same in both views; both views show the document's line. A guest counts as stopped when Proxmox
lists it by name as not running, when Proxmox does not list it and NetBox marks it offline, or
when its server's Proxmox node is offline (service checks and ARP, which the Hosts page also
weighs, are not used).

`icon` is a bundled icon's slug or an uploaded image, else null. `status` is the tile's
reachability check reduced to its result (no HTTP code, no error text);
null when the tile is not checked or has no result for its current address yet. For a tile with
an internet address, `publicUrl` is that address and `status` describes it (not the tile's own
address); otherwise `publicUrl` is null. Live widget
data (Proxmox load, containers, Zigbee, Wi-Fi, NAS fill), click counters, pin flags and the
storage state are not included. Counts leave out objects with status `inventory`; guests are
KVM and LXC virtual machines, containers Docker ones. The endpoint reads the same cached
sources as the stream (at most one NetBox cycle per inventory period and one round of tile
checks per tiles period). The relay sends exactly this document; the internal port's
`GET /api/public` answers it too (`no-cache`).

### Switching views

The views are switched explicitly, never by resolving one name differently inside and
outside. The addresses are settings, never read from the page's own URL, so a link or a
redirect can only lead to a configured address; each must be an `https` address, an unset or
invalid one turns off what needs it:

| Setting | Where | Meaning |
| --- | --- | --- |
| `SITE_PUBLIC_URL` | stack, `web` container (nginx serves it as `/site.json`, `no-cache`) | the public page |
| `SITE_FULL_URL` | Cloudflare build variable of the public page | the home backend's address (the full page's internal name): the lab view's data |

**The view switch.** Both pages have the same switch right after the "homelab" title,
"public · lab" (`src/components/ViewSwitch.vue`), with the thumb on the current view. The
switch changes on a plain click or tap anywhere on it, or when the thumb is dragged past the
middle with a mouse, pen or finger (let go before the middle, it springs back). Keyboard: Tab to it (`role="switch"`), then Space, Enter or an arrow key. The other view's
address is used only when the switch is moved; it is not in the markup. Its place in the header is kept
while it is not shown, so the counts after it do not move.

- **Public page: the lab view, in place. One address for everything.** On the public page the
  switch does not leave, and nothing is rebuilt: the page has one header, one row of panels
  and one grid of tiles (`src/public/PublicApp.vue`, with the full page's own `AppHeader`,
  `InfoPanels` and `TilesPage`), and the view only changes what feeds them. In "lab" the
  tiles get their own addresses (raised links), live widgets and every internal tile, the
  toolbar its buttons (the tile editor works on the same grid), the header its page switch
  and refresh block, the panels home's own data; a tile keeps its element and its icon. The
  lab's part (`src/App.vue` embedded, a chunk of its own, fetched when the switch first
  appears, so a visitor from outside never downloads it) holds the home backend's data and
  hands it to the page (`src/labState.ts`), and draws the lab's other pages, Hosts, Topology
  and ARP, at `#/hosts`, `#/topology`, `#/arp` of the public page's own address (the grid is
  hidden meanwhile, not taken away). Their data does not pass through Cloudflare: the browser reads it
  straight from the home backend at `SITE_FULL_URL` (`apiUrl` in `src/config.ts`): the event
  stream, `/site.json`, and the writes (`PUT /api/tiles`, `POST /api/tiles/<id>/click`,
  `POST /api/refresh`). That address answers only inside the home network, which stays the
  security boundary; the relay still carries only the public document. Back to "public", the
  lab's part is taken away and the stream is closed; the grid shows the public document's
  tiles again (an edit in progress is closed). The home nginx answers those requests
  with CORS for the public page's origin only (`SITE_PUBLIC_URL`; Chrome's private network
  preflight too); a write carrying any other foreign origin is refused. The public page's
  content security policy allows connections to itself and to `SITE_FULL_URL`'s origin, and
  images from `https:` addresses (a tile's icon given as an image address).

  Whether home answers is decided by a read of the tile list (`GET SITE_FULL_URL/api/tiles`,
  `src/public/lab.ts`; no cookies, no referrer, 4 s timeout); its answer is not kept. A failed
  read keeps the public view.

  The switch is there while the Cloudflare service says this browser is at home, or while
  the tile list was read directly in this page; otherwise it is not in the markup at all. The
  service compares the visitor's public address (`CF-Connecting-IP`) with the address home's
  own relay connection comes from: the same IPv4 address, or the same IPv6 /64 prefix
  (`cloudflare/src/network.ts`). It tells each visitor `{"type": "here", "home"}` on its live
  feed, on connect and whenever home reconnects from another address. Only keyed hashes of the
  networks are kept; no address is sent to a visitor or logged. So the browser sends no
  request to the home network to decide, and away from home nothing fails and nothing is
  written to the console. A VPN that routes only the home subnets does not share home's
  address: for it, a browser that once opened the lab view (`localStorage` mark
  `lab-status.lab`) reads the tile list once on load when the service says it is not at home,
  and shows the switch if that works (there are no periodic checks; away from home with the
  mark, that one attempt may be logged by the browser). The switch hides on `offline` and
  when neither holds; the page never redirects by itself.

  Whenever the switch appears, the lab view comes on by itself: at home the page reads the
  tile list once for it, and the fallback read on load keeps the list it read. A read that
  fails on its own says nothing and leaves the switch on "public" (moving it by hand tries
  again and shows the notice). Turned off by hand, the view stays public while home stays
  reachable; once the switch has hidden (home lost, `offline`, the live feed closed) and
  appears again, the lab view comes on again.

  While the lab view is on, the page makes no periodic request to home: the lab's pages hold
  the event stream, which reports a connection lost for 10 s (the browser's `offline`
  event does not come everywhere when a VPN goes down). When the stream is lost, and every
  5 s while it stays lost, the tile list is read once (3 s timeout): an answer keeps the lab
  view (the backend is restarting, the stream returns by itself), a failed read leaves it,
  without a notice. A request every few seconds is deliberately not used: in Firefox each
  such request from the public origin broke the stream's connection. For the same reason the
  stack's addresses (`/site.json`) are read by the public page before the lab's pages are
  mounted, not by those pages beside their opening stream. In the public view nothing is read.
  The page switch keeps its place in the header while the view is off (hidden, without
  addresses; on a narrow screen its row is given back), and so does the toolbar above the
  tiles (empty), so the header and the tiles do not move.

  Limits: behind a carrier-grade NAT a neighbour sharing the provider's address sees the
  switch, but the read fails for them; if home's connection uses IPv4 and the browser IPv6
  (or the other way round), they do not match (the fallback above then applies).
- **The full page's own address is a fallback.** Opened at its own address, the full page
  first asks whether the public page answers (`SITE_PUBLIC_URL/api/public`, 1.5 s): if it
  does, the browser goes there with `location.replace`, keeping the page asked for (the
  hash), so old bookmarks land on the one address. If it does not (no internet at home, the
  service is down), the full page opens as before and needs nothing outside the home network.
  `?local` in the address skips the check and keeps the full page open
  (`leaveForPublic` in `src/site.ts`). Without `SITE_PUBLIC_URL` nothing of this applies.
- **Full page → public page.** Moving the switch opens `SITE_PUBLIC_URL`; without that
  setting the switch is not shown.
  The page also leaves by itself when it loses the home network: when the event stream is
  lost (above), links to lab services become inactive at once (drawn grey, closed to pointer
  and keyboard) with a notice, and two requests run in parallel: the page's own `/site.json`
  (served by nginx itself, so a restarting backend does not count) and
  `SITE_PUBLIC_URL/api/public`. Own origin down and public entrance up: the page goes to the
  public page with `location.replace`. Both down: it stays, saying there is no connection,
  and checks again every 10 s and on network changes. Own origin up: the links come back
  (the backend is restarting); the usual offline notice stays until the stream returns.

## Home page (tiles)

`#/` (first in the page switch and the page that opens by default; Hosts is `#/hosts`, and the older `#/home` still opens Home) shows link tiles on a grid of
214 x 84 px cells. Each tile has a logo, a name, a status dot and one live line.

**Storage in Google Drive.** When `GDRIVE_CLIENT_ID`, `GDRIVE_CLIENT_SECRET` and
`GDRIVE_REFRESH_TOKEN` are set, `tiles.json` lives in Google Drive, in the folder
`GDRIVE_FOLDER` (default `lab-status`) at the top of My Drive (`backend/app/tiles/drive.py`).
The client is an OAuth client of the owner's Google Cloud project, with the `drive.file` scope:
the backend sees only the folder and the file it created, nothing else in the Drive. The
project's OAuth app must be published ("In production"), otherwise Google expires the refresh
token after 7 days. The refresh token is made once with `backend/scripts/gdrive_token.py`
(`local` on a computer with a browser; `start` / `finish` on a machine without one, with the
address the browser lands on after the consent pasted back; the token goes to a file, never to
the screen); for a
"Web application" client, `http://localhost:8765/` must be among its authorized redirect URIs.
Before each edit of the list the file is copied into `backups/` inside the same folder (the
latest 20 are kept; to restore one, copy its content into `tiles.json`). Drive's own versions
are not relied on: the click writes make versions too, and Drive keeps them for 30 days at
most. A failed copy is logged and does not stop the save. A new `tiles.json` is created with
its content in one request; an empty `tiles.json` counts as no list yet and is overwritten by
the next save. If the folder is deleted or trashed, the next read or save finds or creates it
again. A change made in Drive is picked up by the file's Drive version. Clicks are kept in
memory and written with the next read (at most once a tiles period while a page is open), when
the tiles source stops (the last page closed and the grace period over) and on shutdown
(within 7 s, inside Docker's 10 s), not one request per click; a click whose write may have
reached Drive without an answer is not counted twice. The last list read or written is copied
to `TILES_CACHE_DIR` (the volume `tiles-cache`), only text that is a valid tile list: when
Drive cannot be reached the page shows that copy read-only (reason `unreachable`, also for a
rate limit or a used-up quota; `auth_failed` when Google refuses the token or access), and
when `tiles.json` in Drive is not a tile list the page keeps the list it has, or that copy,
read-only (reason `unreadable`) until the file is fixed. `docker-compose.yml` mounts no network
share: the stack starts whether or not the NAS is up.

**Storage in a directory.** Without Drive (development, or another setup): one file,
`tiles.json`, in `TILES_DIR`, meant to be a network share mounted into the container. The
backend refuses writes unless the directory is on a network file system (read from
`/proc/self/mountinfo`; `TILES_REQUIRE_NETWORK_FS=0` turns the check off for development),
so a local directory never silently holds the list. A save writes a temporary file and moves
it into place; the version it replaces is copied to `backups/` (the latest 20 are kept). The
file can be edited by hand; the backend reloads it when its modification time changes.

```
{ "version": 1, "revision": 7, "updatedAt": "...",
  "tiles": [{ "id", "name", "url", "icon", "col", "row", "clicks", "pinned", "check", "public", "widget", "publicUrl" }] }
```

- `icon`: null (picked by name or host from the bundled set in `public/tile-icons/`, else a
  coloured letter), a slug of that set, an http(s) image URL, or an uploaded image as a
  `data:image/...` URL (scaled to 96 px by the page; at most 256 KB).
- `clicks`: openings counted (`POST /api/tiles/<id>/click`, sent with `sendBeacon`); kept for a
  later ordering by use, which is not implemented. Counting changes neither the revision nor the
  stream. `pinned` marks tiles such an ordering must leave in place.
- `check`: the backend checks the address. `public`: shown on the public page (see
  [Public view](#public-view); true when missing). `widget`: the special live line (`portainer`,
  `proxmox`, `homeassistant`, `netbox`, `labstatus`, `truenas`, or `none`; null: chosen from the icon).
- `publicUrl`: the service's address on the internet, or null (missing in older lists). The only
  address that reaches the public page (see [Public view](#public-view)). It must be an
  `https` address without a user name or password whose host is a public name or a global IP
  address: private, loopback and link-local addresses, one-word names (`nas`) and local name
  endings (`.lan`, `.local`, `.home.arpa`, `.internal`...) are refused, by the editor and by the
  backend (422). A name that resolves to a private address only inside the home network cannot
  be told apart, so the editor says the address is visible to everyone.

**API.** `GET /api/tiles` (the list, the storage state and `checks`: the latest check results
as in the stream, for the public page's lab view); `PUT /api/tiles` with `{revision, tiles}` replaces the whole list
(409 with the current list when `revision` is stale; 422 for an invalid list; 503 with the
storage reason `not_configured` / `not_network` / `unreadable` / `write_failed` /
`unreachable` / `auth_failed`). Click
counters of existing tiles are the store's; new tiles keep theirs (an imported export).

**Stream.** The `tiles` source publishes the list (`{"type": "data", "data": document}` with
`storage: {writable, reason}`) when its revision changes, the check results
(`{"type": "checks", "checks": {id: {url, up, code, ms, error, since, public?}}}`) when they change, and
a status event. Every tile with `check` set is fetched every `TILES_PERIOD_S` (60 s) and on
Refresh (3 s timeout, one retry, at most 8 at a time; any answer below HTTP 500 is up; `ms` is
the time to the response headers; `since` is when `up` last changed); a new or changed address
is checked as soon as the list is saved. A checked tile with an internet address has that
address checked too, the same way, and its result under `public` (`{url, up, code, ms, error,
since}`).

**Live line.** A tile shows its name and status dot only. A checked tile that does not answer
turns red with `недоступна · 14 хв` (the reason in the tooltip; the response time of a
reachable tile is in the tooltip too). Six kinds show data the page already has as a second
line: Portainer (`3 ноди · 12 стеків`, and `27 із 28 контейнерів` below; a stack is a
Compose project, from the `com.docker.compose.project` label), Proxmox (cluster CPU with the last hour's line), Home
Assistant (Zigbee devices, Wi-Fi clients), NetBox (machines and VMs), lab-status (live
sources), TrueNAS (fill of the largest pool, `64% з 7,0 ТБ`, or the pool state when it is not
healthy, from the `truenas` source; without it, the largest NFS / SMB storage in the Proxmox
cluster resources; nothing when neither is available). While the stream is down the dot is
unknown. Tiles open in a new tab.

**Editing.** `Змінити` turns on edit mode: tiles are dragged to any cell (a tile already there
swaps places) or moved with the arrow keys; a click opens the tile's form (name, address,
icon, special data, check, pin; delete); empty cells add a tile. When the saved layout is
wider than the screen the tiles flow in reading order and cannot be arranged there. `Експорт`
downloads the list as JSON; `Імпорт` replaces it from such a file (or a bare array of
`{name, url, ...}`) after a confirmation. Saves are optimistic and serialised; a conflict or a
refused write brings back the server's list with a notice.
