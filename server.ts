import dotenv from 'dotenv';
dotenv.config();

import { createHmac, timingSafeEqual } from 'node:crypto';
import express from 'express';
import path from 'path';
import { fileURLToPath } from 'url';
import { createServer as createViteServer } from 'vite';
import { GoogleGenAI, Type } from '@google/genai';
import {
  CAMPUS_BUILDINGS,
  CAMPUS_ZONES,
  WALK_EDGES,
  WALK_NODES,
} from './src/data/campusGeometry';
import {
  computeCampusTrafficDensity,
  type CampusTrafficSnapshot,
  type TrafficLevel,
  type VisitorTelemetrySample,
} from './src/utils/trafficDensity';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const CAMPUS_LAT = 26.1041419;
const CAMPUS_LNG = 91.7183572;
const VISITOR_TTL_MS = 20_000;

function parsePositiveMeters(value: string | undefined): number | null {
  if (!value) return null;
  const parsed = Number(value.trim());
  return Number.isFinite(parsed) && parsed > 0 && parsed <= 100 ? parsed : null;
}

function parseClockMinutes(value: string | undefined): number | null {
  if (!value) return null;
  const match = /^(\d{1,2}):(\d{2})$/.exec(value.trim());
  if (!match) return null;
  const hour = Number(match[1]);
  const minute = Number(match[2]);
  if (!Number.isInteger(hour) || !Number.isInteger(minute) || hour > 23 || minute > 59) return null;
  return hour * 60 + minute;
}

const activeVisitors = new Map<string, VisitorTelemetrySample>();

interface SharedTrafficRow {
  session_id: string;
  group_id: 'A' | 'B' | 'C';
  lat: number;
  lng: number;
  accuracy: number;
  location_timestamp: string;
  updated_at: string;
}

function getSupabaseConfig(): { url: string; key: string } | null {
  const url = process.env.SUPABASE_URL?.replace(/\/$/, '');
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !key) return null;
  try {
    const parsed = new URL(url);
    if (parsed.protocol !== 'https:' && process.env.NODE_ENV === 'production') return null;
    return { url: parsed.origin, key };
  } catch {
    return null;
  }
}

const hasSharedTrafficStore = Boolean(getSupabaseConfig());

async function supabaseRequest(
  path: string,
  init: RequestInit = {},
): Promise<Response> {
  const config = getSupabaseConfig();
  if (!config) throw new Error('Shared traffic storage is not configured.');
  return fetch(`${config.url}/rest/v1/${path}`, {
    ...init,
    headers: {
      apikey: config.key,
      Authorization: `Bearer ${config.key}`,
      'Content-Type': 'application/json',
      ...init.headers,
    },
  });
}

async function saveTrafficSamples(samples: VisitorTelemetrySample[]): Promise<void> {
  if (samples.length === 0) return;
  const nowIso = new Date().toISOString();
  if (!hasSharedTrafficStore) {
    for (const sample of samples) activeVisitors.set(sample.sessionId, sample);
    return;
  }
  const rows: SharedTrafficRow[] = samples.map((sample) => ({
    session_id: sample.sessionId,
    group_id: sample.groupId ?? 'A',
    lat: sample.lat,
    lng: sample.lng,
    accuracy: sample.accuracy ?? 999,
    location_timestamp: new Date(sample.updatedAt).toISOString(),
    updated_at: nowIso,
  }));
  const response = await supabaseRequest('campus_traffic_sessions?on_conflict=session_id', {
    method: 'POST',
    headers: { Prefer: 'resolution=merge-duplicates,return=minimal' },
    body: JSON.stringify(rows),
  });
  if (!response.ok) {
    const detail = await response.text().catch(() => '');
    throw new Error(`Shared traffic storage write failed (${response.status}): ${detail.slice(0, 300)}`);
  }
}

async function removeTrafficSession(sessionId: string): Promise<void> {
  activeVisitors.delete(sessionId);
  if (!hasSharedTrafficStore) return;
  const response = await supabaseRequest(`campus_traffic_sessions?session_id=eq.${encodeURIComponent(sessionId)}`, {
    method: 'DELETE',
    headers: { Prefer: 'return=minimal' },
  });
  if (!response.ok) throw new Error(`Shared traffic storage delete failed (${response.status}).`);
}

async function readSharedTrafficSamples(now: number): Promise<VisitorTelemetrySample[]> {
  const cutoff = new Date(now - VISITOR_TTL_MS).toISOString();
  const response = await supabaseRequest(
    `campus_traffic_sessions?select=session_id,group_id,lat,lng,accuracy,location_timestamp,updated_at&updated_at=gte.${encodeURIComponent(cutoff)}`,
    { method: 'GET', headers: { 'Cache-Control': 'no-store' } },
  );
  if (!response.ok) {
    const detail = await response.text().catch(() => '');
    throw new Error(`Shared traffic storage read failed (${response.status}): ${detail.slice(0, 300)}`);
  }
  const rows = (await response.json()) as SharedTrafficRow[];
  return rows.flatMap((row) => {
    const updatedAt = new Date(row.updated_at).getTime();
    const locationTimestamp = new Date(row.location_timestamp).getTime();
    if (
      !row.session_id ||
      (row.group_id !== 'A' && row.group_id !== 'B' && row.group_id !== 'C') ||
      !Number.isFinite(row.lat) || Math.abs(row.lat) > 90 ||
      !Number.isFinite(row.lng) || Math.abs(row.lng) > 180 ||
      !Number.isFinite(row.accuracy) || row.accuracy <= 0 || row.accuracy > 30 ||
      !Number.isFinite(updatedAt) || now - updatedAt > VISITOR_TTL_MS ||
      !Number.isFinite(locationTimestamp) || Math.abs(now - locationTimestamp) > 15_000
    ) return [];
    return [{
      sessionId: row.session_id,
      groupId: row.group_id,
      lat: row.lat,
      lng: row.lng,
      accuracy: row.accuracy,
      updatedAt,
    }];
  });
}

