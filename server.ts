import dotenv from 'dotenv';
dotenv.config();

import crypto from 'node:crypto';
import express, { type NextFunction, type Request, type Response } from 'express';
import path from 'node:path';
import { fileURLToPath } from 'url';
import { createServer as createViteServer } from 'vite';
import { GoogleGenAI, Type } from '@google/genai';
import {
  createDefaultAdminConfig,
  getScheduleConflicts,
  type AdminCampusConfig,
} from './src/utils/itinerary';
import type { GroupId } from './src/utils/navigationEngine';
import {
  computeCampusTrafficDensity,
  type AdminTrafficGroupFilter,
  type CampusTrafficSnapshot,
  type VisitorTelemetrySample,
} from './src/utils/trafficDensity';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const CAMPUS_LAT = 26.1041419;
const CAMPUS_LNG = 91.7183572;
const VISITOR_TTL_MS = 45_000;
const ADMIN_SESSION_TTL_MS = 12 * 60 * 60 * 1000;

const activeVisitors = new Map<string, VisitorTelemetrySample>();
let cachedTrafficSnapshot: Map<AdminTrafficGroupFilter, { data: CampusTrafficSnapshot; at: number }> = new Map();

let adminCampusConfig: AdminCampusConfig = createDefaultAdminConfig();

// Admin credentials state (zero hardcoded fallback password in repo; env var OR first-run atomic scrypt claim)
let claimedPasswordHash: { salt: string; hashHex: string } | null = null;
const adminSessions = new Map<string, { expiresAt: number }>();

function hashPasswordScrypt(password: string, saltHex: string): string {
  return crypto.scryptSync(password, saltHex, 64).toString('hex');
}

function timingSafeCompareStrings(a: string, b: string): boolean {
  const hashA = crypto.createHash('sha256').update(a).digest();
  const hashB = crypto.createHash('sha256').update(b).digest();
  return crypto.timingSafeEqual(hashA, hashB);
}

function getEnvAdminPassword(): string {
  return (process.env.ADMIN_PASSWORD ?? '').trim();
}

function getAuthMode(): 'env' | 'claimed' | 'unclaimed' {
  if (getEnvAdminPassword().length > 0) return 'env';
  if (claimedPasswordHash) return 'claimed';
  return 'unclaimed';
}

function verifyAdminPassword(candidate: string): boolean {
  const envPass = getEnvAdminPassword();
  if (envPass.length > 0) {
    return timingSafeCompareStrings(candidate, envPass);
  }
  if (!claimedPasswordHash) return false;
  const candidateHash = hashPasswordScrypt(candidate, claimedPasswordHash.salt);
  return timingSafeCompareStrings(candidateHash, claimedPasswordHash.hashHex);
}

function extractBearerToken(req: Request): string | null {
  const header = req.headers.authorization;
  if (!header || typeof header !== 'string') return null;
  const match = /^Bearer\s+(.+)$/i.exec(header.trim());
  return match ? match[1].trim() : null;
}

function isTokenValid(token: string | null, now = Date.now()): boolean {
  if (!token) return false;
  const session = adminSessions.get(token);
  if (!session) return false;
  if (now > session.expiresAt) {
    adminSessions.delete(token);
    return false;
  }
  return true;
}

function requireAdminAuth(req: Request, res: Response, next: NextFunction) {
  const token = extractBearerToken(req);
  if (!isTokenValid(token)) {
    res.status(401).json({ error: 'Administrator authentication required.' });
    return;
  }
  next();
}

function pruneStaleVisitors(now = Date.now()) {
  for (const [sid, sample] of activeVisitors.entries()) {
    if (now - sample.updatedAt > VISITOR_TTL_MS) {
      activeVisitors.delete(sid);
    }
  }
}

function getTrafficSnapshot(filterGroup: AdminTrafficGroupFilter): CampusTrafficSnapshot {
  const now = Date.now();
  const cached = cachedTrafficSnapshot.get(filterGroup);
  if (cached && now - cached.at < 1800) {
    return cached.data;
  }
  pruneStaleVisitors(now);
  const data = computeCampusTrafficDensity(Array.from(activeVisitors.values()), now, VISITOR_TTL_MS, {
    filterGroup,
    zoneCapacities: adminCampusConfig.zoneCapacities,
    redRegistrationLocal: adminCampusConfig.redRegistrationLocal,
  });
  cachedTrafficSnapshot.set(filterGroup, { data, at: now });
  return data;
}

