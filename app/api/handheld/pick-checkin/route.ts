import { NextResponse } from 'next/server'
import { createAdminClient } from '@/lib/supabase/admin'
import { getPickerActiveOrders } from '@/lib/queries/pickCompletion'

/**
 * Public, unauthenticated -- same trust model as /api/handheld/picker-completions (Pickers have no
 * login of their own, migration 0015). Scanning the employee code here both validates the Picker
 * and starts (or resumes) their Check-in session in one step -- there's no separate "scan order"
 * step: the picker already knows their orders from Work Assignment, and getPickerActiveOrders
 * returns every open one regardless of which assignment_batch it came from, so a round isn't tied
 * to one single batch id.
 *
 * POST { picker_id } -> { session, picker, orders }
 *   - picker not found / inactive -> 404/409
 *   - picker has zero open orders right now -> 409 (nothing to check in for)
 *   - already has an open session -> returned as-is (resume), not an error: the Handheld reloading
 *     mid-shift (or a second scan by habit) shouldn't start a second session or reset the timer.
 */
export async function POST(request: Request) {
  const { picker_id } = (await request.json().catch(() => ({}))) as { picker_id?: string }
  const pickerId = picker_id?.trim().toUpperCase()
  if (!pickerId) return NextResponse.json({ error: 'กรุณา scan รหัสพนักงาน' }, { status: 400 })

  const admin = createAdminClient()
  const { data: picker } = await admin.from('pickers').select('picker_id, name_en, name_th, active, warehouse_code').eq('picker_id', pickerId).maybeSingle()
  if (!picker) return NextResponse.json({ error: `ไม่พบรหัสพนักงาน ${pickerId} หรือรหัสนี้ไม่ใช่พนักงานหยิบสินค้า` }, { status: 404 })
  if (!picker.active) return NextResponse.json({ error: `${picker.name_th || picker.name_en} (${picker.picker_id}) ถูกปิดใช้งาน` }, { status: 409 })

  const orders = await getPickerActiveOrders(admin, picker.warehouse_code ?? '', pickerId)
  if (orders.length === 0) return NextResponse.json({ error: `${picker.name_th || picker.name_en} ยังไม่มีงานที่ได้รับมอบหมาย — Check-in ไม่ได้` }, { status: 409 })

  const { data: existing } = await admin.from('picker_checkin_sessions').select('session_id, started_at').eq('picker_id', pickerId).is('ended_at', null).maybeSingle()
  if (existing) return NextResponse.json({ session: existing, picker, orders })

  const { data: session, error } = await admin
    .from('picker_checkin_sessions')
    .insert({ picker_id: pickerId, warehouse_code: picker.warehouse_code })
    .select('session_id, started_at')
    .single()
  if (error || !session) return NextResponse.json({ error: 'Check-in ไม่สำเร็จ ลองใหม่อีกครั้ง' }, { status: 409 })

  return NextResponse.json({ session, picker, orders }, { status: 201 })
}
