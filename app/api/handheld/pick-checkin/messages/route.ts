import { NextResponse } from 'next/server'
import { createAdminClient } from '@/lib/supabase/admin'

/**
 * Public, unauthenticated -- same trust model as the rest of /api/handheld/* (see
 * /api/handheld/picker-completions). The Handheld's own poll for "what hasn't this picker seen
 * yet", marking returned rows delivered in the same call so a message is shown once, not re-shown
 * on the next poll. Keyed on picker_id directly (no Check-in session -- removed, see
 * /api/handheld/pick-checkin's own comment). The authenticated side that actually sends a message
 * (Live Picking Monitor) is its OWN route, /api/pick-checkin/messages, kept out of this public path
 * on purpose -- same reasoning as /api/handheld/picker-completions being a separate route from
 * /api/picker-completions rather than a flag on it: this narrower, public surface must not widen to
 * include an authenticated action.
 */
export async function GET(request: Request) {
  const { searchParams } = new URL(request.url)
  const pickerId = searchParams.get('picker_id')
  if (!pickerId) return NextResponse.json({ error: 'picker_id ต้องระบุ' }, { status: 400 })

  const admin = createAdminClient()
  const { data: messages } = await admin.from('picker_messages').select('id, message, sent_at').eq('picker_id', pickerId).is('delivered_at', null).order('sent_at')
  if (messages && messages.length > 0) {
    await admin
      .from('picker_messages')
      .update({ delivered_at: new Date().toISOString() })
      .in(
        'id',
        messages.map((m) => m.id),
      )
  }
  return NextResponse.json({ messages: messages ?? [] })
}
