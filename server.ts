import dotenv from 'dotenv';
dotenv.config();

import express from 'express';
import path from 'path';
import { fileURLToPath } from 'url';
import { createServer as createViteServer } from 'vite';
import { GoogleGenAI, Type } from '@google/genai';
import {
  computeCampusTrafficDensity,
  type CampusTrafficSnapshot,
  type VisitorTelemetrySample,
} from './src/utils/trafficDensity';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const CAMPUS_LAT = 26.1041419;
const CAMPUS_LNG = 91.7183572;
const VISITOR_TTL_MS = 45_000;

const activeVisitors = new Map<string, VisitorTelemetrySample>();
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

app.post('/api/telemetry/ping', (req, res) => {
  const now = Date.now();
  const body = req.body as {
    sessionId?: unknown;
    lat?: unknown;
    lng?: unknown;
    accuracy?: unknown;
    samples?: unknown;
  };

  if (Array.isArray(body?.samples)) {
    const batch = body.samples.slice(0, 12_000);
    for (const item of batch) {
      if (!item || typeof item !== 'object') continue;
      const rec = item as { sessionId?: unknown; lat?: unknown; lng?: unknown; accuracy?: unknown };
      if (
        typeof rec.sessionId === 'string' &&
        rec.sessionId.trim().length > 0 &&
        rec.sessionId.length <= 96 &&
        typeof rec.lat === 'number' &&
        Number.isFinite(rec.lat) &&
        typeof rec.lng === 'number' &&
        Number.isFinite(rec.lng)
      ) {
        activeVisitors.set(rec.sessionId.trim(), {
          sessionId: rec.sessionId.trim(),
          lat: rec.lat,
          lng: rec.lng,
          accuracy:
            typeof rec.accuracy === 'number' && Number.isFinite(rec.accuracy)
              ? rec.accuracy
              : undefined,
          updatedAt: now,
        });
      }
    }
    cachedTrafficSnapshot = null;
    pruneStaleVisitors(now);
    res.json({ ok: true, activeVisitorsCount: activeVisitors.size });
    return;
  }

  const sessionId = typeof body?.sessionId === 'string' ? body.sessionId.trim() : '';
  const lat = body?.lat;
  const lng = body?.lng;
  const accuracy = body?.accuracy;

  if (
    !sessionId ||
    sessionId.length > 96 ||
    typeof lat !== 'number' ||
    !Number.isFinite(lat) ||
    typeof lng !== 'number' ||
    !Number.isFinite(lng)
  ) {
    res.status(400).json({ error: 'Valid sessionId, lat, and lng are required.' });
    return;
  }

  activeVisitors.set(sessionId, {
    sessionId,
    lat,
    lng,
    accuracy: typeof accuracy === 'number' && Number.isFinite(accuracy) ? accuracy : undefined,
    updatedAt: now,
  });
  cachedTrafficSnapshot = null;
  if (activeVisitors.size % 200 === 0) {
    pruneStaleVisitors(now);
  }
  res.json({ ok: true, activeVisitorsCount: activeVisitors.size });
});

