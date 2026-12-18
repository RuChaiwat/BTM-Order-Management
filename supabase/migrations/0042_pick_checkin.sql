-- Pick Check-in: a Picker scans their own employee code on the Handheld to start a check-in
-- session covering their whole currently-assigned round (every order still open for them, not
-- just one) -- same trust model as Pack's pack_sessions (migration 0035), but keyed on the
-- picker alone rather than picker+order+station, since a Pick round is often several orders
-- worked in any order the picker chooses (see src/lib/pickerCompletionActions.ts).
--
-- Design notes:
--   * No GPS table scoped to one order -- picker_locations hangs off the session, which already
--     spans every order in the round, so a location ping doesn't need to say which order it's
--     "for".
--   * Minimum-duration-before-closing (picking.min_duration_minutes, default 5) and GPS-stall
--     detection (picking.stall_alert_minutes/picking.stall_distance_meters) are both measured
--     against the SESSION's started_at / its location history, not per order -- see
--     src/lib/pickCheckin.ts.
--   * picker_messages is the admin -> Handheld channel (Live Picking Monitor "send a message"):
--     delivered by the Handheld polling for its own session's undelivered rows, the same
--     polling-not-push pattern already used for Pack Issue alerts.

create table picker_checkin_sessions (
  session_id uuid primary key default gen_random_uuid(),
  picker_id text not null references pickers(picker_id),
  warehouse_code text references warehouses(warehouse_code),
  started_at timestamptz not null default now(),
  ended_at timestamptz,
  created_at timestamptz not null default now()
);
-- At most one open check-in per picker -- a second scan of the same code resumes it (the API
-- treats "already has an open session" as success, not an error) rather than creating a duplicate.
create unique index uq_picker_checkin_sessions_open on picker_checkin_sessions(picker_id) where ended_at is null;
create index idx_picker_checkin_sessions_picker on picker_checkin_sessions(picker_id, started_at);

create table picker_locations (
  id uuid primary key default gen_random_uuid(),
  session_id uuid not null references picker_checkin_sessions(session_id) on delete cascade,
  picker_id text not null references pickers(picker_id),
  lat double precision not null,
  lng double precision not null,
  accuracy_m numeric,
  recorded_at timestamptz not null default now()
);
create index idx_picker_locations_session on picker_locations(session_id, recorded_at);

create table picker_messages (
  id uuid primary key default gen_random_uuid(),
  session_id uuid not null references picker_checkin_sessions(session_id) on delete cascade,
  picker_id text not null references pickers(picker_id),
  message text not null,
  sent_by text references employees_users(user_id),
  sent_at timestamptz not null default now(),
  delivered_at timestamptz
);
create index idx_picker_messages_session_undelivered on picker_messages(session_id) where delivered_at is null;

-- Same "any signed-in role can read, writes go through the service-role client" pattern as every
-- other operational table in this app (pack_sessions/pack_issues, 0035).
alter table picker_checkin_sessions enable row level security;
alter table picker_locations enable row level security;
alter table picker_messages enable row level security;
create policy read_picker_checkin_sessions on picker_checkin_sessions for select using (auth_role() is not null);
create policy read_picker_locations on picker_locations for select using (auth_role() is not null);
create policy read_picker_messages on picker_messages for select using (auth_role() is not null);
