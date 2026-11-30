/** A storage pool as the `truenas` source sends it (backend/app/sources/truenas.py); sizes in bytes. */
export interface TrueNasPool {
  name: string
  status: string | null
  healthy: boolean | null
  size: number | null
  allocated: number | null
  /** Leaf disks of the pool (absent from an older backend). */
  disks?: number | null
  /** End of the last finished scrub, ISO 8601. */
  scrubAt?: string | null
}
