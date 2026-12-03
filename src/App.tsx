import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  Bot,
  Check,
  ChevronDown,
  Clock,
  Compass,
  Copy,
  Crosshair,
  ExternalLink,
  Eye,
  GraduationCap,
  Link2,
  Lock,
  MapPinOff,
  Mic,
  MicOff,
  Moon,
  Navigation,
  Route,
  Search,
  Send,
  ShieldCheck,
  Sparkles,
  Sun,
  Users,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react';
import { AdminDashboardOverlay, type AdminAuthState } from './components/AdminDashboardOverlay';
import { Campus3DCanvas } from './components/Campus3DCanvas';
import { GuidedItineraryPanel } from './components/GuidedItineraryPanel';
import {
  ART_GALLERY_GARDEN_LOCAL,
  CAMPUS_PLACES,
  WALK_NODES,
  projectGpsToCampusWorld,
  type CampusPlace,
  type LocalPoint,
} from './data/campusGeometry';
import { useGeolocation } from './hooks/useGeolocation';
import type { CampusTheme } from './scene/buildCampusWorld';
import {
  PLACE_DISPLAY_NAMES,
  computeGroupGuidedNavigation,
  createDefaultAdminConfig,
  getIstClockParts,
  type AdminCampusConfig,
  type ScheduleConflictFlag,
} from './utils/itinerary';
import {
  GROUP_THEMES,
  computeLocalDistanceMeters,
  evaluateArrivalStrict,
  resolveAppRouteFromPathname,
  snapToWalkwayWithHysteresis,
  updateGeofenceHysteresis,
  type ArrivalEvaluationResult,
  type GeofenceHysteresisState,
  type GroupId,
} from './utils/navigationEngine';
import {
  findShortestCampusPath,
  findUserCampusContext,
  getCampusWalkwayNetworkSegments,
  type ComputedCampusRoute,
} from './utils/pathfinding';
import type {
  AdminTrafficGroupFilter,
  CampusTrafficSnapshot,
} from './utils/trafficDensity';

class CampusErrorBoundary extends React.Component<
  { children: React.ReactNode },
  { hasError: boolean; message: string }
> {
  constructor(props: { children: React.ReactNode }) {
    super(props);
    this.state = { hasError: false, message: '' };
  }

  static getDerivedStateFromError(error: Error) {
    return { hasError: true, message: error?.message || 'Unexpected rendering error.' };
  }

  render() {
    if (this.state.hasError) {
      return (
        <div className="flex h-screen w-screen flex-col items-center justify-center bg-sky-50 p-6 text-center text-slate-900 dark:bg-slate-950 dark:text-slate-100">
          <AlertTriangle className="mb-3 h-10 w-10 text-amber-500 dark:text-amber-400" />
          <h1 className="font-display text-lg font-bold">Sanskriti Campus Navigator</h1>
          <p className="mt-1 max-w-md text-sm text-slate-600 dark:text-slate-300">
            {this.state.message}
          </p>
          <button
            type="button"
            onClick={() => window.location.reload()}
            className="mt-4 cursor-pointer rounded-lg bg-blue-600 px-4 py-2 text-xs font-semibold text-white hover:bg-blue-500"
          >
            Reload Map
          </button>
        </div>
      );
    }
    return this.props.children;
  }
}

function getOrCreateTelemetrySessionId(): string {
  if (typeof window === 'undefined') return 'visitor-ssr';
  try {
    const key = 'zephyr_nav_session_id';
    const existing = window.sessionStorage.getItem(key);
    if (existing) return existing;
    const created =
      typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
        ? crypto.randomUUID()
        : `v-${Math.random().toString(36).slice(2)}-${Date.now()}`;
    window.sessionStorage.setItem(key, created);
    return created;
  } catch {
    return `v-${Date.now()}`;
  }
}

function readRouteFromLocation() {
  if (typeof window === 'undefined') {
    return { page: 'user' as const, groupId: 'A' as const, routeMode: 'green' as const };
  }
  return resolveAppRouteFromPathname(window.location.pathname);
}

interface StoredGroupProgress {
  registered: boolean;
  arrivedPlaceIds: string[];
}

function loadGroupProgress(dateIso: string, groupId: GroupId): StoredGroupProgress {
  if (typeof window === 'undefined') return { registered: false, arrivedPlaceIds: [] };
  try {
    const raw = window.localStorage.getItem(`zephyr_progress_v1_${dateIso}_${groupId}`);
    if (!raw) return { registered: false, arrivedPlaceIds: [] };
    const parsed = JSON.parse(raw) as Partial<StoredGroupProgress>;
    return {
      registered: Boolean(parsed.registered),
      arrivedPlaceIds: Array.isArray(parsed.arrivedPlaceIds)
        ? parsed.arrivedPlaceIds.filter((x): x is string => typeof x === 'string')
        : [],
    };
  } catch {
    return { registered: false, arrivedPlaceIds: [] };
  }
}

function saveGroupProgress(dateIso: string, groupId: GroupId, progress: StoredGroupProgress): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(
      `zephyr_progress_v1_${dateIso}_${groupId}`,
      JSON.stringify(progress),
    );
  } catch {
    // ignore storage quota errors
  }
}

function speakText(message: string, onEnd?: () => void) {
  if (typeof window === 'undefined' || !('speechSynthesis' in window)) {
    onEnd?.();
    return;
  }
  try {
    window.speechSynthesis.cancel();
    window.speechSynthesis.resume();
    const utter = new SpeechSynthesisUtterance(message);
    utter.lang = 'en-IN';
    utter.rate = 1.02;
    utter.pitch = 1.0;
    utter.volume = 0.95;
    if (onEnd) {
      utter.onend = onEnd;
      utter.onerror = onEnd;
    }
    window.speechSynthesis.speak(utter);
  } catch {
    onEnd?.();
  }
}

function unlockSpeechSynthesis() {
  if (typeof window === 'undefined' || !('speechSynthesis' in window)) return;
  try {
    window.speechSynthesis.resume();
  } catch {
    // ignore
  }
}

function blobToBase64(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onloadend = () => {
      const result = typeof reader.result === 'string' ? reader.result : '';
      const commaIdx = result.indexOf(',');
      resolve(commaIdx >= 0 ? result.slice(commaIdx + 1) : result);
    };
    reader.onerror = () => reject(new Error('Failed to read recorded audio.'));
    reader.readAsDataURL(blob);
  });
}

const INTRO_MOTES = [
  { left: '12%', top: '22%', size: 5, delay: '0s', dur: '3.2s' },
  { left: '24%', top: '72%', size: 4, delay: '0.4s', dur: '2.8s' },
  { left: '34%', top: '18%', size: 6, delay: '0.9s', dur: '3.6s' },
  { left: '68%', top: '20%', size: 5, delay: '0.2s', dur: '3.1s' },
  { left: '82%', top: '34%', size: 4, delay: '0.7s', dur: '2.9s' },
  { left: '76%', top: '74%', size: 6, delay: '1.1s', dur: '3.4s' },
  { left: '18%', top: '48%', size: 4, delay: '1.4s', dur: '3.0s' },
  { left: '88%', top: '58%', size: 5, delay: '0.5s', dur: '3.5s' },
  { left: '48%', top: '14%', size: 5, delay: '0.3s', dur: '3.3s' },
  { left: '54%', top: '82%', size: 4, delay: '0.8s', dur: '2.7s' },
];

interface ChatMessage {
  id: string;
  role: 'user' | 'assistant';
  text: string;
  suggestedPlaceId?: string | null;
}

interface SpeechRecognitionAlternativeLike {
  transcript: string;
}

interface SpeechRecognitionResultLike {
  isFinal: boolean;
  0: SpeechRecognitionAlternativeLike;
}

interface SpeechRecognitionEventLike {
  results: ArrayLike<SpeechRecognitionResultLike>;
}

interface SpeechRecognitionErrorEventLike {
  error?: string;
}

interface SpeechRecognitionLike {
  lang: string;
  continuous: boolean;
  interimResults: boolean;
  maxAlternatives: number;
  onresult: ((event: SpeechRecognitionEventLike) => void) | null;
  onerror: ((event: SpeechRecognitionErrorEventLike) => void) | null;
  onend: (() => void) | null;
  start: () => void;
  stop: () => void;
}

const INITIAL_CHAT_MESSAGE: ChatMessage = {
  id: 'welcome',
  role: 'assistant',
  text: 'Ask me by voice or text where any Zephyr 2026 venue is located on this campus map, or ask for a walking route from your GPS position.',
  suggestedPlaceId: null,
};

