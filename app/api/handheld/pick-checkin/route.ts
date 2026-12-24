import { NextResponse } from 'next/server'
import { createAdminClient } from '@/lib/supabase/admin'
import { getPickerActiveOrders } from '@/lib/queries/pickCompletion'
import { cancelStaleAssignments } from '@/lib/orderUnassign'

/**
 * Public, unauthenticated -- same trust model as /api/handheld/picker-completions (Pickers have no
 * login of their own, migration 0015). Scanning the employee code here just validates the Picker
 * and looks up their open orders -- no "Check-in session" is created (removed: GPS-stall detection
 * was the only thing that needed a tracked session, and it was removed for being unreliable on
 * mobile location accuracy; Live Picking Monitor now reads directly off which pickers have an open
 * order, see src/lib/queries/pickMonitor.ts). There's no separate "scan order" step either: the
 * picker already knows their orders from Work Assignment, and getPickerActiveOrders returns every
 * open one regardless of which assignment_batch it came from, so a round isn't tied to one single
 * batch id.
 *
 * POST { picker_id } -> { picker, orders }
 *   - picker not found / inactive -> 404/409
 *   - picker has zero open orders right now -> 409 (nothing to show)
 */
export async function POST(request: Request) {
  const { picker_id } = (await request.json().catch(() => ({}))) as { picker_id?: string }
  const pickerId = picker_id?.trim().toUpperCase()
  if (!pickerId) return NextResponse.json({ error: 'กรุณา scan รหัสพนักงาน' }, { status: 400 })

  const admin = createAdminClient()
  // Safety net for the daily cron's loose timing (same pattern as cancelStalePackSessions) -- a
  // picker's own open-order list must never still include something that carried over from a
  // previous day uncancelled.
  await cancelStaleAssignments(admin)
  const { data: picker } = await admin.from('pickers').select('picker_id, name_en, name_th, active, warehouse_code').eq('picker_id', pickerId).maybeSingle()
  if (!picker) return NextResponse.json({ error: `ไม่พบรหัสพนักงาน ${pickerId} หรือรหัสนี้ไม่ใช่พนักงานหยิบสินค้า` }, { status: 404 })
  if (!picker.active) return NextResponse.json({ error: `${picker.name_th || picker.name_en} (${picker.picker_id}) ถูกปิดใช้งาน` }, { status: 409 })

  const orders = await getPickerActiveOrders(admin, picker.warehouse_code ?? '', pickerId)
  if (orders.length === 0) return NextResponse.json({ error: `${picker.name_th || picker.name_en} ยังไม่มีงานที่ได้รับมอบหมาย` }, { status: 409 })

  return NextResponse.json({ picker, orders })
}