const app = express();
app.use(express.json({ limit: '4mb' }));

// --- Admin Authentication Routes ---
app.get('/api/admin/auth/status', (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  const mode = getAuthMode();
  const authenticated = isTokenValid(extractBearerToken(req));
  res.json({
    mode,
    configured: mode !== 'unclaimed',
    authenticated,
  });
});

app.post('/api/admin/auth/bootstrap', (req, res) => {
  if (getAuthMode() !== 'unclaimed') {
    res.status(409).json({ error: 'Admin password has already been configured.' });
    return;
  }
  const password = typeof req.body?.password === 'string' ? req.body.password : '';
  if (password.length < 8 || password.length > 128) {
    res.status(400).json({ error: 'Admin password must be between 8 and 128 characters.' });
    return;
  }
  const salt = crypto.randomBytes(16).toString('hex');
  claimedPasswordHash = {
    salt,
    hashHex: hashPasswordScrypt(password, salt),
  };
  const token = crypto.randomBytes(32).toString('hex');
  const expiresAt = Date.now() + ADMIN_SESSION_TTL_MS;
  adminSessions.set(token, { expiresAt });
  res.json({ ok: true, token, expiresAt });
});

app.post('/api/admin/auth/login', (req, res) => {
  if (getAuthMode() === 'unclaimed') {
    res.status(412).json({ error: 'Admin password not yet configured. Claim first-run admin setup first.' });
    return;
  }
  const password = typeof req.body?.password === 'string' ? req.body.password : '';
  if (!password || !verifyAdminPassword(password)) {
    res.status(401).json({ error: 'Incorrect administrator password.' });
    return;
  }
  const token = crypto.randomBytes(32).toString('hex');
  const expiresAt = Date.now() + ADMIN_SESSION_TTL_MS;
  adminSessions.set(token, { expiresAt });
  res.json({ ok: true, token, expiresAt });
});

app.post('/api/admin/auth/logout', (req, res) => {
  const token = extractBearerToken(req);
  if (token) adminSessions.delete(token);
  res.json({ ok: true });
});

// --- Parent Telemetry Ping (Anonymous Session Deduplication) ---
app.post('/api/telemetry/ping', (req, res) => {
  const now = Date.now();
  const body = req.body as {
    sessionId?: unknown;
    lat?: unknown;
    lng?: unknown;
    accuracy?: unknown;
    group?: unknown;
    activeTargetId?: unknown;
  };

  const sessionId = typeof body?.sessionId === 'string' ? body.sessionId.trim() : '';
  const lat = body?.lat;
  const lng = body?.lng;
  const accuracy = body?.accuracy;
  const group: GroupId = body?.group === 'B' || body?.group === 'C' ? body.group : 'A';
  const activeTargetId =
    typeof body?.activeTargetId === 'string' ? body.activeTargetId.slice(0, 64) : null;

  if (
    !sessionId ||
    sessionId.length > 96 ||
    typeof lat !== 'number' ||
    !Number.isFinite(lat) ||
    lat < -90 ||
    lat > 90 ||
    typeof lng !== 'number' ||
    !Number.isFinite(lng) ||
    lng < -180 ||
    lng > 180
  ) {
    res.status(400).json({ error: 'Valid sessionId, lat, and lng are required.' });
    return;
  }

  activeVisitors.set(sessionId, {
    sessionId,
    lat,
    lng,
    accuracy: typeof accuracy === 'number' && Number.isFinite(accuracy) ? accuracy : undefined,
    group,
    activeTargetId,
    updatedAt: now,
  });
  cachedTrafficSnapshot.clear();
  if (activeVisitors.size % 200 === 0) {
    pruneStaleVisitors(now);
  }
  res.json({ ok: true });
});

// --- Protected Admin Crowd Monitor & Configuration ---
app.get('/api/admin/traffic', requireAdminAuth, (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  const rawGroup = typeof req.query.group === 'string' ? req.query.group.toUpperCase() : 'ALL';
  const filterGroup: AdminTrafficGroupFilter =
    rawGroup === 'A' || rawGroup === 'B' || rawGroup === 'C' ? rawGroup : 'all';
  res.json(getTrafficSnapshot(filterGroup));
});