async function pruneSharedTrafficSamples(now: number): Promise<void> {
  const cutoff = new Date(now - VISITOR_TTL_MS).toISOString();
  const response = await supabaseRequest(
    `campus_traffic_sessions?updated_at=lt.${encodeURIComponent(cutoff)}`,
    { method: 'DELETE', headers: { Prefer: 'return=minimal' } },
  );
  if (!response.ok) throw new Error(`Shared traffic storage cleanup failed (${response.status}).`);
}

interface ZephyrAdminSettings {
  event_date: string | null;
  group_b_exploration_end_confirmed: boolean;
  group_b_mime_end_minutes: number | null;
  group_c_conflict_resolution: 'mime-then-dispersal' | 'dispersal-only' | null;
  group_c_mime_end_minutes: number | null;
  destination_arrival_radius_meters: number | null;
  group_b_registration_x: number | null;
  group_b_registration_z: number | null;
}

interface TrafficZoneSetting {
  zone_id: string;
  capacity: number | null;
  moderate_threshold_percent: number;
  high_threshold_percent: number;
  updated_at?: string;
}

function isOnGroupBRegistrationPath(x: number, z: number): boolean {
  const point = { x, z };
  const edges = WALK_EDGES.filter(([fromId, toId]) => fromId === 'simPathway' || toId === 'simPathway');
  return edges.some(([fromId, toId]) => {
    const from = WALK_NODES[fromId]?.local;
    const to = WALK_NODES[toId]?.local;
    if (!from || !to) return false;
    const dx = to.x - from.x;
    const dz = to.z - from.z;
    const lengthSquared = dx * dx + dz * dz;
    const t = lengthSquared > 0
      ? Math.max(0, Math.min(1, ((point.x - from.x) * dx + (point.z - from.z) * dz) / lengthSquared))
      : 0;
    const nearestX = from.x + t * dx;
    const nearestZ = from.z + t * dz;
    return Math.hypot(point.x - nearestX, point.z - nearestZ) <= 3;
  });
}

function environmentZephyrSettings(): ZephyrAdminSettings {
  return {
    event_date: /^\d{4}-\d{2}-\d{2}$/.test(process.env.ZEPHYR_EVENT_DATE || '')
      ? process.env.ZEPHYR_EVENT_DATE as string
      : null,
    group_b_exploration_end_confirmed: process.env.ZEPHYR_GROUP_B_NOON_END_CONFIRMED === 'true',
    group_b_mime_end_minutes: parseClockMinutes(process.env.ZEPHYR_GROUP_B_MIME_END),
    group_c_conflict_resolution:
      process.env.ZEPHYR_GROUP_C_CONFLICT_RESOLUTION === 'mime-then-dispersal' ||
      process.env.ZEPHYR_GROUP_C_CONFLICT_RESOLUTION === 'dispersal-only'
        ? process.env.ZEPHYR_GROUP_C_CONFLICT_RESOLUTION
        : null,
    group_c_mime_end_minutes: parseClockMinutes(process.env.ZEPHYR_GROUP_C_MIME_END),
    destination_arrival_radius_meters: parsePositiveMeters(process.env.ZEPHYR_DESTINATION_ARRIVAL_RADIUS_METERS),
    group_b_registration_x: null,
    group_b_registration_z: null,
  };
}

async function readZephyrAdminSettings(): Promise<ZephyrAdminSettings> {
  const fallback = environmentZephyrSettings();
  if (!hasSharedTrafficStore) return fallback;
  const response = await supabaseRequest(
    'zephyr_admin_settings?select=event_date,group_b_exploration_end_confirmed,group_b_mime_end_minutes,group_c_conflict_resolution,group_c_mime_end_minutes,destination_arrival_radius_meters,group_b_registration_x,group_b_registration_z&id=eq.1',
    { method: 'GET', headers: { 'Cache-Control': 'no-store' } },
  );
  if (!response.ok) throw new Error('Could not read administrator settings.');
  const rows = (await response.json()) as Partial<ZephyrAdminSettings>[];
  const row = rows[0];
  return row ? { ...fallback, ...row } : fallback;
}

async function readTrafficZoneSettings(): Promise<TrafficZoneSetting[]> {
  if (!hasSharedTrafficStore) return [];
  const response = await supabaseRequest(
    'campus_traffic_zone_settings?select=zone_id,capacity,moderate_threshold_percent,high_threshold_percent,updated_at',
    { method: 'GET', headers: { 'Cache-Control': 'no-store' } },
  );
  if (!response.ok) throw new Error('Could not read campus traffic zone settings.');
  return (await response.json()) as TrafficZoneSetting[];
}

const SUPPORTED_TRAFFIC_ZONE_IDS = new Set([
  ...CAMPUS_ZONES.map((zone) => zone.id),
  ...CAMPUS_BUILDINGS.map((building) => 'building-' + building.id),
]);

const ADMIN_SESSION_COOKIE = 'zephyr_admin_session';
const ADMIN_SESSION_TTL_MS = 8 * 60 * 60 * 1000;
const adminLoginAttempts = new Map<string, { count: number; windowStartedAt: number }>();
const ADMIN_LOGIN_WINDOW_MS = 10 * 60 * 1000;
const ADMIN_LOGIN_MAX_ATTEMPTS = 5;

function safeStringEqual(a: string, b: string): boolean {
  const aBytes = Buffer.from(a);
  const bBytes = Buffer.from(b);
  return aBytes.length === bBytes.length && timingSafeEqual(aBytes, bBytes);
}

function signAdminExpiry(expiresAt: string): string {
  const secret = process.env.ADMIN_SESSION_SECRET || '';
  return createHmac('sha256', secret).update(expiresAt).digest('hex');
}

function hasAdminSession(req: express.Request): boolean {
  const header = req.headers.cookie || '';
  const match = header.split(';').map((part) => part.trim()).find((part) => part.startsWith(`${ADMIN_SESSION_COOKIE}=`));
  if (!match || !process.env.ADMIN_SESSION_SECRET) return false;
  let raw = '';
  try {
    raw = decodeURIComponent(match.slice(ADMIN_SESSION_COOKIE.length + 1));
  } catch {
    return false;
  }
  const [expiresAt, signature] = raw.split('.');
  if (!expiresAt || !signature || !/^\d+$/.test(expiresAt) || Number(expiresAt) <= Date.now()) return false;
  return safeStringEqual(signature, signAdminExpiry(expiresAt));
}

