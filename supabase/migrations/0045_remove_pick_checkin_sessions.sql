-- Remove the Pick Check-in "session" concept entirely. The only things that ever needed it --
-- GPS-stall detection (migration 0044) and the minimum-duration-before-closing gate -- are both
-- gone or re-anchored: the gate now checks the order's own assigned_time directly
-- (submitPickerCompletion), applying to any closure (Handheld or office) instead of only ones with
-- an open session. Live Picking Monitor now reads directly off which pickers have an open order
-- (src/lib/queries/pickMonitor.ts), not "who scanned in" -- so a picker shows up the moment Admin
-- assigns them work and drops off once their last open order closes, same effective behaviour as
-- Check-in/Check-out without a separate tracked session.
--
-- picker_messages (the Supervisor-to-Handheld message channel) stays, re-keyed on picker_id alone
-- instead of a session_id.

alter table picker_messages drop column session_id;
create index idx_picker_messages_picker_undelivered on picker_messages(picker_id) where delivered_at is null;

drop table if exists picker_checkin_sessions;
