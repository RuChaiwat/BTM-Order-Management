import type { SupabaseClient } from '@supabase/supabase-js'
import { bangkokDateKey, bangkokDayRange } from '../formatDate'
import { fetchScopedByOrderIds } from './scopedFetch'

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
  session_id: string
  picker_id: string
  pickerName: string
  started_at: string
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
  /** true while this picker has an unresolved GPS-stall alert (picking.stall_alert_minutes,
   * pick_stall_events) -- independent of the tile's colour band. */
  hasOpenStallAlert: boolean
  /** absolute timestamp the current open stall alert began, for ticking "หยุดนิ่งมาแล้ว..." live in
   * the detail modal; null when hasOpenStallAlert is false. */
  openStallSince: string | null
  /** how many stall-alert events (open + resolved) this picker has had today (Bangkok calendar
   * day) -- survives the alert resolving, unlike hasOpenStallAlert. */
  stallEventsToday: number
}

/** Live Picking Monitor's data: every open Check-in session for this warehouse, each picker's
 * still-open order count and zone(s), their oldest order's age (drives the tile's colour band),
 * and their GPS-stall alert state (separate signal -- see pick_stall_events, migration 0043).
 * Mirrors getLiveMonitorData's shape (src/lib/queries/packing.ts). */
export async function getLivePickingMonitorData(db: SupabaseClient, warehouseCode: string): Promise<{ checkins: LiveCheckin[] }> {
  const { data: sessions } = await db.from('picker_checkin_sessions').select('session_id, picker_id, started_at').eq('warehouse_code', warehouseCode).is('ended_at', null).order('started_at')
  const open = sessions ?? []
  if (open.length === 0) return { checkins: [] }

  const pickerIds = open.map((s) => s.picker_id)
  const sessionIds = open.map((s) => s.session_id)
  const { sinceIso: todaySinceIso, untilIso: todayUntilIso } = bangkokDayRange(bangkokDateKey(new Date())!)

  const [names, { data: myBatches }, { data: openStallRows }, todayStallRows] = await Promise.all([
    pickerNames(db, pickerIds),
    db.from('assignment_batches').select('assignment_batch_id, picker_id').in('picker_id', pickerIds),
    db.from('pick_stall_events').select('session_id, started_at').in('session_id', sessionIds).eq('status', 'open'),
    inChunks<{ picker_id: string }>(pickerIds, (c) => db.from('pick_stall_events').select('picker_id').in('picker_id', c).gte('started_at', todaySinceIso).lt('started_at', todayUntilIso)),
  ])

  const batches = myBatches ?? []
  const batchIdsByPicker = new Map<string, string[]>()
  for (const b of batches) {
    if (!batchIdsByPicker.has(b.picker_id)) batchIdsByPicker.set(b.picker_id, [])
    batchIdsByPicker.get(b.picker_id)!.push(b.assignment_batch_id)
  }
  const allBatchIds = batches.map((b) => b.assignment_batch_id)
  const openOrderRows = allBatchIds.length
    ? await inChunks<{ order_id: string; assignment_batch_id: string; assigned_time: string | null; consolidation_batch_id: string | null }>(allBatchIds, (c) =>
        db.from('orders').select('order_id, assignment_batch_id, assigned_time, consolidation_batch_id').in('assignment_batch_id', c).in('status', ['assigned', 'in_progress', 'correction_in_progress']),
      )
    : []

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

  const openStallSinceBySession = new Map((openStallRows ?? []).map((r) => [r.session_id, r.started_at as string]))
  const stallEventsTodayByPicker = new Map<string, number>()
  for (const r of todayStallRows) stallEventsTodayByPicker.set(r.picker_id, (stallEventsTodayByPicker.get(r.picker_id) ?? 0) + 1)

  const checkins: LiveCheckin[] = open.map((s) => {
    const batchIds = batchIdsByPicker.get(s.picker_id) ?? []
    const openOrders = batchIds.reduce((sum, id) => sum + (openOrderCountByBatch.get(id) ?? 0), 0)
    const zones = [...new Set(batchIds.flatMap((id) => [...(zonesByBatch.get(id) ?? [])]))].sort()
    let oldestAssignedTime: string | null = null
    for (const id of batchIds) {
      const t = oldestOwnAssignedByBatch.get(id)
      if (t && (!oldestAssignedTime || t < oldestAssignedTime)) oldestAssignedTime = t
    }
    const openStallSince = openStallSinceBySession.get(s.session_id) ?? null
    return {
      session_id: s.session_id,
      picker_id: s.picker_id,
      pickerName: names.get(s.picker_id) ?? s.picker_id,
      started_at: s.started_at,
      openOrders,
      zones,
      oldestAssignedTime,
      hasOpenStallAlert: openStallSince !== null,
      openStallSince,
      stallEventsToday: stallEventsTodayByPicker.get(s.picker_id) ?? 0,
    }
  })
  return { checkins }
}