function requireAdmin(req: express.Request, res: express.Response, next: express.NextFunction) {
  if (!process.env.ADMIN_DASHBOARD_PASSWORD || !process.env.ADMIN_SESSION_SECRET) {
    res.status(503).json({ error: 'Admin authentication is not configured on this deployment.' });
    return;
  }
  if (!hasAdminSession(req)) {
    res.status(401).json({ error: 'Administrator authentication required.' });
    return;
  }
  next();
}

let cachedTrafficSnapshot: CampusTrafficSnapshot | null = null;
let cachedTrafficAt = 0;

function pruneStaleVisitors(now = Date.now()) {
  for (const [sid, sample] of activeVisitors.entries()) {
    if (now - sample.updatedAt > VISITOR_TTL_MS) {
      activeVisitors.delete(sid);
    }
  }
}

function getTrafficSnapshot(): CampusTrafficSnapshot {
  const now = Date.now();
  if (cachedTrafficSnapshot && now - cachedTrafficAt < 1800) {
    return cachedTrafficSnapshot;
  }
  pruneStaleVisitors(now);
  cachedTrafficSnapshot = computeCampusTrafficDensity(
    Array.from(activeVisitors.values()),
    now,
    VISITOR_TTL_MS,
  );
  cachedTrafficAt = now;
  return cachedTrafficSnapshot;
}

const app = express();
app.use(express.json({ limit: '12mb' }));

app.post('/api/telemetry/leave', async (req, res) => {
  const sessionId = typeof req.body?.sessionId === 'string' ? req.body.sessionId.trim() : '';
  if (!sessionId || sessionId.length > 96) {
    res.status(400).json({ error: 'A valid anonymous sessionId is required.' });
    return;
  }
  try {
    await removeTrafficSession(sessionId);
    cachedTrafficSnapshot = null;
    res.json({ ok: true });
  } catch {
    res.status(503).json({ error: 'Could not remove the location session from shared traffic storage.' });
  }
});

app.post('/api/telemetry/ping', async (req, res) => {
  const now = Date.now();
  const body = req.body as {
    sessionId?: unknown;
    lat?: unknown;
    lng?: unknown;
    accuracy?: unknown;
    groupId?: unknown;
    locationTimestamp?: unknown;
    samples?: unknown;
  };

  if (Array.isArray(body?.samples)) {
    const batch = body.samples.slice(0, 12_000);
    const accepted: VisitorTelemetrySample[] = [];
    for (const item of batch) {
      if (!item || typeof item !== 'object') continue;
      const rec = item as { sessionId?: unknown; lat?: unknown; lng?: unknown; accuracy?: unknown; groupId?: unknown; locationTimestamp?: unknown };
      if (
        typeof rec.sessionId === 'string' &&
        rec.sessionId.trim().length > 0 &&
        rec.sessionId.length <= 96 &&
        typeof rec.lat === 'number' &&
        Number.isFinite(rec.lat) &&
        typeof rec.lng === 'number' &&
        Number.isFinite(rec.lng) &&
        Math.abs(rec.lat) <= 90 && Math.abs(rec.lng) <= 180 &&
        typeof rec.accuracy === 'number' && Number.isFinite(rec.accuracy) && rec.accuracy > 0 && rec.accuracy <= 30 &&
        typeof rec.locationTimestamp === 'number' && Number.isFinite(rec.locationTimestamp) && Math.abs(now - rec.locationTimestamp) <= 15_000 &&
        (rec.groupId === 'A' || rec.groupId === 'B' || rec.groupId === 'C')
      ) {
        accepted.push({
          sessionId: rec.sessionId.trim(),
          lat: rec.lat,
          lng: rec.lng,
          groupId: rec.groupId as 'A' | 'B' | 'C',
          accuracy: rec.accuracy,
          updatedAt: now,
        });
      }
    }
    try {
      await saveTrafficSamples(accepted);
    } catch {
      res.status(503).json({ error: 'Shared traffic storage is unavailable; the location update was not recorded.' });
      return;
    }
    cachedTrafficSnapshot = null;
    pruneStaleVisitors(now);
    res.json({ ok: true, accepted: accepted.length, storage: hasSharedTrafficStore ? 'shared' : 'single-process' });
    return;
  }

  const sessionId = typeof body?.sessionId === 'string' ? body.sessionId.trim() : '';
  const lat = body?.lat;
  const lng = body?.lng;
  const accuracy = body?.accuracy;
  const groupId = body?.groupId;
  const locationTimestamp = body?.locationTimestamp;

  if (
    !sessionId ||
    sessionId.length > 96 ||
    typeof lat !== 'number' ||
    !Number.isFinite(lat) ||
    typeof lng !== 'number' ||
    !Number.isFinite(lng) ||
    Math.abs(lat) > 90 || Math.abs(lng) > 180 ||
    typeof accuracy !== 'number' || !Number.isFinite(accuracy) || accuracy <= 0 || accuracy > 30 ||
    typeof locationTimestamp !== 'number' || !Number.isFinite(locationTimestamp) || Math.abs(now - locationTimestamp) > 15_000 ||
    (groupId !== 'A' && groupId !== 'B' && groupId !== 'C')
  ) {
    res.status(400).json({ error: 'Valid sessionId, lat, and lng are required.' });
    return;
  }

  try {
    await saveTrafficSamples([{
      sessionId,
      lat,
      lng,
      groupId: groupId as 'A' | 'B' | 'C',
      accuracy,
      updatedAt: now,
    }]);
  } catch {
    res.status(503).json({ error: 'Shared traffic storage is unavailable; the location update was not recorded.' });
    return;
  }
  cachedTrafficSnapshot = null;
  if (!hasSharedTrafficStore && activeVisitors.size % 200 === 0) pruneStaleVisitors(now);
  res.json({ ok: true, storage: hasSharedTrafficStore ? 'shared' : 'single-process' });
});

