/** Pick Check-in stall band (Configuration > Pick Check-in) -- client-safe, no server imports, so
 * Live Picking Monitor can colour tiles the same way the server would. Mirrors packTimeBand.ts;
 * yellow sits at half the red (stall-alert) threshold since there's only one configured number for
 * this, not two. */
export type PickStallBand = 'green' | 'yellow' | 'red'

/** `minutes` is null while a picker has checked in but no GPS ping has arrived yet -- green,
 * same as just having moved. */
export function pickStallBand(minutes: number | null, stallAlertMinutes: number): PickStallBand {
  if (minutes === null) return 'green'
  if (minutes >= stallAlertMinutes) return 'red'
  if (minutes >= stallAlertMinutes / 2) return 'yellow'
  return 'green'
}
