import { NextResponse } from 'next/server'
import { requireRole } from '@/lib/auth'
import { createAdminClient } from '@/lib/supabase/admin'

/**
 * Live Picking Monitor's "send a message to this Picker's Handheld" action. Same roles as Live
 * Packing Monitor's canCancel (system_admin, and the Pick-side analog of pack_supervisor --
 * 'supervisor', see src/lib/roles.ts). Delivered by the Handheld's own poll
 * (GET /api/handheld/pick-checkin/messages), not true push, so it can take up to that poll
 * interval to show up.
 */
export async function POST(request: Request) {
  let caller
  try {
    caller = await requireRole(['system_admin', 'supervisor'])
  } catch (e) {
    return NextResponse.json({ error: (e as Error).message }, { status: 403 })
  }

  const { picker_id, message } = (await request.json().catch(() => ({}))) as { picker_id?: string; message?: string }
  const text = message?.trim()
  if (!picker_id || !text) return NextResponse.json({ error: 'picker_id และข้อความต้องระบุ' }, { status: 400 })

  const admin = createAdminClient()
  const { data: session } = await admin.from('picker_checkin_sessions').select('session_id').eq('picker_id', picker_id).is('ended_at', null).maybeSingle()
  if (!session) return NextResponse.json({ error: 'Picker คนนี้ไม่ได้ Check-in อยู่ตอนนี้ — ส่งข้อความไม่ได้' }, { status: 409 })

  const { error } = await admin.from('picker_messages').insert({ session_id: session.session_id, picker_id, message: text.slice(0, 500), sent_by: caller.user_id })
  if (error) return NextResponse.json({ error: error.message }, { status: 400 })
  return NextResponse.json({ ok: true }, { status: 201 })
}
