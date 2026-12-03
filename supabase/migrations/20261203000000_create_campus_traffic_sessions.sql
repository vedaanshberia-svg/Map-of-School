-- Anonymous current-position records only; one row per active browser session.
-- No location trail or user identity is stored.
create table if not exists public.campus_traffic_sessions (
  session_id text primary key
    check (char_length(session_id) between 1 and 96),
  group_id text not null
    check (group_id in ('A', 'B', 'C')),
  lat double precision not null
    check (lat between -90 and 90),
  lng double precision not null
    check (lng between -180 and 180),
  accuracy double precision not null
    check (accuracy > 0 and accuracy <= 30),
  location_timestamp timestamptz not null,
  updated_at timestamptz not null default now()
);

create index if not exists campus_traffic_sessions_updated_at_idx
  on public.campus_traffic_sessions (updated_at);

alter table public.campus_traffic_sessions enable row level security;

-- The browser receives no table policy. Server-side service_role credentials only.
revoke all on table public.campus_traffic_sessions from anon, authenticated;
grant all on table public.campus_traffic_sessions to service_role;
