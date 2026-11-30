/** The router's external link (`wan` source, backend/app/wan.py). Rates in bit/s. */
export interface WanData {
  running: boolean | null
  rxBps: number | null
  txBps: number | null
  upSince: string | null
  rttMs: number | null
  loss: number | null
  /** One point per minute of the last hour: [epoch seconds, rx bit/s, tx bit/s]. */
  history: [number, number, number][]
}

/** The inverter's flows (`power` source, backend/app/power.py). Power in W. */
export interface PowerData {
  pv: number | null
  /** Positive: importing from the grid. */
  grid: number | null
  load: number | null
  /** Positive: discharging. */
  battery: number | null
  soc: number | null
  batteryTemp: number | null
  gridUp: boolean | null
  gridChangedAt: string | null
  runtimeS: number | null
}
