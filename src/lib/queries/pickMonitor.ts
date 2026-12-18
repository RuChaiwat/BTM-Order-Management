import type { SupabaseClient } from '@supabase/supabase-js'
import { stalledSince, type PickStallSettings } from '../pickCheckin'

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
  /** timestamp since which position hasn't moved, or null if no ping yet (just checked in) --
   * absolute, not a minutes count, so the client can tick elapsed time live between refreshes. */
  stalledSince: string | null
  /** last known position, if any */
  lastLat: number | null
  lastLng: number | null
}

/** Live Picking Monitor's data: every open Check-in session for this warehouse, each picker's
 * still-open order count, and how long their GPS position has gone unmoved (null until the first
 * ping arrives). Mirrors getLiveMonitorData's shape (src/lib/queries/packing.ts). */
export async function getLivePickingMonitorData(db: SupabaseClient, warehouseCode: string, stall: PickStallSettings) {
  const { data: sessions } = await db.from('picker_checkin_sessions').select('session_id, picker_id, started_at').eq('warehouse_code', warehouseCode).is('ended_at', null).order('started_at')
  const open = sessions ?? []
  if (open.length === 0) return { checkins: [] as LiveCheckin[] }

  const pickerIds = open.map((s) => s.picker_id)
  const [names, { data: myBatches }, pingRows] = await Promise.all([
    pickerNames(db, pickerIds),
    db.from('assignment_batches').select('assignment_batch_id, picker_id').in('picker_id', pickerIds),
    inChunks<{ session_id: string; lat: number; lng: number; recorded_at: string }>(
      open.map((s) => s.session_id),
      (c) => db.from('picker_locations').select('session_id, lat, lng, recorded_at').in('session_id', c).order('recorded_at'),
    ),
  ])

  const batchIdsByPicker = new Map<string, string[]>()
  for (const b of myBatches ?? []) {
    if (!batchIdsByPicker.has(b.picker_id)) batchIdsByPicker.set(b.picker_id, [])
    batchIdsByPicker.get(b.picker_id)!.push(b.assignment_batch_id)
  }
  const allBatchIds = [...batchIdsByPicker.values()].flat()
  const openOrders = allBatchIds.length
    ? await inChunks<{ assignment_batch_id: string }>(allBatchIds, (c) =>
        db.from('orders').select('assignment_batch_id').in('assignment_batch_id', c).in('status', ['assigned', 'in_progress', 'correction_in_progress']),
      )
    : []
  const openOrderCountByBatch = new Map<string, number>()
  for (const o of openOrders) openOrderCountByBatch.set(o.assignment_batch_id, (openOrderCountByBatch.get(o.assignment_batch_id) ?? 0) + 1)
  const openOrderCountByPicker = new Map<string, number>()
  for (const [pickerId, batchIds] of batchIdsByPicker) {
    openOrderCountByPicker.set(pickerId, batchIds.reduce((s, id) => s + (openOrderCountByBatch.get(id) ?? 0), 0))
  }

  const pingsBySession = new Map<string, { lat: number; lng: number; recorded_at: string }[]>()
  for (const p of pingRows) {
    if (!pingsBySession.has(p.session_id)) pingsBySession.set(p.session_id, [])
    pingsBySession.get(p.session_id)!.push(p)
  }

  const checkins: LiveCheckin[] = open.map((s) => {
    const pings = pingsBySession.get(s.session_id) ?? []
    const last = pings[pings.length - 1]
    return {
      session_id: s.session_id,
      picker_id: s.picker_id,
      pickerName: names.get(s.picker_id) ?? s.picker_id,
      started_at: s.started_at,
      openOrders: openOrderCountByPicker.get(s.picker_id) ?? 0,
      stalledSince: stalledSince(pings, stall.stallDistanceMeters),
      lastLat: last?.lat ?? null,
      lastLng: last?.lng ?? null,
    }
  })
  return { checkins }
}
