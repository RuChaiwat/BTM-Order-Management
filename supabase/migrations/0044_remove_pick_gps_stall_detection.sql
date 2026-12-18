-- Remove GPS-based stall detection for Pick Check-in: real test data showed mobile location
-- accuracy (~15-30m) is the same scale as genuine in-aisle movement between pick locations
-- (bays ~2m apart, a row ~20m long), so it could not reliably tell "stalled" apart from "actively
-- picking nearby" and produced false alarms (Supervisor messaging a Picker who was working fine).
-- Live Picking Monitor's tile colour already comes from order_sla.* order age instead (migration
-- 0043's own redesign) and doesn't depend on any of this.
--
-- Drops both the alert-event table (0043) and the raw location-ping table (0042) -- nothing reads
-- picker_locations any more now that the Handheld has stopped sending pings (see
-- src/components/pickCompletion/PickCheckinBoard.tsx), so there is no remaining use for it either.
-- picker_checkin_sessions and picker_messages (Check-in itself, the Supervisor-to-Handheld
-- message channel) are untouched -- both still in use.

drop table if exists pick_stall_events;
drop table if exists picker_locations;

-- Orphaned Configuration rows for the two removed thresholds (picking.stall_alert_minutes,
-- picking.stall_distance_meters) -- no longer in the config catalog, so Configuration page would
-- otherwise keep storing stale values nothing reads.
delete from configuration where key in ('picking.stall_alert_minutes', 'picking.stall_distance_meters');