function CampusNavigatorApp() {
  const initialRoute = useMemo(() => readRouteFromLocation(), []);
  const [activePage, setActivePage] = useState<'user' | 'admin'>(initialRoute.page);
  const [groupId, setGroupId] = useState<GroupId>(initialRoute.groupId);
  const routeMode = GROUP_THEMES[groupId].routeMode;
  const groupTheme = GROUP_THEMES[groupId];

  // Protected Admin state (Bearer token stored exclusively in memory)
  const [adminToken, setAdminToken] = useState<string | null>(null);
  const [adminAuthState, setAdminAuthState] = useState<AdminAuthState>({
    mode: 'unclaimed',
    configured: false,
    authenticated: false,
  });
  const [adminAuthError, setAdminAuthError] = useState<string | null>(null);
  const [adminAuthBusy, setAdminAuthBusy] = useState(false);
  const [adminTraffic, setAdminTraffic] = useState<CampusTrafficSnapshot | null>(null);
  const [adminGroupFilter, setAdminGroupFilter] = useState<AdminTrafficGroupFilter>('all');
  const [selectedAdminZoneId, setSelectedAdminZoneId] = useState<string | null>(null);

  // Live server schedule & zone config + IST clock
  const [istClock, setIstClock] = useState(() => getIstClockParts());
  const [adminConfig, setAdminConfig] = useState<AdminCampusConfig>(() =>
    createDefaultAdminConfig(),
  );
  const [scheduleConflicts, setScheduleConflicts] = useState<ScheduleConflictFlag[]>([]);

  // Per-group parent arrival progression persisted per IST date & group
  const [groupProgress, setGroupProgress] = useState<StoredGroupProgress>(() =>
    loadGroupProgress(getIstClockParts().dateIso, initialRoute.groupId),
  );
  const [latestArrivalEval, setLatestArrivalEval] = useState<ArrivalEvaluationResult | null>(null);

  const telemetrySessionId = useMemo(() => getOrCreateTelemetrySessionId(), []);
  const walkwayNetworkSegments = useMemo(() => getCampusWalkwayNetworkSegments(), []);

  const {
    status: gpsStatus,
    position: gpsPosition,
    errorMessage,
    requestPreciseLocation,
  } = useGeolocation();

  const [theme, setTheme] = useState<CampusTheme>('day');

  const [introPhase, setIntroPhase] = useState<'visible' | 'fading' | 'done'>('done');
  const [sceneReady, setSceneReady] = useState(false);
  const [viewAngle, setViewAngle] = useState<'perspective' | 'overhead'>('perspective');
  const [recenterTrigger, setRecenterTrigger] = useState(0);

  const [searchQuery, setSearchQuery] = useState('');
  const [searchFocused, setSearchFocused] = useState(false);
  const [manualSelectedPlaceId, setManualSelectedPlaceId] = useState<string | null>(null);
  const [pathDropdownOpen, setPathDropdownOpen] = useState(false);
  const [pathToFilter, setPathToFilter] = useState('');
  const [creatorsMenuOpen, setCreatorsMenuOpen] = useState(false);

  // Voice + Text Chatbot state
  const [aiOpen, setAiOpen] = useState(false);
  const [aiQuery, setAiQuery] = useState('');
  const [aiLoading, setAiLoading] = useState(false);
  const [aiMessages, setAiMessages] = useState<ChatMessage[]>([INITIAL_CHAT_MESSAGE]);
  const [aiVoiceReplyEnabled, setAiVoiceReplyEnabled] = useState(true);
  const [isListeningVoice, setIsListeningVoice] = useState(false);
  const [voiceModeHint, setVoiceModeHint] = useState<string | null>(null);
  const [aiError, setAiError] = useState<string | null>(null);

  const searchBoxRef = useRef<HTMLDivElement | null>(null);
  const pathBoxRef = useRef<HTMLDivElement | null>(null);
  const creatorsBoxRef = useRef<HTMLDivElement | null>(null);
  const chatScrollRef = useRef<HTMLDivElement | null>(null);
  const recognitionRef = useRef<SpeechRecognitionLike | null>(null);
  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const mediaStreamRef = useRef<MediaStream | null>(null);
  const recordingChunksRef = useRef<Blob[]>([]);
  const recordingStopTimerRef = useRef<number | null>(null);

  const [openCampusPrompt, setOpenCampusPrompt] = useState<'confirm' | 'links' | null>(null);
  const [copiedLinkKey, setCopiedLinkKey] = useState<'user' | 'admin' | 'red' | 'blue' | null>(null);

  const navigateToPage = useCallback((page: 'user' | 'admin', targetGroup: GroupId = 'A') => {
    setActivePage(page);
    setSearchFocused(false);
    setPathDropdownOpen(false);
    setCreatorsMenuOpen(false);
    if (page === 'admin') {
      setAdminTraffic(null);
      setAiOpen(false);
    } else {
      setGroupId(targetGroup);
      setManualSelectedPlaceId(null);
    }
    if (typeof window !== 'undefined') {
      const targetUrl = page === 'admin' ? '/admin-traffic' : GROUP_THEMES[targetGroup].canonicalPath;
      if (window.location.pathname !== targetUrl) {
        window.history.pushState({}, '', targetUrl);
      }
    }
  }, []);

  const copyWebsiteLink = useCallback(async (kind: 'user' | 'admin' | 'red' | 'blue', url: string) => {
    try {
      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(url);
      }
      setCopiedLinkKey(kind);
      window.setTimeout(() => {
        setCopiedLinkKey((prev) => (prev === kind ? null : prev));
      }, 1800);
    } catch {
      setCopiedLinkKey(null);
    }
  }, []);

  useEffect(() => {
    const handlePopState = () => {
      const resolved = resolveAppRouteFromPathname(window.location.pathname);
      setActivePage(resolved.page);
      setGroupId(resolved.groupId);
      setManualSelectedPlaceId(null);
    };
    window.addEventListener('popstate', handlePopState);
    return () => window.removeEventListener('popstate', handlePopState);
  }, []);

  // Keep IST clock synced in real time (1s tick, updating state whenever minute or date rolls over)
  useEffect(() => {
    const timer = window.setInterval(() => {
      const next = getIstClockParts();
      setIstClock((prev) =>
        prev.minutesSinceMidnight === next.minutesSinceMidnight && prev.dateIso === next.dateIso
          ? prev
          : next,
      );
    }, 1000);
    return () => window.clearInterval(timer);
  }, []);

  // Sync per-group saved progress when switching group or date rollover
  useEffect(() => {
    setGroupProgress(loadGroupProgress(istClock.dateIso, groupId));
    setLatestArrivalEval(null);
  }, [istClock.dateIso, groupId]);

  // Fetch public schedule config & conflict status on mount and periodically
  useEffect(() => {
    let cancelled = false;
    const fetchConfig = async () => {
      try {
        const res = await fetch('/api/schedule-config', { cache: 'no-store' });
        if (!res.ok || cancelled) return;
        const data = (await res.json()) as {
          config?: AdminCampusConfig;
          conflicts?: ScheduleConflictFlag[];
        };
        if (data.config && !cancelled) setAdminConfig(data.config);
        if (data.conflicts && !cancelled) setScheduleConflicts(data.conflicts);
      } catch {
        // ignore transient network errors
      }
    };
    void fetchConfig();
    const timer = window.setInterval(() => {
      void fetchConfig();
    }, 25000);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
    };
  }, []);

  useLayoutEffect(() => {
    document.documentElement.classList.toggle('dark', theme === 'night');
  }, [theme]);

  const triggerZephyrReplay = useCallback(() => {
    setIntroPhase('visible');
  }, []);

  useEffect(() => {
    if (introPhase !== 'visible' || !sceneReady) return;
    const fadeTimer = window.setTimeout(() => {
      setIntroPhase('fading');
    }, 3200);
    return () => window.clearTimeout(fadeTimer);
  }, [introPhase, sceneReady]);

  useEffect(() => {
    if (introPhase !== 'fading') return;
    const doneTimer = window.setTimeout(() => {
      setIntroPhase('done');
    }, 750);
    return () => window.clearTimeout(doneTimer);
  }, [introPhase]);

  useEffect(() => {
    const handleGlobalKeyDown = (e: KeyboardEvent) => {
      if (e.key !== 'Enter' || e.repeat) return;
      const target = e.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.tagName === 'SELECT' ||
          target.tagName === 'BUTTON' ||
          target.tagName === 'A' ||
          target.isContentEditable)
      ) {
        return;
      }
      setIntroPhase('visible');
    };
    window.addEventListener('keydown', handleGlobalKeyDown);
    return () => window.removeEventListener('keydown', handleGlobalKeyDown);
  }, []);

  const geofenceHysteresisRef = useRef<GeofenceHysteresisState | null>(null);
  const walkwayEdgeRef = useRef<string | null>(null);
  const arrivalStreakRef = useRef<{
    targetId: string | null;
    count: number;
    lastTimestamp: number;
  }>({ targetId: null, count: 0, lastTimestamp: 0 });

  const gpsProjection = useMemo(() => {
    if (!gpsPosition) return null;
    const raw = projectGpsToCampusWorld(gpsPosition.lat, gpsPosition.lng, gpsPosition.accuracy);
    const nextGeo = updateGeofenceHysteresis(
      geofenceHysteresisRef.current,
      raw,
      gpsPosition.rawAccuracy,
      gpsPosition.source,
    );
    geofenceHysteresisRef.current = nextGeo;

    if (!nextGeo.onCampus) {
      walkwayEdgeRef.current = null;
      return {
        ...raw,
        onCampus: false,
      };
    }

    const snapped = snapToWalkwayWithHysteresis(
      raw.local,
      gpsPosition.accuracy,
      walkwayEdgeRef.current,
    );
    walkwayEdgeRef.current = snapped.edgeId;

    return {
      ...raw,
      local: snapped.displayLocal,
      onCampus: true,
    };
  }, [gpsPosition]);

  const userCampusContext = useMemo(() => {
    if (!gpsProjection || !gpsProjection.onCampus) return null;
    return findUserCampusContext(gpsProjection.local);
  }, [gpsProjection]);

  const atDispersalArea = useMemo(() => {
    if (!gpsProjection?.onCampus) return false;
    if (routeMode === 'red') {
      return computeLocalDistanceMeters(gpsProjection.local, WALK_NODES.s2.local) <= 18;
    }
    return (
      computeLocalDistanceMeters(gpsProjection.local, WALK_NODES.fc.local) <= 16 ||
      computeLocalDistanceMeters(gpsProjection.local, WALK_NODES.gate.local) <= 16
    );
  }, [gpsProjection, routeMode]);

  // Core IST Timed Guided Navigation Engine for Active Group (A = Green, B = Red, C = Blue)
  const guidedNav = useMemo(() => {
    return computeGroupGuidedNavigation({
      groupId,
      nowMinutes: istClock.minutesSinceMidnight,
      nowDateIst: istClock.dateIso,
      registered: groupProgress.registered,
      arrivedPlaceIds: groupProgress.arrivedPlaceIds,
      config: adminConfig,
      atDispersalArea,
    });
  }, [groupId, istClock, groupProgress, adminConfig, atDispersalArea]);

  const prevOnCampusRef = useRef<boolean | null>(null);
  const lastSpokenHeadlineRef = useRef<string | null>(null);
  const [geofenceEvent, setGeofenceEvent] = useState<'none' | 'entered' | 'left'>('none');

  // Strict <=3m GPS Arrival Gating + Consecutive Reading Check (No fake GPS or QR bypass)
  useEffect(() => {
    if (activePage !== 'user' || !gpsPosition || !gpsProjection?.onCampus) {
      setLatestArrivalEval(null);
      return;
    }
    const targetId = guidedNav.targetPlaceId;
    if (!targetId) {
      setLatestArrivalEval(null);
      return;
    }
    if (gpsPosition.timestamp === arrivalStreakRef.current.lastTimestamp) {
      return;
    }

    const candidateCoords: LocalPoint[] = [];
    if (targetId === 'gate' || targetId === 'spot-dispersal-east') {
      candidateCoords.push(WALK_NODES.fc.local, WALK_NODES.gate.local);
    } else if (targetId === 'spot-parking') {
      candidateCoords.push(WALK_NODES.s2.local);
      const parkPlace = CAMPUS_PLACES.find((p) => p.id === 'spot-parking');
      if (parkPlace) candidateCoords.push(parkPlace.local);
    } else if (targetId === 'spot-registration-desk-red') {
      candidateCoords.push(adminConfig.redRegistrationLocal);
    } else {
      const place = CAMPUS_PLACES.find((p) => p.id === targetId);
      if (place) {
        candidateCoords.push(place.local);
        const entranceNode = WALK_NODES[place.entranceNodeId];
        if (entranceNode) candidateCoords.push(entranceNode.local);
      }
      if (targetId === 'spot-art-gallery') {
        candidateCoords.push(ART_GALLERY_GARDEN_LOCAL);
      }
      if (targetId === 'spot-simulation') {
        const simPath = CAMPUS_PLACES.find((p) => p.id === 'spot-simulation-pathway');
        if (simPath) {
          candidateCoords.push(simPath.local);
          const simPathEntrance = WALK_NODES[simPath.entranceNodeId];
          if (simPathEntrance) candidateCoords.push(simPathEntrance.local);
        }
      }
    }

    if (candidateCoords.length === 0) return;

    const minDistance = Math.min(
      ...candidateCoords.map((pt) => computeLocalDistanceMeters(gpsProjection.local, pt)),
    );
    const prevCount =
      arrivalStreakRef.current.targetId === targetId ? arrivalStreakRef.current.count : 0;

    const result = evaluateArrivalStrict({
      source: gpsPosition.source,
      accuracyMeters: gpsPosition.rawAccuracy,
      distanceToTargetMeters: minDistance,
      sampleTimestampMs: gpsPosition.timestamp,
      nowMs: Date.now(),
      consecutiveValidCount: prevCount,
      arrivalRadiusMeters: 10.0,
      requiredConsecutiveReadings: 2,
    });

    arrivalStreakRef.current = {
      targetId,
      count: result.nextConsecutiveCount,
      lastTimestamp: gpsPosition.timestamp,
    };
    setLatestArrivalEval(result);

    if (result.arrived) {
      let newlyRecorded = false;
      setGroupProgress((prev) => {
        const regTargetId = groupTheme.registrationPlaceId;
        const shouldMarkRegistered = targetId === regTargetId || prev.registered;
        const alreadyRecorded = prev.arrivedPlaceIds.includes(targetId);
        if (shouldMarkRegistered === prev.registered && alreadyRecorded) {
          return prev;
        }
        newlyRecorded = !alreadyRecorded;
        const nextProgress: StoredGroupProgress = {
          registered: shouldMarkRegistered,
          arrivedPlaceIds: alreadyRecorded
            ? prev.arrivedPlaceIds
            : [...prev.arrivedPlaceIds, targetId],
        };
        saveGroupProgress(istClock.dateIso, groupId, nextProgress);
        return nextProgress;
      });
      if (newlyRecorded) {
        const label = PLACE_DISPLAY_NAMES[targetId] ?? targetId;
        speakText(`Arrived at ${label}.`);
      }
    }
  }, [
    activePage,
    gpsPosition,
    gpsProjection,
    guidedNav.targetPlaceId,
    adminConfig.redRegistrationLocal,
    groupTheme.registrationPlaceId,
    istClock.dateIso,
    groupId,
  ]);

  // User View Only: send live anonymous GPS heartbeat when on campus with device GPS
  useEffect(() => {
    if (
      activePage !== 'user' ||
      !gpsPosition ||
      !gpsProjection?.onCampus ||
      gpsPosition.source !== 'gps'
    ) {
      return;
    }
    let cancelled = false;
    const sendPing = () => {
      if (cancelled) return;
      void fetch('/api/telemetry/ping', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          sessionId: telemetrySessionId,
          group: groupId,
          lat: gpsPosition.lat,
          lng: gpsPosition.lng,
          accuracy: gpsPosition.rawAccuracy,
          activeTargetId: manualSelectedPlaceId ?? guidedNav.targetPlaceId,
        }),
      }).catch(() => {});
    };
    sendPing();
    const timer = window.setInterval(sendPing, 4000);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
    };
  }, [
    activePage,
    gpsPosition,
    gpsProjection,
    telemetrySessionId,
    groupId,
    manualSelectedPlaceId,
    guidedNav.targetPlaceId,
  ]);

  // Admin View Only: check auth status & poll protected 3-color traffic snapshot
  const refreshAdminAuthStatus = useCallback(async (tokenOverride?: string | null) => {
    try {
      const tok = tokenOverride !== undefined ? tokenOverride : adminToken;
      const headers: Record<string, string> = {};
      if (tok) headers.Authorization = `Bearer ${tok}`;
      const resp = await fetch('/api/admin/auth/status', { headers, cache: 'no-store' });
      if (!resp.ok) return;
      const data = (await resp.json()) as AdminAuthState;
      setAdminAuthState(data);
      if (!data.authenticated && tok) {
        setAdminToken(null);
      }
    } catch {
      // ignore
    }
  }, [adminToken]);

  useEffect(() => {
    if (activePage !== 'admin') return;
    void refreshAdminAuthStatus();
  }, [activePage, refreshAdminAuthStatus]);

  useEffect(() => {
    if (activePage !== 'admin' || !adminToken) return;
    let cancelled = false;
    const fetchAdminData = async () => {
      try {
        const trafficResp = await fetch(
          `/api/admin/traffic?group=${encodeURIComponent(adminGroupFilter)}`,
          {
            headers: { Authorization: `Bearer ${adminToken}` },
            cache: 'no-store',
          },
        );
        if (cancelled) return;
        if (trafficResp.status === 401) {
          setAdminToken(null);
          setAdminAuthState((prev) => ({ ...prev, authenticated: false }));
          return;
        }
        if (trafficResp.ok) {
          const data = (await trafficResp.json()) as CampusTrafficSnapshot;
          if (!cancelled) setAdminTraffic(data);
        }
      } catch {
        // ignore
      }
    };
    void fetchAdminData();
    const timer = window.setInterval(() => {
      void fetchAdminData();
    }, 3000);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
    };
  }, [activePage, adminToken, adminGroupFilter]);

  const handleAdminBootstrap = useCallback(async (password: string) => {
    setAdminAuthBusy(true);
    setAdminAuthError(null);
    try {
      const res = await fetch('/api/admin/auth/bootstrap', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ password }),
      });
      const data = (await res.json()) as { token?: string; error?: string };
      if (!res.ok || !data.token) {
        setAdminAuthError(data.error || 'Could not bootstrap admin password.');
      } else {
        setAdminToken(data.token);
        setAdminAuthState({ mode: 'claimed', configured: true, authenticated: true });
      }
    } catch {
      setAdminAuthError('Unable to reach server for admin setup.');
    } finally {
      setAdminAuthBusy(false);
    }
  }, []);

  const handleAdminLogin = useCallback(async (password: string) => {
    setAdminAuthBusy(true);
    setAdminAuthError(null);
    try {
      const res = await fetch('/api/admin/auth/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ password }),
      });
      const data = (await res.json()) as { token?: string; error?: string };
      if (!res.ok || !data.token) {
        setAdminAuthError(data.error || 'Invalid administrator password.');
      } else {
        setAdminToken(data.token);
        setAdminAuthState((prev) => ({ ...prev, configured: true, authenticated: true }));
      }
    } catch {
      setAdminAuthError('Unable to reach server for sign-in.');
    } finally {
      setAdminAuthBusy(false);
    }
  }, []);

  const handleAdminLogout = useCallback(async () => {
    try {
      if (adminToken) {
        await fetch('/api/admin/auth/logout', {
          method: 'POST',
          headers: { Authorization: `Bearer ${adminToken}` },
        });
      }
    } finally {
      setAdminToken(null);
      setAdminTraffic(null);
      setSelectedAdminZoneId(null);
      setAdminAuthState((prev) => ({ ...prev, authenticated: false }));
    }
  }, [adminToken]);

  const handleSaveAdminConfig = useCallback(
    async (nextConfig: AdminCampusConfig): Promise<boolean> => {
      if (!adminToken) return false;
      try {
        const res = await fetch('/api/admin/config', {
          method: 'PUT',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${adminToken}`,
          },
          body: JSON.stringify(nextConfig),
        });
        if (!res.ok) return false;
        const data = (await res.json()) as {
          config?: AdminCampusConfig;
          conflicts?: ScheduleConflictFlag[];
        };
        if (data.config) setAdminConfig(data.config);
        if (data.conflicts) setScheduleConflicts(data.conflicts);
        return true;
      } catch {
        return false;
      }
    },
    [adminToken],
  );

  useEffect(() => {
    if (activePage !== 'user' || !gpsProjection) return;
    const prev = prevOnCampusRef.current;
    const curr = gpsProjection.onCampus;
    let headlineToSpeak: string | null = null;
    if (prev === null) {
      setGeofenceEvent(curr ? 'entered' : 'none');
      headlineToSpeak = curr ? 'You have entered the school.' : 'You are not inside the school.';
    } else if (!prev && curr) {
      setGeofenceEvent('entered');
      headlineToSpeak = 'You have entered the school.';
    } else if (prev && !curr) {
      setGeofenceEvent('left');
      headlineToSpeak = 'You have left the school.';
    }
    prevOnCampusRef.current = curr;

    if (headlineToSpeak && lastSpokenHeadlineRef.current !== headlineToSpeak) {
      lastSpokenHeadlineRef.current = headlineToSpeak;
      speakText(headlineToSpeak);
    }
  }, [activePage, gpsProjection]);

  const visiblePlacesForGroup = useMemo(() => {
    return CAMPUS_PLACES.filter((p) => {
      if (routeMode === 'red') {
        return p.id !== 'spot-registration-desk' && p.id !== 'spot-dispersal-east';
      }
      return p.id !== 'spot-registration-desk-red' && p.id !== 'spot-parking';
    });
  }, [routeMode]);

  const effectiveTargetPlaceId = manualSelectedPlaceId ?? guidedNav.targetPlaceId;
  const selectedPlaceId = effectiveTargetPlaceId;

  const selectedPlace: CampusPlace | null = useMemo(() => {
    if (!selectedPlaceId) return null;
    return CAMPUS_PLACES.find((p) => p.id === selectedPlaceId) ?? null;
  }, [selectedPlaceId]);

  const manualOverridePlace: CampusPlace | null = useMemo(() => {
    if (!manualSelectedPlaceId) return null;
    return CAMPUS_PLACES.find((p) => p.id === manualSelectedPlaceId) ?? null;
  }, [manualSelectedPlaceId]);

  const currentPositionLabel = useMemo(() => {
    if (!gpsPosition) {
      return 'Waiting for live GPS permission';
    }
    if (gpsProjection?.onCampus && userCampusContext) {
      return `Current Position · ${userCampusContext.headline}`;
    }
    if (gpsProjection?.onCampus) {
      return 'Current Position · Inside Campus';
    }
    return routeMode === 'red'
      ? 'Outside School Boundary (Routing via Red Entry)'
      : 'Outside School Boundary (Routing via Main Gate)';
  }, [gpsPosition, gpsProjection, userCampusContext, routeMode]);

  const activeRoute = useMemo(() => {
    if (!effectiveTargetPlaceId) return null;
    const origin =
      gpsPosition && gpsProjection?.onCampus
        ? { lat: gpsPosition.lat, lng: gpsPosition.lng }
        : gpsPosition
          ? { lat: gpsPosition.lat, lng: gpsPosition.lng }
          : null;
    return findShortestCampusPath(origin, effectiveTargetPlaceId, {
      redDeskLocal: adminConfig.redRegistrationLocal,
      routeMode,
    });
  }, [effectiveTargetPlaceId, gpsPosition, gpsProjection, adminConfig.redRegistrationLocal, routeMode]);

  const activeRoutes: ComputedCampusRoute[] = useMemo(() => {
    return activeRoute ? [activeRoute] : [];
  }, [activeRoute]);

  const selectedPlaceIds = useMemo(
    () => (selectedPlaceId ? [selectedPlaceId] : []),
    [selectedPlaceId],
  );

  const filteredPlaces = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return visiblePlacesForGroup;
    return visiblePlacesForGroup.filter(
      (p) =>
        p.name.toLowerCase().includes(q) ||
        p.buildingName.toLowerCase().includes(q) ||
        p.description.toLowerCase().includes(q) ||
        Boolean(p.keywords?.some((kw) => kw.toLowerCase().includes(q))),
    );
  }, [searchQuery, visiblePlacesForGroup]);

  const filteredPathPlaces = useMemo(() => {
    const q = pathToFilter.trim().toLowerCase();
    if (!q) return visiblePlacesForGroup;
    return visiblePlacesForGroup.filter(
      (p) =>
        p.name.toLowerCase().includes(q) ||
        p.buildingName.toLowerCase().includes(q) ||
        p.description.toLowerCase().includes(q) ||
        Boolean(p.keywords?.some((kw) => kw.toLowerCase().includes(q))),
    );
  }, [pathToFilter, visiblePlacesForGroup]);

  useEffect(() => {
    const handleOutside = (e: MouseEvent) => {
      if (searchBoxRef.current && !searchBoxRef.current.contains(e.target as Node)) {
        setSearchFocused(false);
      }
      if (pathBoxRef.current && !pathBoxRef.current.contains(e.target as Node)) {
        setPathDropdownOpen(false);
      }
      if (creatorsBoxRef.current && !creatorsBoxRef.current.contains(e.target as Node)) {
        setCreatorsMenuOpen(false);
      }
    };
    document.addEventListener('mousedown', handleOutside);
    return () => document.removeEventListener('mousedown', handleOutside);
  }, []);

  const handleSelectPlace = useCallback(
    (placeId: string) => {
      if (placeId === 'origin-car-area') {
        setManualSelectedPlaceId(routeMode === 'red' ? 'spot-parking' : 'spot-dispersal-east');
        setSearchFocused(false);
        setPathDropdownOpen(false);
        return;
      }
      const match = CAMPUS_PLACES.find((p) => p.id === placeId || p.buildingId === placeId);
      if (!match) return;
      if (!gpsPosition && gpsStatus !== 'denied') {
        requestPreciseLocation();
      }
      setManualSelectedPlaceId(match.id);
      setSearchFocused(false);
      setPathDropdownOpen(false);
      setPathToFilter('');
    },
    [gpsPosition, gpsStatus, requestPreciseLocation, routeMode],
  );

  const handleClearRoute = useCallback(() => {
    setManualSelectedPlaceId(null);
    setPathDropdownOpen(false);
    setPathToFilter('');
  }, []);

  const sendCampusChatPrompt = useCallback(
    async (rawText: string) => {
      const q = rawText.trim();
      if (!q || aiLoading) return;
      const userMsg: ChatMessage = { id: `u-${Date.now()}`, role: 'user', text: q };
      const historyPayload = [...aiMessages, userMsg].slice(-6).map((m) => ({
        role: m.role,
        text: m.text,
      }));
      setAiMessages((prev) => [...prev, userMsg]);
      setAiQuery('');
      setAiLoading(true);
      setAiError(null);

      try {
        const res = await fetch('/api/campus/ask', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            query: q,
            lat: gpsPosition?.lat,
            lng: gpsPosition?.lng,
            onCampus: Boolean(gpsProjection?.onCampus),
            accuracyMeters: gpsPosition?.accuracy,
            distanceToCampusMeters: gpsProjection?.distanceToCampusMeters,
            currentLocationLabel: currentPositionLabel,
            history: historyPayload,
          }),
        });
        const data = (await res.json()) as {
          answer?: string;
          suggestedPlaceId?: string | null;
          error?: string;
        };
        if (!res.ok) {
          setAiError(data.error || 'Campus guide is currently unavailable.');
        } else {
          const replyText =
            data.answer || 'Ask about any Zephyr 2026 campus venue to see its path on the map.';
          const assistantMsg: ChatMessage = {
            id: `a-${Date.now()}`,
            role: 'assistant',
            text: replyText,
            suggestedPlaceId: data.suggestedPlaceId ?? null,
          };
          setAiMessages((prev) => [...prev, assistantMsg]);
          if (
            data.suggestedPlaceId &&
            /(route|path|take me|go to|navigate|directions|how do i get|show)/i.test(q)
          ) {
            handleSelectPlace(data.suggestedPlaceId);
          }
          if (aiVoiceReplyEnabled) {
            speakText(replyText);
          }
        }
      } catch {
        setAiError('Unable to reach Campus Guide right now.');
      } finally {
        setAiLoading(false);
      }
    },
    [
      aiLoading,
      aiMessages,
      aiVoiceReplyEnabled,
      currentPositionLabel,
      gpsPosition,
      gpsProjection,
      handleSelectPlace,
    ],
  );

  const handleAskCampusAi = useCallback(
    async (e: React.FormEvent) => {
      e.preventDefault();
      unlockSpeechSynthesis();
      await sendCampusChatPrompt(aiQuery);
    },
    [aiQuery, sendCampusChatPrompt],
  );

  const stopAllVoiceCapture = useCallback(() => {
    if (recordingStopTimerRef.current) {
      window.clearTimeout(recordingStopTimerRef.current);
      recordingStopTimerRef.current = null;
    }
    try {
      recognitionRef.current?.stop();
    } catch {
      // ignore
    }
    recognitionRef.current = null;
    if (mediaRecorderRef.current && mediaRecorderRef.current.state !== 'inactive') {
      try {
        mediaRecorderRef.current.stop();
      } catch {
        // ignore
      }
    }
    mediaStreamRef.current?.getTracks().forEach((t) => t.stop());
    mediaStreamRef.current = null;
    setIsListeningVoice(false);
  }, []);

  const startMediaRecorderFallback = useCallback(
    async (stream: MediaStream) => {
      if (typeof MediaRecorder === 'undefined') {
        stream.getTracks().forEach((t) => t.stop());
        setAiError('Microphone recording is not supported in this browser.');
        setIsListeningVoice(false);
        return;
      }

      const preferredTypes = ['audio/webm;codecs=opus', 'audio/webm', 'audio/mp4', 'audio/ogg'];
      const chosenMime =
        preferredTypes.find((mt) => MediaRecorder.isTypeSupported?.(mt)) || '';

      const recorder = chosenMime
        ? new MediaRecorder(stream, { mimeType: chosenMime })
        : new MediaRecorder(stream);

      recordingChunksRef.current = [];
      mediaRecorderRef.current = recorder;

      recorder.ondataavailable = (ev) => {
        if (ev.data && ev.data.size > 0) {
          recordingChunksRef.current.push(ev.data);
        }
      };

      recorder.onstop = async () => {
        if (recordingStopTimerRef.current) {
          window.clearTimeout(recordingStopTimerRef.current);
          recordingStopTimerRef.current = null;
        }
        stream.getTracks().forEach((t) => t.stop());
        mediaStreamRef.current = null;
        mediaRecorderRef.current = null;
        setIsListeningVoice(false);

        const chunks = recordingChunksRef.current;
        recordingChunksRef.current = [];
        if (chunks.length === 0) {
          setVoiceModeHint(null);
          return;
        }

        const mimeType = recorder.mimeType || chosenMime || 'audio/webm';
        const blob = new Blob(chunks, { type: mimeType });
        if (blob.size < 400) {
          setVoiceModeHint(null);
          setAiError('No speech detected. Hold the mic open for a full question and try again.');
          return;
        }

        setVoiceModeHint('Transcribing your voice...');
        try {
          const audioBase64 = await blobToBase64(blob);
          const resp = await fetch('/api/campus/transcribe', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ audioBase64, mimeType }),
          });
          const data = (await resp.json()) as { transcript?: string; error?: string };
          setVoiceModeHint(null);
          if (!resp.ok || !data.transcript?.trim()) {
            setAiError(data.error || 'Could not understand the recording. Please try speaking again.');
            return;
          }
          await sendCampusChatPrompt(data.transcript.trim());
        } catch {
          setVoiceModeHint(null);
          setAiError('Voice transcription failed. You can also type your question below.');
        }
      };

      setAiError(null);
      setVoiceModeHint('Recording voice... speak clearly, then tap Mic to send');
      setIsListeningVoice(true);
      recorder.start();

      recordingStopTimerRef.current = window.setTimeout(() => {
        if (recorder.state === 'recording') {
          recorder.stop();
        }
      }, 9000);
    },
    [sendCampusChatPrompt],
  );

  const beginVoiceRecordingFallback = useCallback(async () => {
    if (!navigator.mediaDevices?.getUserMedia) {
      setAiError('Microphone capture is unavailable in this browser. Please type your question.');
      setIsListeningVoice(false);
      setVoiceModeHint(null);
      return;
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      mediaStreamRef.current = stream;
      await startMediaRecorderFallback(stream);
    } catch {
      setIsListeningVoice(false);
      setVoiceModeHint(null);
      setAiError('Microphone permission denied. Allow microphone access in browser settings.');
    }
  }, [startMediaRecorderFallback]);

  const handleToggleVoiceMic = useCallback(async () => {
    unlockSpeechSynthesis();
    if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
      window.speechSynthesis.cancel();
    }

    if (isListeningVoice) {
      if (mediaRecorderRef.current && mediaRecorderRef.current.state === 'recording') {
        mediaRecorderRef.current.stop();
        return;
      }
      stopAllVoiceCapture();
      setVoiceModeHint(null);
      return;
    }

    setAiError(null);

    const w = window as unknown as {
      SpeechRecognition?: new () => SpeechRecognitionLike;
      webkitSpeechRecognition?: new () => SpeechRecognitionLike;
    };
    const Ctor = w.SpeechRecognition || w.webkitSpeechRecognition;

    if (!Ctor) {
      await beginVoiceRecordingFallback();
      return;
    }

    let gotFinal = false;
    let latestTranscript = '';
    let fellBackToRecorder = false;
    const startedAt = Date.now();

    try {
      const rec = new Ctor();
      rec.lang = 'en-IN';
      rec.continuous = false;
      rec.interimResults = true;
      rec.maxAlternatives = 1;

      rec.onresult = (event) => {
        let combined = '';
        let hasFinal = false;
        for (let i = 0; i < event.results.length; i++) {
          const r = event.results[i];
          combined += (r?.[0]?.transcript || '') + ' ';
          if (r?.isFinal) hasFinal = true;
        }
        const cleaned = combined.trim();
        if (cleaned) {
          latestTranscript = cleaned;
          setAiQuery(cleaned);
        }
        if (hasFinal && cleaned) {
          gotFinal = true;
          stopAllVoiceCapture();
          setVoiceModeHint(null);
          void sendCampusChatPrompt(cleaned);
        }
      };

      rec.onerror = (ev) => {
        const errCode = ev?.error || '';
        recognitionRef.current = null;
        if (errCode === 'aborted') {
          setIsListeningVoice(false);
          setVoiceModeHint(null);
          return;
        }
        if (!fellBackToRecorder && !gotFinal) {
          fellBackToRecorder = true;
          void beginVoiceRecordingFallback();
          return;
        }
        setIsListeningVoice(false);
        setVoiceModeHint(null);
      };

      rec.onend = () => {
        if (fellBackToRecorder) return;
        recognitionRef.current = null;
        if (gotFinal) return;
        if (latestTranscript) {
          gotFinal = true;
          setIsListeningVoice(false);
          setVoiceModeHint(null);
          void sendCampusChatPrompt(latestTranscript);
          return;
        }
        if (Date.now() - startedAt < 1800) {
          fellBackToRecorder = true;
          void beginVoiceRecordingFallback();
          return;
        }
        setIsListeningVoice(false);
        setVoiceModeHint(null);
        setAiError('No speech detected. Tap the mic and speak a clear campus question.');
      };

      recognitionRef.current = rec;
      setVoiceModeHint('Listening... speak your question');
      setIsListeningVoice(true);
      rec.start();
    } catch {
      await beginVoiceRecordingFallback();
    }
  }, [
    beginVoiceRecordingFallback,
    isListeningVoice,
    sendCampusChatPrompt,
    stopAllVoiceCapture,
  ]);

  useEffect(() => {
    if (chatScrollRef.current) {
      chatScrollRef.current.scrollTop = chatScrollRef.current.scrollHeight;
    }
  }, [aiMessages, aiOpen]);

  const gpsBoundaryDisplay = useMemo(() => {
    if (gpsPosition && gpsProjection) {
      if (gpsProjection.onCampus) {
        const headline = userCampusContext
          ? `You are here · ${userCampusContext.headline}`
          : 'You are here · Inside campus';
        return {
          tone: 'inside' as const,
          headline,
          detail: `GPS ±${gpsPosition.rawAccuracy.toFixed(1)}m`,
        };
      }
      if (geofenceEvent === 'left') {
        return {
          tone: 'outside' as const,
          headline: 'Left school boundary',
          detail: 'Outside campus',
        };
      }
      return {
        tone: 'outside' as const,
        headline: 'Outside school',
        detail: 'Network route ready',
      };
    }
    if (gpsStatus === 'denied') {
      return {
        tone: 'pending' as const,
        headline: 'GPS blocked',
        detail: 'Allow location permission',
      };
    }
    if (gpsStatus === 'unavailable') {
      return {
        tone: 'pending' as const,
        headline: 'GPS unavailable',
        detail: '3D campus view',
      };
    }
    if (gpsStatus === 'prompting') {
      return {
        tone: 'pending' as const,
        headline: 'Locating GPS…',
        detail: 'Confirm browser prompt',
      };
    }
    return {
      tone: 'pending' as const,
      headline: 'GPS off',
      detail: 'Tap Enable GPS below',
    };
  }, [gpsStatus, gpsPosition, gpsProjection, userCampusContext, geofenceEvent]);

  const isNight = theme === 'night';
  const isAdmin = activePage === 'admin';
  const originUrl = typeof window !== 'undefined' ? window.location.origin : '';
  const campusMapGreenUrl = `${originUrl}/group-a`;
  const campusMapRedUrl = `${originUrl}/group-b`;
  const campusMapBlueUrl = `${originUrl}/group-c`;
  const adminTrafficFullUrl = `${originUrl}/admin-traffic`;
  const showOffCampusNetwork =
    !isAdmin && Boolean(gpsProjection && !gpsProjection.onCampus && activeRoute);

  return (
    <main
      className="relative h-screen w-screen overflow-hidden bg-sky-50 text-slate-900 dark:bg-[#130b33] dark:text-slate-50"
      data-app-theme={theme}
      data-active-page={activePage}
      data-group-id={groupId}
      data-route-mode={routeMode}
    >
      {/* Primary Interactive 3D Campus Viewport */}
      <Campus3DCanvas
        mode={activePage}
        routeMode={routeMode}
        theme={theme}
        gpsPosition={isAdmin ? null : gpsPosition}
        gpsProjection={isAdmin ? null : gpsProjection}
        gpsStatus={isAdmin ? 'unavailable' : gpsStatus}
        viewAngle={viewAngle}
        activeRoute={isAdmin ? null : activeRoute}
        activeRoutes={isAdmin ? [] : activeRoutes}
        networkEdges={walkwayNetworkSegments}
        showNetworkOverlay={showOffCampusNetwork}
        trafficSegments={isAdmin && adminToken ? adminTraffic?.segments ?? [] : []}
        trafficZones={isAdmin && adminToken ? adminTraffic?.zones ?? [] : []}
        selectedZoneId={isAdmin && adminToken ? selectedAdminZoneId : null}
        redRegistrationLocal={adminConfig.redRegistrationLocal}
        selectedPlaceId={isAdmin ? null : selectedPlaceId}
        selectedPlaceIds={isAdmin ? [] : selectedPlaceIds}
        introActive={!isAdmin && introPhase === 'visible'}
        recenterTrigger={recenterTrigger}
        onSceneReady={() => setSceneReady(true)}
        onSelectPlace={isAdmin ? () => {} : handleSelectPlace}
        onSelectZone={isAdmin && adminToken ? (zoneId) => setSelectedAdminZoneId(zoneId) : undefined}
      />

      {/* Slim Horizontal Top Bar */}
      <header className="pointer-events-none fixed top-2.5 right-2.5 left-2.5 z-20 flex flex-col gap-1.5 sm:top-3 sm:right-4 sm:left-4">
        <div className="pointer-events-auto flex flex-wrap items-center justify-between gap-1.5 rounded-xl border border-slate-200/95 bg-white/95 px-2.5 py-1.5 text-slate-900 shadow-lg dark:border-fuchsia-400/50 dark:bg-[#14153f]/95 dark:text-slate-50">
          <div className="flex min-w-0 items-center gap-2">
            <h1 className="font-display flex items-center gap-1.5 text-xs font-bold tracking-tight text-slate-900 sm:text-sm dark:text-white">
              <span className="truncate">Sanskriti The Gurukul</span>
              <button
                type="button"
                onClick={triggerZephyrReplay}
                aria-label="Replay Zephyr 2026 animation"
                title="Replay Zephyr 2026 intro animation"
                className="shrink-0 cursor-pointer rounded-md border border-sky-500/35 bg-sky-50 px-1.5 py-0.5 text-[11px] font-bold text-sky-700 transition-colors hover:bg-sky-100 dark:border-fuchsia-400/60 dark:bg-[#26144d] dark:text-fuchsia-100"
              >
                Zephyr 2026
              </button>
            </h1>

            {!isAdmin && (
              <div
                data-testid="group-website-badge"
                className={`inline-flex items-center gap-1 rounded-md px-2 py-0.5 text-[11px] font-extrabold ${
                  routeMode === 'red'
                    ? 'bg-red-100 text-red-800 dark:bg-red-950/80 dark:text-red-200'
                    : routeMode === 'blue'
                      ? 'bg-blue-100 text-blue-800 dark:bg-blue-950/80 dark:text-blue-200'
                      : 'bg-green-100 text-green-800 dark:bg-emerald-950/80 dark:text-emerald-200'
                }`}
              >
                <span>{groupTheme.label}</span>
                <span className="hidden opacity-75 sm:inline">· {istClock.clock12} IST</span>
              </div>
            )}

            {!isAdmin && (
              <div
                data-testid="gps-status-text"
                className={`hidden items-center gap-1 rounded-md px-2 py-0.5 text-[11px] font-semibold lg:inline-flex ${
                  gpsBoundaryDisplay.tone === 'inside'
                    ? 'bg-teal-50 text-teal-800 dark:bg-emerald-950/70 dark:text-emerald-300'
                    : gpsBoundaryDisplay.tone === 'outside'
                      ? 'bg-amber-50 text-amber-800 dark:bg-amber-950/70 dark:text-amber-300'
                      : 'bg-slate-100 text-slate-700 dark:bg-indigo-950/70 dark:text-cyan-200'
                }`}
              >
                {gpsBoundaryDisplay.tone === 'inside' ? (
                  <Navigation className="h-3 w-3 shrink-0" />
                ) : gpsBoundaryDisplay.tone === 'outside' ? (
                  <MapPinOff className="h-3 w-3 shrink-0" />
                ) : (
                  <Compass className="h-3 w-3 shrink-0" />
                )}
                <span className="max-w-[230px] truncate">
                  {gpsBoundaryDisplay.headline} · {gpsBoundaryDisplay.detail}
                </span>
              </div>
            )}

            {isAdmin && (
              <div
                data-testid="admin-mode-badge"
                className="inline-flex items-center gap-1 rounded-md bg-slate-900 px-2 py-0.5 text-[11px] font-bold text-white dark:bg-indigo-900"
              >
                <ShieldCheck className="h-3 w-3 text-sky-400" />
                <span>Admin Crowd Monitor · {istClock.clock12} IST</span>
              </div>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-1.5">
            <nav
              aria-label="Website Switcher"
              data-testid="page-switcher"
              className="inline-flex items-center rounded-lg border border-slate-200 bg-slate-50 p-0.5 dark:border-cyan-400/45 dark:bg-[#0f1336]"
            >
              <button
                type="button"
                data-testid="nav-group-a-btn"
                onClick={() => {
                  setOpenCampusPrompt(null);
                  navigateToPage('user', 'A');
                }}
                aria-current={!isAdmin && groupId === 'A' ? 'page' : undefined}
                className={`inline-flex cursor-pointer items-center gap-1 whitespace-nowrap rounded-md px-1.5 py-1 text-[11px] font-bold transition-colors sm:px-2 ${
                  !isAdmin && groupId === 'A'
                    ? 'bg-green-600 text-white shadow-sm'
                    : 'text-slate-600 hover:text-slate-900 dark:text-indigo-200 dark:hover:text-white'
                }`}
              >
                <span>Group A</span>
              </button>
              <button
                type="button"
                data-testid="nav-group-b-btn"
                onClick={() => {
                  setOpenCampusPrompt(null);
                  navigateToPage('user', 'B');
                }}
                aria-current={!isAdmin && groupId === 'B' ? 'page' : undefined}
                className={`inline-flex cursor-pointer items-center gap-1 whitespace-nowrap rounded-md px-1.5 py-1 text-[11px] font-bold transition-colors sm:px-2 ${
                  !isAdmin && groupId === 'B'
                    ? 'bg-red-600 text-white shadow-sm'
                    : 'text-slate-600 hover:text-slate-900 dark:text-indigo-200 dark:hover:text-white'
                }`}
              >
                <span>Group B</span>
              </button>
              <button
                type="button"
                data-testid="nav-group-c-btn"
                onClick={() => {
                  setOpenCampusPrompt(null);
                  navigateToPage('user', 'C');
                }}
                aria-current={!isAdmin && groupId === 'C' ? 'page' : undefined}
                className={`inline-flex cursor-pointer items-center gap-1 whitespace-nowrap rounded-md px-1.5 py-1 text-[11px] font-bold transition-colors sm:px-2 ${
                  !isAdmin && groupId === 'C'
                    ? 'bg-blue-600 text-white shadow-sm'
                    : 'text-slate-600 hover:text-slate-900 dark:text-indigo-200 dark:hover:text-white'
                }`}
              >
                <span>Group C</span>
              </button>
              <button
                type="button"
                data-testid="nav-admin-view-btn"
                onClick={() => {
                  setOpenCampusPrompt(null);
                  navigateToPage('admin');
                }}
                aria-current={isAdmin ? 'page' : undefined}
                className={`inline-flex cursor-pointer items-center gap-1 rounded-md px-2 py-1 text-[11px] font-bold transition-colors ${
                  isAdmin
                    ? 'bg-slate-900 text-white shadow-sm dark:bg-fuchsia-600'
                    : 'text-slate-600 hover:text-slate-900 dark:text-indigo-200 dark:hover:text-white'
                }`}
              >
                <Activity className="h-3 w-3" />
                <span>Admin</span>
              </button>
              <button
                type="button"
                data-testid="website-links-btn"
                onClick={() =>
                  setOpenCampusPrompt((prev) => (prev === 'links' ? null : 'links'))
                }
                aria-label="Open website page links"
                title="Show Group A, B, C & Admin URLs"
                className="inline-flex cursor-pointer items-center gap-1 rounded-md px-2 py-1 text-[11px] font-semibold text-slate-600 transition-colors hover:bg-white hover:text-slate-900 dark:text-indigo-200 dark:hover:bg-[#191b4c] dark:hover:text-white"
              >
                <Link2 className="h-3 w-3" />
                <span className="hidden md:inline">Links</span>
              </button>
            </nav>

            {/* Creators Dropdown (positioned above search and path options) */}
            <div ref={creatorsBoxRef} className="relative">
              <button
                type="button"
                onClick={() => setCreatorsMenuOpen((prev) => !prev)}
                data-testid="creators-dropdown-btn"
                aria-expanded={creatorsMenuOpen}
                className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-amber-300/80 bg-amber-50/90 px-2.5 py-1 text-[11px] font-bold text-amber-950 transition-colors hover:bg-amber-100 dark:border-fuchsia-400/50 dark:bg-[#22154b] dark:text-amber-200 dark:hover:bg-[#2d1b63]"
              >
                <Users className="h-3.5 w-3.5 shrink-0 text-amber-700 dark:text-amber-300" />
                <span className="hidden sm:inline">Know about the creators</span>
                <span className="sm:hidden">Creators</span>
                <ChevronDown
                  className={`h-3.5 w-3.5 shrink-0 transition-transform ${
                    creatorsMenuOpen ? 'rotate-180' : ''
                  }`}
                />
              </button>

              {creatorsMenuOpen && (
                <div
                  data-testid="creators-dropdown-menu"
                  className="absolute top-full right-0 z-40 mt-1.5 w-68 rounded-xl border border-amber-200 bg-white p-3 text-slate-900 shadow-2xl dark:border-fuchsia-400/50 dark:bg-[#171645] dark:text-slate-100"
                >
                  <div className="flex items-center gap-1.5 text-[11px] font-bold tracking-wide text-amber-800 uppercase dark:text-amber-300">
                    <GraduationCap className="h-3.5 w-3.5 shrink-0" />
                    <span>Sanskriti Gurukul Creators</span>
                  </div>
                  <div className="mt-2 space-y-1.5 text-xs">
                    <div className="flex items-center justify-between rounded-lg bg-amber-50/80 px-2.5 py-1.5 dark:bg-indigo-950/70">
                      <span className="font-bold text-slate-900 dark:text-white">
                        Kairav Agarwal
                      </span>
                      <span className="text-[11px] font-semibold text-amber-800 dark:text-cyan-300">
                        Class 8
                      </span>
                    </div>
                    <div className="flex items-center justify-between rounded-lg bg-amber-50/80 px-2.5 py-1.5 dark:bg-indigo-950/70">
                      <span className="font-bold text-slate-900 dark:text-white">
                        Vedaansh Beria
                      </span>
                      <span className="text-[11px] font-semibold text-amber-800 dark:text-cyan-300">
                        Class 8
                      </span>
                    </div>
                    <div className="flex items-center justify-between rounded-lg bg-amber-50/80 px-2.5 py-1.5 dark:bg-indigo-950/70">
                      <span className="font-bold text-slate-900 dark:text-white">
                        Panav Bajaj
                      </span>
                      <span className="text-[11px] font-semibold text-amber-800 dark:text-cyan-300">
                        Class 8
                      </span>
                    </div>
                  </div>
                </div>
              )}
            </div>

            <div
              className="hidden items-center rounded-lg border border-slate-200 bg-slate-50 p-0.5 sm:inline-flex dark:border-fuchsia-400/45 dark:bg-[#0f1336]"
              role="group"
              aria-label="Theme Mode"
            >
              <button
                type="button"
                onClick={() => setTheme('day')}
                aria-pressed={theme === 'day'}
                data-testid="theme-day-btn"
                className={`inline-flex cursor-pointer items-center gap-1 rounded-md px-2 py-1 text-[11px] font-semibold ${
                  theme === 'day'
                    ? 'bg-amber-400 text-slate-950 shadow-sm'
                    : 'text-slate-600 hover:text-slate-900 dark:text-indigo-200 dark:hover:text-white'
                }`}
              >
                <Sun className="h-3 w-3" />
                Day
              </button>
              <button
                type="button"
                onClick={() => setTheme('night')}
                aria-pressed={theme === 'night'}
                data-testid="theme-night-btn"
                className={`inline-flex cursor-pointer items-center gap-1 rounded-md px-2 py-1 text-[11px] font-semibold ${
                  theme === 'night'
                    ? 'bg-gradient-to-r from-fuchsia-500 via-violet-500 to-cyan-500 text-white shadow-md'
                    : 'text-slate-600 hover:text-slate-900 dark:text-indigo-200 dark:hover:text-white'
                }`}
              >
                <Moon className="h-3 w-3" />
                Night
              </button>
            </div>
          </div>
        </div>

        {/* Horizontal Search & Path Row (User View Only) */}
        {!isAdmin && (
          <div
            className="pointer-events-auto flex w-full max-w-[780px] flex-row flex-nowrap items-center gap-1.5 sm:gap-2"
            data-testid="horizontal-nav-row"
          >
            <div ref={searchBoxRef} className="relative min-w-0 flex-1">
              <div className="flex items-center gap-2 rounded-xl border border-slate-200/95 bg-white/95 px-2.5 py-1.5 shadow-md sm:px-3 sm:py-2 dark:border-cyan-400/45 dark:bg-[#13173d]/95">
                <Search className="h-3.5 w-3.5 shrink-0 text-slate-400 sm:h-4 sm:w-4 dark:text-cyan-300" />
                <label htmlFor="campus-map-search" className="sr-only">
                  Search the Map
                </label>
                <input
                  id="campus-map-search"
                  type="text"
                  value={searchQuery}
                  onFocus={() => {
                    setSearchFocused(true);
                    if (!gpsPosition && gpsStatus !== 'denied') {
                      requestPreciseLocation();
                    }
                  }}
                  onChange={(e) => {
                    setSearchQuery(e.target.value);
                    setSearchFocused(true);
                  }}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' && filteredPlaces.length > 0) {
                      e.preventDefault();
                      handleSelectPlace(filteredPlaces[0].id);
                    }
                  }}
                  placeholder="Search (Mime Show, Stage Show, Puppet Show...)"
                  className="w-full min-w-0 bg-transparent text-xs text-slate-900 placeholder-slate-400 focus:outline-none dark:text-white dark:placeholder-indigo-300/75"
                />
                {searchQuery && (
                  <button
                    type="button"
                    onClick={() => setSearchQuery('')}
                    aria-label="Clear search"
                    className="cursor-pointer rounded p-0.5 text-slate-400 hover:bg-slate-100 hover:text-slate-900 dark:text-cyan-300 dark:hover:bg-violet-900/60 dark:hover:text-white"
                  >
                    <X className="h-3.5 w-3.5" />
                  </button>
                )}
              </div>

              {searchFocused && (
                <div
                  className="absolute top-full right-0 left-0 z-30 mt-1.5 max-h-60 overflow-y-auto rounded-xl border border-slate-200 bg-white p-1.5 shadow-2xl dark:border-cyan-400/45 dark:bg-[#13173d]/95"
                  data-testid="search-results-list"
                >
                  {filteredPlaces.length === 0 ? (
                    <div className="px-3 py-2 text-xs text-slate-500 dark:text-indigo-200">
                      No matching campus locations
                    </div>
                  ) : (
                    filteredPlaces.map((place) => (
                      <button
                        key={place.id}
                        type="button"
                        onClick={() => handleSelectPlace(place.id)}
                        className="flex w-full cursor-pointer items-center justify-between gap-2 rounded-lg px-2.5 py-2 text-left text-xs transition-colors hover:bg-slate-100 dark:hover:bg-violet-900/60"
                      >
                        <div>
                          <div className="font-semibold text-slate-900 dark:text-white">
                            {place.name}
                          </div>
                          <div className="text-[11px] text-slate-500 dark:text-indigo-200/80">
                            {place.buildingName}
                          </div>
                        </div>
                        <span className="shrink-0 rounded-md bg-blue-50 px-2 py-0.5 text-[10px] font-semibold text-blue-700 dark:bg-[#231854] dark:text-cyan-100">
                          Path
                        </span>
                      </button>
                    ))
                  )}
                </div>
              )}
            </div>

            <div
              ref={pathBoxRef}
              className="relative min-w-0 flex-1 sm:max-w-[330px]"
              data-testid="path-selector-box"
            >
              <button
                type="button"
                onClick={() => setPathDropdownOpen((prev) => !prev)}
                data-testid="path-toggle-btn"
                aria-expanded={pathDropdownOpen}
                className="flex w-full cursor-pointer items-center justify-between gap-1.5 rounded-xl border border-slate-200/95 bg-white/95 px-2.5 py-1.5 text-left text-xs shadow-md transition-colors hover:border-sky-400 sm:px-3 sm:py-2 dark:border-cyan-400/45 dark:bg-[#13173d]/95 dark:text-white"
              >
                <span className="flex min-w-0 items-center gap-1.5">
                  <Route className="h-3.5 w-3.5 shrink-0 text-sky-600 sm:h-4 sm:w-4 dark:text-cyan-300" />
                  <span className="font-bold text-slate-900 dark:text-white">Path</span>
                  <span className="truncate text-[11px] text-slate-500 dark:text-indigo-200/85">
                    {selectedPlace ? `→ ${selectedPlace.name}` : '→ Auto Guided'}
                  </span>
                </span>
                <ChevronDown
                  className={`h-3.5 w-3.5 shrink-0 text-slate-400 transition-transform ${
                    pathDropdownOpen ? 'rotate-180' : ''
                  }`}
                />
              </button>

              {pathDropdownOpen && (
                <div
                  data-testid="path-dropdown"
                  className="absolute top-full right-0 z-30 mt-1.5 w-[min(360px,calc(100vw-1.5rem))] rounded-xl border border-slate-200 bg-white p-2.5 shadow-2xl dark:border-cyan-400/45 dark:bg-[#13173d]/95"
                >
                  <div className="space-y-2">
                    <div>
                      <label
                        htmlFor="path-from-input"
                        className="mb-1 block text-[10px] font-bold tracking-wider text-slate-500 uppercase dark:text-indigo-300"
                      >
                        From (Locked GPS)
                      </label>
                      <div className="flex items-center gap-2 rounded-lg border border-slate-200 bg-slate-100 px-2.5 py-1.5 text-xs text-slate-600 dark:border-indigo-500/35 dark:bg-[#0e1233] dark:text-indigo-200">
                        <Lock className="h-3.5 w-3.5 shrink-0 text-slate-400 dark:text-indigo-300" />
                        <input
                          id="path-from-input"
                          data-testid="path-from-input"
                          type="text"
                          value={currentPositionLabel}
                          readOnly
                          disabled
                          aria-readonly="true"
                          className="w-full cursor-not-allowed bg-transparent text-xs font-medium text-slate-700 focus:outline-none dark:text-indigo-100"
                        />
                      </div>
                    </div>

                    <div>
                      <label
                        htmlFor="path-to-input"
                        className="mb-1 block text-[10px] font-bold tracking-wider text-slate-500 uppercase dark:text-indigo-300"
                      >
                        To (Select or Type Venue)
                      </label>
                      <div className="flex items-center gap-1.5 rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1.5 dark:border-cyan-400/40 dark:bg-[#0e1233]">
                        <Navigation className="h-3.5 w-3.5 shrink-0 text-sky-600 dark:text-cyan-300" />
                        <input
                          id="path-to-input"
                          data-testid="path-to-input"
                          type="text"
                          value={pathToFilter}
                          onChange={(e) => setPathToFilter(e.target.value)}
                          onKeyDown={(e) => {
                            if (e.key === 'Enter' && filteredPathPlaces.length > 0) {
                              e.preventDefault();
                              handleSelectPlace(filteredPathPlaces[0].id);
                            }
                          }}
                          placeholder="Mime Show, Stage Show, Food Stalls..."
                          className="w-full bg-transparent text-xs text-slate-900 placeholder-slate-400 focus:outline-none dark:text-white dark:placeholder-indigo-300/60"
                        />
                        {pathToFilter && (
                          <button
                            type="button"
                            onClick={() => setPathToFilter('')}
                            aria-label="Clear destination filter"
                            className="cursor-pointer rounded p-0.5 text-slate-400 hover:text-slate-800 dark:hover:text-white"
                          >
                            <X className="h-3.5 w-3.5" />
                          </button>
                        )}
                      </div>
                    </div>
                  </div>

                  <div className="mt-2 max-h-56 divide-y divide-slate-100 overflow-y-auto dark:divide-indigo-900/60">
                    {filteredPathPlaces.map((place) => (
                      <button
                        key={place.id}
                        type="button"
                        data-testid={`path-option-${place.id}`}
                        onClick={() => handleSelectPlace(place.id)}
                        className={`flex w-full cursor-pointer items-center justify-between gap-2 rounded-lg px-2 py-1.5 text-left text-xs transition-colors hover:bg-sky-50 dark:hover:bg-violet-900/60 ${
                          selectedPlaceId === place.id
                            ? 'bg-sky-50 font-bold text-sky-800 dark:bg-violet-900/70 dark:text-cyan-200'
                            : 'text-slate-800 dark:text-slate-100'
                        }`}
                      >
                        <span>{place.name}</span>
                        <span className="text-[10px] text-slate-400 dark:text-indigo-300">
                          {place.buildingName}
                        </span>
                      </button>
                    ))}
                  </div>

                  {manualSelectedPlaceId && (
                    <button
                      type="button"
                      onClick={handleClearRoute}
                      data-testid="path-clear-btn"
                      className="mt-2 flex w-full cursor-pointer items-center justify-center gap-1 rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1.5 text-[11px] font-semibold text-slate-700 hover:bg-slate-100 dark:border-indigo-500/40 dark:bg-[#191b4c] dark:text-indigo-100 dark:hover:bg-violet-900/60"
                    >
                      <X className="h-3.5 w-3.5" />
                      Resume Auto Guide
                    </button>
                  )}
                </div>
              )}
            </div>
          </div>
        )}

        {/* Protected Central Admin Crowd Monitor & Controls */}
        {isAdmin && (
          <AdminDashboardOverlay
            authState={adminAuthState}
            adminToken={adminToken}
            authError={adminAuthError}
            authBusy={adminAuthBusy}
            traffic={adminTraffic}
            groupFilter={adminGroupFilter}
            selectedZoneId={selectedAdminZoneId}
            config={adminConfig}
            conflicts={scheduleConflicts}
            onGroupFilterChange={setAdminGroupFilter}
            onSelectZone={setSelectedAdminZoneId}
            onBootstrapPassword={handleAdminBootstrap}
            onLoginPassword={handleAdminLogin}
            onLogout={handleAdminLogout}
            onSaveConfig={handleSaveAdminConfig}
          />
        )}
      </header>

      {/* Website Links Panel (Group A Green, Group B Red, Group C Blue, Admin) */}
      {openCampusPrompt && (
        <div className="pointer-events-auto fixed inset-x-3 top-24 z-40 mx-auto w-full max-w-lg rounded-2xl border border-sky-200 bg-white/95 p-4 text-slate-900 shadow-2xl sm:inset-x-auto sm:right-4 sm:top-16 dark:border-cyan-400/50 dark:bg-[#141642]/95 dark:text-slate-100">
          <div data-testid="website-links-panel" className="space-y-3">
            <div className="flex items-start justify-between gap-2">
              <div>
                <h2 className="text-sm font-bold text-slate-900 dark:text-white">
                  Zephyr 2026 Website Links (Groups A, B, C &amp; Admin)
                </h2>
                <p className="mt-0.5 text-[11px] text-slate-500 dark:text-indigo-200/85">
                  Four independent routes: Green (Group A), Red (Group B), Blue (Group C), and Protected Admin Monitor.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setOpenCampusPrompt(null)}
                aria-label="Close website links"
                className="cursor-pointer rounded-lg p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-900 dark:hover:bg-violet-900/60 dark:hover:text-white"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            {/* Group A (Green Website) */}
            <div className="rounded-xl border border-emerald-200 bg-emerald-50/75 p-2.5 dark:border-emerald-400/40 dark:bg-emerald-950/40">
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-bold text-emerald-900 dark:text-emerald-200">
                  Group A · Green Website (Yoga Pavilion Check-In)
                </span>
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => void copyWebsiteLink('user', campusMapGreenUrl)}
                    className="inline-flex cursor-pointer items-center gap-1 rounded-md border border-emerald-300 bg-white px-2 py-0.5 text-[11px] font-semibold text-emerald-800 hover:bg-emerald-50 dark:border-emerald-400/40 dark:bg-[#11153d] dark:text-emerald-200"
                  >
                    {copiedLinkKey === 'user' ? <Check className="h-3 w-3" /> : <Copy className="h-3 w-3" />}
                    <span>{copiedLinkKey === 'user' ? 'Copied' : 'Copy'}</span>
                  </button>
                  <a
                    href="/group-a"
                    onClick={(e) => {
                      e.preventDefault();
                      navigateToPage('user', 'A');
                      setOpenCampusPrompt(null);
                    }}
                    className="inline-flex items-center gap-1 rounded-md bg-emerald-600 px-2 py-0.5 text-[11px] font-bold text-white hover:bg-emerald-500"
                  >
                    <ExternalLink className="h-3 w-3" />
                    <span>Open</span>
                  </a>
                </div>
              </div>
              <p className="mt-1 break-all font-mono text-[11px] text-slate-700 dark:text-indigo-100">
                {campusMapGreenUrl}
              </p>
            </div>

            {/* Group B (Red Website) */}
            <div className="rounded-xl border border-rose-200 bg-rose-50/75 p-2.5 dark:border-rose-400/40 dark:bg-rose-950/40">
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-bold text-rose-900 dark:text-rose-200">
                  Group B · Red Website (Simulation Pathway Check-In)
                </span>
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => void copyWebsiteLink('red', campusMapRedUrl)}
                    className="inline-flex cursor-pointer items-center gap-1 rounded-md border border-rose-300 bg-white px-2 py-0.5 text-[11px] font-semibold text-rose-800 hover:bg-rose-50 dark:border-rose-400/40 dark:bg-[#11153d] dark:text-rose-200"
                  >
                    {copiedLinkKey === 'red' ? <Check className="h-3 w-3" /> : <Copy className="h-3 w-3" />}
                    <span>{copiedLinkKey === 'red' ? 'Copied' : 'Copy'}</span>
                  </button>
                  <a
                    href="/group-b"
                    onClick={(e) => {
                      e.preventDefault();
                      navigateToPage('user', 'B');
                      setOpenCampusPrompt(null);
                    }}
                    className="inline-flex items-center gap-1 rounded-md bg-rose-600 px-2 py-0.5 text-[11px] font-bold text-white hover:bg-rose-500"
                  >
                    <ExternalLink className="h-3 w-3" />
                    <span>Open</span>
                  </a>
                </div>
              </div>
              <p className="mt-1 break-all font-mono text-[11px] text-slate-700 dark:text-indigo-100">
                {campusMapRedUrl}
              </p>
            </div>

            {/* Group C (Blue Website) */}
            <div className="rounded-xl border border-blue-200 bg-blue-50/75 p-2.5 dark:border-blue-400/40 dark:bg-blue-950/40">
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-bold text-blue-900 dark:text-blue-200">
                  Group C · Blue Website (Yoga Pavilion Check-In)
                </span>
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => void copyWebsiteLink('blue', campusMapBlueUrl)}
                    className="inline-flex cursor-pointer items-center gap-1 rounded-md border border-blue-300 bg-white px-2 py-0.5 text-[11px] font-semibold text-blue-800 hover:bg-blue-50 dark:border-blue-400/40 dark:bg-[#11153d] dark:text-blue-200"
                  >
                    {copiedLinkKey === 'blue' ? <Check className="h-3 w-3" /> : <Copy className="h-3 w-3" />}
                    <span>{copiedLinkKey === 'blue' ? 'Copied' : 'Copy'}</span>
                  </button>
                  <a
                    href="/group-c"
                    onClick={(e) => {
                      e.preventDefault();
                      navigateToPage('user', 'C');
                      setOpenCampusPrompt(null);
                    }}
                    className="inline-flex items-center gap-1 rounded-md bg-blue-600 px-2 py-0.5 text-[11px] font-bold text-white hover:bg-blue-500"
                  >
                    <ExternalLink className="h-3 w-3" />
                    <span>Open</span>
                  </a>
                </div>
              </div>
              <p className="mt-1 break-all font-mono text-[11px] text-slate-700 dark:text-indigo-100">
                {campusMapBlueUrl}
              </p>
            </div>

            {/* Admin Traffic */}
            <div className="rounded-xl border border-slate-200 bg-slate-50/90 p-2.5 dark:border-fuchsia-400/40 dark:bg-[#1e174b]">
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-bold text-slate-900 dark:text-fuchsia-200">
                  Protected Admin Crowd Monitor
                </span>
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => void copyWebsiteLink('admin', adminTrafficFullUrl)}
                    className="inline-flex cursor-pointer items-center gap-1 rounded-md border border-slate-300 bg-white px-2 py-0.5 text-[11px] font-semibold text-slate-800 hover:bg-slate-50 dark:border-fuchsia-400/40 dark:bg-[#141138] dark:text-fuchsia-200"
                  >
                    {copiedLinkKey === 'admin' ? <Check className="h-3 w-3" /> : <Copy className="h-3 w-3" />}
                    <span>{copiedLinkKey === 'admin' ? 'Copied' : 'Copy'}</span>
                  </button>
                  <a
                    href="/admin-traffic"
                    onClick={(e) => {
                      e.preventDefault();
                      navigateToPage('admin');
                      setOpenCampusPrompt(null);
                    }}
                    className="inline-flex items-center gap-1 rounded-md bg-slate-900 px-2 py-0.5 text-[11px] font-bold text-white hover:bg-slate-700 dark:bg-fuchsia-600 dark:hover:bg-fuchsia-500"
                  >
                    <ExternalLink className="h-3 w-3" />
                    <span>Open</span>
                  </a>
                </div>
              </div>
              <p className="mt-1 break-all font-mono text-[11px] text-slate-700 dark:text-indigo-100">
                {adminTrafficFullUrl}
              </p>
            </div>
          </div>
        </div>
      )}

      {/* Live IST Guided Itinerary HUD Card (User View Only) */}
      {!isAdmin && (
        <GuidedItineraryPanel
          groupTheme={groupTheme}
          istClock12={istClock.clock12}
          istDateIso={istClock.dateIso}
          guided={guidedNav}
          activeRoute={activeRoute}
          gpsStatus={gpsStatus}
          gpsPosition={gpsPosition}
          onCampus={Boolean(gpsProjection?.onCampus)}
          arrivalEval={latestArrivalEval}
          isManualOverride={Boolean(manualSelectedPlaceId)}
          manualPlaceName={manualOverridePlace?.name ?? null}
          onEnableGps={requestPreciseLocation}
          onResumeAutoGuide={handleClearRoute}
          onPreviewStop={handleSelectPlace}
        />
      )}

      {/* Campus Voice & Text Chatbot */}
      {!isAdmin && aiOpen && (
        <section
          aria-label="Campus Voice and Text Guide"
          data-testid="campus-ai-panel"
          className="pointer-events-auto fixed right-3 bottom-14 left-3 z-30 flex max-h-[58vh] flex-col rounded-xl border border-indigo-200 bg-white/95 p-3.5 text-slate-900 shadow-2xl sm:right-4 sm:bottom-16 sm:left-auto sm:w-[375px] dark:border-cyan-400/50 dark:bg-[#151640]/95 dark:text-slate-100"
        >
          <div className="flex items-center justify-between gap-2 border-b border-slate-100 pb-2 dark:border-indigo-800/60">
            <div className="flex items-center gap-1.5 text-xs font-bold text-indigo-700 dark:text-cyan-300">
              <Bot className="h-4 w-4 shrink-0" />
              <span>Campus Map &amp; GPS Voice Guide</span>
            </div>
            <div className="flex items-center gap-1">
              <button
                type="button"
                onClick={() => {
                  const next = !aiVoiceReplyEnabled;
                  setAiVoiceReplyEnabled(next);
                  if (!next && typeof window !== 'undefined' && 'speechSynthesis' in window) {
                    window.speechSynthesis.cancel();
                  }
                }}
                aria-label={aiVoiceReplyEnabled ? 'Mute voice replies' : 'Enable voice replies'}
                title={aiVoiceReplyEnabled ? 'Voice replies on' : 'Voice replies off'}
                className="cursor-pointer rounded p-1 text-slate-500 hover:bg-slate-100 hover:text-slate-900 dark:text-indigo-200 dark:hover:bg-violet-900/60"
              >
                {aiVoiceReplyEnabled ? (
                  <Volume2 className="h-3.5 w-3.5 text-indigo-600 dark:text-cyan-300" />
                ) : (
                  <VolumeX className="h-3.5 w-3.5" />
                )}
              </button>
              <button
                type="button"
                onClick={() => {
                  stopAllVoiceCapture();
                  setAiOpen(false);
                }}
                aria-label="Close Campus AI"
                className="cursor-pointer rounded p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-900 dark:hover:bg-violet-900/60 dark:hover:text-white"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
          </div>

          <div
            ref={chatScrollRef}
            data-testid="campus-ai-messages"
            className="mt-2 flex-1 space-y-2 overflow-y-auto pr-1"
          >
            {aiMessages.map((msg) => (
              <div
                key={msg.id}
                className={`rounded-lg px-2.5 py-2 text-[11px] leading-relaxed ${
                  msg.role === 'user'
                    ? 'ml-6 bg-indigo-600 text-white'
                    : 'mr-4 border border-indigo-100 bg-indigo-50/75 text-slate-800 dark:border-indigo-500/30 dark:bg-[#1e1d54]/85 dark:text-indigo-100'
                }`}
              >
                <p>{msg.text}</p>
                {msg.suggestedPlaceId && (
                  <button
                    type="button"
                    onClick={() => handleSelectPlace(msg.suggestedPlaceId!)}
                    className="mt-1.5 inline-flex cursor-pointer items-center gap-1 rounded-md bg-indigo-600 px-2 py-1 text-[10px] font-bold text-white hover:bg-indigo-500"
                  >
                    <Navigation className="h-3 w-3" />
                    Show Path on Map
                  </button>
                )}
              </div>
            ))}
            {voiceModeHint && (
              <p
                data-testid="voice-status-hint"
                className="text-[11px] font-semibold text-rose-600 dark:text-rose-300"
              >
                {voiceModeHint}
              </p>
            )}
            {aiLoading && (
              <p className="text-[11px] font-medium text-indigo-600 dark:text-cyan-300">
                Checking campus map &amp; GPS...
              </p>
            )}
            {aiError && (
              <p className="text-[11px] text-amber-700 dark:text-amber-300">{aiError}</p>
            )}
          </div>

          <form onSubmit={handleAskCampusAi} className="mt-2.5 flex items-center gap-1.5">
            <button
              type="button"
              onClick={() => void handleToggleVoiceMic()}
              data-testid="ai-voice-mic-btn"
              aria-pressed={isListeningVoice}
              aria-label={isListeningVoice ? 'Stop voice input' : 'Start voice input'}
              title={isListeningVoice ? 'Stop / send voice' : 'Speak question'}
              className={`inline-flex shrink-0 cursor-pointer items-center justify-center rounded-lg border p-2 transition-colors ${
                isListeningVoice
                  ? 'animate-pulse border-rose-500 bg-rose-600 text-white'
                  : 'border-slate-200 bg-slate-50 text-slate-700 hover:bg-slate-100 dark:border-indigo-500/40 dark:bg-[#0e1233] dark:text-cyan-200'
              }`}
            >
              {isListeningVoice ? (
                <MicOff className="h-3.5 w-3.5" />
              ) : (
                <Mic className="h-3.5 w-3.5" />
              )}
            </button>
            <input
              type="text"
              data-testid="campus-ai-input"
              value={aiQuery}
              onChange={(e) => setAiQuery(e.target.value)}
              placeholder="Ask by voice or type a route..."
              className="w-full rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1.5 text-xs text-slate-900 placeholder-slate-400 focus:border-indigo-500 focus:outline-none dark:border-indigo-500/40 dark:bg-[#0e1233] dark:text-white dark:placeholder-indigo-300/60"
            />
            <button
              type="submit"
              data-testid="campus-ai-send-btn"
              disabled={aiLoading || !aiQuery.trim()}
              aria-label="Send message to Campus Guide"
              className="inline-flex shrink-0 cursor-pointer items-center justify-center rounded-lg bg-indigo-600 p-2 text-white hover:bg-indigo-500 disabled:cursor-not-allowed disabled:opacity-50"
            >
              <Send className="h-3.5 w-3.5" />
            </button>
          </form>
        </section>
      )}

      {/* Bottom Controls: Ask AI, Recenter, Look From Above */}
      <div
        className="pointer-events-auto fixed right-3 bottom-3 z-20 flex flex-nowrap items-center justify-end gap-1.5 sm:right-4 sm:bottom-4 sm:gap-2"
        data-testid="bottom-controls-bar"
      >
        <button
          type="button"
          onClick={() => setTheme((t) => (t === 'day' ? 'night' : 'day'))}
          aria-label="Toggle Day or Night Mode"
          className="inline-flex shrink-0 cursor-pointer items-center gap-1 rounded-xl border border-slate-200 bg-white/95 px-2.5 py-1.5 text-[11px] font-semibold text-slate-800 shadow-xl sm:hidden dark:border-fuchsia-400/50 dark:bg-gradient-to-r dark:from-fuchsia-600/80 dark:to-cyan-600/80 dark:text-white"
        >
          {isNight ? (
            <Sun className="h-3.5 w-3.5 text-amber-300" />
          ) : (
            <Moon className="h-3.5 w-3.5 text-sky-600" />
          )}
          {isNight ? 'Day' : 'Night'}
        </button>

        {!isAdmin && (
          <button
            type="button"
            onClick={() => {
              unlockSpeechSynthesis();
              setAiOpen((prev) => !prev);
            }}
            aria-pressed={aiOpen}
            data-testid="campus-ai-btn"
            className="inline-flex shrink-0 cursor-pointer items-center gap-1 rounded-xl border border-indigo-400/60 bg-white/95 px-2.5 py-1.5 text-[11px] font-semibold text-indigo-800 shadow-xl hover:border-indigo-500 hover:bg-indigo-50 sm:gap-1.5 sm:px-3 sm:py-2 sm:text-xs dark:border-indigo-400/55 dark:bg-[#151845]/95 dark:text-indigo-200 dark:shadow-2xl dark:hover:border-cyan-300"
          >
            <Bot className="h-3.5 w-3.5 text-indigo-600 sm:h-4 sm:w-4 dark:text-indigo-300" />
            <span>Ask AI</span>
          </button>
        )}

        <button
          type="button"
          onClick={() => setRecenterTrigger((n) => n + 1)}
          aria-label="Recenter"
          data-testid="recenter-btn"
          className="inline-flex shrink-0 cursor-pointer items-center gap-1 rounded-xl border border-teal-500/50 bg-white/95 px-2.5 py-1.5 text-[11px] font-semibold text-teal-800 shadow-xl hover:border-teal-500 hover:bg-teal-50 sm:gap-1.5 sm:px-3.5 sm:py-2 sm:text-xs dark:border-cyan-400/55 dark:bg-[#13173d]/95 dark:text-cyan-200 dark:shadow-2xl dark:hover:border-cyan-300 dark:hover:bg-cyan-950/70"
        >
          <Crosshair className="h-3.5 w-3.5 text-teal-600 sm:h-4 sm:w-4 dark:text-cyan-300" />
          <span>Recenter</span>
        </button>

        <button
          type="button"
          onClick={() =>
            setViewAngle((prev) => (prev === 'perspective' ? 'overhead' : 'perspective'))
          }
          aria-pressed={viewAngle === 'overhead'}
          data-testid="view-angle-btn"
          className="inline-flex shrink-0 cursor-pointer items-center gap-1 rounded-xl border border-slate-200 bg-white/95 px-2.5 py-1.5 text-[11px] font-semibold text-slate-800 shadow-xl hover:border-sky-400 hover:bg-sky-50 sm:gap-2 sm:px-3.5 sm:py-2 sm:text-xs dark:border-fuchsia-400/50 dark:bg-[#1a1545]/95 dark:text-fuchsia-200 dark:shadow-2xl dark:hover:border-fuchsia-300 dark:hover:bg-violet-950/80"
        >
          <Eye className="h-3.5 w-3.5 text-blue-600 sm:h-4 sm:w-4 dark:text-fuchsia-300" />
          <span className="sm:hidden">{viewAngle === 'overhead' ? '3D' : 'Above'}</span>
          <span className="hidden sm:inline">
            {viewAngle === 'overhead' ? '3D Angle View' : 'Look From Above'}
          </span>
        </button>
      </div>

      {/* Opening Intro Animation Overlay */}
      {introPhase !== 'done' && (
        <div
          data-testid="zephyr-intro-overlay"
          data-intro-theme={theme}
          className={`fixed inset-0 z-50 flex flex-col items-center justify-center overflow-hidden px-6 text-center transition-all duration-700 ease-out ${
            isNight
              ? 'bg-gradient-to-b from-[#160b3d] via-[#1f124d] to-[#0d1c3d]'
              : 'bg-gradient-to-b from-sky-300 via-sky-100 to-amber-50'
          } ${
            introPhase === 'fading'
              ? 'pointer-events-none scale-125 opacity-0'
              : 'scale-100 opacity-100'
          }`}
        >
          <div
            className={`pointer-events-none absolute inset-x-[-20%] bottom-[-22%] h-[78%] ${
              isNight ? 'zephyr-3d-grid opacity-65' : 'zephyr-3d-grid-day opacity-75'
            }`}
          />

          <div
            className="pointer-events-none absolute inset-0"
            style={{
              background: isNight
                ? 'radial-gradient(circle at 50% 42%, rgba(232, 121, 249, 0.28), rgba(56, 189, 248, 0.22) 34%, rgba(251, 146, 60, 0.14) 56%, rgba(19, 11, 51, 0.94) 80%)'
                : 'radial-gradient(circle at 50% 36%, rgba(254, 240, 138, 0.72), rgba(186, 230, 253, 0.55) 45%, rgba(224, 242, 254, 0.94) 82%)',
            }}
          />

          <div className="pointer-events-none absolute inset-0 overflow-hidden zephyr-3d-stars">
            {INTRO_MOTES.map((mote, i) => (
              <span
                key={i}
                className={`absolute animate-pulse rounded-full ${
                  isNight
                    ? i % 3 === 0
                      ? 'bg-fuchsia-400/85 shadow-[0_0_16px_rgba(232,121,249,0.95)]'
                      : i % 3 === 1
                        ? 'bg-cyan-300/85 shadow-[0_0_16px_rgba(34,211,238,0.95)]'
                        : 'bg-amber-300/85 shadow-[0_0_16px_rgba(251,191,36,0.95)]'
                    : 'bg-amber-400/70 shadow-[0_0_16px_rgba(245,158,11,0.55)]'
                }`}
                style={{
                  left: mote.left,
                  top: mote.top,
                  width: `${mote.size}px`,
                  height: `${mote.size}px`,
                  animationDelay: mote.delay,
                  animationDuration: mote.dur,
                }}
              />
            ))}
          </div>

          <div
            className={`zephyr-3d-card relative flex flex-col items-center rounded-3xl px-8 py-9 transition-transform duration-700 ${
              isNight
                ? 'border border-fuchsia-400/45 bg-gradient-to-br from-[#161447]/95 via-[#251652]/95 to-[#12264f]/95 shadow-[0_24px_80px_rgba(217,70,239,0.32)]'
                : 'border border-white/80 bg-white/85 shadow-[0_24px_80px_rgba(2,132,199,0.2)]'
            } ${introPhase === 'fading' ? 'scale-75 -translate-y-4' : 'scale-100'}`}
          >
            <div
              className={`mb-4 inline-flex items-center gap-2 rounded-lg px-3.5 py-1 text-xs font-semibold tracking-widest uppercase ${
                isNight
                  ? 'border border-fuchsia-400/45 bg-gradient-to-r from-fuchsia-500/25 via-violet-500/25 to-cyan-500/25 text-fuchsia-200'
                  : 'border border-amber-400/50 bg-amber-50 text-amber-900'
              }`}
            >
              <Sparkles
                className={`h-3.5 w-3.5 ${isNight ? 'text-amber-300' : 'text-amber-600'}`}
              />
              Sanskriti The Gurukul
            </div>

            <h2
              className={`font-display bg-clip-text text-5xl font-extrabold tracking-tight text-transparent sm:text-7xl ${
                isNight
                  ? 'bg-gradient-to-r from-fuchsia-300 via-cyan-200 to-amber-300 drop-shadow-[0_6px_28px_rgba(232,121,249,0.45)]'
                  : 'bg-gradient-to-r from-sky-700 via-blue-700 to-amber-600 drop-shadow-[0_6px_24px_rgba(14,165,233,0.22)]'
              }`}
            >
              Zephyr 2026
            </h2>

            <p
              className={`mt-3 text-sm font-medium tracking-wide sm:text-base ${
                isNight ? 'text-cyan-100' : 'text-slate-700'
              }`}
            >
              {isNight
                ? 'Interactive 3D Night Festival Navigator'
                : 'Live GPS & Interactive 3D Campus Navigator'}
            </p>

            <div
              className={`mt-7 h-1.5 w-52 overflow-hidden rounded-full ${
                isNight ? 'bg-indigo-950' : 'bg-sky-200'
              }`}
            >
              <div
                className={`h-full w-full origin-left zephyr-progress-bar ${
                  isNight
                    ? 'bg-gradient-to-r from-fuchsia-400 via-cyan-300 to-amber-300'
                    : 'bg-gradient-to-r from-blue-600 via-teal-500 to-amber-500'
                }`}
              />
            </div>

            <button
              type="button"
              onClick={() => {
                if (!gpsPosition && gpsStatus !== 'denied') {
                  requestPreciseLocation();
                }
                setIntroPhase('fading');
              }}
              data-testid="enter-campus-btn"
              className={`mt-6 cursor-pointer rounded-xl px-5 py-2.5 text-xs font-bold tracking-wide transition-colors ${
                isNight
                  ? 'border border-cyan-300/50 bg-gradient-to-r from-fuchsia-600 via-violet-600 to-cyan-600 text-white shadow-lg shadow-fuchsia-500/25 hover:from-fuchsia-500 hover:to-cyan-500'
                  : 'bg-blue-600 text-white shadow-lg shadow-blue-600/25 hover:bg-blue-500'
              }`}
            >
              Enter Campus Map
            </button>
          </div>
        </div>
      )}
    </main>
  );
}

export default function App() {
  return (
    <CampusErrorBoundary>
      <CampusNavigatorApp />
    </CampusErrorBoundary>
  );
}