app.get('/api/schedule-config', (_req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  res.json({
    config: adminCampusConfig,
    conflicts: getScheduleConflicts(adminCampusConfig),
  });
});

app.put('/api/admin/config', requireAdminAuth, (req, res) => {
  const body = req.body as Partial<AdminCampusConfig> | undefined;
  if (!body || typeof body !== 'object') {
    res.status(400).json({ error: 'Configuration payload is required.' });
    return;
  }

  const next: AdminCampusConfig = {
    ...adminCampusConfig,
    schedules: {
      groupA: { ...adminCampusConfig.schedules.groupA },
      groupB: { ...adminCampusConfig.schedules.groupB },
      groupC: { ...adminCampusConfig.schedules.groupC },
    },
    zoneCapacities: { ...adminCampusConfig.zoneCapacities },
    updatedAt: Date.now(),
  };

  if (typeof body.eventDate === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(body.eventDate)) {
    next.eventDate = body.eventDate;
  }
  if (typeof body.enforceEventDate === 'boolean') {
    next.enforceEventDate = body.enforceEventDate;
  }
  if (
    body.redRegistrationLocal &&
    typeof body.redRegistrationLocal.x === 'number' &&
    Number.isFinite(body.redRegistrationLocal.x) &&
    typeof body.redRegistrationLocal.z === 'number' &&
    Number.isFinite(body.redRegistrationLocal.z)
  ) {
    next.redRegistrationLocal = {
      x: Math.max(-180, Math.min(180, body.redRegistrationLocal.x)),
      z: Math.max(-90, Math.min(90, body.redRegistrationLocal.z)),
    };
  }

  if (body.schedules?.groupB) {
    const gb = body.schedules.groupB;
    if (
      typeof gb.explorationEndMinutes === 'number' &&
      Number.isFinite(gb.explorationEndMinutes) &&
      gb.explorationEndMinutes >= 630 &&
      gb.explorationEndMinutes <= 900
    ) {
      next.schedules.groupB.explorationEndMinutes = Math.round(gb.explorationEndMinutes);
    }
    if (typeof gb.explorationEndConfirmed === 'boolean') {
      next.schedules.groupB.explorationEndConfirmed = gb.explorationEndConfirmed;
    }
    if (gb.mimeEndMinutes === null) {
      next.schedules.groupB.mimeEndMinutes = null;
    } else if (
      typeof gb.mimeEndMinutes === 'number' &&
      Number.isFinite(gb.mimeEndMinutes) &&
      gb.mimeEndMinutes >= 730 &&
      gb.mimeEndMinutes <= 900
    ) {
      next.schedules.groupB.mimeEndMinutes = Math.round(gb.mimeEndMinutes);
    }
    if (typeof gb.mimeEndConfirmed === 'boolean') {
      next.schedules.groupB.mimeEndConfirmed = gb.mimeEndConfirmed;
    }
  }

  if (body.schedules?.groupC) {
    const gc = body.schedules.groupC;
    if (gc.mimeEndMinutes === null) {
      next.schedules.groupC.mimeEndMinutes = null;
    } else if (
      typeof gc.mimeEndMinutes === 'number' &&
      Number.isFinite(gc.mimeEndMinutes) &&
      gc.mimeEndMinutes >= 950 &&
      gc.mimeEndMinutes <= 1050
    ) {
      next.schedules.groupC.mimeEndMinutes = Math.round(gc.mimeEndMinutes);
    }
    if (typeof gc.mimeEndConfirmed === 'boolean') {
      next.schedules.groupC.mimeEndConfirmed = gc.mimeEndConfirmed;
    }
    if (
      typeof gc.dispersalStartMinutes === 'number' &&
      Number.isFinite(gc.dispersalStartMinutes) &&
      gc.dispersalStartMinutes >= 945 &&
      gc.dispersalStartMinutes <= 1050
    ) {
      next.schedules.groupC.dispersalStartMinutes = Math.round(gc.dispersalStartMinutes);
    }
    if (typeof gc.overlapConfirmed === 'boolean') {
      next.schedules.groupC.overlapConfirmed = gc.overlapConfirmed;
    }
  }

  if (body.zoneCapacities && typeof body.zoneCapacities === 'object') {
    for (const [zoneId, cap] of Object.entries(body.zoneCapacities)) {
      if (typeof cap === 'number' && Number.isFinite(cap) && cap >= 1 && cap <= 5000) {
        next.zoneCapacities[zoneId] = Math.round(cap);
      }
    }
  }

  if (Array.isArray(body.customEvents)) {
    next.customEvents = body.customEvents
      .filter((ev) => {
        if (!ev || typeof ev !== 'object') return false;
        return (
          typeof ev.id === 'string' &&
          typeof ev.placeId === 'string' &&
          typeof ev.title === 'string' &&
          typeof ev.startMinutes === 'number' &&
          typeof ev.endMinutes === 'number' &&
          Number.isFinite(ev.startMinutes) &&
          Number.isFinite(ev.endMinutes) &&
          ev.endMinutes > ev.startMinutes
        );
      })
      .slice(0, 24)
      .map((ev) => ({
        id: ev.id.slice(0, 64),
        groupId: ev.groupId === 'A' || ev.groupId === 'B' || ev.groupId === 'C' ? ev.groupId : 'ALL',
        placeId: ev.placeId.slice(0, 64),
        title: ev.title.slice(0, 80),
        startMinutes: Math.max(0, Math.min(1439, Math.round(ev.startMinutes))),
        endMinutes: Math.max(1, Math.min(1440, Math.round(ev.endMinutes))),
      }));
  }

  adminCampusConfig = next;
  cachedTrafficSnapshot.clear();
  res.json({
    ok: true,
    config: adminCampusConfig,
    conflicts: getScheduleConflicts(adminCampusConfig),
  });
});

