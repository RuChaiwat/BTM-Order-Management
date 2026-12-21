import { NextResponse } from 'next/server'
import { createAdminClient } from '@/lib/supabase/admin'
import { orderStatusTh } from '@/lib/apiError'

/**
 * Public, unauthenticated -- same trust model as /api/handheld/pick-checkin. The Handheld scans an
 * order number one at a time (same step Pack's Handheld has, PackHandheldBoard's "scan_order"),
 * except Pick's timer/colour band is the order's own assigned_time (order_sla.*, already how Live
 * Picking Monitor colours a tile), not a fresh session -- this is a pure lookup + ownership check,
 * no row created. A fresh DB read every scan (not just checked against the picker's already-
 * fetched order list) so a race -- the order closed from another device, or reassigned -- is
 * caught with its own specific message instead of a stale client-side "yes this is yours".
 *
 * POST { picker_id, order_no } -> { order: { order_id, order_no, store_code, planned_pieces,
 * assigned_time } }
 *   - order_no not found at all -> 404
 *   - found but already past Picking (closed/cancelled/etc.) -> 409, names the actual status
 *   - found, still open, but assigned to a different picker (or no picker at all) -> 409
 */
export async function POST(request: Request) {
  const { picker_id, order_no } = (await request.json().catch(() => ({}))) as { picker_id?: string; order_no?: string }
  const pickerId = picker_id?.trim().toUpperCase()
  const orderNo = order_no?.trim()
  if (!pickerId || !orderNo) return NextResponse.json({ error: 'picker_id และ order_no ต้องระบุ' }, { status: 400 })

  const admin = createAdminClient()
  const { data: order } = await admin.from('orders').select('order_id, order_no, store_code, planned_pieces, status, assigned_time, assignment_batch_id').eq('order_no', orderNo).maybeSingle()
  if (!order) return NextResponse.json({ error: `ไม่พบ Order ${orderNo}` }, { status: 404 })
  if (!['assigned', 'in_progress', 'correction_in_progress'].includes(order.status)) {
    return NextResponse.json({ error: `Order ${order.order_no} อยู่ในสถานะ "${orderStatusTh(order.status)}" ปิดงานไม่ได้แล้ว` }, { status: 409 })
  }

  const { data: batch } = await admin.from('assignment_batches').select('picker_id').eq('assignment_batch_id', order.assignment_batch_id ?? '').maybeSingle()
  if (!batch || batch.picker_id !== pickerId) {
    return NextResponse.json({ error: `Order ${order.order_no} ไม่ได้มอบหมายให้คุณ` }, { status: 409 })
  }

  return NextResponse.json({ order: { order_id: order.order_id, order_no: order.order_no, store_code: order.store_code, planned_pieces: order.planned_pieces, assigned_time: order.assigned_time } })
}
