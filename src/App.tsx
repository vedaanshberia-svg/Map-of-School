import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  Bot,
  Check,
  CheckCircle2,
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
import { Campus3DCanvas } from './components/Campus3DCanvas';
import {
  CAMPUS_BUILDINGS,
  CAMPUS_PLACES,
  CAMPUS_ZONES,
  WALK_EDGES,
  WALK_NODES,
  localToLatLng,
  projectGpsToCampusWorld,
  type CampusPlace,
} from './data/campusGeometry';
import { useGeolocation } from './hooks/useGeolocation';
import type { CampusTheme, TrafficZoneSpec } from './scene/buildCampusWorld';
import {
  findShortestCampusPath,
  findUserCampusContext,
  projectPointOntoSegment,
  resolveTargetEntrances,
  type ComputedCampusRoute,
} from './utils/pathfinding';
import type { CampusTrafficSnapshot } from './utils/trafficDensity';
import { DEFAULT_ARRIVAL_REQUIREMENTS, ZEPHYR_GROUPS, groupIdFromPath, getDateInKolkata, getMinutesInKolkata } from './data/zephyrConfig';
import { resolveZephyrNavigation } from './utils/zephyrSchedule';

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

function readPageFromLocation(): 'user' | 'admin' {
  if (typeof window === 'undefined') return 'user';
  return window.location.pathname.toLowerCase().startsWith('/admin') ? 'admin' : 'user';
}