app.get('/api/config', (_req, res) => {
  const mapsApiKey =
    process.env.VITE_GOOGLE_MAPS_API_KEY || process.env.GOOGLE_MAPS_API_KEY || '';
  res.json({
    campusCenter: { lat: CAMPUS_LAT, lng: CAMPUS_LNG },
    mapsApiKey,
    hasMapsApiKey: Boolean(mapsApiKey && mapsApiKey !== 'MY_GOOGLE_MAPS_API_KEY'),
  });
});

app.post('/api/geolocation/fallback', async (_req, res) => {
  const mapsApiKey =
    process.env.VITE_GOOGLE_MAPS_API_KEY || process.env.GOOGLE_MAPS_API_KEY || '';
  if (!mapsApiKey || mapsApiKey === 'MY_GOOGLE_MAPS_API_KEY') {
    res.status(503).json({ error: 'Google Maps API key not configured for network fallback.' });
    return;
  }

  try {
    const response = await fetch(
      `https://www.googleapis.com/geolocation/v1/geolocate?key=${encodeURIComponent(mapsApiKey)}`,
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Goog-Api-Client': 'gmp_mcp_codeassist_v1_aistudio',
        },
        body: JSON.stringify({ considerIp: true }),
      },
    );
    const data = (await response.json()) as {
      location?: { lat?: number; lng?: number };
      accuracy?: number;
      error?: { message?: string; status?: string };
    };
    if (
      !response.ok ||
      !data.location ||
      typeof data.location.lat !== 'number' ||
      typeof data.location.lng !== 'number'
    ) {
      res.status(502).json({
        error: data.error?.message || 'Network geolocation fallback unavailable.',
      });
      return;
    }
    res.json({
      lat: data.location.lat,
      lng: data.location.lng,
      accuracy:
        typeof data.accuracy === 'number' && Number.isFinite(data.accuracy)
          ? data.accuracy
          : 150,
      source: 'network',
    });
  } catch (err) {
    res.status(502).json({
      error: err instanceof Error ? err.message : 'Unable to reach geolocation fallback.',
    });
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
      'Food Stalls are inside the Old Academic Block courtyard behind the front dais. Enter from the right/east side doorway beside the Puppet Show dais.',
  },
  {
    id: 'spot-puppet-show',
    name: 'Puppet Show',
    keywords: ['puppet', 'puppet show', 'dais', 'platform', 'elevated'],
    summary:
      'The Puppet Show is staged on an elevated dais platform at the front of the Old Academic Block courtyard ahead of the Food Stalls.',
  },
  {
    id: 'spot-food-trucks',
    name: 'Food Truck Buses',
    keywords: ['truck', 'trucks', 'bus', 'buses', 'food truck'],
    summary:
      'Food Truck Buses are parked inside the Old Academic Block west courtyard beside the Food Stalls and Puppet Show dais.',
  },
  {
    id: 'spot-thrift-store',
    name: 'Thrift Store',
    keywords: ['thrift', 'shop', 'store', 'basketball', 'court'],
    summary:
      'The Thrift Store is hosted on the Basketball Court on the north side, opposite Live Music and Simulation Area on the Gray Plaza.',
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
    keywords: ['simulation', 'sim', 'pathway', 'between', 'old block'],
    summary:
      'The Simulation Area walkway showcase sits along the widened pathway between Old Academic Block and Stage Show Hall.',
  },
  {
    id: 'spot-dark-room',
    name: 'Dark Room',
    keywords: ['dark room', 'darkroom', 'dark', 'long building', 'block c'],
    summary:
      'The Dark Room is at the front gate path of Block C next to Stage Show Hall along the south-central promenade.',
  },
  {
    id: 'spot-art-gallery',
    name: 'Art Gallery Walk',
    keywords: ['art', 'art walk', 'gallery', 'walk', 'painting', 'easel', 'bamboo', 'bamboo garden'],
    summary:
      'Art Gallery Walk connects the right pathway beside Yoga Pavilion along the north gallery corridor straight into the Bamboo Garden half of Central Garden.',
  },
  {
    id: 'spot-registration-desk',
    name: 'Registration Desk',
    keywords: ['registration', 'register', 'desk', 'check-in', 'checkin', 'yoga', 'pavilion'],
    summary:
      'The Yoga Pavilion Registration Desk serves Group A (Green) and Group C (Blue). Group B (Red) checks in at the Red Registration Desk on the Old–New Block pathway in front of the Simulation Area.',
  },
  {
    id: 'spot-registration-desk-red',
    name: 'Registration Desk (Red Route)',
    keywords: ['red registration', 'group b registration', 'pathway desk'],
    summary:
      'The Group B (Red) Registration Desk is located along the walkable pathway between Old Academic Block and Stage Show Hall in front of the Simulation Area.',
  },
  {
    id: 'spot-ensemble',
    name: 'Mime Show',
    keywords: ['mime', 'mime show', 'zephyr', 'stage', 'football', 'field', 'pitch'],
    summary:
      'The Mime Show takes place on the Main Stage centered at the midfield of the Football Field facing Main Gate.',
  },
  {
    id: 'spot-stageshow',
    name: 'Stage Show',
    keywords: ['stage show', 'auditorium', 'main hall', 'hall', 'performance'],
    summary:
      'Stage Show Hall is the performance venue at the southern promenade, entered from the east doorway.',
  },
  {
    id: 'spot-parking',
    name: 'Dispersal Area',
    keywords: ['dispersal', 'dispersal area', 'exit', 'parking', 'pickup', 'south driveway'],
    summary:
      'The Dispersal Area is the open-air pickup bay along the south campus driveway in front of Block C and Block D.',
  },
];

