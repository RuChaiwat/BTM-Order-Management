/** Picking order-age bands (Configuration > Picking SLA & Alerts, order_sla.*) -- client-safe
 * mirror of computeTimeAlert's Picking-phase logic (src/lib/orderAlerts.ts), so Live Picking
 * Monitor can tick a tile's colour live between refreshes off an absolute assigned_time, the same
 * way Live Packing Monitor ticks off timer_from (src/lib/packTimeBand.ts). Four levels
 * (green/yellow/orange/red) matching Operations Dashboard's "Picking and packing" card -- see
 * src/lib/alertColors.ts#PICK_AGE_COLOR. Replaces the old GPS-stall-based pickStallBand: a tile's
 * colour is now how long the picker's oldest open order has waited, not whether they've moved --
 * GPS stall is its own separate alert (see pick_stall_events, migration 0043). */
export type PickAgeBand = 'green' | 'yellow' | 'orange' | 'red'

export interface PickAgeThresholds {
  warningMinutes: number
  overdueMinutes: number
  criticalMinutes: number
}

/** `elapsedMinutes` is null when the picker has no open order of their own to age (every open
 * order of theirs is a Consolidation Batch order, excluded the same way Picker Productivity
 * excludes them -- see src/lib/queries/pickMonitor.ts) -- green, nothing of theirs to be late on. */
export function pickAgeBand(elapsedMinutes: number | null, t: PickAgeThresholds): PickAgeBand {
  if (elapsedMinutes === null) return 'green'
  if (elapsedMinutes >= t.criticalMinutes) return 'red'
  if (elapsedMinutes >= t.overdueMinutes) return 'orange'
  if (elapsedMinutes >= t.warningMinutes) return 'yellow'
  return 'green'
}
