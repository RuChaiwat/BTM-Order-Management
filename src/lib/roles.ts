import { NAV_GROUPS } from '../data/navigation'

// Role -> visible nav item ids, and display labels.
//
// §7's permission table is coarse (module-group level: "Order Consolidation: View/approve" etc.)
// and doesn't give a per-menu-item breakdown for every role. This derives a reasonable
// per-menu mapping from combining §7's role/module table with §15's own "Primary Users" column
// per menu item — a judgment call where the requirement doesn't spell out the exact matrix,
// flagged here rather than silently guessed. Action-level permission (view vs. edit vs. approve)
// is enforced separately, per screen, via `requireRole` in the relevant Route Handler.

// 'picker' is intentionally not a key here any more -- Pickers no longer have a login (see
// migration 0015), so no employees_users row can ever have this role again. 'planner_admin' is
// likewise retired (migration 0032) -- its permission set was nearly identical to 'supervisor'
// (every action-level requireRole() grouped them together except Cancel Order, which supervisor
// gained in the merge, and Reason Master/Picker Management/Configuration/Audit Trail, which
// planner_admin never had) and existing rows were migrated to 'supervisor'. Both are left out of
// these maps rather than kept as permanently-dead entries; the label may still appear in old
// audit_logs/status_history snapshots, which display the raw string regardless of this map.
export const ROLE_LABELS: Record<string, string> = {
  system_admin: 'System Admin',
  warehouse_manager: 'Warehouse Manager',
  supervisor: 'Supervisor (Pick)',
  pack_supervisor: 'Supervisor (Pack)',
  zone_controller: 'Zone Controller',
  viewer: 'Viewer',
}

// id 8 = Pick Completion (kept as an office/supervisor-operated screen for completing on a
// picker's behalf, now that pickers themselves never log in); id 16 = Admin Verification
// (office-only confirm/reject); id 17 = Picker Management (Admin-only picker CRUD); id 18 =
// Audit Trail (split out of Configuration, id 15 -- same roles as 15 kept access to it, since it
// was simply a card on that same page before); id 19 = Short/Damage/Expired Monitor (same roles as
// 12, Productivity -- it's the other Analytics menu item); id 20 = Print & Reprint (same roles as
// 7/8, Work Assignment/Pick Completion -- the two screens whose documents it reprints); id 13 =
// User Management, given to warehouse_manager (on top of system_admin) by explicit request --
// warehouse_manager can create/edit/deactivate any user EXCEPT a System Admin account, enforced by
// canManageUserRole() below both in the UI and in /api/users (the actual authority; the menu entry
// here only controls whether the link/page is reachable at all).
//
// 2026-11 client request: Supervisor no longer reaches User Management (13), Location Master (14),
// Configuration (15) or Audit Trail (18); Warehouse Manager no longer reaches Order Pool (2),
// Matching Analysis & Batch Review (4), Consolidation Pick Report (5), Consolidation History (6),
// Pick Completion (8), Admin Verification (16) or Print & Reprint (20). Pages enforce this via
// requireMenuAccess() (src/lib/pageAccess.ts), not just the sidebar, and the write APIs used only
// by those pages dropped the same roles.
//
// 2026-11 Packing module: 'pack_supervisor' (shown as "Supervisor (Pack)") sees ONLY the Packing
// Control menus (21-27: Packing Dashboard, Live Packing Monitor, Admin Pack Verify, Pack Issue
// Investigation, Packing Productivity, Pack Issue Dashboard, Pack Settings) and none of the
// Pick/Consolidation ones -- and the Pick-side 'supervisor' gets none of
// the Packing menus. The two never see each other's data. Since pack_supervisor can't open the
// Operations Dashboard (id 1), a blocked page sends each role to its own first menu instead
// (homePathForRole below). Warehouse Manager gets every Packing dashboard (21, 22 view-only, 25,
// 26) but none of the Packing action screens.
export const ROLE_MENU_ACCESS: Record<string, number[]> = {
  system_admin: [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20, 21, 22, 23, 24, 25, 26, 27, 28],
  pack_supervisor: [21, 22, 23, 24, 25, 26, 27],
  warehouse_manager: [1, 3, 9, 10, 11, 12, 13, 14, 15, 17, 18, 19, 21, 22, 25, 26, 28],
  supervisor: [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 16, 17, 19, 20, 28],
  zone_controller: [1, 3, 8, 9, 10, 11, 12, 19, 20],
  viewer: [1, 2, 3, 4, 5, 6, 9, 10, 11, 12, 16, 19],
}

export function canAccessMenuItem(role: string, navItemId: number): boolean {
  return ROLE_MENU_ACCESS[role]?.includes(navItemId) ?? false
}

/** Landing page for a role: the first menu item (in sidebar order) it can open. Every role but
 * pack_supervisor can open the Operations Dashboard, so for them this is still /dashboard. */
export function homePathForRole(role: string): string {
  for (const group of NAV_GROUPS) {
    for (const item of group.items) {
      if (item.path && canAccessMenuItem(role, item.id)) return item.path
    }
  }
  return '/dashboard'
}

/** A System Admin account can only be edited or deactivated by another System Admin -- every
 * other role can be edited/deactivated by whoever already has write access to User Management
 * (enforced separately, e.g. via requireRole in the API route). Check this both in the UI (to
 * hide/disable Edit/Deactivate) and in the API (the actual enforcement -- never trust the client
 * for this). */
export function canManageUserRole(actorRole: string, targetRole: string): boolean {
  if (targetRole === 'system_admin') return actorRole === 'system_admin'
  return true
}
