import type { SupabaseClient } from '@supabase/supabase-js'
import { getActiveConfig } from './queries/config'
import { PICKING_MIN_DURATION_DEFAULT, PICKING_MIN_DURATION_KEY, PICKING_STALL_ALERT_DEFAULT, PICKING_STALL_ALERT_KEY, PICKING_STALL_DISTANCE_DEFAULT, PICKING_STALL_DISTANCE_KEY } from './configCatalog'

/** Configuration > Pick Check-in > minimum time before closing an order, in minutes (default 5,
 * clamped 0-120) -- same shape as packing's getPackMinDurationMinutes (src/lib/packing.ts). */
export async function getPickMinDurationMinutes(db: SupabaseClient): Promise<number> {
  const raw = Number((await getActiveConfig(db, [PICKING_MIN_DURATION_KEY])).value(PICKING_MIN_DURATION_KEY))
  return Number.isFinite(raw) && raw >= 0 ? Math.min(120, Math.round(raw)) : PICKING_MIN_DURATION_DEFAULT
}

export interface PickStallSettings {
  stallAlertMinutes: number
  stallDistanceMeters: number
}

/** Configuration > Pick Check-in > the two GPS-stall thresholds that open/resolve a
 * pick_stall_events row (migration 0043) -- the Live Picking Monitor's "!" mark and its own filter
 * chip, independent of the tile's colour band (which is order_sla-age based, see pickSlaBand.ts). */
export async function getPickStallSettings(db: SupabaseClient): Promise<PickStallSettings> {
  const cfg = await getActiveConfig(db, [PICKING_STALL_ALERT_KEY, PICKING_STALL_DISTANCE_KEY])
  const num = (key: string, fallback: number, max: number) => {
    const raw = Number(cfg.value(key))
    return Number.isFinite(raw) && raw > 0 ? Math.min(max, Math.round(raw)) : fallback
  }
  return {
    stallAlertMinutes: num(PICKING_STALL_ALERT_KEY, PICKING_STALL_ALERT_DEFAULT, 120),
    stallDistanceMeters: num(PICKING_STALL_DISTANCE_KEY, PICKING_STALL_DISTANCE_DEFAULT, 200),
  }
}

/** Great-circle distance between two lat/lng points, in meters. Plain JS (no PostGIS extension
 * assumed) -- fine at this scale, a handful of pings per checked-in picker. */
export function haversineMeters(lat1: number, lng1: number, lat2: number, lng2: number): number {
  const R = 6_371_000
  const toRad = (d: number) => (d * Math.PI) / 180
  const dLat = toRad(lat2 - lat1)
  const dLng = toRad(lng2 - lng1)
  const a = Math.sin(dLat / 2) ** 2 + Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLng / 2) ** 2
  return 2 * R * Math.asin(Math.min(1, Math.sqrt(a)))
}

/** Timestamp since which this picker's position hasn't moved more than `stallDistanceMeters`,
 * based on their location pings ordered oldest-first: walks backward from the latest ping and
 * finds the earliest point after which every later ping stayed within the distance threshold of
 * the latest one's position -- compared against the LATEST point rather than consecutive points,
 * so a slow drift across several small-but-real steps still counts as movement instead of each
 * step being "too small" alone. Returned as an absolute timestamp (not a minutes count) so the
 * client can keep ticking the elapsed time live between refreshes, the same way Live Packing
 * Monitor ticks its own timers off each session's absolute started_at. Null when there's no ping
 * yet (just checked in, nothing to judge movement against).
 *
 * The distance check is widened by each ping's own reported accuracy_m: a network/coarse-location
 * reading (PickCheckinBoard uses enableHighAccuracy: false) is only accurate to its own radius, so
 * two readings of the SAME real spot can genuinely differ by their COMBINED radii from measurement
 * noise alone -- observed in real test data: ~17m apart with ~17-21m reported accuracy on each
 * reading, while the picker hadn't moved, which a flat stallDistanceMeters (default 15m) wrongly
 * read as movement and never let a stall accumulate. */
export function stalledSince(pings: { lat: number; lng: number; recorded_at: string; accuracy_m?: number | null }[], stallDistanceMeters: number): string | null {
  if (pings.length === 0) return null
  const latest = pings[pings.length - 1]
  let since = latest.recorded_at
  for (let i = pings.length - 2; i >= 0; i--) {
    const p = pings[i]
    const tolerance = stallDistanceMeters + (p.accuracy_m ?? 0) + (latest.accuracy_m ?? 0)
    if (haversineMeters(p.lat, p.lng, latest.lat, latest.lng) > tolerance) break
    since = p.recorded_at
  }
  return since
}
