import type { SupabaseClient } from '@supabase/supabase-js'
import { fetchScopedByOrderIds } from './scopedFetch'
import { bangkokDateKey, bangkokDayRange } from '../formatDate'

const CHUNK = 150

async function inChunks<T>(ids: string[], fetchChunk: (chunk: string[]) => PromiseLike<{ data: T[] | null }>): Promise<T[]> {
  const out: T[] = []
  const unique = [...new Set(ids.filter(Boolean))]
  for (let i = 0; i < unique.length; i += CHUNK) {
    const { data } = await fetchChunk(unique.slice(i, i + CHUNK))
    out.push(...(data ?? []))
  }
  return out
}

async function pickerNames(db: SupabaseClient, ids: string[]) {
  const rows = await inChunks<{ picker_id: string; name_en: string; name_th: string | null }>(ids, (c) => db.from('pickers').select('picker_id, name_en, name_th').in('picker_id', c))
  return new Map(rows.map((p) => [p.picker_id, p.name_th || p.name_en]))
}

export interface LiveCheckin {
  picker_id: string
  pickerName: string
  openOrders: number
  /** Every zone_code this picker's open orders' OWN LINES actually touch (migration 0034's
   * get_order_line_zone_pieces_by_order), not just their batch's single declared zone_code -- a
   * batch's trigger only requires ANY line sit in its zone, not EVERY line, so even an ordinary
   * (non-consolidation) batch can cover an order whose lines span more than one physical zone, same
   * as a consolidation batch (zone_code='MULTI') always could. Same fix as Control
   * Tower/Zone Dashboard (src/lib/queries/controlTower.ts). */
  zones: string[]
  /** ISO timestamp of the OLDEST still-open order assigned to this picker, EXCLUDING Consolidation
   * Batch orders (their cycle time is dominated by Sort, not this picker's own pace -- same
   * exclusion as Picker Productivity, src/lib/queries/productivity.ts). Drives the tile's colour
   * band via pickSlaBand, same order_sla.* thresholds used everywhere else an order's age is
   * shown. Null if every open order of theirs is a Consolidation Batch order (or, defensively, has
   * no assigned_time) -- nothing of their own to age. */
  oldestAssignedTime: string | null
  /** How many rounds (fresh assignment_batches, i.e. Admin assigned work) this picker has had
   * today (Bangkok calendar day) -- same figure Picker Productivity's own ROUND column shows,
   * independent of whether any of today's batches are still open. */
  roundsToday: number
}

/**
 * Live Picking Monitor's data: every picker who currently has at least one open order (status
 * assigned/in_progress/correction_in_progress) -- NOT a tracked "Check-in" session, which was
 * removed along with GPS-stall detection (mobile location accuracy turned out too coarse to be
 * useful; see src/components/pickCompletion/PickCheckinBoard.tsx). A picker shows up the moment
 * Admin assigns them work and drops off the moment their last open order is closed, reappearing
 * next time Admin assigns again -- same as "checked in" effectively meant before, just driven by
 * actual assigned work instead of a separate scan-in step.
 */
