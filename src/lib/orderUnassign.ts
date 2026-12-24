import type { SupabaseClient } from '@supabase/supabase-js'
import { orderStatusTh } from './apiError'
import { writeAudit, writeStatusHistory } from './audit'
import { releaseFromPendingConsolidationBatch } from './consolidationCleanup'
import { bangkokDateKey, bangkokDayRange } from './formatDate'

export type UnassignResult = { ok: true } | { ok: false; httpStatus: number; error: string }

/**
 * Pulls one order back to the pool: reverts to 'new', clears assignment_batch_id/assigned_time, so
 * Work Assignment's pool picks it straight back up. Shared by the office-authenticated single-order
 * route (app/api/orders/[orderId]/unassign), Live Picking Monitor's own Unassign action, and the
 * daily stale-assignment cron (cancelStaleAssignments below) -- the same business rules (order must
 * still be open, the Consolidation Batch guard) can't drift between entry points.
 *
 * Blocked for an order still linked to a Consolidation Batch that's actually been approved/assigned
 * as a group: pickerCompletionActions.ts's auto-complete cascade counts an order out of
 * assigned/in_progress/correction_in_progress as "done" for that batch -- reverting to 'new' here
 * would look the same to that cascade as an actual completion and could wrongly auto-close the
 * batch. Recalling a consolidated order needs to go through Consolidation Pick Report instead.
 *
 * Also cancels the order's assignment_batches row once nothing is left assigned in it -- not
 * deleted (kept for audit history, same as every other cancel in this app), but marked 'cancelled'
 * so it stops counting as a "round" in Picker Productivity (src/lib/queries/productivity.ts) and in
 * Live Picking Monitor's own round-today badge (src/lib/queries/pickMonitor.ts), even though the
 * picker never got to do any real work on it.
 */
export async function unassignOrder(admin: SupabaseClient, orderId: string, { changedBy, reason }: { changedBy: string | null; reason: string }): Promise<UnassignResult> {
  const { data: order } = await admin.from('orders').select('order_id, status, assignment_batch_id, consolidation_batch_id').eq('order_id', orderId).single()
  if (!order) return { ok: false, httpStatus: 404, error: 'ไม่พบ Order นี้' }
  if (!['assigned', 'in_progress', 'correction_in_progress'].includes(order.status)) {
    return { ok: false, httpStatus: 409, error: `Order นี้อยู่ในสถานะ "${orderStatusTh(order.status)}" ยกเลิกการมอบหมายได้เฉพาะ Order ที่มอบหมายแล้ว กำลังหยิบ หรือส่งกลับแก้ไข` }
  }

  await releaseFromPendingConsolidationBatch(admin, orderId, changedBy)
  const { data: recheck } = await admin.from('orders').select('consolidation_batch_id').eq('order_id', orderId).single()
  if (recheck?.consolidation_batch_id) {
    return { ok: false, httpStatus: 409, error: 'Order นี้อยู่ใน Consolidation Batch ให้ยกเลิกการมอบหมายที่หน้า Consolidation Pick Report แทน' }
  }

  if (order.assignment_batch_id) {
    await admin.from('assignment_orders').delete().eq('assignment_batch_id', order.assignment_batch_id).eq('order_id', orderId)
  }
  // Guarded on the exact status just read (compare-and-swap): if a Picker's own Pick Completion
  // submission landed on this same order between that read and here, this update matches zero
  // rows instead of silently reverting an order that's actually already been completed.
  const { data: updatedOrder } = await admin
    .from('orders')
    .update({ status: 'new', assignment_batch_id: null, assigned_time: null })
    .eq('order_id', orderId)
    .eq('status', order.status)
    .select('order_id')
    .maybeSingle()
  if (!updatedOrder) {
    return { ok: false, httpStatus: 409, error: 'Order นี้เพิ่งถูกอัปเดตจากที่อื่น (เช่น Picker เพิ่งยืนยันเสร็จ) กรุณารีเฟรชแล้วลองใหม่' }
  }

  await writeStatusHistory(admin, { entityType: 'orders', entityId: orderId, oldStatus: order.status, newStatus: 'new', changedBy, reason })
  await writeAudit(admin, { userId: changedBy, action: 'order.unassign', entityType: 'orders', entityId: orderId, before: { status: order.status, assignment_batch_id: order.assignment_batch_id } })

  if (order.assignment_batch_id) {
    const { count: remaining } = await admin.from('assignment_orders').select('order_id', { count: 'exact', head: true }).eq('assignment_batch_id', order.assignment_batch_id)
    if ((remaining ?? 0) === 0) {
      await admin.from('assignment_batches').update({ status: 'cancelled' }).eq('assignment_batch_id', order.assignment_batch_id).neq('status', 'cancelled')
    }
  }

  return { ok: true }
}

/**
 * No Pick assignment carries over to the next day (client rule, mirrors Packing's
 * cancelStalePackSessions in src/lib/packing.ts): every order still open
 * (assigned/in_progress/correction_in_progress) whose assigned_time is from before today (Bangkok)
 * is unassigned back to the pool -- never counted in Picker Productivity, since unassignOrder
 * clears assigned_time and cancels an emptied batch. Run by the daily cron just after midnight and,
 * as a safety net for the cron's loose timing, whenever a Picker scans their employee code on the
 * Handheld or Live Picking Monitor loads. Returns how many orders were unassigned.
 */
export async function cancelStaleAssignments(admin: SupabaseClient): Promise<number> {
  const { sinceIso: todayStart } = bangkokDayRange(bangkokDateKey(new Date())!)
  const { data: stale } = await admin.from('orders').select('order_id').in('status', ['assigned', 'in_progress', 'correction_in_progress']).lt('assigned_time', todayStart).limit(500)
  if (!stale || stale.length === 0) return 0
  const reason = 'ระบบยกเลิกอัตโนมัติ: ค้างข้ามวัน · Auto-cancelled, carried over to a new day'
  let n = 0
  for (const { order_id } of stale) {
    const result = await unassignOrder(admin, order_id, { changedBy: null, reason })
    if (result.ok) n++
  }
  return n
}