function readRouteModeFromLocation(): 'green' | 'red' | 'blue' {
  if (typeof window === 'undefined') return 'green';
  const groupId = groupIdFromPath(window.location.pathname);
  return ZEPHYR_GROUPS[groupId].routeMode;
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
  const [activePage, setActivePage] = useState<'user' | 'admin'>(readPageFromLocation);
  const [routeMode, setRouteMode] = useState<'green' | 'red' | 'blue'>(readRouteModeFromLocation);
  const activeGroupId = routeMode === 'red' ? 'B' : routeMode === 'blue' ? 'C' : 'A';
  const activeGroup = ZEPHYR_GROUPS[activeGroupId];
  const [adminTraffic, setAdminTraffic] = useState<CampusTrafficSnapshot | null>(null);
  const [clockNow, setClockNow] = useState(() => Date.now());
  const [zephyrSettings, setZephyrSettings] = useState<{
    eventDate: string | null;
    groupBExplorationEndConfirmed: boolean;
    groupBMimeEndMinutes: number | null;
    groupCMimeAndDispersalResolution: 'mime-then-dispersal' | 'dispersal-only' | null;
    groupCMimeEndMinutes: number | null;
    arrivalRadiusMeters: number | null;
    groupBRegistrationLocalX: number | null;
    groupBRegistrationLocalZ: number | null;
  }>({ eventDate: null, groupBExplorationEndConfirmed: false, groupBMimeEndMinutes: null, groupCMimeAndDispersalResolution: null, groupCMimeEndMinutes: null, arrivalRadiusMeters: null, groupBRegistrationLocalX: null, groupBRegistrationLocalZ: null });
  const [geofenceInside, setGeofenceInside] = useState(false);
  const [registrationComplete, setRegistrationComplete] = useState(false);
  const [completedPlaceIds, setCompletedPlaceIds] = useState<string[]>([]);
  const [arrivalHoldTargetId, setArrivalHoldTargetId] = useState<string | null>(null);
  const [adminAuthorized, setAdminAuthorized] = useState<boolean | null>(null);
  const [adminAuthConfigured, setAdminAuthConfigured] = useState<boolean | null>(null);
  const [adminPassword, setAdminPassword] = useState('');
  const [adminLoginError, setAdminLoginError] = useState<string | null>(null);
  const [adminGroupFilter, setAdminGroupFilter] = useState<'all' | 'A' | 'B' | 'C'>('all');
  const [adminSelectedZoneId, setAdminSelectedZoneId] = useState<string | null>(null);
  const [adminSettingsDraft, setAdminSettingsDraft] = useState({
    eventDate: '',
    groupBExplorationEndConfirmed: false,
    groupBMimeEndTime: '',
    groupCMimeAndDispersalResolution: '' as '' | 'mime-then-dispersal' | 'dispersal-only',
    groupCMimeEndTime: '',
    arrivalRadiusMeters: '',
    groupBRegistrationLocalX: String(CAMPUS_PLACES.find((place) => place.id === 'spot-simulation-pathway')?.local.x ?? ''),
    groupBRegistrationLocalZ: String(CAMPUS_PLACES.find((place) => place.id === 'spot-simulation-pathway')?.local.z ?? ''),
  });
  const [adminSettingsStorageAvailable, setAdminSettingsStorageAvailable] = useState(false);
  const [adminSettingsMessage, setAdminSettingsMessage] = useState<string | null>(null);
  const [adminZoneSettingsDraft, setAdminZoneSettingsDraft] = useState<Record<string, { capacity: string; moderateThresholdPercent: string; highThresholdPercent: string }>>({});
  const [adminZoneSettingsMessage, setAdminZoneSettingsMessage] = useState<string | null>(null);
  const [locationTrackingEnabled, setLocationTrackingEnabled] = useState(false);
  const telemetrySessionId = useMemo(() => getOrCreateTelemetrySessionId(), []);

  const {
    status: gpsStatus,
    position: gpsPosition,
    errorMessage,
    requestPreciseLocation,
  } = useGeolocation(activePage === 'user' && locationTrackingEnabled);

  const handleEnablePreciseLocation = useCallback(() => {
    setLocationTrackingEnabled(true);
    requestPreciseLocation();
  }, [requestPreciseLocation]);

  const handleStopLocationSharing = useCallback(() => {
    void fetch('/api/telemetry/leave', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ sessionId: telemetrySessionId }),
      keepalive: true,
    }).catch(() => {});
    setLocationTrackingEnabled(false);
    setGeofenceInside(false);
    setRegistrationComplete(false);
  }, [telemetrySessionId]);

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

  const navigateToPage = useCallback((page: 'user' | 'admin', mode: 'green' | 'red' | 'blue' = 'green') => {
    setActivePage(page);
    setSearchFocused(false);
    setPathDropdownOpen(false);
    setCreatorsMenuOpen(false);
    if (page === 'admin') {
      setAdminTraffic(null);
      setAiOpen(false);
    } else {
      setRouteMode(mode);
    }
    if (typeof window !== 'undefined') {
      let targetUrl = '/campus-map';
      if (page === 'admin') {
        targetUrl = '/admin-traffic';
      } else if (mode === 'red') {
        targetUrl = '/group-b';
      } else if (mode === 'blue') {
        targetUrl = '/group-c';
      } else {
        targetUrl = '/group-a';
      }
      if (window.location.pathname !== targetUrl) {
        // Each parent URL boots the map with its own group-specific route and
        // GPS pointer materials; a full navigation prevents stale group colours.
        window.location.assign(targetUrl);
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

  const handleAdminLogin = useCallback(async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setAdminLoginError(null);
    try {
      const response = await fetch('/api/admin/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ password: adminPassword }),
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) {
        setAdminLoginError(typeof data.error === 'string' ? data.error : 'Administrator sign-in failed.');
        return;
      }
      setAdminAuthorized(true);
      setAdminAuthConfigured(true);
      setAdminPassword('');
    } catch {
      setAdminLoginError('Could not contact the administrator sign-in service.');
    }
  }, [adminPassword]);

  const handleAdminLogout = useCallback(async () => {
    await fetch('/api/admin/logout', { method: 'POST' }).catch(() => {});
    setAdminAuthorized(false);
    setAdminTraffic(null);
  }, []);

  const handleSaveAdminSettings = useCallback(async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setAdminSettingsMessage(null);
    const toMinutes = (value: string): number | null => {
      const [hourText, minuteText, extra] = value.split(':');
      if (extra !== undefined || hourText === undefined || minuteText === undefined) return null;
      const hour = Number(hourText);
      const minute = Number(minuteText);
      if (!Number.isInteger(hour) || !Number.isInteger(minute) || hour < 0 || hour > 23 || minute < 0 || minute > 59) return null;
      return hour * 60 + minute;
    };
    const payload = {
      eventDate: adminSettingsDraft.eventDate || null,
      groupBExplorationEndConfirmed: adminSettingsDraft.groupBExplorationEndConfirmed,
      groupBMimeEndMinutes: toMinutes(adminSettingsDraft.groupBMimeEndTime),
      groupCMimeAndDispersalResolution: adminSettingsDraft.groupCMimeAndDispersalResolution || null,
      groupCMimeEndMinutes: toMinutes(adminSettingsDraft.groupCMimeEndTime),
      arrivalRadiusMeters: adminSettingsDraft.arrivalRadiusMeters === '' ? null : Number(adminSettingsDraft.arrivalRadiusMeters),
      groupBRegistrationLocalX: Number(adminSettingsDraft.groupBRegistrationLocalX),
      groupBRegistrationLocalZ: Number(adminSettingsDraft.groupBRegistrationLocalZ),
    };
    try {
      const response = await fetch('/api/admin/settings', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) {
        setAdminSettingsMessage(typeof data.error === 'string' ? data.error : 'Could not save event settings.');
        return;
      }
      setZephyrSettings({
        eventDate: payload.eventDate,
        groupBExplorationEndConfirmed: payload.groupBExplorationEndConfirmed,
        groupBMimeEndMinutes: payload.groupBMimeEndMinutes,
        groupCMimeAndDispersalResolution: payload.groupCMimeAndDispersalResolution,
        groupCMimeEndMinutes: payload.groupCMimeEndMinutes,
        arrivalRadiusMeters: payload.arrivalRadiusMeters,
        groupBRegistrationLocalX: payload.groupBRegistrationLocalX,
        groupBRegistrationLocalZ: payload.groupBRegistrationLocalZ,
      });
      const redRegistration = CAMPUS_PLACES.find((place) => place.id === 'spot-simulation-pathway');
      if (redRegistration) {
        redRegistration.local = { x: payload.groupBRegistrationLocalX, z: payload.groupBRegistrationLocalZ };
        redRegistration.latLng = localToLatLng(redRegistration.local);
      }
      setAdminSettingsMessage('Event and navigation settings saved to the shared database.');
    } catch {
      setAdminSettingsMessage('Could not contact the shared administrator settings service.');
    }
  }, [adminSettingsDraft]);

  const handleSaveZoneSettings = useCallback(async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setAdminZoneSettingsMessage(null);
    const settings = Object.entries(adminZoneSettingsDraft).map(([zoneId, value]) => ({
      zoneId,
      capacity: value.capacity === '' ? null : Number(value.capacity),
      moderateThresholdPercent: Number(value.moderateThresholdPercent),
      highThresholdPercent: Number(value.highThresholdPercent),
    }));
    try {
      const response = await fetch('/api/admin/zone-settings', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ settings }),
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) {
        setAdminZoneSettingsMessage(typeof data.error === 'string' ? data.error : 'Could not save zone capacities.');
        return;
      }
      setAdminZoneSettingsMessage(`Saved settings for ${data.zonesUpdated} mapped campus zones.`);
    } catch {
      setAdminZoneSettingsMessage('Could not contact the traffic-zone settings service.');
    }
  }, [adminZoneSettingsDraft]);

  useEffect(() => {
    if (activePage !== 'admin' || adminAuthorized !== true) return;
    let cancelled = false;
    void fetch('/api/admin/settings', { cache: 'no-store' })
      .then(async (response) => ({ response, data: await response.json().catch(() => ({})) }))
      .then(({ response, data }) => {
        if (cancelled) return;
        if (!response.ok) {
          setAdminSettingsMessage(typeof data.error === 'string' ? data.error : 'Could not load administrator settings.');
          return;
        }
        setAdminSettingsStorageAvailable(data.storageConfigured === true);
        const settings = data.settings ?? {};
        setAdminSettingsDraft((previous) => ({
          ...previous,
          eventDate: typeof settings.eventDate === 'string' ? settings.eventDate : '',
          groupBExplorationEndConfirmed: settings.groupBExplorationEndConfirmed === true,
          groupBMimeEndTime: typeof settings.groupBMimeEndMinutes === 'number'
            ? String(Math.floor(settings.groupBMimeEndMinutes / 60)).padStart(2, '0') + ':' + String(settings.groupBMimeEndMinutes % 60).padStart(2, '0')
            : '',
          groupCMimeAndDispersalResolution:
            settings.groupCMimeAndDispersalResolution === 'mime-then-dispersal' || settings.groupCMimeAndDispersalResolution === 'dispersal-only'
              ? settings.groupCMimeAndDispersalResolution
              : '',
          groupCMimeEndTime: typeof settings.groupCMimeEndMinutes === 'number'
            ? String(Math.floor(settings.groupCMimeEndMinutes / 60)).padStart(2, '0') + ':' + String(settings.groupCMimeEndMinutes % 60).padStart(2, '0')
            : '',
          arrivalRadiusMeters: typeof settings.arrivalRadiusMeters === 'number' ? String(settings.arrivalRadiusMeters) : '',
          groupBRegistrationLocalX: typeof settings.groupBRegistrationLocalX === 'number' ? String(settings.groupBRegistrationLocalX) : previous.groupBRegistrationLocalX,
          groupBRegistrationLocalZ: typeof settings.groupBRegistrationLocalZ === 'number' ? String(settings.groupBRegistrationLocalZ) : previous.groupBRegistrationLocalZ,
        }));
      })
      .catch(() => {
        if (!cancelled) setAdminSettingsMessage('Could not contact administrator settings storage.');
      });

    void fetch('/api/admin/zone-settings', { cache: 'no-store' })
      .then(async (response) => ({ response, data: await response.json().catch(() => ({})) }))
      .then(({ response, data }) => {
        if (cancelled) return;
        if (!response.ok) {
          setAdminZoneSettingsMessage(typeof data.error === 'string' ? data.error : 'Zone capacity settings are unavailable.');
          return;
        }
        const next: Record<string, { capacity: string; moderateThresholdPercent: string; highThresholdPercent: string }> = {};
        for (const item of (data.settings ?? []) as Array<{ zone_id: string; capacity: number | null; moderate_threshold_percent: number; high_threshold_percent: number }>) {
          next[item.zone_id] = {
            capacity: item.capacity === null ? '' : String(item.capacity),
            moderateThresholdPercent: String(item.moderate_threshold_percent ?? 60),
            highThresholdPercent: String(item.high_threshold_percent ?? 85),
          };
        }
        setAdminZoneSettingsDraft(next);
      })
      .catch(() => {
        if (!cancelled) setAdminZoneSettingsMessage('Could not load zone capacity settings.');
      });
    return () => { cancelled = true; };
  }, [activePage, adminAuthorized]);

  useEffect(() => {
    const handlePopState = () => {
      setActivePage(readPageFromLocation());
      setRouteMode(readRouteModeFromLocation());
    };
    window.addEventListener('popstate', handlePopState);
    return () => window.removeEventListener('popstate', handlePopState);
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

  const lastMatchedWalkEdgeRef = useRef<string | null>(null);

  const rawGpsProjection = useMemo(() => {
    if (!gpsPosition) return null;
    return projectGpsToCampusWorld(gpsPosition.lat, gpsPosition.lng, gpsPosition.accuracy);
  }, [gpsPosition]);

  // Snap only fresh, reasonably accurate on-campus fixes to an existing walkway
  // edge. Keep the raw projection for boundary checks and use edge hysteresis to
  // avoid oscillating between nearby or parallel paths.
  const gpsProjection = useMemo(() => {
    if (!rawGpsProjection || !gpsPosition || !geofenceInside || gpsPosition.accuracy > 20) {
      lastMatchedWalkEdgeRef.current = null;
      return rawGpsProjection;
    }
    const candidates = WALK_EDGES.flatMap(([fromId, toId]) => {
      const from = WALK_NODES[fromId]?.local;
      const to = WALK_NODES[toId]?.local;
      if (!from || !to) return [];
      const projected = projectPointOntoSegment(rawGpsProjection.local, from, to);
      return [{ id: fromId + '--' + toId, point: projected.projected, distance: projected.distance }];
    }).sort((a, b) => a.distance - b.distance);
    const best = candidates[0];
    const snapLimit = Math.max(3, Math.min(8, gpsPosition.accuracy * 0.8));
    if (!best || best.distance > snapLimit) {
      lastMatchedWalkEdgeRef.current = null;
      return rawGpsProjection;
    }
    const previous = candidates.find((candidate) => candidate.id === lastMatchedWalkEdgeRef.current);
    const chosen = previous && previous.distance <= best.distance + 2.5 && previous.distance <= snapLimit
      ? previous
      : best;
    lastMatchedWalkEdgeRef.current = chosen.id;
    return { ...rawGpsProjection, local: chosen.point };
  }, [rawGpsProjection, gpsPosition, geofenceInside]);

  const userCampusContext = useMemo(() => {
    if (!gpsProjection || !gpsProjection.onCampus) return null;
    return findUserCampusContext(gpsProjection.local);
  }, [gpsProjection]);

  const prevOnCampusRef = useRef<boolean | null>(null);
  const lastSpokenHeadlineRef = useRef<string | null>(null);
  const [geofenceEvent, setGeofenceEvent] = useState<'none' | 'entered' | 'left'>('none');
  const geofenceSamplesRef = useRef({ inside: false, enterCount: 0, exitCount: 0, lastTimestamp: 0 });
  const arrivalSamplesRef = useRef({ targetId: '', count: 0, lastTimestamp: 0 });

  // Shared live clock and periodically refreshed administrator event settings.
  useEffect(() => {
    const tick = () => setClockNow(Date.now());
    tick();
    const clockTimer = window.setInterval(tick, 1000);
    let cancelled = false;

    const refreshSettings = async () => {
      try {
        const response = await fetch('/api/config', { cache: 'no-store' });
        if (!response.ok) return;
        const config = await response.json();
        if (cancelled) return;
        setZephyrSettings({
          eventDate: typeof config.zephyrEventDate === 'string' ? config.zephyrEventDate : null,
          groupBExplorationEndConfirmed: config.groupBExplorationEndConfirmed === true,
          groupBMimeEndMinutes: typeof config.groupBMimeEndMinutes === 'number' ? config.groupBMimeEndMinutes : null,
          groupCMimeAndDispersalResolution:
            config.groupCMimeAndDispersalResolution === 'mime-then-dispersal' ||
            config.groupCMimeAndDispersalResolution === 'dispersal-only'
              ? config.groupCMimeAndDispersalResolution
              : null,
          groupCMimeEndMinutes: typeof config.groupCMimeEndMinutes === 'number' ? config.groupCMimeEndMinutes : null,
          arrivalRadiusMeters: typeof config.arrivalRadiusMeters === 'number' && config.arrivalRadiusMeters > 0 ? config.arrivalRadiusMeters : null,
          groupBRegistrationLocalX: typeof config.groupBRegistrationLocalX === 'number' ? config.groupBRegistrationLocalX : null,
          groupBRegistrationLocalZ: typeof config.groupBRegistrationLocalZ === 'number' ? config.groupBRegistrationLocalZ : null,
        });
        if (typeof config.groupBRegistrationLocalX === 'number' && typeof config.groupBRegistrationLocalZ === 'number') {
          const redRegistration = CAMPUS_PLACES.find((place) => place.id === 'spot-simulation-pathway');
          if (redRegistration) {
            redRegistration.local = { x: config.groupBRegistrationLocalX, z: config.groupBRegistrationLocalZ };
            redRegistration.latLng = localToLatLng(redRegistration.local);
          }
        }

      } catch {
        // Keep the last valid configuration during a short connectivity interruption.
      }
    };

    void refreshSettings();
    const settingsTimer = window.setInterval(() => void refreshSettings(), 15_000);
    return () => {
      cancelled = true;
      window.clearInterval(clockTimer);
      window.clearInterval(settingsTimer);
    };
  }, []);

  useEffect(() => {
    setRegistrationComplete(false);
    setCompletedPlaceIds([]);
    setArrivalHoldTargetId(null);
    arrivalSamplesRef.current = { targetId: '', count: 0, lastTimestamp: 0 };
  }, [activeGroupId]);

  // GPS boundary hysteresis: enter only after two fresh, reasonably accurate fixes
  // truly inside the campus polygon; leave only after three fixes well outside it.
  useEffect(() => {
    if (activePage !== 'user' || !gpsPosition || !gpsProjection) return;
    const tracker = geofenceSamplesRef.current;
    if (gpsPosition.timestamp <= tracker.lastTimestamp) return;
    tracker.lastTimestamp = gpsPosition.timestamp;
    const ageMs = Date.now() - gpsPosition.timestamp;
    if (ageMs < 0 || ageMs > 8_000 || gpsPosition.accuracy > 30) return;

    const exactInside = gpsProjection.distanceToCampusMeters === 0;
    const reliableOutside = gpsProjection.distanceToCampusMeters >
      Math.max(15, gpsPosition.accuracy * 1.5);

    if (exactInside) {
      tracker.enterCount += 1;
      tracker.exitCount = 0;
      if (!tracker.inside && tracker.enterCount >= 2) {
        tracker.inside = true;
        setGeofenceInside(true);
      }
    } else if (reliableOutside) {
      tracker.exitCount += 1;
      tracker.enterCount = 0;
      if (tracker.inside && tracker.exitCount >= 3) {
        tracker.inside = false;
        setGeofenceInside(false);
      }
    } else {
      tracker.enterCount = 0;
      tracker.exitCount = 0;
    }
  }, [activePage, gpsPosition, gpsProjection]);

  const kolkataDate = useMemo(() => getDateInKolkata(new Date(clockNow)), [clockNow]);
  const nowMinutes = useMemo(() => getMinutesInKolkata(new Date(clockNow)), [clockNow]);
  const eventDateConfigured = Boolean(zephyrSettings.eventDate);
  const eventDateIsToday = Boolean(zephyrSettings.eventDate && zephyrSettings.eventDate === kolkataDate);
  const kolkataClockLabel = useMemo(() => new Intl.DateTimeFormat('en-IN', {
    timeZone: 'Asia/Kolkata', hour: 'numeric', minute: '2-digit', hour12: true,
  }).format(new Date(clockNow)), [clockNow]);
  const scheduleDecision = useMemo(() => resolveZephyrNavigation({
    groupId: activeGroupId,
    nowMinutes,
    eventDateConfigured,
    eventDateIsToday,
    onCampus: geofenceInside,
    registrationComplete,
    arrivedAtTargetId: arrivalHoldTargetId,
    completedPlaceIds,
    groupBExplorationEndConfirmed: zephyrSettings.groupBExplorationEndConfirmed,
    groupBMimeEndMinutes: zephyrSettings.groupBMimeEndMinutes,
    groupCMimeAndDispersal: zephyrSettings.groupCMimeAndDispersalResolution,
    groupCMimeEndMinutes: zephyrSettings.groupCMimeEndMinutes,
  }), [
    activeGroupId, nowMinutes, eventDateConfigured, eventDateIsToday, geofenceInside, registrationComplete,
    arrivalHoldTargetId, completedPlaceIds,
    zephyrSettings.groupBExplorationEndConfirmed, zephyrSettings.groupBMimeEndMinutes,
    zephyrSettings.groupCMimeAndDispersalResolution, zephyrSettings.groupCMimeEndMinutes,
  ]);

  // Arrival is a separate condition from the timetable. Only three consecutive,
  // fresh fixes with device-reported accuracy <= 3m can confirm destination arrival.
  useEffect(() => {
    const targetId = scheduleDecision.targetPlaceId;
    if (!targetId || !gpsPosition || !gpsProjection || !geofenceInside) {
      arrivalSamplesRef.current = { targetId: targetId || '', count: 0, lastTimestamp: 0 };
      return;
    }
    const tracker = arrivalSamplesRef.current;
    if (tracker.targetId !== targetId) {
      tracker.targetId = targetId;
      tracker.count = 0;
      tracker.lastTimestamp = 0;
    }
    if (gpsPosition.timestamp <= tracker.lastTimestamp) return;
    tracker.lastTimestamp = gpsPosition.timestamp;
    const ageMs = Date.now() - gpsPosition.timestamp;
    if (
      gpsPosition.source !== 'gps' ||
      ageMs < 0 ||
      ageMs > DEFAULT_ARRIVAL_REQUIREMENTS.maximumReadingAgeMs ||
      gpsPosition.accuracy > DEFAULT_ARRIVAL_REQUIREMENTS.maximumReportedAccuracyMeters
    ) {
      tracker.count = 0;
      return;
    }

    const resolved = resolveTargetEntrances(targetId);
    const entrances = resolved.entranceNodeIds
      .map((nodeId) => WALK_NODES[nodeId]?.local)
      .filter((point): point is { x: number; z: number } => Boolean(point));
    const candidates = entrances.length > 0
      ? entrances
      : resolved.markerLocal
        ? [resolved.markerLocal]
        : CAMPUS_PLACES.find((place) => place.id === targetId)
          ? [CAMPUS_PLACES.find((place) => place.id === targetId)!.local]
          : [];
    if (candidates.length === 0) {
      tracker.count = 0;
      return;
    }
    const arrivalProjection = projectGpsToCampusWorld(
      gpsPosition.rawLat ?? gpsPosition.lat,
      gpsPosition.rawLng ?? gpsPosition.lng,
      gpsPosition.accuracy,
    );
    const arrivalPoint = arrivalProjection.local;
    const arrivalCandidates = targetId === 'spot-simulation-pathway' && resolved.markerLocal
      ? [resolved.markerLocal]
      : candidates;
    const nearestDistance = Math.min(...arrivalCandidates.map((point) =>
      Math.hypot(arrivalPoint.x - point.x, arrivalPoint.z - point.z),
    ));
    if (
      zephyrSettings.arrivalRadiusMeters !== null &&
      nearestDistance <= zephyrSettings.arrivalRadiusMeters
    ) {
      tracker.count += 1;
    } else {
      tracker.count = 0;
    }

    if (tracker.count < DEFAULT_ARRIVAL_REQUIREMENTS.consecutiveReadings) return;
    tracker.count = 0;
    if (scheduleDecision.phase === 'registration') {
      setRegistrationComplete(true);
    } else if (scheduleDecision.phase === 'exploration') {
      setCompletedPlaceIds((previous) =>
        previous.includes(targetId) ? previous : [...previous, targetId],
      );
    } else if (scheduleDecision.holdAfterArrival) {
      setArrivalHoldTargetId(targetId);
    }
  }, [scheduleDecision, gpsPosition, gpsProjection, geofenceInside, zephyrSettings.arrivalRadiusMeters]);

  useEffect(() => {
    if (!geofenceInside) {
      setRegistrationComplete(false);
      setArrivalHoldTargetId(null);
      arrivalSamplesRef.current = { targetId: '', count: 0, lastTimestamp: 0 };
    }
  }, [geofenceInside]);

  // User View Only: send live anonymous GPS heartbeat when on campus
  useEffect(() => {
    if (activePage !== 'user' || !gpsPosition || !geofenceInside || gpsPosition.source !== 'gps' || gpsPosition.accuracy > 30 || Date.now() - gpsPosition.timestamp > 8_000) return;
    let cancelled = false;
    const sendPing = () => {
      if (
        cancelled ||
        gpsPosition.source !== 'gps' ||
        gpsPosition.accuracy > 30 ||
        Date.now() - gpsPosition.timestamp > 8_000
      ) return;
      void fetch('/api/telemetry/ping', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          sessionId: telemetrySessionId,
          lat: gpsPosition.lat,
          lng: gpsPosition.lng,
          accuracy: gpsPosition.accuracy,
          groupId: activeGroupId,
          locationTimestamp: gpsPosition.timestamp,
        }),
      }).catch(() => {});
    };
    sendPing();
    const timer = window.setInterval(sendPing, 4000);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
    };
  }, [activePage, gpsPosition, geofenceInside, activeGroupId, telemetrySessionId]);

  // Admin-only session check. No traffic data is requested until the cookie is verified.
  useEffect(() => {
    if (activePage !== 'admin') {
      setAdminTraffic(null);
      return;
    }
    let cancelled = false;
    void fetch('/api/admin/session', { cache: 'no-store' })
      .then(async (response) => ({ response, data: await response.json().catch(() => ({})) }))
      .then(({ response, data }) => {
        if (cancelled) return;
        setAdminAuthConfigured(data.configured === true);
        setAdminAuthorized(response.ok && data.authenticated === true);
      })
      .catch(() => {
        if (!cancelled) {
          setAdminAuthConfigured(false);
          setAdminAuthorized(false);
        }
      });
    return () => { cancelled = true; };
  }, [activePage]);

  // Admin traffic poll is protected and group-filtered at the server.
  useEffect(() => {
    if (activePage !== 'admin' || adminAuthorized !== true) return;
    let cancelled = false;
    const fetchAdminData = async () => {
      try {
        const trafficResp = await fetch(`/api/admin/traffic?group=${adminGroupFilter}`, { cache: 'no-store' });
        if (cancelled) return;
        if (trafficResp.status === 401) {
          setAdminAuthorized(false);
          return;
        }
        if (trafficResp.ok) {
          const data = (await trafficResp.json()) as CampusTrafficSnapshot;
          if (!cancelled) setAdminTraffic(data);
        }
      } catch {
        // The previous aggregate snapshot remains visible during a brief connection loss.
      }
    };
    void fetchAdminData();
    const timer = window.setInterval(() => { void fetchAdminData(); }, 3000);
    return () => { cancelled = true; window.clearInterval(timer); };
  }, [activePage, adminAuthorized, adminGroupFilter]);

  useEffect(() => {
    if (activePage !== 'user') return;
    const prev = prevOnCampusRef.current;
    const curr = geofenceInside;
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
      void fetch('/api/telemetry/leave', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ sessionId: telemetrySessionId }),
        keepalive: true,
      }).catch(() => {});
    }
    prevOnCampusRef.current = curr;

    if (headlineToSpeak && lastSpokenHeadlineRef.current !== headlineToSpeak) {
      lastSpokenHeadlineRef.current = headlineToSpeak;
      speakText(headlineToSpeak);
    }
  }, [activePage, geofenceInside, telemetrySessionId]);

  const heldAtScheduledDestination = Boolean(
    scheduleDecision.holdAfterArrival && arrivalHoldTargetId === scheduleDecision.targetPlaceId,
  );
  const selectedPlaceId = scheduleDecision.targetPlaceId
    ? (heldAtScheduledDestination ? null : scheduleDecision.targetPlaceId)
    : manualSelectedPlaceId;

  const selectedPlace: CampusPlace | null = useMemo(() => {
    if (!selectedPlaceId) return null;
    return CAMPUS_PLACES.find((p) => p.id === selectedPlaceId) ?? null;
  }, [selectedPlaceId]);

  const currentPositionLabel = useMemo(() => {
    if (gpsProjection?.onCampus && userCampusContext) {
      return `Current Position · ${userCampusContext.headline}`;
    }
    if (gpsProjection?.onCampus) {
      return 'Current Position · Inside Campus';
    }
    return 'Current Position · Waiting for a real GPS fix';
  }, [gpsProjection, userCampusContext]);

  const activeRoute = useMemo(() => {
    if (!selectedPlaceId) return null;
    const origin = gpsPosition
      ? geofenceInside && gpsProjection
        ? localToLatLng(gpsProjection.local)
        : { lat: gpsPosition.lat, lng: gpsPosition.lng }
      : null;
    return findShortestCampusPath(origin, selectedPlaceId);
  }, [
    selectedPlaceId,
    gpsPosition,
    gpsProjection,
    geofenceInside,
    zephyrSettings.groupBRegistrationLocalX,
    zephyrSettings.groupBRegistrationLocalZ,
  ]);

  const activeRoutes: ComputedCampusRoute[] = useMemo(() => {
    return activeRoute ? [activeRoute] : [];
  }, [activeRoute]);

  const adminTrafficZones: TrafficZoneSpec[] = useMemo(() => {
    return (adminTraffic?.zones ?? []).flatMap((zone) => {
      const zoneGeometry = CAMPUS_ZONES.find((item) => item.id === zone.zoneId);
      const buildingGeometry = CAMPUS_BUILDINGS.find((item) => 'building-' + item.id === zone.zoneId);
      const points = zoneGeometry?.polygonLocal ?? buildingGeometry?.polygonsLocal[0];
      return points && points.length >= 3 ? [{ id: zone.zoneId, points, level: zone.trafficLevel }] : [];
    });
  }, [adminTraffic]);
  const selectedTrafficZone = adminTraffic?.zones.find((zone) => zone.zoneId === adminSelectedZoneId) ?? null;

  const selectedPlaceIds = useMemo(
    () => (selectedPlaceId ? [selectedPlaceId] : []),
    [selectedPlaceId],
  );

  const filteredPlaces = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return CAMPUS_PLACES;
    return CAMPUS_PLACES.filter(
      (p) =>
        p.name.toLowerCase().includes(q) ||
        p.buildingName.toLowerCase().includes(q) ||
        p.description.toLowerCase().includes(q) ||
        Boolean(p.keywords?.some((kw) => kw.toLowerCase().includes(q))),
    );
  }, [searchQuery]);

  const filteredPathPlaces = useMemo(() => {
    const q = pathToFilter.trim().toLowerCase();
    if (!q) return CAMPUS_PLACES;
    return CAMPUS_PLACES.filter(
      (p) =>
        p.name.toLowerCase().includes(q) ||
        p.buildingName.toLowerCase().includes(q) ||
        p.description.toLowerCase().includes(q) ||
        Boolean(p.keywords?.some((kw) => kw.toLowerCase().includes(q))),
    );
  }, [pathToFilter]);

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
        setManualSelectedPlaceId('spot-parking');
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
    [gpsPosition, gpsStatus, requestPreciseLocation],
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
      if (geofenceInside) {
        const headline = userCampusContext
          ? `You are here · ${userCampusContext.headline}`
          : 'You are here · Inside campus';
        return {
          tone: 'inside' as const,
          headline,
          detail: 'Live GPS',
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
        detail: 'Campus map ready',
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
    return {
      tone: 'pending' as const,
      headline: 'Acquiring GPS',
      detail: errorMessage || 'Locating',
    };
  }, [gpsStatus, gpsPosition, gpsProjection, userCampusContext, geofenceEvent, geofenceInside, errorMessage]);

  const isNight = theme === 'night';
  const isAdmin = activePage === 'admin';
  const originUrl = typeof window !== 'undefined' ? window.location.origin : '';
  const campusMapGreenUrl = `${originUrl}/group-a`;
  const campusMapRedUrl = `${originUrl}/group-b`;
  const campusMapBlueUrl = `${originUrl}/group-c`;
  const adminTrafficFullUrl = `${originUrl}/admin-traffic`;

  return (
    <main
      className="relative h-screen w-screen overflow-hidden bg-sky-50 text-slate-900 dark:bg-[#130b33] dark:text-slate-50"
      data-app-theme={theme}
      data-active-page={activePage}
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
        trafficSegments={[]}
        trafficZones={isAdmin ? adminTrafficZones : []}
        selectedPlaceId={isAdmin ? null : selectedPlaceId}
        selectedPlaceIds={isAdmin ? [] : selectedPlaceIds}
        introActive={!isAdmin && introPhase === 'visible'}
        recenterTrigger={recenterTrigger}
        onSceneReady={() => setSceneReady(true)}
        onSelectPlace={isAdmin ? () => {} : handleSelectPlace}
      />

      {isAdmin && adminAuthorized !== true && (
        <div className="pointer-events-auto fixed inset-0 z-50 flex items-center justify-center bg-slate-950/45 p-4 backdrop-blur-sm">
          <section className="w-full max-w-sm rounded-2xl border border-slate-200 bg-white p-5 text-slate-900 shadow-2xl dark:border-indigo-400/40 dark:bg-[#151640] dark:text-white">
            <div className="flex items-center gap-2">
              <Lock className="h-5 w-5 text-indigo-600 dark:text-cyan-300" />
              <h2 className="text-base font-bold">Administrator sign-in</h2>
            </div>
            {adminAuthConfigured === null ? (
              <p className="mt-3 text-sm text-slate-600 dark:text-indigo-200">Checking administrator access…</p>
            ) : adminAuthConfigured === false ? (
              <div className="mt-3 rounded-xl border border-amber-300 bg-amber-50 p-3 text-sm text-amber-950">
                Administrator access is not configured on this deployment. Set both <code>ADMIN_DASHBOARD_PASSWORD</code> and <code>ADMIN_SESSION_SECRET</code> in the hosting environment before using the dashboard.
              </div>
            ) : (
              <form onSubmit={handleAdminLogin} className="mt-3 space-y-3">
                <label className="block text-xs font-semibold" htmlFor="admin-dashboard-password">Dashboard password</label>
                <input id="admin-dashboard-password" type="password" autoComplete="current-password" value={adminPassword} onChange={(event) => setAdminPassword(event.target.value)} className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 outline-none focus:border-indigo-500 dark:border-indigo-400/40 dark:bg-[#0e1233] dark:text-white" required />
                {adminLoginError && <p role="alert" className="text-xs text-rose-600 dark:text-rose-300">{adminLoginError}</p>}
                <button type="submit" className="w-full rounded-lg bg-indigo-600 px-3 py-2 text-sm font-bold text-white hover:bg-indigo-500">Sign in to traffic dashboard</button>
              </form>
            )}
          </section>
        </div>
      )}

      {/* Slim Horizontal Top Bar */}
      <header className="pointer-events-none fixed top-2.5 right-2.5 left-2.5 z-20 flex flex-col gap-1.5 sm:top-3 sm:right-4 sm:left-4">
        <div className="pointer-events-auto flex flex-wrap items-center justify-between gap-1.5 rounded-xl border border-slate-200/90 bg-white/95 px-2.5 py-1.5 text-slate-900 shadow-lg backdrop-blur-sm dark:border-fuchsia-400/50 dark:bg-[#14153f]/95 dark:text-slate-50">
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
                data-testid="active-group-badge"
                className="inline-flex shrink-0 items-center gap-1 rounded-md px-2 py-0.5 text-[10px] font-extrabold"
                style={{ backgroundColor: `${activeGroup.lightColour}33`, color: activeGroup.colour, border: `1px solid ${activeGroup.colour}66` }}
              >
                {activeGroup.label}
              </div>
            )}

            {!isAdmin && (
              <div
                data-testid="gps-status-text"
                className={`hidden items-center gap-1 rounded-md px-2 py-0.5 text-[11px] font-semibold md:inline-flex ${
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
                <span>Admin Traffic Monitoring</span>
              </div>
            )}
          </div>

          <div className="flex items-center gap-1.5">
            <nav
              aria-label="Page Switcher"
              data-testid="page-switcher"
              className="inline-flex items-center rounded-lg border border-slate-200 bg-slate-50 p-0.5 dark:border-cyan-400/45 dark:bg-[#0f1336]"
            >
              <button
                type="button"
                data-testid="nav-user-view-btn"
                onClick={() => setOpenCampusPrompt('confirm')}
                aria-current={!isAdmin ? 'page' : undefined}
                className={`inline-flex cursor-pointer items-center gap-1 rounded-md px-2 py-1 text-[11px] font-semibold transition-colors ${
                  !isAdmin
                    ? 'bg-sky-600 text-white shadow-sm'
                    : 'text-slate-600 hover:text-slate-900 dark:text-indigo-200 dark:hover:text-white'
                }`}
              >
                <Navigation className="h-3 w-3" />
                <span>Campus Map</span>
              </button>
              <button
                type="button"
                data-testid="nav-admin-view-btn"
                onClick={() => {
                  setOpenCampusPrompt(null);
                  navigateToPage('admin');
                }}
                aria-current={isAdmin ? 'page' : undefined}
                className={`inline-flex cursor-pointer items-center gap-1 rounded-md px-2 py-1 text-[11px] font-semibold transition-colors ${
                  isAdmin
                    ? 'bg-slate-900 text-white shadow-sm dark:bg-fuchsia-600'
                    : 'text-slate-600 hover:text-slate-900 dark:text-indigo-200 dark:hover:text-white'
                }`}
              >
                <Activity className="h-3 w-3" />
                <span>Admin Traffic</span>
              </button>
              <button
                type="button"
                data-testid="website-links-btn"
                onClick={() =>
                  setOpenCampusPrompt((prev) => (prev === 'links' ? null : 'links'))
                }
                aria-label="Open website page links"
                title="Show Campus Map & Admin links"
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
              <div className="flex items-center gap-2 rounded-xl border border-slate-200/90 bg-white/95 px-2.5 py-1.5 shadow-md backdrop-blur-sm sm:px-3 sm:py-2 dark:border-cyan-400/45 dark:bg-[#13173d]/95">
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
                  placeholder="Search (Mime Show, Live Music, Puppet Show, Auditorium...)"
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
                className="flex w-full cursor-pointer items-center justify-between gap-1.5 rounded-xl border border-slate-200/90 bg-white/95 px-2.5 py-1.5 text-left text-xs shadow-md backdrop-blur-sm transition-colors hover:border-sky-400 sm:px-3 sm:py-2 dark:border-cyan-400/45 dark:bg-[#13173d]/95 dark:text-white"
              >
                <span className="flex min-w-0 items-center gap-1.5">
                  <Route className="h-3.5 w-3.5 shrink-0 text-sky-600 sm:h-4 sm:w-4 dark:text-cyan-300" />
                  <span className="font-bold text-slate-900 dark:text-white">Path</span>
                  <span className="truncate text-[11px] text-slate-500 dark:text-indigo-200/85">
                    {selectedPlace ? `→ ${selectedPlace.name}` : '→ Choose venue'}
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
                          placeholder="Mime Show, Puppet Show, Auditorium..."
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

                  {selectedPlaceId && (
                    <button
                      type="button"
                      onClick={handleClearRoute}
                      data-testid="path-clear-btn"
                      className="mt-2 flex w-full cursor-pointer items-center justify-center gap-1 rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1.5 text-[11px] font-semibold text-slate-700 hover:bg-slate-100 dark:border-indigo-500/40 dark:bg-[#191b4c] dark:text-indigo-100 dark:hover:bg-violet-900/60"
                    >
                      <X className="h-3.5 w-3.5" />
                      Clear Path
                    </button>
                  )}
                </div>
              )}
            </div>
          </div>
        )}

        {/* Admin Live Traffic Legend Bar */}
        {isAdmin && (
          <div
            data-testid="admin-traffic-panel"
            className="pointer-events-auto flex flex-wrap items-center justify-between gap-1.5 rounded-xl border border-slate-200/90 bg-white/95 px-2.5 py-1.5 text-xs text-slate-900 shadow-lg backdrop-blur-sm sm:gap-2 sm:px-3 sm:py-2 dark:border-cyan-400/45 dark:bg-[#13173d]/95 dark:text-slate-100"
          >
            <div className="flex flex-wrap items-center gap-2.5 sm:gap-3">
              <span className="font-bold text-slate-900 dark:text-white">Crowd Areas</span>
            <div className="flex items-center gap-1" role="group" aria-label="Filter traffic by parent group">
              {([
                { value: 'all', label: 'All' },
                { value: 'A', label: 'A' },
                { value: 'B', label: 'B' },
                { value: 'C', label: 'C' },
              ] as const).map((option) => (
                <button key={option.value} type="button" aria-pressed={adminGroupFilter === option.value} onClick={() => setAdminGroupFilter(option.value)} className={`rounded-md border px-2 py-1 text-[10px] font-bold ${adminGroupFilter === option.value ? 'border-indigo-600 bg-indigo-600 text-white' : 'border-slate-300 bg-white text-slate-700 dark:border-indigo-400/40 dark:bg-[#11153d] dark:text-indigo-100'}`}>
                  {option.label}
                </button>
              ))}
            </div>
              <span className="inline-flex items-center gap-1.5 text-[11px] font-semibold text-slate-700 dark:text-slate-200">
                <span className="h-2.5 w-4 rounded-full bg-sky-600" />
                Blue (Clear)
              </span>
              <span className="inline-flex items-center gap-1.5 text-[11px] font-semibold text-slate-700 dark:text-slate-200">
                <span className="h-2.5 w-4 rounded-full bg-yellow-500" />
                Yellow (Moderate)
              </span>
              <span className="inline-flex items-center gap-1.5 text-[11px] font-semibold text-slate-700 dark:text-slate-200">
                <span className="h-2.5 w-4 rounded-full bg-red-600" />
                Red (High / congested)
              </span>
            </div>

            <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
              <span
                data-testid="admin-active-visitors"
                className="rounded-md bg-slate-100 px-2.5 py-0.5 font-bold text-slate-900 dark:bg-indigo-950/80 dark:text-cyan-200"
              >
                Active devices: {adminTraffic?.totalActiveVisitors ?? 0}
              </span>
              <span className="text-[10px] text-slate-500 dark:text-indigo-200">A {adminTraffic?.groupCounts?.A ?? 0} · B {adminTraffic?.groupCounts?.B ?? 0} · C {adminTraffic?.groupCounts?.C ?? 0}</span>
              <span className={`text-[10px] font-semibold ${adminTraffic?.storageMode === 'shared-database' ? 'text-emerald-700 dark:text-emerald-300' : 'text-amber-700 dark:text-amber-300'}`}>
                {adminTraffic?.storageMode === 'shared-database' ? 'Shared traffic database active' : 'Single-server memory · configure shared database for multi-instance hosting'}
              </span>
              {adminAuthorized && <button type="button" onClick={() => void handleAdminLogout()} className="rounded-md border border-slate-300 px-2 py-1 font-semibold hover:bg-slate-100 dark:border-indigo-400/40 dark:hover:bg-indigo-950">Sign out</button>}
            </div>
            <div className="grid w-full grid-cols-2 gap-1.5 sm:grid-cols-3 lg:grid-cols-6">
              {(adminTraffic?.zones ?? []).map((zone) => (
                <button key={zone.zoneId} type="button" onClick={() => setAdminSelectedZoneId(zone.zoneId)} aria-pressed={adminSelectedZoneId === zone.zoneId} className={`min-w-0 rounded-lg border px-2 py-1.5 text-left ${adminSelectedZoneId === zone.zoneId ? 'border-indigo-600 bg-indigo-50 dark:bg-indigo-950/80' : 'border-slate-200 bg-slate-50 dark:border-indigo-500/30 dark:bg-[#101438]'}`}>
                  <span className="block truncate text-[10px] font-bold text-slate-800 dark:text-indigo-100">{zone.zoneName}</span>
                  <span className="mt-0.5 block text-[11px] font-extrabold text-slate-900 dark:text-white">{zone.visitorCount} active devices</span>
                  <span className={`mt-0.5 block text-[9px] font-bold uppercase ${zone.trafficLevel === 'red' ? 'text-red-600' : zone.trafficLevel === 'yellow' ? 'text-yellow-700' : 'text-blue-600'}`}>{zone.trafficLevel} · relative density</span>
                </button>
              ))}
            </div>
            {selectedTrafficZone && (
              <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-indigo-200 bg-indigo-50/80 px-2.5 py-2 text-[11px] dark:border-indigo-400/30 dark:bg-indigo-950/50">
                <span className="font-bold text-slate-900 dark:text-white">{selectedTrafficZone.zoneName}</span>
                <span>{selectedTrafficZone.visitorCount} active devices · {selectedTrafficZone.trafficLevel.toUpperCase()} traffic</span>
                <span className="text-slate-600 dark:text-indigo-200">
                  Capacity: {selectedTrafficZone.configuredCapacity ?? 'not configured'} · Occupancy: {selectedTrafficZone.occupancyPercentage === null ? 'not configured' : `${selectedTrafficZone.occupancyPercentage.toFixed(1)}%`}
                </span>
                <span className="text-slate-600 dark:text-indigo-200">Last updated: {new Date(selectedTrafficZone.updatedAt).toLocaleTimeString('en-IN', { timeZone: 'Asia/Kolkata' })} IST · relative device-density estimate.</span>
              </div>
            )}
          </div>
        )}
      </header>

      {isAdmin && adminAuthorized === true && (
        <details className="pointer-events-auto fixed bottom-3 left-3 z-30 w-[min(760px,calc(100vw-1.5rem))] overflow-hidden rounded-xl border border-slate-200 bg-white/95 text-slate-900 shadow-2xl backdrop-blur-sm dark:border-indigo-400/40 dark:bg-[#111438]/95 dark:text-slate-50">
          <summary className="cursor-pointer px-3 py-2.5 text-xs font-extrabold text-slate-900 dark:text-white">
            Administrator settings · event timetable, GPS arrival and zone capacity
          </summary>
          <div className="max-h-[58vh] space-y-4 overflow-y-auto border-t border-slate-200 p-3 dark:border-indigo-500/30">
            <form onSubmit={handleSaveAdminSettings} className="space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h2 className="text-[11px] font-extrabold uppercase tracking-wide text-slate-700 dark:text-indigo-100">Official event settings · Asia/Kolkata</h2>
                <span className={adminSettingsStorageAvailable ? 'text-[10px] font-semibold text-emerald-700 dark:text-emerald-300' : 'text-[10px] font-semibold text-amber-700 dark:text-amber-300'}>
                  {adminSettingsStorageAvailable ? 'Shared settings database available' : 'Database required for saving settings'}
                </span>
              </div>
              <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-3">
                <label className="block text-[10px] font-semibold">
                  Event date
                  <input type="date" value={adminSettingsDraft.eventDate} onChange={(event) => setAdminSettingsDraft((previous) => ({ ...previous, eventDate: event.target.value }))} className="mt-1 w-full rounded-md border border-slate-300 bg-white px-2 py-1.5 text-xs text-slate-900 dark:border-indigo-400/40 dark:bg-[#0b1031] dark:text-white" />
                </label>
                <label className="flex items-center gap-2 rounded-md border border-slate-200 px-2 py-2 text-[10px] font-semibold dark:border-indigo-400/30">
                  <input type="checkbox" checked={adminSettingsDraft.groupBExplorationEndConfirmed} onChange={(event) => setAdminSettingsDraft((previous) => ({ ...previous, groupBExplorationEndConfirmed: event.target.checked }))} />
                  Confirm Group B exploration ends at 12:00 PM
                </label>
                <label className="block text-[10px] font-semibold">
                  Group B Mime Show end (12:10–12:25 PM)
                  <input type="time" min="12:10" max="12:25" value={adminSettingsDraft.groupBMimeEndTime} onChange={(event) => setAdminSettingsDraft((previous) => ({ ...previous, groupBMimeEndTime: event.target.value }))} className="mt-1 w-full rounded-md border border-slate-300 bg-white px-2 py-1.5 text-xs text-slate-900 dark:border-indigo-400/40 dark:bg-[#0b1031] dark:text-white" />
                </label>
                <label className="block text-[10px] font-semibold">
                  Group C 3:50 PM conflict resolution
                  <select value={adminSettingsDraft.groupCMimeAndDispersalResolution} onChange={(event) => setAdminSettingsDraft((previous) => ({ ...previous, groupCMimeAndDispersalResolution: event.target.value as '' | 'mime-then-dispersal' | 'dispersal-only' }))} className="mt-1 w-full rounded-md border border-slate-300 bg-white px-2 py-1.5 text-xs text-slate-900 dark:border-indigo-400/40 dark:bg-[#0b1031] dark:text-white">
                    <option value="">Not confirmed</option>
                    <option value="mime-then-dispersal">Mime Show first, then dispersal</option>
                    <option value="dispersal-only">Dispersal only</option>
                  </select>
                </label>
                <label className="block text-[10px] font-semibold">
                  Group C Mime Show end (3:50–3:55 PM)
                  <input type="time" min="15:50" max="15:55" value={adminSettingsDraft.groupCMimeEndTime} onChange={(event) => setAdminSettingsDraft((previous) => ({ ...previous, groupCMimeEndTime: event.target.value }))} className="mt-1 w-full rounded-md border border-slate-300 bg-white px-2 py-1.5 text-xs text-slate-900 dark:border-indigo-400/40 dark:bg-[#0b1031] dark:text-white" />
                </label>
                <label className="block text-[10px] font-semibold">
                  GPS destination arrival radius (metres)
                  <input type="number" min="1" max="100" step="0.5" value={adminSettingsDraft.arrivalRadiusMeters} onChange={(event) => setAdminSettingsDraft((previous) => ({ ...previous, arrivalRadiusMeters: event.target.value }))} className="mt-1 w-full rounded-md border border-slate-300 bg-white px-2 py-1.5 text-xs text-slate-900 dark:border-indigo-400/40 dark:bg-[#0b1031] dark:text-white" placeholder="Not configured" />
                </label>
                <label className="block text-[10px] font-semibold">
                  Group B registration marker · map X (metres)
                  <input type="number" step="0.1" value={adminSettingsDraft.groupBRegistrationLocalX} onChange={(event) => setAdminSettingsDraft((previous) => ({ ...previous, groupBRegistrationLocalX: event.target.value }))} className="mt-1 w-full rounded-md border border-slate-300 bg-white px-2 py-1.5 text-xs text-slate-900 dark:border-indigo-400/40 dark:bg-[#0b1031] dark:text-white" />
                </label>
                <label className="block text-[10px] font-semibold">
                  Group B registration marker · map Z (metres)
                  <input type="number" step="0.1" value={adminSettingsDraft.groupBRegistrationLocalZ} onChange={(event) => setAdminSettingsDraft((previous) => ({ ...previous, groupBRegistrationLocalZ: event.target.value }))} className="mt-1 w-full rounded-md border border-slate-300 bg-white px-2 py-1.5 text-xs text-slate-900 dark:border-indigo-400/40 dark:bg-[#0b1031] dark:text-white" />
                </label>
              </div>
              <p className="text-[10px] text-slate-500 dark:text-indigo-200">The Group B marker is constrained to the existing walkway edges connected to the Simulation-pathway point; it cannot be moved into the Simulation area or onto another campus surface.</p>
              <p className="text-[10px] leading-relaxed text-slate-500 dark:text-indigo-200">
                Group B exploration remains blocked until noon is confirmed. Group B and Group C dispersal remain blocked until any required Mime Show end time is configured. Arrival requires a fresh GPS fix with reported accuracy of 3 m or better plus the configured radius.
              </p>
              <div className="flex flex-wrap items-center gap-2">
                <button type="submit" disabled={!adminSettingsStorageAvailable} className="rounded-md bg-indigo-600 px-3 py-1.5 text-[10px] font-bold text-white disabled:cursor-not-allowed disabled:opacity-50">Save event settings</button>
                {adminSettingsMessage && <span role="status" className="text-[10px] text-slate-600 dark:text-indigo-200">{adminSettingsMessage}</span>}
              </div>
              {!adminSettingsStorageAvailable && (
                <p className="text-[10px] text-amber-700 dark:text-amber-300">Apply the supplied Supabase migrations and configure SUPABASE_URL plus SUPABASE_SERVICE_ROLE_KEY to enable these controls.</p>
              )}
            </form>

            <form onSubmit={handleSaveZoneSettings} className="space-y-2 border-t border-slate-200 pt-3 dark:border-indigo-500/30">
              <div>
                <h3 className="text-[11px] font-extrabold uppercase tracking-wide text-slate-700 dark:text-indigo-100">Mapped zone capacity and traffic thresholds</h3>
                <p className="mt-1 text-[10px] text-slate-500 dark:text-indigo-200">Only polygons already present in the campus map are listed. Blank capacity keeps the area on relative device-density estimation.</p>
              </div>
              <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                {(adminTraffic?.zones ?? []).map((zone) => {
                  const setting = adminZoneSettingsDraft[zone.zoneId] ?? {
                    capacity: zone.configuredCapacity === null ? '' : String(zone.configuredCapacity),
                    moderateThresholdPercent: String(zone.moderateThresholdPercent ?? 60),
                    highThresholdPercent: String(zone.highThresholdPercent ?? 85),
                  };
                  return (
                    <div key={zone.zoneId} className="rounded-lg border border-slate-200 p-2 dark:border-indigo-500/30">
                      <p className="mb-1 truncate text-[10px] font-bold">{zone.zoneName}</p>
                      <div className="grid grid-cols-3 gap-1.5">
                        <label className="text-[9px] font-semibold">
                          Capacity
                          <input type="number" min="1" max="100000" step="1" value={setting.capacity} onChange={(event) => setAdminZoneSettingsDraft((previous) => ({ ...previous, [zone.zoneId]: { ...setting, capacity: event.target.value } }))} className="mt-1 w-full rounded border border-slate-300 bg-white px-1.5 py-1 text-[10px] text-slate-900 dark:border-indigo-400/40 dark:bg-[#0b1031] dark:text-white" placeholder="—" />
                        </label>
                        <label className="text-[9px] font-semibold">
                          Moderate %
                          <input type="number" min="1" max="98" step="1" value={setting.moderateThresholdPercent} onChange={(event) => setAdminZoneSettingsDraft((previous) => ({ ...previous, [zone.zoneId]: { ...setting, moderateThresholdPercent: event.target.value } }))} className="mt-1 w-full rounded border border-slate-300 bg-white px-1.5 py-1 text-[10px] text-slate-900 dark:border-indigo-400/40 dark:bg-[#0b1031] dark:text-white" />
                        </label>
                        <label className="text-[9px] font-semibold">
                          High %
                          <input type="number" min="2" max="100" step="1" value={setting.highThresholdPercent} onChange={(event) => setAdminZoneSettingsDraft((previous) => ({ ...previous, [zone.zoneId]: { ...setting, highThresholdPercent: event.target.value } }))} className="mt-1 w-full rounded border border-slate-300 bg-white px-1.5 py-1 text-[10px] text-slate-900 dark:border-indigo-400/40 dark:bg-[#0b1031] dark:text-white" />
                        </label>
                      </div>
                    </div>
                  );
                })}
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <button type="submit" disabled={!adminSettingsStorageAvailable || !Object.keys(adminZoneSettingsDraft).length} className="rounded-md bg-indigo-600 px-3 py-1.5 text-[10px] font-bold text-white disabled:cursor-not-allowed disabled:opacity-50">Save zone capacities</button>
                {adminZoneSettingsMessage && <span role="status" className="text-[10px] text-slate-600 dark:text-indigo-200">{adminZoneSettingsMessage}</span>}
              </div>
            </form>
          </div>
        </details>
      )}

      {!isAdmin && (
        <section
          aria-label="Live group navigation status"
          className="pointer-events-auto fixed right-3 top-[6.4rem] z-20 w-[min(340px,calc(100vw-1.5rem))] rounded-xl border border-slate-200 bg-white/95 p-3 text-slate-900 shadow-xl backdrop-blur-sm sm:right-4 dark:border-indigo-400/45 dark:bg-[#14153f]/95 dark:text-slate-50"
          data-testid="group-navigation-status"
        >
          <div className="flex items-center justify-between gap-2">
            <span className="text-[10px] font-extrabold uppercase tracking-wide" style={{ color: activeGroup.colour }}>{activeGroup.label} · Campus navigation</span>
            <span className="font-mono text-[11px] font-bold text-slate-700 dark:text-indigo-100">IST {kolkataClockLabel}</span>
          </div>
          <h2 className="mt-1 text-sm font-extrabold text-slate-900 dark:text-white">
            {heldAtScheduledDestination
              ? `Arrived at ${scheduleDecision.destinationName ?? 'scheduled destination'}`
              : scheduleDecision.headline}
          </h2>
          <p className="mt-1 text-[11px] leading-relaxed text-slate-600 dark:text-indigo-100/85">{scheduleDecision.detail}</p>
          {scheduleDecision.destinationName && scheduleDecision.targetPlaceId && (
            <div className="mt-2 rounded-lg px-2.5 py-2 text-[11px] font-bold" style={{ backgroundColor: `${activeGroup.lightColour}33`, color: activeGroup.colour }}>
              {heldAtScheduledDestination ? 'At destination' : 'Next destination'}: {scheduleDecision.destinationName}
            </div>
          )}
          <div className="mt-2 flex flex-wrap items-center justify-between gap-1.5 border-t border-slate-200 pt-2 text-[10px] dark:border-indigo-500/30">
            <span className="font-semibold text-slate-700 dark:text-indigo-100">
              {gpsPosition && clockNow - gpsPosition.timestamp <= 8_000
                ? `GPS ±${Math.round(gpsPosition.accuracy)} m`
                : gpsPosition
                  ? 'GPS fix is stale · waiting for update'
                  : gpsStatus === 'denied'
                    ? 'Location permission denied'
                    : 'Waiting for device GPS'}
            </span>
            <span className={gpsPosition && gpsPosition.source === 'gps' && gpsPosition.accuracy <= 3 ? 'font-bold text-emerald-700 dark:text-emerald-300' : 'font-semibold text-amber-700 dark:text-amber-300'}>
              {gpsPosition && gpsPosition.source === 'gps' && gpsPosition.accuracy <= 3
                ? 'Arrival-quality fix'
                : 'Arrival requires GPS accuracy ≤3 m'}
            </span>
          </div>
          {zephyrSettings.arrivalRadiusMeters === null && (
            <p className="mt-1 rounded-md bg-amber-50 px-2 py-1.5 text-[10px] font-semibold text-amber-900 dark:bg-amber-950/50 dark:text-amber-200">
              Automatic arrival is paused until the administrator configures a destination radius in metres.
            </p>
          )}
          {scheduleDecision.scheduleBlocked && (
            <p className="mt-1 rounded-md bg-amber-50 px-2 py-1.5 text-[10px] font-semibold text-amber-900 dark:bg-amber-950/50 dark:text-amber-200">Administrator confirmation is required before the next automatic transition.</p>
          )}
          {!locationTrackingEnabled && (
            <p className="mt-2 text-[10px] leading-relaxed text-slate-600 dark:text-indigo-100/80">
              Your device GPS is used only while you enable and use this parent navigation page. A recent anonymous device position is used to calculate aggregate campus traffic; the administrator map never shows individual locations or names.
            </p>
          )}
          {(!locationTrackingEnabled || !gpsPosition || gpsStatus === 'denied' || gpsStatus === 'error') && (
            <button type="button" onClick={handleEnablePreciseLocation} className="mt-2 rounded-lg border border-slate-300 px-2.5 py-1 text-[10px] font-bold text-slate-700 hover:bg-slate-50 dark:border-indigo-400/40 dark:text-indigo-100 dark:hover:bg-indigo-950">
              {locationTrackingEnabled ? 'Retry precise location' : 'Enable GPS navigation'}
            </button>
          )}
          {locationTrackingEnabled && (
            <button type="button" onClick={handleStopLocationSharing} className="mt-2 ml-2 rounded-lg border border-slate-300 px-2.5 py-1 text-[10px] font-semibold text-slate-600 hover:bg-slate-50 dark:border-indigo-400/40 dark:text-indigo-200 dark:hover:bg-indigo-950">
              Stop location sharing
            </button>
          )}
        </section>
      )}

      {/* Website Links Panel (Green, Red, Blue, Admin) */}
      {openCampusPrompt && (
        <div className="pointer-events-auto fixed inset-x-3 top-24 z-40 mx-auto w-full max-w-lg rounded-2xl border border-sky-200 bg-white/95 p-4 text-slate-900 shadow-2xl backdrop-blur-md sm:inset-x-auto sm:right-4 sm:top-16 dark:border-cyan-400/50 dark:bg-[#141642]/95 dark:text-slate-100">
          {openCampusPrompt === 'confirm' ? (
            <div data-testid="open-campus-map-dialog">
              <div className="flex items-start justify-between gap-2">
                <div>
                  <h2 className="text-sm font-bold text-slate-900 dark:text-white">
                    Open Campus Map?
                  </h2>
                  <p className="mt-1 text-xs text-slate-600 dark:text-indigo-200">
                    Open the visitor Campus Map and view separate links for Green, Red, Blue websites and Admin Traffic.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setOpenCampusPrompt(null)}
                  aria-label="Close prompt"
                  className="cursor-pointer rounded-lg p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-900 dark:hover:bg-violet-900/60 dark:hover:text-white"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>
              <div className="mt-3 flex items-center justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setOpenCampusPrompt(null)}
                  className="cursor-pointer rounded-lg border border-slate-200 px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50 dark:border-indigo-500/40 dark:text-indigo-200 dark:hover:bg-indigo-950"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  data-testid="confirm-open-campus-map-btn"
                  onClick={() => {
                    navigateToPage('user', 'green');
                    setOpenCampusPrompt('links');
                  }}
                  className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg bg-sky-600 px-3.5 py-1.5 text-xs font-bold text-white shadow-sm hover:bg-sky-500"
                >
                  <ExternalLink className="h-3.5 w-3.5" />
                  <span>Open</span>
                </button>
              </div>
            </div>
          ) : (
            <div data-testid="website-links-panel" className="space-y-3">
              <div className="flex items-start justify-between gap-2">
                <div>
                  <h2 className="text-sm font-bold text-slate-900 dark:text-white">
                    Website Page Links (Green, Red, Blue &amp; Admin)
                  </h2>
                  <p className="mt-0.5 text-[11px] text-slate-500 dark:text-indigo-200/85">
                    Select any map website or admin traffic dashboard URL below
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

              {/* Green Website */}
              <div className="rounded-xl border border-emerald-200 bg-emerald-50/75 p-2.5 dark:border-emerald-400/40 dark:bg-emerald-950/40">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-bold text-emerald-900 dark:text-emerald-200">
                    Campus Map (Green Website)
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
                        navigateToPage('user', 'green');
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

              {/* Red Website */}
              <div className="rounded-xl border border-rose-200 bg-rose-50/75 p-2.5 dark:border-rose-400/40 dark:bg-rose-950/40">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-bold text-rose-900 dark:text-rose-200">
                    Campus Map (Red Website)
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
                        navigateToPage('user', 'red');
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

              {/* Blue Website */}
              <div className="rounded-xl border border-blue-200 bg-blue-50/75 p-2.5 dark:border-blue-400/40 dark:bg-blue-950/40">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-bold text-blue-900 dark:text-blue-200">
                    Campus Map (Blue Website)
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
                        navigateToPage('user', 'blue');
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
                    Admin Traffic Page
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
          )}
        </div>
      )}

      {/* Active Shortest-Path Walking Route Card (User View Only) */}
      {!isAdmin && activeRoute && selectedPlace && (
        <section
          aria-label="Walking Directions"
          className="pointer-events-auto fixed bottom-14 left-3 z-20 w-[min(410px,calc(100vw-1.5rem))] rounded-xl border border-emerald-200 bg-white/95 p-3 text-slate-900 shadow-2xl sm:bottom-4 sm:left-4 sm:p-3.5 dark:border-cyan-400/55 dark:bg-[#161542]/95 dark:text-slate-100"
          data-testid="route-directions-card"
        >
          <div className="flex items-start justify-between gap-2">
            <div>
              <h2 className="text-sm font-bold text-slate-900 dark:text-white">
                {selectedPlace.name}
              </h2>
              <p className="text-[11px] text-slate-500 dark:text-cyan-200/85">
                {selectedPlace.buildingName}
              </p>
            </div>
            <button
              type="button"
              onClick={handleClearRoute}
              aria-label="Clear Route"
              className="cursor-pointer rounded-lg p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-900 dark:text-cyan-200 dark:hover:bg-violet-900/60 dark:hover:text-white"
            >
              <X className="h-4 w-4" />
            </button>
          </div>

          <div
            className={`mt-2 flex items-center justify-between gap-2 rounded-lg border px-3 py-1.5 text-xs font-bold ${
              routeMode === 'red'
                ? 'border-rose-300 bg-rose-50 text-rose-900 dark:border-rose-400/50 dark:bg-rose-950/80 dark:text-rose-200'
                : routeMode === 'blue'
                  ? 'border-blue-300 bg-blue-50 text-blue-900 dark:border-blue-400/50 dark:bg-blue-950/80 dark:text-blue-200'
                  : 'border-green-300 bg-green-50 text-green-900 dark:border-green-400/50 dark:bg-green-950/80 dark:text-green-200'
            }`}
          >
            <span className="flex items-center gap-1.5">
              <Navigation className="h-3.5 w-3.5 shrink-0" />
              <span>
                Walking Path Shown in {routeMode.toUpperCase()}
              </span>
            </span>
          </div>

          <p
            className="mt-2 text-[11px] leading-relaxed text-slate-600 dark:text-indigo-100/90"
            data-testid="place-description"
          >
            {selectedPlace.description}
          </p>
        </section>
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
