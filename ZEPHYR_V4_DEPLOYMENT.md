# Zephyr V4 deployment and verification

## Parent URLs

- `/group-a` — Group A, green navigation.
- `/group-b` — Group B, red navigation.
- `/group-c` — Group C, blue navigation.

## Administrator URL

- `/admin-traffic` — password-protected aggregate traffic dashboard.
- No individual parent pointer, name, tracking ID, or location trail is rendered on this page.

## Required server secrets

Set these in the server hosting environment. Do not commit real secrets.

- `ADMIN_DASHBOARD_PASSWORD`: strong password for the traffic administrator.
- `ADMIN_SESSION_SECRET`: long, unique random signing secret.
- `SUPABASE_URL`: private Supabase project URL.
- `SUPABASE_SERVICE_ROLE_KEY`: private service-role key. Keep server-side only; never expose it as a Vite/browser variable.

The server uses single-process memory for traffic aggregation when Supabase credentials are absent. That mode is suitable only for a single server process and is labelled in the administrator dashboard. A shared Supabase store is required for multi-instance deployments.

## Apply database migrations

Apply both SQL files, in timestamp order, to the Supabase project:

1. `supabase/migrations/20261203000000_create_campus_traffic_sessions.sql`
2. `supabase/migrations/20261203001000_create_zephyr_admin_settings.sql`

The tables enable row-level security and grant access to the service role only. Browser clients never receive the service-role key.

## Configure the event before using automatic navigation

After the database migrations and admin secrets are configured, sign in at `/admin-traffic` and open **Administrator settings**.

Set:
- Event date (Indian Standard Time).
- Confirm Group B's exploration end is 12:00 PM only after the school confirms the timetable.
- Configure Group B Mime Show end between 12:10 PM and 12:25 PM before Group B dispersal can start.
- Resolve Group C's 3:50 PM Mime Show/dispersal conflict. If selecting Mime Show first, configure its end between 3:50 PM and 3:55 PM.
- Set the surveyed destination arrival radius in metres. Automatic arrival remains disabled until this value is configured.
- Adjust the Group B registration marker using its local map X/Z coordinates. The server only accepts positions within 3 metres of the existing walkway segments attached to the Simulation-pathway node.

A fresh GPS fix with reported horizontal accuracy of 3 metres or better and three consecutive readings inside the configured radius are required to confirm arrival. The browser/device may not be able to deliver 3-metre accuracy.

## Traffic-zone capacities

Open **Mapped zone capacity and traffic thresholds** on the administrator page.

Capacities and moderate/high thresholds are configurable for existing map-zone polygons and mapped building footprints. Blank capacity means the display uses relative device density adjusted by mapped zone area. Locations that share a single existing mapped polygon remain one traffic zone; the app deliberately does not invent sub-zone boundaries.

## Important physical-site checks

Before a live school event:
- Survey the custom-map-to-GPS transformation and campus geofence on the physical site.
- Confirm the Group B registration marker (the existing Simulation-pathway place) is exactly on the approved pathway.
- Confirm all configured zone capacities and thresholds with the school.
- Test current Android/iOS devices at the campus. GPS performance, compass availability, and 3-metre accuracy vary by hardware and environment.

No physical-campus survey or physical-device test is represented as completed by the repository CI checks.

## Automated checks

GitHub Actions runs:
- TypeScript type checking (`bun run lint`).
- Unit and deterministic stress tests (`bun run test`).
- Production build (`bun run build`).

These checks validate code behavior and compilation; they do not replace on-site GPS and route validation.
