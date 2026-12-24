import { NextResponse } from 'next/server'
import { requireRole } from '@/lib/auth'
import { createAdminClient } from '@/lib/supabase/admin'
import { unassignOrder } from '@/lib/orderUnassign'

/**
 * Admin-initiated recall from Pick Completion (office-only, never Handheld -- a Picker can't
 * choose this for themselves) or Live Picking Monitor's own Unassign action: a picker who can't
 * finish an order gets it pulled back to the pool for someone else, instead of it sitting on their
 * list forever. Same role set as Confirm Assignment, since this is that action's inverse. See
 * unassignOrder (src/lib/orderUnassign.ts) for the shared business rules (Consolidation Batch
 * guard, CAS, emptied-batch cancellation) -- also used by the daily stale-assignment cron.
 */
export async function POST(request: Request, { params }: { params: { orderId: string } }) {
  let caller
  try {
    caller = await requireRole(['system_admin', 'supervisor'])
  } catch (e) {
    return NextResponse.json({ error: (e as Error).message }, { status: 403 })
  }

  const admin = createAdminClient()
  const result = await unassignOrder(admin, params.orderId, { changedBy: caller.user_id, reason: 'Unassigned by admin' })
  if (!result.ok) return NextResponse.json({ error: result.error }, { status: result.httpStatus })
  return NextResponse.json({ status: 'new' })
}
