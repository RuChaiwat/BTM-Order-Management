/**
 * Shared red/yellow/green severity palette for order time-alerts (Warning/Overdue/Critical) and
 * zone/picker risk levels, used identically everywhere this app shows one of these states instead
 * of each screen defining its own copy — which had drifted at least once already (an "Overdue" KPI
 * tile used a distinct dark orange while its own Warning/Overdue/Critical badges and every other
 * page's Overdue used the same yellow as Warning). Overdue intentionally renders the SAME color as
 * Warning (one tier short of the full 3-level breakdown) everywhere a plain 3-color read is wanted.
 *
 * Not every orange/red in the app is one of these severities — e.g. Matching Dashboard's
 * "oversized single orders" action row is a size-threshold warning, a different concept that only
 * coincidentally used the same hex value in one place; it's intentionally NOT wired to this file.
 */
export const ALERT_COLOR: Record<'critical' | 'overdue' | 'warning', string> = {
  critical: '#DC2626',
  overdue: '#F59E0B',
  warning: '#F59E0B',
}

export const ALERT_LABEL_COLOR: Record<'critical' | 'overdue' | 'warning', string> = {
  critical: '#DC2626',
  overdue: '#B45309',
  warning: '#B45309',
}

export const ALERT_BADGE_TONE: Record<'critical' | 'overdue' | 'warning', string> = {
  critical: 'danger',
  overdue: 'warning',
  warning: 'warning',
}

/** Zone Status / Zone Dashboard's own red/yellow/green risk level (worst time-alert among active
 * orders in that zone). */
export const RISK_COLOR: Record<'red' | 'yellow' | 'green', string> = {
  red: '#DC2626',
  yellow: '#F59E0B',
  green: '#16A34A',
}

/** Picking order-age: full Warning/Overdue/Critical breakdown with a DISTINCT colour per level
 * (unlike ALERT_COLOR's collapsed 2-colour version) -- for a Pick tile that needs to read "just
 * went over" apart from "quite late" at a glance: Live Picking Monitor (src/lib/pickSlaBand.ts).
 * Operations Dashboard's "Picking and packing" card keeps its own local copy of these same hex
 * values (not switched to import this one -- out of scope, left as-is). */
export const PICK_AGE_COLOR: Record<'green' | 'yellow' | 'orange' | 'red', string> = {
  green: '#16A34A',
  yellow: '#F59E0B',
  orange: '#EA580C',
  red: '#DC2626',
}

/** Darker, legible-on-white label/value text companions to PICK_AGE_COLOR -- same role as
 * ALERT_LABEL_COLOR but kept genuinely distinct per level (not collapsed), for anywhere a Picking
 * KPI/badge needs to read "overdue" apart from "warning" instead of looking identical (Control
 * Tower's Warning/Overdue/Critical cards and Top Overdue Picks badge). */
export const PICK_AGE_LABEL_COLOR: Record<'yellow' | 'orange' | 'red', string> = {
  yellow: '#B45309',
  orange: '#9A3412',
  red: '#DC2626',
}

/** Pale row-highlight tints for the same bands -- one clear step apart from each other (unlike the
 * near-identical near-white triplet this replaced, which read as "all the same colour" at a
 * glance), for colouring a whole row/zone by its worst alert (Control Tower's Zone Overview). Not
 * for the Legend dot itself -- that wants PICK_AGE_COLOR's vivid version, same as every other
 * legend/chip in the app (see Legend.tsx's own doc comment). */
export const PICK_AGE_ROW_BG: Record<'yellow' | 'orange' | 'red', string> = {
  yellow: '#FEF3C7',
  orange: '#FFEDD5',
  red: '#FEE2E2',
}

/** Matching priority tiers (P1 highest match confidence -> P4 lowest). */
export const PRIORITY_COLOR: Record<string, string> = {
  P1: '#16A34A',
  P2: '#2563EB',
  P3: '#F59E0B',
  P4: '#DC2626',
}
