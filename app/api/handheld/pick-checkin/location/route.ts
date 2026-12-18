import { NextResponse } from 'next/server'
import { createAdminClient } from '@/lib/supabase/admin'
import { getPickStallSettings, stalledSince } from '@/lib/pickCheckin'

/**
 * Public, unauthenticated -- one GPS ping from a checked-in Picker's Handheld, sent every minute
 * while they still have open orders (see src/components/pickCompletion/PickCheckinBoard.tsx).
 * Silently no-ops (still 200) once the session has ended, since a stray ping can arrive just after
 * the last order was closed and the client's own interval hasn't cleared yet -- not worth
 * surfacing as an error on a screen the picker is already leaving.
 *
 * Also opens/resolves this session's pick_stall_events row (migration 0043) -- a persisted
 * open/resolved GPS-stall alert, separate from Live Picking Monitor's tile colour (which is now
 * order_sla-age based, not GPS-based -- see src/lib/queries/pickMonitor.ts). Opened the moment the
 * picker has stayed within picking.stall_distance_meters of their current position for at least
 * picking.stall_alert_minutes; resolved the moment they move far enough to break that.
 */
export async function POST(request: Request) {
  const body = (await request.json().catch(() => ({}))) as { session_id?: string; lat?: number; lng?: number; accuracy?: number }
  const { session_id, lat, lng, accuracy } = body
  if (!session_id || typeof lat !== 'number' || typeof lng !== 'number') {
    return NextResponse.json({ error: 'session_id, lat และ lng ต้องระบุ' }, { status: 400 })
  }

  const admin = createAdminClient()
  const { data: session } = await admin.from('picker_checkin_sessions').select('session_id, picker_id, warehouse_code, ended_at').eq('session_id', session_id).maybeSingle()
  if (!session) return NextResponse.json({ error: 'ไม่พบ Session นี้' }, { status: 404 })
  if (session.ended_at) return NextResponse.json({ ok: true, ended: true })

  await admin.from('picker_locations').insert({ session_id, picker_id: session.picker_id, lat, lng, accuracy_m: typeof accuracy === 'number' ? accuracy : null })

  const stall = await getPickStallSettings(admin)
  const { data: pings } = await admin.from('picker_locations').select('lat, lng, recorded_at, accuracy_m').eq('session_id', session_id).order('recorded_at')
  const since = stalledSince(pings ?? [], stall.stallDistanceMeters)
  const stalledMinutes = since ? (Date.now() - new Date(since).getTime()) / 60_000 : 0
  const { data: openEvent } = await admin.from('pick_stall_events').select('event_id').eq('session_id', session_id).eq('status', 'open').maybeSingle()
  if (stalledMinutes >= stall.stallAlertMinutes && !openEvent) {
    await admin.from('pick_stall_events').insert({ session_id, picker_id: session.picker_id, warehouse_code: session.warehouse_code, started_at: since })
  } else if (stalledMinutes < stall.stallAlertMinutes && openEvent) {
    await admin.from('pick_stall_events').update({ status: 'resolved', resolved_at: new Date().toISOString() }).eq('event_id', openEvent.event_id)
  }

  return NextResponse.json({ ok: true })
}