app.get('/api/admin/session', (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  if (!process.env.ADMIN_DASHBOARD_PASSWORD || !process.env.ADMIN_SESSION_SECRET) {
    res.status(503).json({ authenticated: false, configured: false });
    return;
  }
  res.json({ authenticated: hasAdminSession(req), configured: true });
});

app.post('/api/admin/login', (req, res) => {
  const expectedPassword = process.env.ADMIN_DASHBOARD_PASSWORD || '';
  const secret = process.env.ADMIN_SESSION_SECRET || '';
  if (!expectedPassword || !secret) {
    res.status(503).json({ error: 'Admin authentication is not configured on this deployment.' });
    return;
  }
  const now = Date.now();
  const attemptKey = req.ip || req.socket.remoteAddress || 'unknown';
  const existingAttempt = adminLoginAttempts.get(attemptKey);
  const attempts = !existingAttempt || now - existingAttempt.windowStartedAt > ADMIN_LOGIN_WINDOW_MS
    ? { count: 0, windowStartedAt: now }
    : existingAttempt;
  if (attempts.count >= ADMIN_LOGIN_MAX_ATTEMPTS) {
    res.status(429).json({ error: 'Too many sign-in attempts. Try again later.' });
    return;
  }
  const supplied = typeof req.body?.password === 'string' ? req.body.password : '';
  if (!supplied || !safeStringEqual(supplied, expectedPassword)) {
    attempts.count += 1;
    adminLoginAttempts.set(attemptKey, attempts);
    res.status(401).json({ error: 'Incorrect administrator password.' });
    return;
  }
  adminLoginAttempts.delete(attemptKey);
  const expiresAt = String(Date.now() + ADMIN_SESSION_TTL_MS);
  const signed = `${expiresAt}.${signAdminExpiry(expiresAt)}`;
  const secure = (process.env.APP_URL || '').startsWith('https://') || process.env.NODE_ENV === 'production';
  res.setHeader('Set-Cookie', `${ADMIN_SESSION_COOKIE}=${encodeURIComponent(signed)}; HttpOnly; Path=/; SameSite=Strict; Max-Age=${Math.floor(ADMIN_SESSION_TTL_MS / 1000)}${secure ? '; Secure' : ''}`);
  res.json({ authenticated: true });
});

app.post('/api/admin/logout', (_req, res) => {
  res.setHeader('Set-Cookie', `${ADMIN_SESSION_COOKIE}=; HttpOnly; Path=/; SameSite=Strict; Max-Age=0`);
  res.json({ authenticated: false });
});

app.get('/api/admin/traffic', requireAdmin, async (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  const rawFilter = typeof req.query.group === 'string' ? req.query.group : 'all';
  const groupFilter = rawFilter === 'A' || rawFilter === 'B' || rawFilter === 'C' ? rawFilter : 'all';
  const now = Date.now();
  try {
    const samples = hasSharedTrafficStore
      ? await readSharedTrafficSamples(now)
      : (pruneStaleVisitors(now), Array.from(activeVisitors.values()));
    const zoneSettings = hasSharedTrafficStore
      ? await readTrafficZoneSettings().catch(() => [])
      : [];
    if (hasSharedTrafficStore) await pruneSharedTrafficSamples(now);
    const byZoneId = new Map(zoneSettings.map((setting) => [setting.zone_id, setting]));
    const snapshot = computeCampusTrafficDensity(samples, now, VISITOR_TTL_MS, groupFilter);
    const zones = snapshot.zones.map((zone) => {
      const setting = byZoneId.get(zone.zoneId);
      if (!setting || !setting.capacity) return zone;
      const occupancyPercentage = (zone.visitorCount / setting.capacity) * 100;
      const trafficLevel: TrafficLevel = occupancyPercentage >= setting.high_threshold_percent
        ? 'red'
        : occupancyPercentage >= setting.moderate_threshold_percent
          ? 'yellow'
          : 'blue';
      return {
        ...zone,
        configuredCapacity: setting.capacity,
        occupancyPercentage: Number(occupancyPercentage.toFixed(1)),
        trafficLevel,
        classificationSource: 'configured-capacity' as const,
        moderateThresholdPercent: setting.moderate_threshold_percent,
        highThresholdPercent: setting.high_threshold_percent,
      };
    });
    const result: CampusTrafficSnapshot & { storageMode: 'shared-database' | 'single-process-memory' } = {
      ...snapshot,
      zones,
      storageMode: hasSharedTrafficStore ? 'shared-database' : 'single-process-memory',
    };
    res.json(result);
  } catch {
    res.status(503).json({ error: 'The traffic data store is temporarily unavailable. The dashboard is not showing stale or partial totals.' });
  }
});

app.get('/api/config', async (_req, res) => {
  const mapsApiKey =
    process.env.VITE_GOOGLE_MAPS_API_KEY || process.env.GOOGLE_MAPS_API_KEY || '';
  try {
    const settings = await readZephyrAdminSettings();
    res.setHeader('Cache-Control', 'no-store');
    res.json({
      campusCenter: { lat: CAMPUS_LAT, lng: CAMPUS_LNG },
      mapsApiKey,
      hasMapsApiKey: Boolean(mapsApiKey && mapsApiKey !== 'MY_GOOGLE_MAPS_API_KEY'),
      zephyrEventDate: settings.event_date,
      groupBExplorationEndConfirmed: settings.group_b_exploration_end_confirmed,
      groupCMimeAndDispersalResolution: settings.group_c_conflict_resolution,
      groupBMimeEndMinutes: settings.group_b_mime_end_minutes,
      groupCMimeEndMinutes: settings.group_c_mime_end_minutes,
      arrivalRadiusMeters: settings.destination_arrival_radius_meters,
      groupBRegistrationLocalX: settings.group_b_registration_x,
      groupBRegistrationLocalZ: settings.group_b_registration_z,
      hasSharedTrafficStore,
    });
  } catch {
    res.status(503).json({ error: 'The administrator settings service is temporarily unavailable.' });
  }
});

