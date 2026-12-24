import { redirect } from 'next/navigation'
import { TopBar } from '@/components/TopBar'
import { AutoRefresh } from '@/components/AutoRefresh'
import { LivePickMonitor } from '@/components/pickMonitor/LivePickMonitor'
import { getSessionUser } from '@/lib/auth'
import { createAdminClient } from '@/lib/supabase/admin'
import { requireMenuAccess } from '@/lib/pageAccess'
import { getLivePickingMonitorData } from '@/lib/queries/pickMonitor'
import { getSlaThresholds } from '@/lib/orderAlerts'
import { getRefreshIntervalMs } from '@/lib/queries/config'
import { AUTO_REFRESH_KEYS } from '@/lib/configCatalog'
import { cancelStaleAssignments } from '@/lib/orderUnassign'

export const dynamic = 'force-dynamic'

export default async function PickMonitorPage() {
  const user = await getSessionUser()
  if (!user) redirect('/login')
  requireMenuAccess(user.role, 28)
  const admin = createAdminClient()
  const warehouseCode = user.warehouse_code ?? 'DC002'
  // Safety net for the daily cron's loose timing (same pattern as Live Packing Monitor's own
  // cancelStalePackSessions) -- must run before reading the monitor's own data below.
  await cancelStaleAssignments(admin)
  const [data, sla, refreshMs] = await Promise.all([
    getLivePickingMonitorData(admin, warehouseCode),
    getSlaThresholds(admin),
    getRefreshIntervalMs(admin, AUTO_REFRESH_KEYS.livePickingMonitor, 1),
  ])

  return (
    <>
      <AutoRefresh intervalMs={refreshMs} />
      <TopBar title="Live Picking Monitor" subtitle={`ติดตามการหยิบแบบเรียลไทม์ · ${warehouseCode}`} />
      <LivePickMonitor
        checkins={data.checkins}
        ageThresholds={{ warningMinutes: sla.pickWarningMinutes, overdueMinutes: sla.pickOverdueMinutes, criticalMinutes: sla.pickCriticalMinutes }}
        canManage={['system_admin', 'supervisor'].includes(user.role)}
      />
    </>
  )
}
