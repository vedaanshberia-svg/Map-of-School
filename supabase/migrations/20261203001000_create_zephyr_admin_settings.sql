-- Runtime-controlled event settings and capacities for existing mapped traffic zones.
-- Only the server's service_role key may read or write these tables.
create table if not exists public.zephyr_admin_settings (
  id integer primary key check (id = 1),
  event_date date,
  group_b_exploration_end_confirmed boolean not null default false,
  group_b_mime_end_minutes smallint,
  group_c_conflict_resolution text
    check (group_c_conflict_resolution in ('mime-then-dispersal', 'dispersal-only')),
  group_c_mime_end_minutes smallint,
  destination_arrival_radius_meters numeric(6,2)
    check (destination_arrival_radius_meters between 1 and 100),
  group_b_registration_x double precision,
  group_b_registration_z double precision,
  updated_at timestamptz not null default now(),
  check (
    (group_b_registration_x is null and group_b_registration_z is null) or
    (group_b_registration_x is not null and group_b_registration_z is not null)
  ),
  check (group_b_mime_end_minutes is null or group_b_mime_end_minutes between 730 and 745),
  check (group_c_mime_end_minutes is null or group_c_mime_end_minutes between 950 and 955)
);

create table if not exists public.campus_traffic_zone_settings (
  zone_id text primary key,
  capacity integer
    check (capacity is null or capacity between 1 and 100000),
  moderate_threshold_percent numeric(5,2) not null default 60
    check (moderate_threshold_percent between 1 and 99),
  high_threshold_percent numeric(5,2) not null default 85
    check (high_threshold_percent between 2 and 100),
  updated_at timestamptz not null default now(),
  check (high_threshold_percent > moderate_threshold_percent)
);

alter table public.zephyr_admin_settings enable row level security;
alter table public.campus_traffic_zone_settings enable row level security;

revoke all on table public.zephyr_admin_settings from anon, authenticated;
revoke all on table public.campus_traffic_zone_settings from anon, authenticated;
grant all on table public.zephyr_admin_settings to service_role;
grant all on table public.campus_traffic_zone_settings to service_role;