app.get('/api/admin/settings', requireAdmin, async (_req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  try {
    const settings = await readZephyrAdminSettings();
    res.json({
      storageConfigured: hasSharedTrafficStore,
      settings: {
        eventDate: settings.event_date,
        groupBExplorationEndConfirmed: settings.group_b_exploration_end_confirmed,
        groupBMimeEndMinutes: settings.group_b_mime_end_minutes,
        groupCMimeAndDispersalResolution: settings.group_c_conflict_resolution,
        groupCMimeEndMinutes: settings.group_c_mime_end_minutes,
        arrivalRadiusMeters: settings.destination_arrival_radius_meters,
        groupBRegistrationLocalX: settings.group_b_registration_x,
        groupBRegistrationLocalZ: settings.group_b_registration_z,
      },
    });
  } catch {
    res.status(503).json({ error: 'Could not read administrator settings.' });
  }
});

app.post('/api/admin/settings', requireAdmin, async (req, res) => {
  if (!hasSharedTrafficStore) {
    res.status(503).json({ error: 'Connect the shared private database before saving administrator settings.' });
    return;
  }
  const body = req.body ?? {};
  const eventDate = body.eventDate === '' || body.eventDate === null ? null : body.eventDate;
  const groupBConfirmed = body.groupBExplorationEndConfirmed;
  const groupBMimeEnd = body.groupBMimeEndMinutes === '' || body.groupBMimeEndMinutes === null
    ? null : Number(body.groupBMimeEndMinutes);
  const groupCResolution = body.groupCMimeAndDispersalResolution === '' || body.groupCMimeAndDispersalResolution === null
    ? null : body.groupCMimeAndDispersalResolution;
  const groupCMimeEnd = body.groupCMimeEndMinutes === '' || body.groupCMimeEndMinutes === null
    ? null : Number(body.groupCMimeEndMinutes);
  const arrivalRadius = body.arrivalRadiusMeters === '' || body.arrivalRadiusMeters === null
    ? null : Number(body.arrivalRadiusMeters);
  const registrationX = body.groupBRegistrationLocalX === '' || body.groupBRegistrationLocalX === null
    ? null : Number(body.groupBRegistrationLocalX);
  const registrationZ = body.groupBRegistrationLocalZ === '' || body.groupBRegistrationLocalZ === null
    ? null : Number(body.groupBRegistrationLocalZ);

  const parsedEventDate = typeof eventDate === 'string'
    ? new Date(eventDate + 'T00:00:00.000Z')
    : null;
  const validDate = eventDate === null ||
    (typeof eventDate === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(eventDate) &&
      parsedEventDate !== null && Number.isFinite(parsedEventDate.getTime()) &&
      parsedEventDate.toISOString().slice(0, 10) === eventDate);
  const validGroupBMime = groupBMimeEnd === null ||
    (Number.isInteger(groupBMimeEnd) && groupBMimeEnd >= 730 && groupBMimeEnd <= 745);
  const validGroupCResolution = groupCResolution === null ||
    groupCResolution === 'mime-then-dispersal' || groupCResolution === 'dispersal-only';
  const validGroupCMime = groupCMimeEnd === null ||
    (Number.isInteger(groupCMimeEnd) && groupCMimeEnd >= 950 && groupCMimeEnd <= 955);
  const validRadius = arrivalRadius === null ||
    (Number.isFinite(arrivalRadius) && arrivalRadius >= 1 && arrivalRadius <= 100);
  const validRegistrationCoordinates =
    (registrationX === null && registrationZ === null) ||
    (typeof registrationX === 'number' && Number.isFinite(registrationX) &&
      typeof registrationZ === 'number' && Number.isFinite(registrationZ) &&
      isOnGroupBRegistrationPath(registrationX, registrationZ));

  if (
    !validDate ||
    typeof groupBConfirmed !== 'boolean' ||
    !validGroupBMime ||
    !validGroupCResolution ||
    !validGroupCMime ||
    !validRadius ||
    !validRegistrationCoordinates ||
    (groupCResolution === 'mime-then-dispersal' && groupCMimeEnd === null)
  ) {
    res.status(400).json({ error: 'One or more administrator settings are invalid or incomplete.' });
    return;
  }

  const row = {
    id: 1,
    event_date: eventDate,
    group_b_exploration_end_confirmed: groupBConfirmed,
    group_b_mime_end_minutes: groupBMimeEnd,
    group_c_conflict_resolution: groupCResolution,
    group_c_mime_end_minutes: groupCMimeEnd,
    destination_arrival_radius_meters: arrivalRadius,
    group_b_registration_x: registrationX,
    group_b_registration_z: registrationZ,
    updated_at: new Date().toISOString(),
  };
  try {
    const response = await supabaseRequest('zephyr_admin_settings?on_conflict=id', {
      method: 'POST',
      headers: { Prefer: 'resolution=merge-duplicates,return=representation' },
      body: JSON.stringify(row),
    });
    if (!response.ok) {
      res.status(503).json({ error: 'Could not save administrator settings to the shared database.' });
      return;
    }
    res.json({ saved: true, settings: row });
  } catch {
    res.status(503).json({ error: 'Could not contact shared administrator settings storage.' });
  }
});

app.get('/api/admin/zone-settings', requireAdmin, async (_req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  if (!hasSharedTrafficStore) {
    res.status(503).json({ error: 'A shared database is required to configure campus-zone capacity.' });
    return;
  }
  try {
    res.json({ settings: await readTrafficZoneSettings() });
  } catch {
    res.status(503).json({ error: 'Could not read traffic-zone settings.' });
  }
});