function buildLocalMapOnlyReply(
  query: string,
  gpsSummary: string,
): { answer: string; suggestedPlaceId: string | null } {
  const q = query.toLowerCase();
  if (/(creator|creators|made this|who built|kairav|vedaansh|panav|class 8)/.test(q)) {
    return {
      answer:
        'This Zephyr 2026 campus map was created by Kairav Agarwal, Vedaansh Beria, and Panav Bajaj, Class 8 students of Sanskriti Gurukul.',
      suggestedPlaceId: null,
    };
  }
  if (/(gps|where am i|my location|current position|distance|accuracy|coordinates|campus)/.test(q)) {
    return {
      answer: `${gpsSummary} Ask for any venue (Food Stalls, Puppet Show, Food Truck Buses, Thrift Store, Live Music, Simulation Area, Dark Room, Art Gallery Walk, Registration Desk, Mime Show, Stage Show, or Dispersal Area) for walking directions.`,
      suggestedPlaceId: null,
    };
  }
  if (/(wet garden|wetland|wet forest|bamboo|garden|half)/.test(q)) {
    return {
      answer:
        'The Central Garden is divided breadth-wise into the Bamboo Garden with Art Gallery Walk and the marshy Wetland / Wet Garden.',
      suggestedPlaceId: 'spot-art-gallery',
    };
  }
  if (/(simulation)/.test(q)) {
    const isPathway = /(pathway|old|stage|between)/.test(q);
    return {
      answer:
        'Simulation Area has two connected showcase points: on the Gray Plaza beside Live Music, and along the Old–New Block Pathway beside the Red Registration Desk.',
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
  if (/(yoga|car|gate|block|stage|old block|schedule|time|group)/.test(q)) {
    return {
      answer:
        'Group A (Green) and Group C (Blue) register at Yoga Pavilion, while Group B (Red) registers on the Old–New Block pathway in front of the Simulation Area. Your group website automatically follows your live IST show and exploration schedule.',
      suggestedPlaceId: 'spot-registration-desk',
    };
  }
  return {
    answer:
      'I can answer questions about the Sanskriti The Gurukul Zephyr 2026 campus map, its venues (Mime Show, Art Gallery Walk, Thrift Store, Live Music, Simulation Areas, Food Stalls, Puppet Show, Dark Room, Stage Show, Registration Desks, Dispersal Area), its creators, and your live GPS location.',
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
        : 'Outside campus boundary (campus routes start from Main Gate)';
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
    : `Your live position (${lat.toFixed(6)}, ${lng.toFixed(6)}${distanceToCampusMeters !== null ? `, ~${distanceToCampusMeters}m from campus` : ''}) is outside campus, so walking paths start at Main Gate.`;

  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey || apiKey === 'MY_GEMINI_API_KEY') {
    res.json(buildLocalMapOnlyReply(rawPrompt, gpsSummary));
    return;
  }

  const campusGuide = `
Sanskriti The Gurukul — Zephyr 2026 Interactive GPS Campus Map Directory (Guwahati):
- Creators: Students of Sanskriti Gurukul — Kairav Agarwal, Vedaansh Beria, and Panav Bajaj (Class 8).
- spot-food-stalls ("Food Stalls"): Inside Old Academic Block courtyard behind the front dais.
- spot-puppet-show ("Puppet Show"): Elevated dais platform at the front of Old Academic Block ahead of Food Stalls.
- spot-food-trucks ("Food Truck Buses"): Inside Old Academic Block west courtyard.
- spot-thrift-store ("Thrift Store"): On the Basketball Court (north side), opposite Live Music and Simulation Area.
- spot-live-music ("Live Music"): East side of the Gray Concrete Plaza beside Simulation Area.
- spot-simulation ("Simulation Area (Gray Plaza)"): West side of Gray Plaza beside Live Music.
- spot-simulation-pathway ("Simulation Area (Block Pathway)"): Pathway showcase between Old Academic Block and Stage Show Hall.
- spot-dark-room ("Dark Room"): Accessed from the gate path of Block C next to Stage Show Hall.
- spot-art-gallery ("Art Gallery Walk"): Spans the walkway beside Yoga Pavilion into the Bamboo Garden half of Central Garden.
- spot-registration-desk ("Registration Desk"): Yoga Pavilion (Group A Green & Group C Blue check-in).
- spot-registration-desk-red ("Registration Desk (Red Route)"): Group B (Red) check-in desk on the Old–New Block pathway in front of the Simulation Area.
- spot-ensemble ("Mime Show"): Main Stage centered on the Football Field facing Main Gate.
- spot-stageshow ("Stage Show"): Stage Show Hall entered from the east doorway across the southern promenade.
- spot-parking ("Dispersal Area"): Open-air pickup bay along the south driveway in front of Block C and Block D.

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
            'You are the Sanskriti The Gurukul Zephyr 2026 Map & GPS Voice Guide. STRICT CONFINEMENT RULE: Only answer questions about this campus map, its venues, paths, landmarks, creators (Kairav Agarwal, Vedaansh Beria, Panav Bajaj, Class 8, Sanskriti Gurukul), and the visitor\'s live GPS position within this map. Always refer to the southern performance hall as "Stage Show" (never "Auditorium" or "New Building"). If asked anything outside this campus map, politely refuse in one short sentence and redirect to campus venues. Answer in 1-3 natural conversational sentences. Return JSON with "answer" and optional "suggestedPlaceId".',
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
