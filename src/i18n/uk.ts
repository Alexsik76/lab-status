/**
 * Ukrainian texts: the reference dictionary. `en.ts` has the same shape (type `Messages`).
 * Product and protocol names (Proxmox, NetBox, Wi-Fi, Zigbee, VLAN, ARP, CPU) stay as they are.
 */
import { pluralUk as p } from './plural'

const n = (count: number, forms: readonly [string, string, string]) => `${count} ${p(count, forms)}`
const comma = (value: number, digits: number) => value.toFixed(digits).replace('.', ',')

export const uk = {
  lang: {
    label: 'Мова інтерфейсу',
    names: { uk: 'укр', en: 'eng' },
    switchTo: { uk: 'Перейти на українську', en: 'Switch to English' },
  },

  common: {
    close: 'Закрити',
    cancel: 'Скасувати',
    unknownState: 'стан невідомий',
    noServer: "Немає зв'язку із сервером дашборда.",
    unknownError: 'Невідома помилка.',
    direct: (host: string | undefined) => `Напряму: ${host ?? ''}`,
  },

  view: {
    labels: { public: 'публічна', lab: 'лаб' },
    aria: (current: string, target: string) => `Вигляд: ${current}. Натисніть, щоб перейти до вигляду «${target}»`,
    title: (target: string) => `Натисніть або перетягніть, щоб перейти до вигляду «${target}»`,
  },

  header: {
    pages: { home: 'Головна', hosts: 'Хости', topology: 'Топологія', arp: 'ARP' },
    pagesLabel: 'Сторінки',
    counts: (machines: number, guests: number, stopped: number, containers: number) =>
      `${n(machines, ['машина', 'машини', 'машин'])} · ${n(guests, ['гість', 'гості', 'гостей'])}` +
      `${stopped ? ` (${stopped} зупинено)` : ''} · ${n(containers, ['контейнер', 'контейнери', 'контейнерів'])}`,
    arpBadge: (count: number) => `${count} ${p(count, ['адреса не відповідає', 'адреси не відповідають', 'адрес не відповідають'])}: стан ARP failed або incomplete`,
    arpLive: { live: 'наживо', loading: 'з’єднання…', offline: 'немає зв’язку' },
  },

  app: {
    title: (page: string) => `Homelab · ${page}`,
    reachTitle: "Немає зв'язку з домашньою мережею.",
    reachChecking: 'Посилання вимкнено; перевірка…',
    reachPublic: 'Посилання вимкнено до відновлення зв’язку; публічний вигляд відкриється сам, щойно відповість.',
    reachPlain: 'Посилання вимкнено до відновлення зв’язку.',
    inventoryStale: (time: string) => `Не вдалося оновити інвентар; показано інвентар від ${time}.`,
    topologyInventoryStale: (time: string) => `Не вдалося оновити інвентар; топологію показано за станом на ${time}.`,
    topologyStale: 'Не вдалося оновити топологію; показано кабелі з попереднього читання.',
    statusStale: 'Не вдалося оновити стани наживо; показано останні відомі дані.',
    statusNone: 'Стани наживо недоступні; їх не показано.',
    containersStale: 'Не вдалося оновити стани контейнерів; показано останні відомі дані.',
    containersNone: 'Стани контейнерів недоступні; їх не показано.',
    proxmoxStale: 'Не вдалося оновити дані Proxmox; показано останні відомі дані.',
    proxmoxNone: 'Дані Proxmox недоступні; їх не показано.',
    emptyInventory: 'NetBox не повернув жодної машини чи контейнера.',
  },

  offline: {
    title: "Немає зв'язку із сервером стану",
    body: (time: string, ago: string) =>
      `з ${time} (${ago}); повторне з’єднання. Стани наживо невідомі до відновлення зв’язку; метрики та решта сторінки — останні отримані дані.`,
  },

  clock: {
    sources: {
      inventory: 'Інвентар NetBox',
      services: 'Перевірки служб',
      proxmox: 'Proxmox',
      metrics: 'Графіки Proxmox',
      containers: 'Контейнери',
      arp: 'ARP',
      wifi: 'Wi-Fi',
      zigbee: 'Zigbee',
      truenas: 'TrueNAS',
    },
    ageUnknown: 'Оновити; вік даних невідомий',
    age: (seconds: number, time: string | null) =>
      time ? `Оновити; даним ${seconds} с, оновлено о ${time}` : `Оновити; даним ${seconds} с`,
    noData: 'даних ще немає',
    paused: 'призупинено',
    live: 'наживо',
    notLoaded: 'Інвентар ще не завантажено',
    dateFormat: 'ddd D MMM YYYY · HH:mm:ss',
    /** `coarse`: whole minutes (a banner that re-renders rarely). */
    ago: (seconds: number, coarse = false) => {
      if (seconds < 60) return `${seconds} с тому`
      const minutes = Math.floor(seconds / 60)
      if (minutes < 60) return coarse ? `${minutes} хв тому` : `${minutes} хв ${seconds % 60} с тому`
      return `${Math.floor(minutes / 60)} год ${minutes % 60} хв тому`
    },
    justNow: 'щойно',
  },

  state: {
    checking: 'перевірка…',
    labels: { up: 'працює', down: 'недоступний', stopped: 'зупинено', unknown: 'невідомо' },
    machine: { up: 'на зв’язку', down: 'недоступний' },
    tags: { stopped: 'зупинено', down: 'недоступний' },
  },

  hosts: {
    errorTitle: 'Не вдалося завантажити інвентар лабораторії',
    retry: 'Спробувати ще раз',
    treeLabel: 'Інвентар лабораторії',
    loading: 'Завантаження інвентаря',
    unplacedTitle: 'Без розміщення',
    unplacedDesc: 'Для цих контейнерів у NetBox не знайдено хоста.',
    dragReorder: 'Перетягніть, щоб змінити порядок серверів',
    dragMove: 'Перетягнути',
    showOnTopology: 'Показати на топології',
    noGuests: 'У NetBox немає зареєстрованих ВМ чи контейнерів',
    noContainers: 'Контейнерів немає.',
    image: (image: string) => `образ: ${image}`,
    hardwareLong: (cores: number | null, memory: string | null, storage: string | null) =>
      [
        cores ? `${cores} ${p(cores, ['ядро CPU', 'ядра CPU', 'ядер CPU'])}` : null,
        memory ? `${memory} RAM` : null,
        storage ? `${storage} сховища` : null,
      ].filter(Boolean).join(' · '),
    gb: (value: number) => `${value} ГБ`,
    tb: (value: number) => `${value} ТБ`,
    server: 'Сервер',
  },

  topology: {
    empty: 'У NetBox немає під’єднаних кабелів між інтерфейсами пристроїв.',
    layoutFailed: 'Не вдалося побудувати топологію.',
    unavailable: 'Дані топології недоступні.',
    layingOut: 'Побудова топології…',
    zoomWhole: 'Ціла',
    zoomDetail: 'Деталі',
    zoomWholeTitle: 'Показати схему в повному розмірі (сторінка прокручується)',
    zoomDetailTitle: 'Вмістити всю схему в ширину сторінки',
    showOnHosts: (name: string) => `${name}: показати на сторінці «Хости»`,
    cardCounts: (guests: number, containers: number) =>
      `${n(guests, ['гість', 'гості', 'гостей'])} · ${n(containers, ['контейнер', 'контейнери', 'контейнерів'])}`,
    legend: 'Легенда',
    trunk: 'транк',
    noVlanData: 'немає даних VLAN',
    radio: 'радіо',
    coordinator: 'координатор',
    layersLabel: 'Шари',
    layers: { wired: 'Дротові', wifi: 'Wi-Fi', zigbee: 'Zigbee' },
    layerStates: { shown: 'показано', grey: 'приглушено', hidden: 'приховано' },
    layerNext: { shown: 'приглушити', grey: 'приховати', hidden: 'показати' },
    layerAria: (layer: string, state: string) => `Шар «${layer}», ${state}`,
    layerTitle: (layer: string, state: string, next: string) => `${layer}: ${state} — клацніть, щоб ${next}`,
    groupCount: (cameras: number, recorders: number, total: number, mixed: boolean) =>
      mixed
        ? n(total, ['пристрій', 'пристрої', 'пристроїв'])
        : [n(cameras, ['камера', 'камери', 'камер']), recorders > 0 ? n(recorders, ['реєстратор', 'реєстратори', 'реєстраторів']) : null]
            .filter(Boolean)
            .join(' + '),
    zigbeeNote: 'Пристрої Zigbee координатора; справжні маршрути мережі не показано',
    wifi: {
      unavailable: 'Дані Wi-Fi недоступні.',
      reading: 'Читання бездротових мереж…',
      none: 'Маршрутизатор не повідомляє про бездротові мережі.',
      noVlan: 'без VLAN',
      band: (band: string | null) => (band ? `${band} ГГц` : 'діапазон невідомий'),
      radioDisabled: 'радіо вимкнено',
      radioDown: 'радіо не працює',
      down: 'не працює',
      channel: (mhz: number | null) => (mhz !== null ? `${mhz} МГц` : 'канал невідомий'),
      noClients: 'клієнтів немає',
      uptime: (text: string) => `на зв’язку ${text}`,
    },
  },

  arp: {
    viewsLabel: 'Вигляди ARP',
    views: { all: 'усі', unknown: 'невідомі', active: 'активні', disconnected: 'відключені' },
    lastTable: ' Показано останню отриману таблицю.',
    columns: { address: 'адреса', mac: 'mac', interface: 'інтерфейс', status: 'стан', netbox: 'netbox', port: 'порт', description: 'опис' },
    leaseMacTitle: 'MAC статичної оренди DHCP: маршрутизатор не має MAC для цього запису',
    dhcpTitle: 'Статична оренда DHCP',
    leaseNameTitle: 'Ім’я статичної оренди DHCP',
    device: 'пристрій',
    unknown: 'невідомий',
    waiting: 'Очікування маршрутизатора…',
    empty: 'Записів немає.',
  },

  tiles: {
    hintArrange: 'Перетягніть плитку в іншу клітинку (або стрілками); клацання відкриває її налаштування.',
    hintTooNarrow: 'Розташування не вміщується на цьому екрані; упорядковуйте на ширшому.',
    add: '+ Плитка',
    done: 'Готово',
    edit: 'Змінити',
    export: 'Експорт',
    import: 'Імпорт',
    importSummary: (file: string, count: number) => `У файлі ${file} плиток: ${count}`,
    importSkipped: (count: number) => ` (пропущено без назви чи адреси: ${count})`,
    importReplace: (count: number) => `Замінити ними нинішній перелік (${count})?`,
    replace: 'Замінити',
    loading: 'Завантаження плиток…',
    empty: 'Плиток ще немає.',
    addFirst: 'Додайте першу',
    orImport: 'або завантажте перелік із файла кнопкою «Імпорт».',
    addAt: (col: number, row: number) => `Додати плитку в клітинку ${col}, ${row}`,
    editTile: (name: string) => `${name}: змінити або перемістити`,
    pinned: 'Закріплена',
    importNoTiles: 'У файлі немає жодної плитки з назвою й адресою.',
    importUnreadable: 'Файл не вдалося прочитати.',
    importNotJson: 'Файл не є JSON.',
    importNoList: 'У файлі немає переліку плиток.',
    storage: {
      not_configured: 'Сховище плиток не підключено: на сервері немає каталогу TILES_DIR. Плитки лише для перегляду.',
      not_network:
        'Каталог плиток не на мережевому диску, тому зміни не зберігаються (перелік не має лишатися лише на диску сервера).',
      unreadable: 'Файл плиток не вдалося прочитати; зміни вимкнено, щоб не перезаписати його.',
      write_failed: 'Не вдалося записати файл плиток на мережевий диск.',
      unreachable: 'Google Диск недоступний; показано останній збережений перелік, зміни вимкнено.',
      auth_failed: 'Google Диск відмовив у доступі (ключ сплив або відкликаний); зміни вимкнено.',
    },
    save: {
      conflict: 'Перелік щойно змінено з іншого пристрою; показано чинний, вашу зміну не збережено.',
      invalid: 'Сервер відхилив перелік як некоректний; зміну не збережено.',
      network: 'Сервер дашборда недоступний; зміну не збережено.',
    },
    editor: {
      newTile: 'Нова плитка',
      tile: 'Плитка',
      namePlaceholder: 'Назва',
      name: 'Назва',
      url: 'Адреса',
      publicUrl: "Адреса в інтернеті (необов'язково)",
      publicUrlHint: 'Видна всім: на публічній сторінці плитка стане посиланням на цю адресу, навіть коли дім недосяжний.',
      publicUrlError: 'Потрібна адреса https:// з публічним іменем (не внутрішня адреса чи ім\'я мережі).',
      icon: 'Значок',
      customIcon: 'Власне зображення',
      iconUrlPlaceholder: 'https://… (адреса зображення)',
      uploaded: 'Завантажене зображення',
      upload: 'Завантажити файл…',
      removeIcon: 'Прибрати',
      widget: 'Особливі дані',
      widgetNone: 'Немає (лише доступність)',
      check: 'Перевіряти доступність (сервер дашборда, щохвилини)',
      public: 'Публічна: показувати на публічній сторінці',
      pin: 'Закріпити: майбутнє автоматичне впорядкування не зсуватиме плитку',
      remove: 'Вилучити',
      confirmRemove: 'Так, вилучити',
      save: 'Зберегти',
      nameError: 'Вкажіть назву.',
      urlError: 'Адреса має починатися з http:// або https://.',
      iconUrlError: 'Адреса зображення має починатися з http:// або https://.',
      uploadError: 'Не вдалося прочитати зображення.',
      autoIcon: (label: string | null) => (label ? `Автоматично (${label})` : 'Автоматично (літера)'),
      autoWidget: (label: string | null) => (label ? `Автоматично (${label})` : 'Автоматично (немає)'),
      widgets: {
        portainer: 'Portainer: ноди, стеки, контейнери',
        proxmox: 'Proxmox: завантаження CPU',
        homeassistant: 'Home Assistant: Zigbee і Wi-Fi',
        netbox: 'NetBox: машини й гостьові ВМ',
        labstatus: 'lab-status: джерела даних',
        truenas: 'TrueNAS: заповненість пулу',
      },
    },
  },

  tileLive: {
    ago: (minutes: number) => {
      if (minutes < 1) return '<1 хв'
      if (minutes < 60) return `${minutes} хв`
      const hours = Math.floor(minutes / 60)
      if (hours < 48) return `${hours} год`
      return `${Math.floor(hours / 24)} дн`
    },
    errors: {
      'timed out': 'час очікування вичерпано',
      'connection failed': "з'єднання не встановлено",
      'invalid HTTP response': 'хибна відповідь HTTP',
      'network error': 'помилка мережі',
    } as Record<string, string>,
    noAnswer: 'немає відповіді',
    down: 'недоступна',
    downAgo: (ago: string) => `недоступна · ${ago}`,
    downTitle: (url: string, reason: string) => `${url}\nНе відповідає: ${reason}`,
    upTitle: (url: string, code: number, ms: number | null) => `${url}\nДоступна: HTTP ${code}${ms !== null ? `, ${ms} мс` : ''}`,
    containers: (running: number, total: number) =>
      running === total
        ? n(total, ['контейнер', 'контейнери', 'контейнерів'])
        : `${running} із ${n(total, ['контейнер', 'контейнери', 'контейнерів'])}`,
    nodesStacks: (nodes: number, stacks: number) => `${n(nodes, ['нода', 'ноди', 'нод'])} · ${n(stacks, ['стек', 'стеки', 'стеків'])}`,
    lab: (machines: number, guests: number) => `${n(machines, ['машина', 'машини', 'машин'])} · ${guests} ВМ`,
    sources: (live: number, total: number) =>
      live === total ? n(total, ['джерело', 'джерела', 'джерел']) : `${live} із ${n(total, ['джерело', 'джерела', 'джерел'])}`,
    fill: (pct: number, total: string) => `${pct}% з ${total}`,
    poolError: 'помилка',
    sizeUnits: ['Б', 'КБ', 'МБ', 'ГБ', 'ТБ', 'ПБ'],
  },

  panels: {
    wan: 'Зовнішній канал',
    rx: '↓ прийом',
    tx: '↑ віддача',
    proxmox: 'Датацентр Proxmox',
    truenas: 'Сховище TrueNAS',
    power: 'Живлення',
    powerFlows: 'Потоки живлення',
    sun: 'сонце',
    grid: 'мережа',
    home: 'дім',
    battery: 'батарея',
    rate: { g: 'Гбіт/с', m: 'Мбіт/с', k: 'кбіт/с' },
    span: (days: number, hours: number, mins: number) => {
      if (days) return hours ? `${days} д ${hours} год` : `${days} д`
      if (hours) return mins ? `${hours} год ${mins} хв` : `${hours} год`
      return mins ? `${mins} хв` : '<1 хв'
    },
    watt: (w: number) => (w >= 1000 ? `${comma(w / 1000, w >= 10_000 ? 0 : 1)} кВт` : `${Math.round(w)} Вт`),
    staleData: 'дані застаріли',
    noData: 'немає даних',
    waiting: 'очікування',
    linkDown: 'немає зв’язку',
    linkUp: 'працює',
    uptime: (span: string) => `без розривів ${span}`,
    memory: 'Пам’ять',
    storage: 'Сховище',
    ofCores: (cores: number) => `з ${cores} ${p(cores, ['ядра', 'ядер', 'ядер'])}`,
    of: (used: string, total: string) => `${used} з ${total}`,
    nodes: (online: number, total: number) =>
      online === total ? n(total, ['вузол', 'вузли', 'вузлів']) : `${online} з ${total} ${p(total, ['вузла', 'вузлів', 'вузлів'])}`,
    guests: (count: number) => n(count, ['гість', 'гості', 'гостей']),
    disks: (count: number) => n(count, ['диск', 'диски', 'дисків']),
    poolError: 'помилка',
    poolsOk: (count: number): string => (count === 1 ? 'пул справний' : 'пули справні'),
    dayAgo: (days: number) => (days < 1 ? 'сьогодні' : days === 1 ? 'вчора' : `${n(days, ['день', 'дні', 'днів'])} тому`),
    scrub: (ago: string) => `перевірка цілісності ${ago}`,
    gridDownFor: (span: string | null) => (span ? `мережі немає ${span}` : 'мережі немає'),
    gridUp: 'мережа є',
    gridNone: 'немає',
    batteryIdle: 'батарея в очікуванні',
    discharge: (watt: string) => `розряд ${watt}`,
    charge: (watt: string) => `заряд ${watt}`,
    runtime: (span: string) => `вистачить приблизно на ${span}`,
    decimal: comma,
  },

  sources: {
    streamDown: 'Потік даних бекенда недоступний.',
    failed: 'Не вдалося прочитати джерело даних.',
    wifi: 'Wi-Fi: не вдалося прочитати дані маршрутизатора.',
    zigbee: 'Zigbee: не вдалося прочитати дані Home Assistant.',
    proxmox: 'Не вдалося опитати Proxmox.',
    services: 'Не вдалося перевірити служби.',
    containers: 'Не вдалося прочитати стани контейнерів.',
    inventory: 'Не вдалося прочитати NetBox.',
    netboxRejected: (details: string) => `NetBox відхилив запит: ${details}`,
    netboxUnexpected: 'NetBox повернув неочікувану відповідь (немає даних інвентаря).',
    servicesUnexpected: 'Джерело перевірки служб повернуло неочікувану відповідь.',
    containersUnexpected: 'Джерело станів контейнерів повернуло неочікувану відповідь.',
    arpStreamDown: 'Потік ARP бекенда недоступний.',
    arpSession: (error: string | null) => `Збій сеансу з маршрутизатором: ${error ?? 'невідома помилка'}.`,
  },

  publicPage: {
    homeLost: (since: string | null) => `Дім не на зв'язку${since ? ` з ${since}` : ''}. Показано останні отримані дані.`,
    unavailable: 'Дані тимчасово недоступні.',
    noTiles: 'Плиток немає.',
    services: 'Служби',
    lab: { label: 'Сторінки лабораторії', edit: 'Редагувати плитки',
      failed: 'Повна сторінка не відповіла з цього пристрою, тому вигляд «лаб» не ввімкнено.',
      openFull: 'Відкрити її напряму',
      toast: {
        checking: 'Перевіряю зв’язок із домашньою мережею…',
        unreachable: 'Домашня мережа недосяжна',
      },
    },
    tileState: { unknown: ': стан невідомий', up: ': доступна', down: ': недоступна' },
    counts: (machines: number | null, guests: number | null, containers: number | null) =>
      [
        machines !== null ? n(machines, ['машина', 'машини', 'машин']) : null,
        guests !== null ? n(guests, ['гість', 'гості', 'гостей']) : null,
        containers !== null ? n(containers, ['контейнер', 'контейнери', 'контейнерів']) : null,
      ]
        .filter(Boolean)
        .join(' · '),
  },
}

export type Messages = typeof uk