app.post('/api/admin/zone-settings', requireAdmin, async (req, res) => {
  if (!hasSharedTrafficStore) {
    res.status(503).json({ error: 'Connect the shared private database before saving traffic-zone settings.' });
    return;
  }
  if (!Array.isArray(req.body?.settings) || req.body.settings.length > SUPPORTED_TRAFFIC_ZONE_IDS.size) {
    res.status(400).json({ error: 'A valid bounded traffic-zone settings list is required.' });
    return;
  }
  const rows: TrafficZoneSetting[] = [];
  for (const item of req.body.settings) {
    const zoneId = typeof item?.zoneId === 'string' ? item.zoneId : '';
    const capacity = item?.capacity === '' || item?.capacity === null ? null : Number(item?.capacity);
    const moderate = Number(item?.moderateThresholdPercent ?? 60);
    const high = Number(item?.highThresholdPercent ?? 85);
    if (
      !SUPPORTED_TRAFFIC_ZONE_IDS.has(zoneId) ||
      (capacity !== null && (!Number.isInteger(capacity) || capacity < 1 || capacity > 100000)) ||
      !Number.isFinite(moderate) || moderate < 1 || moderate >= 99 ||
      !Number.isFinite(high) || high <= moderate || high > 100
    ) {
      res.status(400).json({ error: `Invalid capacity or thresholds for zone ${zoneId || '(unknown)'}.` });
      return;
    }
    rows.push({
      zone_id: zoneId,
      capacity,
      moderate_threshold_percent: moderate,
      high_threshold_percent: high,
      updated_at: new Date().toISOString(),
    });
  }
  try {
    const response = await supabaseRequest('campus_traffic_zone_settings?on_conflict=zone_id', {
      method: 'POST',
      headers: { Prefer: 'resolution=merge-duplicates,return=minimal' },
      body: JSON.stringify(rows),
    });
    if (!response.ok) {
      res.status(503).json({ error: 'Could not save traffic-zone settings.' });
      return;
    }
    res.json({ saved: true, zonesUpdated: rows.length });
  } catch {
    res.status(503).json({ error: 'Could not contact shared traffic-zone storage.' });
  }
});

app.post('/api/campus/transcribe', async (req, res) => {
  const audioBase64 = typeof req.body?.audioBase64 === 'string' ? req.body.audioBase64.trim() : '';
  const rawMimeType = typeof req.body?.mimeType === 'string' ? req.body.mimeType.trim() : 'audio/webm';
  const mimeType = rawMimeType.split(';')[0] || 'audio/webm';

  if (!audioBase64) {
    res.status(400).json({ error: 'Audio recording payload is required.' });
    return;
  }

  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey || apiKey === 'MY_GEMINI_API_KEY') {
    res.status(503).json({ error: 'Voice transcription service is not configured.' });
    return;
  }

  try {
    const ai = new GoogleGenAI({
      apiKey,
      httpOptions: {
        headers: {
          'User-Agent': 'aistudio-build',
        },
      },
    });
    const response = await ai.models.generateContent({
      model: 'gemini-3.5-transcribe',
      contents: [
        {
          inlineData: {
            mimeType,
            data: audioBase64,
          },
        },
        {
          text: 'Transcribe this visitor question about the Sanskriti The Gurukul Zephyr 2026 campus map clearly and concisely. Output only the spoken words.',
        },
      ],
    });
    const transcript = (response.text ?? '').trim();
    res.json({ transcript });
  } catch (err) {
    res.status(502).json({
      error: err instanceof Error ? err.message : 'Unable to transcribe audio right now.',
    });
  }
});

const CAMPUS_PLACES_DIRECTORY = [
  {
    id: 'spot-food-stalls',
    name: 'Food Stalls',
    keywords: ['food', 'stalls', 'food court', 'snacks', 'eat', 'old block', 'courtyard'],
    summary:
      'Food Stalls are inside the Old Academic Block courtyard on the east bay. Enter from the right/east side doorway onto the Food Court beside the Puppet Show platform.',
  },
  {
    id: 'spot-puppet-show',
    name: 'Puppet Show',
    keywords: ['puppet', 'puppet show', 'platform', 'elevated'],
    summary:
      'The Puppet Show is staged on an elevated open-air wooden platform inside the Old Academic Block courtyard right beside the Food Stalls.',
  },
  {
    id: 'spot-food-trucks',
    name: 'Food Truck Buses',
    keywords: ['truck', 'trucks', 'bus', 'buses', 'food truck'],
    summary:
      'Food Truck Buses are parked inside the Old Academic Block west courtyard bay beside the Puppet Show platform.',
  },
  {
    id: 'spot-thrift-store',
    name: 'Thrift Store',
    keywords: ['thrift', 'shop', 'store', 'basketball', 'court'],
    summary:
      'The Thrift Store is hosted on the Basketball Court on the north side, directly opposite Live Music and Simulation Area on the Gray Plaza.',
  },
  {
    id: 'spot-live-music',
    name: 'Live Music',
    keywords: ['live music', 'music', 'band', 'acoustic', 'singing'],
    summary:
      'Live Music is hosted on the east side of the Gray Concrete Plaza beside the Simulation Area and opposite the Thrift Store.',
  },
  {
    id: 'spot-simulation',
    name: 'Simulation Area (Gray Plaza)',
    keywords: ['gray plaza', 'cement', 'simulation plaza', 'simulation', 'vr', 'tech'],
    summary:
      'Simulation Area (Gray Plaza) occupies the west side of the long gray concrete plaza beside Live Music, between Old Academic Block and the Central Garden.',
  },
  {
    id: 'spot-simulation-pathway',
    name: 'Simulation Area (Block Pathway)',
    keywords: ['simulation', 'sim', 'pathway', 'between', 'old block', 'auditorium'],
    summary:
      'The second Simulation Area sits along the widened pathway between the Old Academic Block and the Auditorium Wing, right beside the Old Block side entry corridor.',
  },
  {
    id: 'spot-dark-room',
    name: 'Dark Room',
    keywords: ['dark room', 'darkroom', 'dark', 'long building', 'block c'],
    summary:
      'The Dark Room is at the front gate path of the long wing (Block C) right next to the Auditorium Wing along the south-central promenade.',
  },
  {
    id: 'spot-art-gallery',
    name: 'Art Gallery Walk',
    keywords: ['art', 'gallery', 'walk', 'painting', 'easel', 'bamboo', 'bamboo garden', 'wet garden'],
    summary:
      'Art Gallery Walk connects the open right pathway beside Registration Desk (Yoga Pavilion) along the north gallery corridor straight into the Bamboo Garden half of the Central Garden.',
  },
  {
    id: 'spot-registration-desk',
    name: 'Registration Desk',
    keywords: ['registration', 'register', 'desk', 'check-in', 'checkin', 'yoga', 'pavilion'],
    summary:
      'The Registration Desk is at the pillared Yoga Pavilion between the Central Garden and the Mime Show football field. Parents should follow only the registration destination assigned to their group URL.',
  },
  {
    id: 'spot-ensemble',
    name: 'Mime Show',
    keywords: ['mime', 'mime show', 'zephyr', 'stage', 'football', 'field', 'pitch'],
    summary:
      'The Mime Show takes place on the Main Stage built right at the midfield center of the Football Field facing Main Gate.',
  },
  {
    id: 'spot-auditorium',
    name: 'Auditorium',
    keywords: ['auditorium', 'stage show', 'new building', 'new block', 'hall'],
    summary:
      'The Auditorium is inside the southern Auditorium Wing (entered from the east doorway) for the late-morning stage show.',
  },
  {
    id: 'spot-parking',
    name: 'Dispersal Area',
    keywords: ['dispersal', 'dispersal area', 'exit', 'parking', 'pickup', 'south driveway'],
    summary:
      'The Dispersal Area is the clear open-air pickup bay along the south campus driveway in front of Block C and Block D (with zero parked cars).',
  },
];

