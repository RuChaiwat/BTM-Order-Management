import { TopBar } from '@/components/TopBar'
import { HandheldNav } from '@/components/handheld/HandheldNav'
import { createAdminClient } from '@/lib/supabase/admin'
import { getHandheldIdleMinutes } from '@/lib/handheld'
import { getSlaThresholds } from '@/lib/orderAlerts'
import { getPickMinDurationMinutes } from '@/lib/pickCheckin'

// Reads Configuration > Handheld / Picking SLA & Alerts / Pick Check-in on every load.
export const dynamic = 'force-dynamic'
import { PickCheckinBoard } from '@/components/pickCompletion/PickCheckinBoard'

/**
 * Deliberately public, unauthenticated page for a Picker's own Handheld device -- no
 * getSessionUser()/redirect here at all (see app/api/handheld/picker-completions for the matching
 * public API and the reasoning: Pickers have no login of their own, migration 0015). Lives
 * outside the (app) route group entirely, so it never picks up that layout's auth requirement or
 * its Sidebar -- the Sidebar was exactly what made the screen cramped on a Handheld's small
 * display. Reuses .app-shell/.app-main (global CSS, not scoped to (app)) to get the same
 * full-height column layout minus the nav rail this needs no Sidebar to render at all.
 *
 * A device is set up ONCE to always open this exact URL (bookmark/kiosk shortcut) -- the same
 * "configure the device once" pattern as Work Assignment's Chrome --kiosk-printing shortcut.
 *
 * Renders PickCheckinBoard, not the shared PickCompletionBoard: scanning an order one at a time,
 * the running colour timer and the 5-minute-minimum gate are all Handheld-only concepts (Pick
 * Check-in feature) that don't belong on the office-operated /pick-completion page, which still
 * uses PickCompletionBoard unchanged.
 */
export default async function HandheldPickCompletionPage() {
  const admin = createAdminClient()
  const [idleMinutes, sla, minDurationMinutes] = await Promise.all([getHandheldIdleMinutes(admin), getSlaThresholds(admin), getPickMinDurationMinutes(admin)])
  return (
    <div className="app-shell">
      <div className="app-main">
        <TopBar title="Pick Completion" subtitle="ปิดงานหยิบของฉัน">
          <HandheldNav idleMinutes={idleMinutes} />
        </TopBar>
        <PickCheckinBoard
          ageThresholds={{ warningMinutes: sla.pickWarningMinutes, overdueMinutes: sla.pickOverdueMinutes, criticalMinutes: sla.pickCriticalMinutes }}
          minDurationMinutes={minDurationMinutes}
        />
      </div>
    </div>
  )
}
