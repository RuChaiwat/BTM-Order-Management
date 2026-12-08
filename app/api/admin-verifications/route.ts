import { NextResponse } from 'next/server'
import { dbErrorTh, orderStatusTh } from '@/lib/apiError'
import { requireRole } from '@/lib/auth'
import { createAdminClient } from '@/lib/supabase/admin'
import { writeAudit, writeStatusHistory } from '@/lib/audit'
import { getActiveConfig } from '@/lib/queries/config'
import { PACKING_ENABLED_KEY, PACKING_ENABLED_DEFAULT } from '@/lib/configCatalog'

interface LineInput {
  line_id: string
  picked_qty: number
  short_reason_code?: string | null
  remark?: string | null
}

/**
 * §12.3 Admin Verification redesign: the picker only reported a coarse result (§12.2 -- no
 * per-line detail), so Final Close now itemizes every order line here instead, checked against the
 * real WMS confirmation -- the same validation that used to live in the picker's own submission
 * (app/api/picker-completions/route.ts) before this redesign moved it to Admin. actual_pieces and
 * result are derived from `lines`, not trusted from the client, and become the order's authoritative
 * final numbers (superseding whatever the picker's own coarse completion guessed). Reject is
 * unchanged: no line detail needed, just a reason, and the order goes back for the picker to redo.
 */
