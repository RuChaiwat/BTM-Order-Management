-- Pick stall-alert events: a persisted open/resolved record each time a checked-in Picker's GPS
-- position goes unmoved for at least picking.stall_alert_minutes (same trust/shape as pack_issues,
-- migration 0035), instead of the "!" mark being purely a live computation off picker_locations.
-- This is what lets Live Picking Monitor keep:
--   * a dedicated filter chip ("หยุดนิ่งเกิน X นาที") independent of the tile's own colour band,
--     which (as of this migration) comes from order_sla.* order-age instead of GPS stall time --
--     see src/lib/queries/pickMonitor.ts and src/lib/pickSlaBand.ts
--   * the "!" mark itself, shown while an event for that session is still 'open'
--   * a per-picker, per-day count that survives the event resolving (picker moves again) -- shown
--     on the tile and on Picker Productivity -- unlike the old pure-live computation, which forgot
--     a stall the instant the picker moved.
--
-- Opened/resolved by the location-ping route (app/api/handheld/pick-checkin/location), and force-
-- resolved when a session ends (src/lib/pickerCompletionActions.ts) so nothing is left dangling
-- 'open' once a session is gone.

create table pick_stall_events (
  event_id uuid primary key default gen_random_uuid(),
  session_id uuid not null references picker_checkin_sessions(session_id) on delete cascade,
  picker_id text not null references pickers(picker_id),
  warehouse_code text references warehouses(warehouse_code),
  status text not null default 'open' check (status in ('open', 'resolved')),
  started_at timestamptz not null,
  resolved_at timestamptz,
  created_at timestamptz not null default now()
);
-- At most one open stall event per session -- a later ping while still stalled extends the same
-- event instead of creating a duplicate.
create unique index uq_pick_stall_events_open on pick_stall_events(session_id) where status = 'open';
-- Per-picker, per-day counting (Live Picking Monitor's badge, Picker Productivity's column).
create index idx_pick_stall_events_picker_started on pick_stall_events(picker_id, started_at);

alter table pick_stall_events enable row level security;
create policy read_pick_stall_events on pick_stall_events for select using (auth_role() is not null);