function buildLocalMapOnlyReply(
  query: string,
  gpsSummary: string,
): { answer: string; suggestedPlaceId: string | null } {
  const q = query.toLowerCase();
  if (/(creator|creators|made this|who built|kairav|vedaansh|class 8)/.test(q)) {
    return {
      answer:
        'This Zephyr 2026 campus map was created by Kairav Agarwal and Vedaansh Beria, Class 8 students of Sanskriti Gurukul.',
      suggestedPlaceId: null,
    };
  }
  if (/(gps|where am i|my location|current position|distance|accuracy|coordinates|campus)/.test(q)) {
    return {
      answer: `${gpsSummary} Ask for any venue (Food Stalls, Puppet Show, Food Truck Buses, Thrift Store, Live Music, Simulation Area, Dark Room, Art Gallery Walk, Registration Desk, Mime Show, Auditorium, or Dispersal Area) to get walking directions.`,
      suggestedPlaceId: null,
    };
  }
  if (/(wet garden|wetland|wet forest|bamboo|garden|half)/.test(q)) {
    return {
      answer:
        'The Central Garden is divided breadth-wise into the Bamboo Garden with Art Gallery Walk and the marshy Wetland / Wet Garden (with no artwork).',
      suggestedPlaceId: 'spot-art-gallery',
    };
  }
  if (/(simulation)/.test(q)) {
    const isPathway = /(pathway|old|auditorium|between)/.test(q);
    return {
      answer:
        'There are two Simulation Area locations on this map: Simulation Area (Gray Plaza) beside Live Music, and Simulation Area (Block Pathway) between the Old Academic Block and the Auditorium Wing.',
      suggestedPlaceId: isPathway ? 'spot-simulation-pathway' : 'spot-simulation',
    };
  }
  for (const spot of CAMPUS_PLACES_DIRECTORY) {
    if (spot.keywords.some((kw) => q.includes(kw))) {
      return {
        answer: `${spot.summary} ${gpsSummary}`,
        suggestedPlaceId: spot.id,
      };
    }
  }
  if (/(yoga|car|gate|block|auditorium|old block|schedule|time)/.test(q)) {
    return {
      answer:
        'The event timetable and exploration order are specific to your parent group URL. Open /group-a, /group-b, or /group-c to see the assigned colour, registration point, and live schedule. Ambiguous timetable entries remain blocked until an administrator confirms them.',
      suggestedPlaceId: 'spot-registration-desk',
    };
  }
  return {
    answer:
      'I can only answer questions about the Sanskriti The Gurukul Zephyr 2026 campus map, its venues (Mime Show, Art Gallery Walk, Thrift Store, Live Music, Simulation Areas, Food Stalls, Puppet Show, Dark Room, Auditorium, Registration Desk, Dispersal Area), its creators, and your live GPS location and routes here.',
    suggestedPlaceId: null,
  };
}