export async function POST(request: Request) {
  let caller
  try {
    caller = await requireRole(['system_admin', 'supervisor'])
  } catch (e) {
    return NextResponse.json({ error: (e as Error).message }, { status: 403 })
  }

  const { order_id, decision, lines, reject_reason } = (await request.json()) as {
    order_id?: string
    decision?: 'final_close' | 'reject'
    lines?: LineInput[]
    reject_reason?: string
  }
  if (!order_id || !['final_close', 'reject'].includes(decision ?? '')) {
    return NextResponse.json({ error: 'ข้อมูลไม่ครบ: ต้องระบุ Order และผลการตรวจสอบ' }, { status: 400 })
  }
  if (decision === 'reject' && !reject_reason) {
    return NextResponse.json({ error: 'กรุณาระบุเหตุผลที่ Reject' }, { status: 400 })
  }

  const admin = createAdminClient()
  const { data: order } = await admin.from('orders').select('order_id, status').eq('order_id', order_id).single()
  if (!order) return NextResponse.json({ error: 'ไม่พบ Order นี้' }, { status: 404 })
  if (!['picker_completed_100', 'picker_completed_short'].includes(order.status)) {
    return NextResponse.json({ error: `Order นี้อยู่ในสถานะ "${orderStatusTh(order.status)}" ตรวจสอบได้เฉพาะ Order ที่ Picker ยืนยันเสร็จแล้ว` }, { status: 409 })
  }

  let newStatus: string
  let completionId: string | null = null
  let completionLines: { line_id: string; ordered_qty: number; picked_qty: number; is_short: boolean; short_reason_code: string | null; remark: string | null }[] = []
  let actualPieces = 0
  let result: '100_percent' | 'short' = '100_percent'

  if (decision === 'final_close') {
    if (!Array.isArray(lines) || lines.length === 0) {
      return NextResponse.json({ error: 'กรุณาระบุผลทุกรายการสินค้าก่อน Final Close' }, { status: 400 })
    }
    const { data: completion } = await admin.from('picker_completions').select('completion_id').eq('order_id', order_id).maybeSingle()
    if (!completion) return NextResponse.json({ error: 'ไม่พบข้อมูลการยืนยันหยิบของ Picker สำหรับ Order นี้' }, { status: 409 })
    completionId = completion.completion_id

    const { data: orderLines } = await admin.from('order_lines').select('line_id, qty').eq('order_id', order_id)
    const orderedQtyByLine = new Map((orderLines ?? []).map((l) => [l.line_id, Number(l.qty)]))
    if (orderedQtyByLine.size === 0) return NextResponse.json({ error: 'Order นี้ไม่มีรายการสินค้าให้ตรวจสอบ' }, { status: 409 })

    for (const line of lines) {
      const orderedQty = orderedQtyByLine.get(line.line_id)
      if (orderedQty === undefined) return NextResponse.json({ error: 'มีรายการสินค้าที่ไม่อยู่ใน Order นี้ กรุณารีเฟรชแล้วลองใหม่' }, { status: 400 })
      const pickedQty = Number(line.picked_qty)
      if (!Number.isFinite(pickedQty) || pickedQty < 0 || pickedQty > orderedQty) {
        return NextResponse.json({ error: `จำนวนที่หยิบต้องอยู่ระหว่าง 0 ถึง ${orderedQty} (จำนวนที่สั่ง)` }, { status: 400 })
      }
      const isShort = pickedQty < orderedQty
      if (isShort && !line.short_reason_code) {
        return NextResponse.json({ error: 'กรุณาเลือกเหตุผลของรายการที่หยิบไม่ครบ' }, { status: 400 })
      }
      completionLines.push({ line_id: line.line_id, ordered_qty: orderedQty, picked_qty: pickedQty, is_short: isShort, short_reason_code: isShort ? line.short_reason_code! : null, remark: line.remark ?? null })
    }
    if (completionLines.length !== orderedQtyByLine.size) {
      return NextResponse.json({ error: 'กรุณาระบุผลทุกรายการสินค้าก่อน Final Close' }, { status: 400 })
    }

    actualPieces = completionLines.reduce((s, l) => s + l.picked_qty, 0)
    result = completionLines.every((l) => !l.is_short) ? '100_percent' : 'short'
    newStatus = result === '100_percent' ? 'final_closed_100' : 'final_closed_short'
  } else {
    newStatus = 'correction_in_progress'
  }

  // Guarded on the exact status just read (compare-and-swap), and done BEFORE any of the writes
  // below -- so two Admins racing to verify the same order can't both proceed: whichever request
  // gets here first "locks" the order by flipping its status, and the second one matches zero rows
  // and stops immediately, instead of both writing (and clobbering each other's) picker_completion_
  // lines rows.
  // Final Close also drops the order into the Packing queue (migration 0035) -- same statement, so
  // an order can never be Final Closed without becoming packable -- unless Pack is turned off
  // (Configuration > Packing > Pack queue, e.g. a go-live phase with only Picking live yet), in
  // which case pack_status stays NULL, same as an order packed outside this system.
  const packingEnabled = ((await getActiveConfig(admin, [PACKING_ENABLED_KEY])).value(PACKING_ENABLED_KEY) ?? PACKING_ENABLED_DEFAULT) !== 'disabled'
  const orderPatch =
    decision === 'final_close'
      ? packingEnabled
        ? { status: newStatus, pack_status: 'pending', pack_ready_at: new Date().toISOString() }
        : { status: newStatus }
      : { status: newStatus }
  const { data: updatedOrder } = await admin.from('orders').update(orderPatch).eq('order_id', order_id).eq('status', order.status).select('order_id').maybeSingle()
  if (!updatedOrder) {
    return NextResponse.json({ error: 'Order นี้เพิ่งถูกตรวจสอบจากเครื่องอื่น กรุณารีเฟรชแล้วลองใหม่' }, { status: 409 })
  }

  if (decision === 'final_close' && completionId) {
    await admin.from('picker_completion_lines').delete().eq('completion_id', completionId)
    const { error: linesError } = await admin.from('picker_completion_lines').insert(completionLines.map((l) => ({ completion_id: completionId, ...l })))
    if (linesError) return NextResponse.json({ error: dbErrorTh(linesError) }, { status: 400 })

    await admin.from('picker_completions').update({ actual_pieces: actualPieces, result }).eq('completion_id', completionId)
  }

  const { error: verificationError } = await admin.from('admin_verifications').insert({
    order_id,
    admin_id: caller.user_id,
    decision,
    reject_reason: decision === 'reject' ? reject_reason : null,
  })
  if (verificationError) return NextResponse.json({ error: dbErrorTh(verificationError) }, { status: 400 })

  await writeStatusHistory(admin, { entityType: 'orders', entityId: order_id, oldStatus: order.status, newStatus, changedBy: caller.user_id, reason: reject_reason })
  await writeAudit(admin, { userId: caller.user_id, action: `admin_verification.${decision}`, entityType: 'orders', entityId: order_id, after: { newStatus, reject_reason } })

  return NextResponse.json({ status: newStatus })
}
