import { NextResponse } from 'next/server'
import { createAdminClient } from '@/lib/supabase/admin'
import { getSessionUser } from '@/lib/auth'
import { cancelStaleAssignments } from '@/lib/orderUnassign'

/** Daily, just after midnight Bangkok (vercel.json): unassign every Pick order still open from a
 * previous day -- no assignment carries over (client rule), mirrors pack-auto-cancel. Same as the
 * safety net that runs when a Picker scans their employee code on the Handheld or Live Picking
 * Monitor loads; see cancelStaleAssignments. */
export async function GET(request: Request) {
  // Public path (middleware): only a real, non-empty CRON_SECRET counts -- never "Bearer undefined".
  const secret = process.env.CRON_SECRET
  const isCron = !!secret && request.headers.get('authorization') === `Bearer ${secret}`
  if (!isCron) {
    const user = await getSessionUser()
    if (!user || user.role !== 'system_admin') return NextResponse.json({ error: 'กรุณาเข้าสู่ระบบ' }, { status: 401 })
  }
  const unassigned = await cancelStaleAssignments(createAdminClient())
  return NextResponse.json({ unassigned })
}
