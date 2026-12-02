/** English texts; the same shape as the Ukrainian reference (`uk.ts`). */
import { pluralEn as p } from './plural'
import type { Messages } from './uk'

const n = (count: number, one: string, many = `${one}s`) => `${count} ${p(count, one, many)}`
const dot = (value: number, digits: number) => value.toFixed(digits)

export const en: Messages = {
  lang: {
    label: 'Interface language',
    names: { uk: 'укр', en: 'eng' },
    switchTo: { uk: 'Перейти на українську', en: 'Switch to English' },
  },

  common: {
    close: 'Close',
    cancel: 'Cancel',
    unknownState: 'state unknown',
    noServer: 'No connection to the dashboard server.',
    unknownError: 'Unknown error.',
    direct: (host) => `Direct: ${host ?? ''}`,
  },

  view: {
    labels: { public: 'public', lab: 'lab' },
    aria: (current, target) => `View: ${current}. Press to open the ${target} view`,
    title: (target) => `Click or drag to open the ${target} view`,
  },

  header: {
    pages: { home: 'Home', hosts: 'Hosts', topology: 'Topology', arp: 'ARP' },
    pagesLabel: 'Pages',
    counts: (machines, guests, stopped, containers) =>
      `${n(machines, 'machine')} · ${n(guests, 'guest')}${stopped ? ` (${stopped} stopped)` : ''} · ${n(containers, 'container')}`,
    arpBadge: (count) => `${count} ${count === 1 ? 'address does' : 'addresses do'} not answer: ARP status failed or incomplete`,
    arpLive: { live: 'live', loading: 'connecting…', offline: 'offline' },
  },

  app: {
    title: (page) => `Homelab · ${page}`,
    reachTitle: 'No connection to the home network.',
    reachChecking: 'Links are disabled; checking…',
    reachPublic: 'Links are disabled until it returns; the public view opens by itself once it answers.',
    reachPlain: 'Links are disabled until it returns.',
    inventoryStale: (time) => `The inventory could not be refreshed; the inventory is from ${time}.`,
    topologyInventoryStale: (time) => `The inventory could not be refreshed; the topology is from ${time}.`,
    topologyStale: 'The topology could not be refreshed; showing the cabling from an earlier read.',
    statusStale: 'Live statuses could not be refreshed; showing last known data.',
    statusNone: 'Live statuses are unavailable; none shown.',
    containersStale: 'Live container states could not be refreshed; showing last known data.',
    containersNone: 'Live container states are unavailable; none shown.',
    proxmoxStale: 'Proxmox data could not be refreshed; showing last known data.',
    proxmoxNone: 'Proxmox data is unavailable; none shown.',
    emptyInventory: 'NetBox returned no machines or containers.',
  },

  offline: {
    title: 'No connection to the status backend',
    body: (time, ago) =>
      `since ${time} (${ago}); reconnecting. Live states are unknown until it returns; metrics and the rest of the page are the last data received.`,
  },

  clock: {
    sources: {
      inventory: 'NetBox inventory',
      services: 'Service checks',
      proxmox: 'Proxmox',
      metrics: 'Proxmox graphs',
      containers: 'Containers',
      arp: 'ARP',
      wifi: 'Wi-Fi',
      zigbee: 'Zigbee',
      truenas: 'TrueNAS',
    },
    ageUnknown: 'Refresh, data age unknown',
    age: (seconds, time) => (time ? `Refresh, data ${seconds} s old, updated ${time}` : `Refresh, data ${seconds} s old`),
    noData: 'no data yet',
    paused: 'paused',
    live: 'live',
    notLoaded: 'Inventory not loaded yet',
    dateFormat: 'ddd D MMM YYYY · HH:mm:ss',
    ago: (seconds, coarse = false) => {
      if (seconds < 60) return `${seconds} s ago`
      const minutes = Math.floor(seconds / 60)
      if (minutes < 60) return coarse ? `${minutes} min ago` : `${minutes} min ${seconds % 60} s ago`
      return `${Math.floor(minutes / 60)} h ${minutes % 60} min ago`
    },
    justNow: 'just now',
  },

  state: {
    checking: 'checking…',
    labels: { up: 'up', down: 'down', stopped: 'stopped', unknown: 'unknown' },
    machine: { up: 'online', down: 'unreachable' },
    tags: { stopped: 'stopped', down: 'down' },
  },

  hosts: {
    errorTitle: 'The lab inventory could not be loaded',
    retry: 'Try again',
    treeLabel: 'Lab inventory',
    loading: 'Loading inventory',
    unplacedTitle: 'Not placed',
    unplacedDesc: 'These containers have no resolvable host in NetBox.',
    dragReorder: 'Drag to reorder servers',
    dragMove: 'Drag to move',
    showOnTopology: 'Show on topology',
    noGuests: 'No VMs or containers registered in NetBox',
    noContainers: 'No containers.',
    image: (image) => `image: ${image}`,
    hardwareLong: (cores, memory, storage) =>
      [cores ? `${cores} CPU ${cores === 1 ? 'core' : 'cores'}` : null, memory ? `${memory} RAM` : null, storage ? `${storage} storage` : null]
        .filter(Boolean)
        .join(' · '),
    gb: (value) => `${value} GB`,
    tb: (value) => `${value} TB`,
    server: 'Server',
  },

  topology: {
    empty: 'NetBox has no connected cables between device interfaces.',
    layoutFailed: 'The topology could not be laid out.',
    unavailable: 'Topology data is unavailable.',
    layingOut: 'Laying out the topology…',
    zoomWhole: 'Whole',
    zoomDetail: 'Detail',
    zoomWholeTitle: 'Show the diagram at full size (the page scrolls)',
    zoomDetailTitle: 'Fit the whole diagram to the page width',
    showOnHosts: (name) => `${name}: show on the Hosts page`,
    cardCounts: (guests, containers) => `${n(guests, 'guest')} · ${n(containers, 'container')}`,
    legend: 'Legend',
    trunk: 'trunk',
    noVlanData: 'no VLAN data',
    radio: 'radio',
    coordinator: 'coordinator',
    layersLabel: 'Layers',
    layers: { wired: 'Wired', wifi: 'Wi-Fi', zigbee: 'Zigbee' },
    layerStates: { shown: 'shown', grey: 'grey', hidden: 'hidden' },
    layerNext: { shown: 'grey it out', grey: 'hide it', hidden: 'show it' },
    layerAria: (layer, state) => `${layer} layer, ${state}`,
    layerTitle: (layer, state, next) => `${layer}: ${state} — click to ${next}`,
    groupCount: (cameras, recorders, total, mixed) =>
      mixed
        ? n(total, 'device')
        : [n(cameras, 'camera'), recorders > 0 ? n(recorders, 'NVR') : null].filter(Boolean).join(' + '),
    zigbeeNote: 'Zigbee devices of the coordinator; the real mesh routes are not shown',
    wifi: {
      unavailable: 'Wi-Fi data is unavailable.',
      reading: 'Reading the wireless networks…',
      none: 'The router reports no wireless networks.',
      noVlan: 'no VLAN',
      band: (band) => (band ? `${band} GHz` : 'band unknown'),
      radioDisabled: 'radio disabled',
      radioDown: 'radio down',
      down: 'down',
      channel: (mhz) => (mhz !== null ? `${mhz} MHz` : 'channel unknown'),
      noClients: 'no clients',
      uptime: (text) => `up ${text}`,
    },
  },

  arp: {
    viewsLabel: 'ARP views',
    views: { all: 'all', unknown: 'unknown', active: 'active', disconnected: 'disconnected' },
    lastTable: ' Showing the last received table.',
    columns: { address: 'address', mac: 'mac', interface: 'interface', status: 'status', netbox: 'netbox', port: 'port', description: 'description' },
    leaseMacTitle: 'MAC of the static DHCP lease: the router has no MAC for this entry',
    dhcpTitle: 'DHCP static lease',
    leaseNameTitle: 'Name of the static DHCP lease',
    device: 'device',
    unknown: 'unknown',
    waiting: 'Waiting for the router…',
    empty: 'No entries.',
  },

  tiles: {
    hintArrange: 'Drag a tile to another cell (or use the arrow keys); a click opens its settings.',
    hintTooNarrow: 'The layout does not fit this screen; arrange it on a wider one.',
    add: '+ Tile',
    done: 'Done',
    edit: 'Edit',
    export: 'Export',
    import: 'Import',
    importSummary: (file, count) => `Tiles in ${file}: ${count}`,
    importSkipped: (count) => ` (skipped without a name or address: ${count})`,
    importReplace: (count) => `Replace the current list (${count}) with them?`,
    replace: 'Replace',
    loading: 'Loading tiles…',
    empty: 'No tiles yet.',
    addFirst: 'Add the first one',
    orImport: 'or load a list from a file with the Import button.',
    addAt: (col, row) => `Add a tile at cell ${col}, ${row}`,
    editTile: (name) => `${name}: edit or move`,
    pinned: 'Pinned',
    importNoTiles: 'The file has no tile with a name and an address.',
    importUnreadable: 'The file could not be read.',
    importNotJson: 'The file is not JSON.',
    importNoList: 'The file has no list of tiles.',
    storage: {
      not_configured: 'Tile storage is not set up: the server has no TILES_DIR directory. The tiles are read-only.',
      not_network: 'The tiles directory is not on a network drive, so changes are not saved (the list must not live only on the server’s disk).',
      unreadable: 'The tiles file could not be read; editing is off so that it is not overwritten.',
      write_failed: 'The tiles file could not be written to the network drive.',
      unreachable: 'Google Drive cannot be reached; showing the last saved list, changes are off.',
      auth_failed: 'Google Drive refused access (the key has expired or was revoked); changes are off.',
    },
    save: {
      conflict: 'The list was just changed from another device; showing the current one, your change was not saved.',
      invalid: 'The server rejected the list as invalid; the change was not saved.',
      network: 'The dashboard server is unreachable; the change was not saved.',
    },
    editor: {
      newTile: 'New tile',
      tile: 'Tile',
      namePlaceholder: 'Name',
      name: 'Name',
      url: 'Address',
      publicUrl: 'Internet address (optional)',
      publicUrlHint: 'Visible to everyone: on the public page the tile becomes a link to this address, even while home is unreachable.',
      publicUrlError: 'Needs an https:// address with a public name (not an internal address or name).',
      icon: 'Icon',
      customIcon: 'Custom image',
      iconUrlPlaceholder: 'https://… (image address)',
      uploaded: 'Uploaded image',
      upload: 'Upload a file…',
      removeIcon: 'Remove',
      widget: 'Special data',
      widgetNone: 'None (reachability only)',
      check: 'Check reachability (dashboard server, every minute)',
      public: 'Public: show on the public page',
      pin: 'Pin: future automatic arrangement will not move the tile',
      remove: 'Delete',
      confirmRemove: 'Yes, delete',
      save: 'Save',
      nameError: 'Enter a name.',
      urlError: 'The address must start with http:// or https://.',
      iconUrlError: 'The image address must start with http:// or https://.',
      uploadError: 'The image could not be read.',
      autoIcon: (label) => (label ? `Automatic (${label})` : 'Automatic (letter)'),
      autoWidget: (label) => (label ? `Automatic (${label})` : 'Automatic (none)'),
      widgets: {
        portainer: 'Portainer: nodes, stacks, containers',
        proxmox: 'Proxmox: CPU load',
        homeassistant: 'Home Assistant: Zigbee and Wi-Fi',
        netbox: 'NetBox: machines and guest VMs',
        labstatus: 'lab-status: data sources',
        truenas: 'TrueNAS: pool fill',
      },
    },
  },

  tileLive: {
    ago: (minutes) => {
      if (minutes < 1) return '<1 min'
      if (minutes < 60) return `${minutes} min`
      const hours = Math.floor(minutes / 60)
      if (hours < 48) return `${hours} h`
      return `${Math.floor(hours / 24)} d`
    },
    errors: {
      'timed out': 'timed out',
      'connection failed': 'connection failed',
      'invalid HTTP response': 'invalid HTTP response',
      'network error': 'network error',
    },
    noAnswer: 'no answer',
    down: 'unreachable',
    downAgo: (ago) => `unreachable · ${ago}`,
    downTitle: (url, reason) => `${url}\nNot answering: ${reason}`,
    upTitle: (url, code, ms) => `${url}\nReachable: HTTP ${code}${ms !== null ? `, ${ms} ms` : ''}`,
    containers: (running, total) => (running === total ? n(total, 'container') : `${running} of ${n(total, 'container')}`),
    nodesStacks: (nodes, stacks) => `${n(nodes, 'node')} · ${n(stacks, 'stack')}`,
    lab: (machines, guests) => `${n(machines, 'machine')} · ${guests} VM${guests === 1 ? '' : 's'}`,
    sources: (live, total) => (live === total ? n(total, 'source') : `${live} of ${n(total, 'source')}`),
    fill: (pct, total) => `${pct}% of ${total}`,
    poolError: 'error',
    sizeUnits: ['B', 'KB', 'MB', 'GB', 'TB', 'PB'],
  },

  panels: {
    wan: 'Internet link',
    rx: '↓ download',
    tx: '↑ upload',
    proxmox: 'Proxmox datacenter',
    truenas: 'TrueNAS storage',
    power: 'Power',
    powerFlows: 'Power flows',
    sun: 'solar',
    grid: 'grid',
    home: 'home',
    battery: 'battery',
    rate: { g: 'Gbit/s', m: 'Mbit/s', k: 'kbit/s' },
    span: (days, hours, mins) => {
      if (days) return hours ? `${days} d ${hours} h` : `${days} d`
      if (hours) return mins ? `${hours} h ${mins} min` : `${hours} h`
      return mins ? `${mins} min` : '<1 min'
    },
    watt: (w) => (w >= 1000 ? `${dot(w / 1000, w >= 10_000 ? 0 : 1)} kW` : `${Math.round(w)} W`),
    staleData: 'data is stale',
    noData: 'no data',
    waiting: 'waiting',
    linkDown: 'link down',
    linkUp: 'up',
    uptime: (span) => `no drops for ${span}`,
    memory: 'Memory',
    storage: 'Storage',
    ofCores: (cores) => `of ${n(cores, 'core')}`,
    of: (used, total) => `${used} of ${total}`,
    nodes: (online, total) => (online === total ? n(total, 'node') : `${online} of ${n(total, 'node')}`),
    guests: (count) => n(count, 'guest'),
    disks: (count) => n(count, 'disk'),
    poolError: 'error',
    poolsOk: (count) => (count === 1 ? 'pool healthy' : 'pools healthy'),
    dayAgo: (days) => (days < 1 ? 'today' : days === 1 ? 'yesterday' : `${n(days, 'day')} ago`),
    scrub: (ago) => `integrity check ${ago}`,
    gridDownFor: (span) => (span ? `grid down for ${span}` : 'grid down'),
    gridUp: 'grid up',
    gridNone: 'none',
    batteryIdle: 'battery idle',
    discharge: (watt) => `discharging ${watt}`,
    charge: (watt) => `charging ${watt}`,
    runtime: (span) => `lasts about ${span}`,
    decimal: dot,
  },

  sources: {
    streamDown: 'The status backend stream is unreachable.',
    failed: 'The data source could not be read.',
    wifi: 'Wi-Fi: the router could not be read.',
    zigbee: 'Zigbee: Home Assistant could not be read.',
    proxmox: 'Proxmox polling failed.',
    services: 'Service checks failed.',
    containers: 'Container states could not be read.',
    inventory: 'NetBox could not be read.',
    netboxRejected: (details) => `NetBox rejected the query: ${details}`,
    netboxUnexpected: 'NetBox returned an unexpected response (inventory data is missing).',
    servicesUnexpected: 'The service check source returned an unexpected response.',
    containersUnexpected: 'The container state source returned an unexpected response.',
    arpStreamDown: 'The ARP stream of the status backend is unreachable.',
    arpSession: (error) => `The router session failed: ${error ?? 'unknown error'}.`,
  },

  publicPage: {
    homeLost: (since) => `Home is offline${since ? ` since ${since}` : ''}. Showing the last data received.`,
    unavailable: 'Data is temporarily unavailable.',
    noTiles: 'No tiles.',
    services: 'Services',
    lab: { label: 'Lab pages', edit: 'Edit tiles',
      failed: 'The full page did not answer from this device, so the lab view is not on.',
      openFull: 'Open it directly',
      toast: {
        checking: 'Checking the connection to the home network…',
        unreachable: 'The home network is not reachable',
      },
    },
    tileState: { unknown: ': state unknown', up: ': reachable', down: ': unreachable' },
    counts: (machines, guests, containers) =>
      [
        machines !== null ? n(machines, 'machine') : null,
        guests !== null ? n(guests, 'guest') : null,
        containers !== null ? n(containers, 'container') : null,
      ]
        .filter(Boolean)
        .join(' · '),
  },
}