app.get('/api/admin/traffic', (_req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  res.json(getTrafficSnapshot());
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
    keywords: ['food', 'stalls', 'snacks', 'eat', 'old block', 'courtyard'],
    summary:
      'Food Stalls are inside the Old Academic Block courtyard on the north-west side. Enter from the Food Stalls side doorway or exit straight out the front doorway onto the widened Old–New Academic Block pathway.',
  },
  {
    id: 'spot-food-trucks',
    name: 'Food Truck Buses',
    keywords: ['truck', 'trucks', 'bus', 'buses', 'food truck'],
    summary:
      'Food Truck Buses are parked inside the Old Academic Block courtyard right beside the Food Stalls on the west courtyard bay.',
  },
  {
    id: 'spot-thrift-store',
    name: 'Thrift Store',
    keywords: ['thrift', 'shop', 'store', 'basketball', 'court'],
    summary:
      'The Thrift Store is hosted on the Basketball Court on the north side, directly opposite the Simulation Area gray plaza.',
  },
  {
    id: 'spot-simulation',
    name: 'Simulation Area (Gray Plaza)',
    keywords: ['gray plaza', 'cement', 'simulation plaza', 'simulation', 'vr', 'tech'],
    summary:
      'Simulation Area (Gray Plaza) is the long gray concrete plaza parallel to the Basketball Court between Old Academic Block and the Central Garden.',
  },
  {
    id: 'spot-simulation-pathway',
    name: 'Simulation Area (Block Pathway)',
    keywords: ['simulation', 'sim', 'pathway', 'between', 'old block', 'new block'],
    summary:
      'The second Simulation Area marker sits along the widened pathway between the Old Academic Block and the New Academic Block, connecting straight out from the Food Stalls front exit.',
  },
  {
    id: 'spot-dark-room',
    name: 'Dark Room',
    keywords: ['dark room', 'darkroom', 'dark', 'long building', 'block c', 'new block'],
    summary:
      'The Dark Room is at the front gate path of the long wing (Block C) right next to the New Academic Block along the south-central promenade.',
  },
  {
    id: 'spot-art-gallery',
    name: 'Art Gallery Walk',
    keywords: ['art', 'gallery', 'walk', 'painting', 'easel', 'bamboo', 'bamboo garden', 'wet garden'],
    summary:
      'Art Gallery Walk connects the open right pathway beside the Registration Desk (Yoga Pavilion) along the north gallery corridor straight into the Bamboo Garden (left half of the Central Garden beside the Wetland), with zero stalls.',
  },
  {
    id: 'spot-registration-desk',
    name: 'Registration Desk',
    keywords: ['registration', 'register', 'desk', 'check-in', 'checkin', 'yoga', 'pavilion'],
    summary:
      'The Registration Desk is at the pillared Yoga Pavilion between the Central Garden and the Ensemble Festival football field. Walk right around Yoga Pavilion to continue directly onto Art Gallery Walk.',
  },
  {
    id: 'spot-ensemble',
    name: 'Ensemble Festival',
    keywords: ['ensemble', 'festival', 'zephyr', 'stage', 'concert', 'football', 'field', 'pitch'],
    summary:
      'Ensemble Festival takes place on the Football Field Main Stage on the east side near Main Gate.',
  },
  {
    id: 'spot-parking',
    name: 'Parking',
    keywords: ['parking', 'car', 'cars', 'car area', 'vehicle', 'park', 'south driveway'],
    summary:
      'Parking is located along the south campus driveway in front of Block C and Block D where visitor cars are parked.',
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
      answer: `${gpsSummary} Ask for any venue (Food Stalls, Food Truck Buses, Thrift Store, Simulation Area, Dark Room, Art Gallery Walk, Registration Desk, Ensemble Festival, or Parking) to get walking directions.`,
      suggestedPlaceId: null,
    };
  }
  if (/(wet garden|wetland|wet forest|bamboo|garden|half)/.test(q)) {
    return {
      answer:
        'The Central Garden is divided breadth-wise by a straight north-south wall into two halves: the left half is the Bamboo Garden with Art Gallery Walk (no stalls) and the right half beside Yoga Pavilion is the marshy Wetland / Wet Garden (with no artwork).',
      suggestedPlaceId: 'spot-art-gallery',
    };
  }
  if (/(simulation)/.test(q)) {
    const isPathway = /(pathway|old|new|between)/.test(q);
    return {
      answer:
        'There are two Simulation Area locations on this map: Simulation Area (Gray Plaza) opposite the Basketball Court Thrift Store, and Simulation Area (Block Pathway) between the Old Academic Block and New Academic Block.',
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
  if (/(yoga|car|gate|block|new block|old block)/.test(q)) {
    return {
      answer:
        'On the Sanskriti The Gurukul Zephyr 2026 map: Old Academic Block sits behind New Academic Block across a widened Simulation Area pathway; Block C next to New Block has the Dark Room gate; Parking is along the south driveway; and Central Garden has Bamboo Garden (left half, Art Gallery Walk) and Wetland / Wet Garden (right half).',
      suggestedPlaceId: null,
    };
  }
  return {
    answer:
      'I can only answer questions about the Sanskriti The Gurukul Zephyr 2026 campus map, its venues (Food Stalls, Food Truck Buses, Thrift Store, Simulation Areas, Dark Room, Art Gallery Walk, Registration Desk, Ensemble Festival, Parking), its creators, and your live GPS location and routes here.',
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
- spot-food-stalls ("Food Stalls"): Inside Old Academic Block courtyard (north-west, shifted back). Entered from the Food Stalls side doorway and exits straight out the front doorway onto the widened Old–New Block pathway.
- spot-food-trucks ("Food Truck Buses"): Inside Old Academic Block west courtyard right beside Food Stalls.
- spot-thrift-store ("Thrift Store"): On the Basketball Court (north side), opposite Simulation Area (Gray Plaza).
- spot-simulation ("Simulation Area (Gray Plaza)"): Long gray concrete simulation plaza parallel to Basketball Court, between Old Academic Block and Central Garden (Simulation Area only, no food stalls).
- spot-simulation-pathway ("Simulation Area (Block Pathway)"): Second Simulation Area location along the widened pathway between Old Academic Block and New Academic Block.
- spot-dark-room ("Dark Room"): Accessed from the front gate path of the long wing (Block C) right next to New Academic Block along the south-central promenade.
- spot-art-gallery ("Art Gallery Walk"): Spans the open right pathway beside Registration Desk (Yoga Pavilion) along the north corridor directly into the Bamboo Garden (left half of the Central Garden, zero stalls). The right half of the Central Garden is the marshy Wetland / Wet Garden (no artwork).
- spot-registration-desk ("Registration Desk"): Located at the pillared Yoga Pavilion between Central Garden and Ensemble Festival Football Field. After Registration Desk, turn right around Yoga Pavilion to enter Art Gallery Walk.
- spot-ensemble ("Ensemble Festival"): Football Field Main Stage on the east side near Main Gate.
- spot-parking ("Parking"): South car parking area along the driveway in front of Block C and Block D.
- Important rule: Never invent or mention example event timings.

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
