import type { SupabaseClient } from '@supabase/supabase-js'
import { getActiveConfig } from './queries/config'
import { PICKING_MIN_DURATION_DEFAULT, PICKING_MIN_DURATION_KEY } from './configCatalog'

/** Configuration > Pick Check-in > minimum time before closing an order, in minutes (default 5,
 * clamped 0-120) -- same shape as packing's getPackMinDurationMinutes (src/lib/packing.ts). */
export async function getPickMinDurationMinutes(db: SupabaseClient): Promise<number> {
  const raw = Number((await getActiveConfig(db, [PICKING_MIN_DURATION_KEY])).value(PICKING_MIN_DURATION_KEY))
  return Number.isFinite(raw) && raw >= 0 ? Math.min(120, Math.round(raw)) : PICKING_MIN_DURATION_DEFAULT
}