export async function getLivePickingMonitorData(db: SupabaseClient, warehouseCode: string): Promise<{ checkins: LiveCheckin[] }> {
  const { sinceIso: todaySinceIso, untilIso: todayUntilIso } = bangkokDayRange(bangkokDateKey(new Date())!)

  const { data: batchRows } = await db
    .from('assignment_batches')
    .select('assignment_batch_id, picker_id, assigned_time')
    .eq('warehouse_code', warehouseCode)
    .not('picker_id', 'is', null)
    // A cancelled batch (every order unassigned -- manually or by the stale-assignment cron, see
    // src/lib/orderUnassign.ts) never has any open orders left, so it would contribute nothing to
    // the monitor anyway; excluding it here also keeps it out of this picker's "rounds today" count.
    .neq('status', 'cancelled')
  const batches = (batchRows ?? []) as { assignment_batch_id: string; picker_id: string; assigned_time: string | null }[]
  if (batches.length === 0) return { checkins: [] }

  const batchIdsByPicker = new Map<string, string[]>()
  for (const b of batches) {
    if (!batchIdsByPicker.has(b.picker_id)) batchIdsByPicker.set(b.picker_id, [])
    batchIdsByPicker.get(b.picker_id)!.push(b.assignment_batch_id)
  }
  const roundsTodayByPicker = new Map<string, number>()
  for (const b of batches) {
    if (!b.assigned_time || b.assigned_time < todaySinceIso || b.assigned_time >= todayUntilIso) continue
    roundsTodayByPicker.set(b.picker_id, (roundsTodayByPicker.get(b.picker_id) ?? 0) + 1)
  }

  const allBatchIds = batches.map((b) => b.assignment_batch_id)
  const openOrderRows = await inChunks<{ order_id: string; assignment_batch_id: string; assigned_time: string | null; consolidation_batch_id: string | null }>(allBatchIds, (c) =>
    db.from('orders').select('order_id, assignment_batch_id, assigned_time, consolidation_batch_id').in('assignment_batch_id', c).in('status', ['assigned', 'in_progress', 'correction_in_progress']),
  )

  const openOrderCountByBatch = new Map<string, number>()
  const oldestOwnAssignedByBatch = new Map<string, string>()
  for (const o of openOrderRows) {
    openOrderCountByBatch.set(o.assignment_batch_id, (openOrderCountByBatch.get(o.assignment_batch_id) ?? 0) + 1)
    if (!o.consolidation_batch_id && o.assigned_time) {
      const cur = oldestOwnAssignedByBatch.get(o.assignment_batch_id)
      if (!cur || o.assigned_time < cur) oldestOwnAssignedByBatch.set(o.assignment_batch_id, o.assigned_time)
    }
  }

  // Real per-(order, zone) touches from order_lines (migration 0034's RPC) -- see the `zones`
  // field's own doc comment above for why a batch's single zone_code alone isn't enough.
  const zonePiecesRows = await fetchScopedByOrderIds<{ order_id: string; zone_code: string }>(
    db,
    'get_order_line_zone_pieces_by_order',
    'order_id, zone_code',
    openOrderRows.map((o) => o.order_id),
  )
  const zonesByOrder = new Map<string, Set<string>>()
  for (const r of zonePiecesRows) {
    if (!r.zone_code) continue
    if (!zonesByOrder.has(r.order_id)) zonesByOrder.set(r.order_id, new Set())
    zonesByOrder.get(r.order_id)!.add(r.zone_code)
  }
  const zonesByBatch = new Map<string, Set<string>>()
  for (const o of openOrderRows) {
    const orderZones = zonesByOrder.get(o.order_id)
    if (!orderZones) continue
    if (!zonesByBatch.has(o.assignment_batch_id)) zonesByBatch.set(o.assignment_batch_id, new Set())
    for (const z of orderZones) zonesByBatch.get(o.assignment_batch_id)!.add(z)
  }

  // Which pickers actually have an open order right now -- the live monitor's universe.
  const pickerIds = [...batchIdsByPicker.keys()].filter((pickerId) => (batchIdsByPicker.get(pickerId) ?? []).some((id) => (openOrderCountByBatch.get(id) ?? 0) > 0))
  if (pickerIds.length === 0) return { checkins: [] }
  const names = await pickerNames(db, pickerIds)

  const checkins: LiveCheckin[] = pickerIds.map((pickerId) => {
    const batchIds = batchIdsByPicker.get(pickerId) ?? []
    const openOrders = batchIds.reduce((sum, id) => sum + (openOrderCountByBatch.get(id) ?? 0), 0)
    const zones = [...new Set(batchIds.flatMap((id) => [...(zonesByBatch.get(id) ?? [])]))].sort()
    let oldestAssignedTime: string | null = null
    for (const id of batchIds) {
      const t = oldestOwnAssignedByBatch.get(id)
      if (t && (!oldestAssignedTime || t < oldestAssignedTime)) oldestAssignedTime = t
    }
    return {
      picker_id: pickerId,
      pickerName: names.get(pickerId) ?? pickerId,
      openOrders,
      zones,
      oldestAssignedTime,
      roundsToday: roundsTodayByPicker.get(pickerId) ?? 0,
    }
  })
  return { checkins }
}