app.post('/api/campus/ask', async (req, res) => {
  const rawPrompt = typeof req.body?.query === 'string' ? req.body.query.trim() : '';
  if (!rawPrompt) {
    res.status(400).json({ error: 'Query is required.' });
    return;
  }

  const lat =
    typeof req.body?.lat === 'number' && Number.isFinite(req.body.lat)
      ? req.body.lat
      : CAMPUS_LAT;
  const lng =
    typeof req.body?.lng === 'number' && Number.isFinite(req.body.lng)
      ? req.body.lng
      : CAMPUS_LNG;
  const onCampus = Boolean(req.body?.onCampus);
  const currentLocationLabel =
    typeof req.body?.currentLocationLabel === 'string' && req.body.currentLocationLabel.trim()
      ? req.body.currentLocationLabel.trim()
      : onCampus
        ? 'Inside Sanskriti The Gurukul Campus'
        : 'Outside campus boundary (default route starts from Main Gate)';
  const accuracyMeters =
    typeof req.body?.accuracyMeters === 'number' && Number.isFinite(req.body.accuracyMeters)
      ? Math.round(req.body.accuracyMeters)
      : null;
  const distanceToCampusMeters =
    typeof req.body?.distanceToCampusMeters === 'number' &&
    Number.isFinite(req.body.distanceToCampusMeters)
      ? Math.round(req.body.distanceToCampusMeters)
      : null;

  const history = Array.isArray(req.body?.history)
    ? req.body.history
        .slice(-6)
        .filter(
          (m: unknown): m is { role: string; text: string } =>
            Boolean(m) &&
            typeof (m as { role?: unknown }).role === 'string' &&
            typeof (m as { text?: unknown }).text === 'string',
        )
        .map(
          (m: { role: string; text: string }) =>
            `${m.role === 'user' ? 'Visitor' : 'Guide'}: ${m.text.slice(0, 240)}`,
        )
        .join('\n')
    : '';

  const gpsSummary = onCampus
    ? `Your live GPS shows you are ${currentLocationLabel} inside campus (${lat.toFixed(6)}, ${lng.toFixed(6)}${accuracyMeters !== null ? `, ±${accuracyMeters}m` : ''}).`
    : `Your live GPS (${lat.toFixed(6)}, ${lng.toFixed(6)}${distanceToCampusMeters !== null ? `, ~${distanceToCampusMeters}m from campus` : ''}) is outside campus, so walking paths start at Main Gate.`;

  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey || apiKey === 'MY_GEMINI_API_KEY') {
    res.json(buildLocalMapOnlyReply(rawPrompt, gpsSummary));
    return;
  }

  const campusGuide = `
Sanskriti The Gurukul — Zephyr 2026 Interactive GPS Campus Map Directory (Guwahati):
- Creators: Students of Sanskriti Gurukul — Kairav Agarwal and Vedaansh Beria (both in Class 8).
- spot-food-stalls ("Food Stalls"): Inside Old Academic Block courtyard (east bay). Entered from the right/east side doorway onto the Food Court beside Puppet Show.
- spot-puppet-show ("Puppet Show"): Elevated open-air platform inside Old Academic Block courtyard between Food Truck Buses and Food Stalls.
- spot-food-trucks ("Food Truck Buses"): Inside Old Academic Block west courtyard right beside the Puppet Show platform.
- spot-thrift-store ("Thrift Store"): On the Basketball Court (north side), opposite Live Music and Simulation Area (Gray Plaza).
- spot-live-music ("Live Music"): East side of the Gray Concrete Plaza beside Simulation Area.
- spot-simulation ("Simulation Area (Gray Plaza)"): West side of the Gray Concrete Plaza beside Live Music, between Old Academic Block and Central Garden.
- spot-simulation-pathway ("Simulation Area (Block Pathway)"): Second Simulation Area along the widened pathway between Old Academic Block and Auditorium Wing.
- spot-dark-room ("Dark Room"): Accessed from the front gate path of the long wing (Block C) next to Auditorium Wing.
- spot-art-gallery ("Art Gallery Walk"): Spans the open right pathway beside Registration Desk (Yoga Pavilion) along the north corridor into the Bamboo Garden half of Central Garden beside the Wetland / Wet Garden.
- spot-registration-desk ("Registration Desk"): Located at the pillared Yoga Pavilion between Central Garden and Mime Show Football Field. Parent pages direct each group to its assigned registration destination; arrival is GPS-verified.
- spot-ensemble ("Mime Show"): Main Stage centered right at the midfield of the Football Field facing Main Gate.
- spot-auditorium ("Auditorium"): Main stage hall inside the southern Auditorium Wing (never call the marker New Building).
- spot-parking ("Dispersal Area"): Open-air pickup and dispersal bay along the south driveway in front of Block C and Block D with zero parked cars.
- Group-specific programme: Group A explores Art Walk -> Thrift -> Live Music -> Simulation -> Puppet Show -> Food Court from 09:40 to 11:10; Group B explores Live Music -> Simulation -> Puppet Show -> Food Court -> Thrift -> Art Walk from 10:30 to 12:00 (the noon end requires administrator confirmation); Group C follows the Group B exploration order from 14:15 to 15:45. Scheduled-show navigation starts five minutes before its start. Unspecified show end times and schedule conflicts must not be inferred.

Live Visitor GPS World State:
- Coordinates: (${lat.toFixed(6)}, ${lng.toFixed(6)})
- On Campus: ${onCampus ? 'Yes' : 'No'}
- Zone / Position: ${currentLocationLabel}
${accuracyMeters !== null ? `- GPS Precision: ±${accuracyMeters}m` : ''}
${distanceToCampusMeters !== null ? `- Distance to Campus: ${distanceToCampusMeters}m` : ''}
`;

  const modelsToTry = ['gemini-4-hydrogen', 'gemini-3.1-flash-lite'];
  for (const modelName of modelsToTry) {
    try {
      const ai = new GoogleGenAI({
        apiKey,
        httpOptions: {
          headers: {
            'User-Agent': 'aistudio-build',
          },
        },
      });

      const response = await ai.models.generateContent({
        model: modelName,
        contents: `${campusGuide}\n${history ? `Recent conversation:\n${history}\n\n` : ''}Visitor message: ${rawPrompt}`,
        config: {
          systemInstruction:
            'You are the Sanskriti The Gurukul Zephyr 2026 Map & GPS Voice Guide. STRICT CONFINEMENT RULE: You MUST ONLY answer questions about this campus map, its venues, paths, landmarks, creators (Kairav Agarwal and Vedaansh Beria, Class 8, Sanskriti Gurukul), and the visitor\'s live GPS position/coordinates/distances within this map. NEVER invent event start times. If the visitor asks anything outside this campus map or general world trivia, politely refuse in one short sentence and redirect them to campus venues or directions. Otherwise answer clearly in 1-3 natural conversational sentences suitable for voice playback. Return JSON with "answer" and optional "suggestedPlaceId" (exact ID from campusGuide when a destination is discussed, else empty string).',
          responseMimeType: 'application/json',
          responseSchema: {
            type: Type.OBJECT,
            properties: {
              answer: { type: Type.STRING },
              suggestedPlaceId: { type: Type.STRING },
            },
            required: ['answer'],
          },
        },
      });

      const parsed = JSON.parse((response.text ?? '{}').trim()) as {
        answer?: string;
        suggestedPlaceId?: string;
      };

      res.json({
        answer:
          parsed.answer ||
          'Tap or select any Zephyr 2026 campus venue in the Path box to draw walking directions.',
        suggestedPlaceId: parsed.suggestedPlaceId || null,
      });
      return;
    } catch (error) {
      console.warn(`Campus AI model ${modelName} unavailable, falling back:`, error);
    }
  }

  res.json(buildLocalMapOnlyReply(rawPrompt, gpsSummary));
});

async function startServer() {
  app.use((req, res, next) => {
    if (req.method === 'GET' && (req.path === '/' || req.path.endsWith('.html'))) {
      res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate');
      res.setHeader('Pragma', 'no-cache');
      res.setHeader('Expires', '0');
    }
    next();
  });

  const isProd = process.env.NODE_ENV === 'production';
  if (!isProd) {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(__dirname, 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate');
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  const port = Number(process.env.PORT) || 3000;
  app.listen(port, '0.0.0.0', () => {
    console.log(`Sanskriti Campus Navigator listening on http://0.0.0.0:${port}`);
  });
}

startServer();
