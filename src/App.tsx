import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  Bot,
  Check,
  ChevronDown,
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
  CAMPUS_PLACES,
  WALK_NODES,
  projectGpsToCampusWorld,
  type CampusPlace,
} from './data/campusGeometry';
import { CAMPUS_EVENT_SCHEDULE, recommendNextEvents } from './data/eventSchedule';
import { useGeolocation } from './hooks/useGeolocation';
import type { CampusTheme } from './scene/buildCampusWorld';
import {
  findShortestCampusPath,
  findUserCampusContext,
  localDistance,
  projectPointOntoSegment,
  type ComputedCampusRoute,
} from './utils/pathfinding';
import type { CampusTrafficSnapshot } from './utils/trafficDensity';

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

const ART_GALLERY_NEXT_IDS = [
  'spot-simulation',
  'spot-thrift-store',
  'spot-dark-room',
  'spot-simulation-pathway',
] as const;

const BRANCH_COLORS = ['#0284c7', '#0369a1', '#2563eb', '#0891b2'];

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
  const [adminTraffic, setAdminTraffic] = useState<CampusTrafficSnapshot | null>(null);
  const telemetrySessionId = useMemo(() => getOrCreateTelemetrySessionId(), []);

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
  const [selectedPlaceId, setSelectedPlaceId] = useState<string | null>(null);
  const [pathDropdownOpen, setPathDropdownOpen] = useState(false);
  const [pathToFilter, setPathToFilter] = useState('');
  const [creatorsMenuOpen, setCreatorsMenuOpen] = useState(false);
  const [visitedPlaceIds, setVisitedPlaceIds] = useState<string[]>([]);
  const [carAreaPreview, setCarAreaPreview] = useState(false);

  // Art Gallery Walk 4-branch guided progression state (triggered only on arrival / explicit action, never pre-drawn on load)
  const [calculatingBranchDistances, setCalculatingBranchDistances] = useState(false);
  const [artGalleryBranchesActive, setArtGalleryBranchesActive] = useState(false);
  const [artGalleryEntryLocal, setArtGalleryEntryLocal] = useState<{ x: number; z: number } | null>(
    null,
  );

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
  const branchCalcTimerRef = useRef<number | null>(null);

  const [openCampusPrompt, setOpenCampusPrompt] = useState<'confirm' | 'links' | null>(null);
  const [copiedLinkKey, setCopiedLinkKey] = useState<'user' | 'admin' | null>(null);

  const navigateToPage = useCallback((page: 'user' | 'admin') => {
    setActivePage(page);
    setSearchFocused(false);
    setPathDropdownOpen(false);
    setCreatorsMenuOpen(false);
    if (page === 'admin') {
      setAiOpen(false);
    }
    if (typeof window !== 'undefined') {
      const targetUrl = page === 'admin' ? '/admin' : '/campus-map';
      if (window.location.pathname !== targetUrl) {
        window.history.pushState({}, '', targetUrl);
      }
    }
  }, []);

  const copyWebsiteLink = useCallback(async (kind: 'user' | 'admin', url: string) => {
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
      setActivePage(readPageFromLocation());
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

  const gpsProjection = useMemo(() => {
    if (!gpsPosition) return null;
    return projectGpsToCampusWorld(gpsPosition.lat, gpsPosition.lng, gpsPosition.accuracy);
  }, [gpsPosition]);

  const userCampusContext = useMemo(() => {
    if (!gpsProjection || !gpsProjection.onCampus) return null;
    return findUserCampusContext(gpsProjection.local);
  }, [gpsProjection]);

  const prevOnCampusRef = useRef<boolean | null>(null);
  const lastSpokenHeadlineRef = useRef<string | null>(null);
  const [geofenceEvent, setGeofenceEvent] = useState<'none' | 'entered' | 'left'>('none');

  // User View Only: send live anonymous GPS heartbeat when on campus (Admin never pings telemetry)
  useEffect(() => {
    if (activePage !== 'user' || !gpsPosition || !gpsProjection?.onCampus) return;
    let cancelled = false;
    const sendPing = () => {
      if (cancelled) return;
      void fetch('/api/telemetry/ping', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          sessionId: telemetrySessionId,
          lat: gpsPosition.lat,
          lng: gpsPosition.lng,
          accuracy: gpsPosition.accuracy,
        }),
      }).catch(() => {});
    };
    sendPing();
    const timer = window.setInterval(sendPing, 4000);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
    };
  }, [activePage, gpsPosition, gpsProjection, telemetrySessionId]);

  // Admin View Only: poll proportional walkway crowd density (Blue / Yellow / Red)
  useEffect(() => {
    if (activePage !== 'admin') return;
    let cancelled = false;
    const fetchTraffic = async () => {
      try {
        const resp = await fetch('/api/admin/traffic', { cache: 'no-store' });
        if (!resp.ok || cancelled) return;
        const data = (await resp.json()) as CampusTrafficSnapshot;
        if (!cancelled) setAdminTraffic(data);
      } catch {
        // ignore transient network errors
      }
    };
    void fetchTraffic();
    const timer = window.setInterval(() => {
      void fetchTraffic();
    }, 3000);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
    };
  }, [activePage]);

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
    return 'Current Position · Main Gate';
  }, [gpsProjection, userCampusContext]);

  const triggerArtGalleryBranches = useCallback(
    (entryPt?: { x: number; z: number } | null) => {
      if (branchCalcTimerRef.current) {
        window.clearTimeout(branchCalcTimerRef.current);
      }
      setSelectedPlaceId(null);
      setArtGalleryEntryLocal(entryPt ?? WALK_NODES.artWalk.local);
      setCalculatingBranchDistances(true);
      branchCalcTimerRef.current = window.setTimeout(() => {
        setCalculatingBranchDistances(false);
        setArtGalleryBranchesActive(true);
      }, 650);
    },
    [],
  );

  // Clean up branch calc & recording timers on unmount
  useEffect(() => {
    return () => {
      if (branchCalcTimerRef.current) window.clearTimeout(branchCalcTimerRef.current);
      if (recordingStopTimerRef.current) window.clearTimeout(recordingStopTimerRef.current);
      mediaStreamRef.current?.getTracks().forEach((t) => t.stop());
    };
  }, []);

  // Multi-event schedule chaining (stays inactive while CAMPUS_EVENT_SCHEDULE is empty)
  const scheduledNext = useMemo(() => {
    if (CAMPUS_EVENT_SCHEDULE.length === 0) return null;
    const now = new Date();
    const nowMinutes = now.getHours() * 60 + now.getMinutes();
    const arrivedPlaceId =
      userCampusContext && userCampusContext.distanceMeters <= 14
        ? userCampusContext.nearestPlace.id
        : undefined;
    const rec = recommendNextEvents({
      schedule: CAMPUS_EVENT_SCHEDULE,
      currentPlaceId: arrivedPlaceId,
      visitedPlaceIds,
      nowMinutes,
    });
    return rec.events.length > 0 ? rec : null;
  }, [userCampusContext, visitedPlaceIds]);

  const activeRoute = useMemo(() => {
    if (!selectedPlaceId) return null;
    const origin = gpsPosition ? { lat: gpsPosition.lat, lng: gpsPosition.lng } : null;
    if (carAreaPreview && selectedPlaceId === 'spot-food-stalls') {
      return findShortestCampusPath(null, selectedPlaceId, { originNodeId: 's2' });
    }
    if (!gpsProjection?.onCampus) {
      return findShortestCampusPath(origin, selectedPlaceId, {
        originNodeId: selectedPlaceId === 'spot-food-stalls' ? 's2' : 'Ain',
      });
    }
    return findShortestCampusPath(origin, selectedPlaceId);
  }, [selectedPlaceId, gpsPosition, gpsProjection, carAreaPreview]);

  // 4 concurrent routes from Art Gallery Walk when branches are active
  const artBranchRoutes: ComputedCampusRoute[] = useMemo(() => {
    if (!artGalleryBranchesActive) return [];
    const origin =
      gpsPosition && gpsProjection?.onCampus
        ? { lat: gpsPosition.lat, lng: gpsPosition.lng }
        : null;
    return ART_GALLERY_NEXT_IDS.map((pid) =>
      findShortestCampusPath(origin, pid, { originNodeId: 'artWalk' }),
    );
  }, [artGalleryBranchesActive, gpsPosition, gpsProjection]);

  const activeRoutes: ComputedCampusRoute[] = useMemo(() => {
    if (activeRoute) return [activeRoute];
    if (artBranchRoutes.length > 0) return artBranchRoutes;
    if (!selectedPlaceId && scheduledNext && scheduledNext.events.length > 0) {
      const origin = gpsPosition ? { lat: gpsPosition.lat, lng: gpsPosition.lng } : null;
      return scheduledNext.events.map((ev) => findShortestCampusPath(origin, ev.placeId));
    }
    return [];
  }, [activeRoute, artBranchRoutes, selectedPlaceId, scheduledNext, gpsPosition]);

  const selectedPlaceIds = useMemo(
    () => (selectedPlaceId ? [selectedPlaceId] : activeRoutes.map((r) => r.targetId)),
    [selectedPlaceId, activeRoutes],
  );

  // Guided GPS progression:
  // 1) Registration Desk -> right around Yoga Pavilion to Art Gallery Walk
  // 2) Art Gallery Walk -> Calculating distance... -> 4 concurrent branches -> lock onto chosen branch as GPS moves
  useEffect(() => {
    if (!gpsProjection?.onCampus) return;
    const localPt = gpsProjection.local;

    if (userCampusContext && userCampusContext.distanceMeters <= 12) {
      const pid = userCampusContext.nearestPlace.id;
      setVisitedPlaceIds((prev) => (prev.includes(pid) ? prev : [...prev, pid]));
    }

    if (selectedPlaceId === 'spot-registration-desk') {
      const regPlace = CAMPUS_PLACES.find((p) => p.id === 'spot-registration-desk');
      if (regPlace && localDistance(localPt, regPlace.local) <= 13) {
        setSelectedPlaceId('spot-art-gallery');
      }
      return;
    }

    if (
      selectedPlaceId === 'spot-art-gallery' &&
      !artGalleryBranchesActive &&
      !calculatingBranchDistances
    ) {
      const nearArtYoga = localDistance(localPt, WALK_NODES.yogaRightMid.local) <= 13;
      const nearArtBamboo = localDistance(localPt, WALK_NODES.artGardenNorth.local) <= 13;
      if (nearArtYoga || nearArtBamboo) {
        triggerArtGalleryBranches(localPt);
      }
      return;
    }

    if (artGalleryBranchesActive && artBranchRoutes.length > 1) {
      const entry = artGalleryEntryLocal ?? WALK_NODES.artWalk.local;
      const movedFromArt = localDistance(localPt, entry);
      if (movedFromArt < 6.0) return;

      // Score each branch by closeness to its destination place vs other branches
      const scored = ART_GALLERY_NEXT_IDS.map((pid) => {
        const place = CAMPUS_PLACES.find((p) => p.id === pid);
        if (!place) return { pid, distToDest: Infinity, distToPath: Infinity };
        const distToDest = localDistance(localPt, place.local);
        const route = artBranchRoutes.find((r) => r.targetId === pid);
        let distToPath = Infinity;
        if (route && route.campusPathLatLng.length >= 2) {
          for (let i = 0; i < route.campusPathLatLng.length - 1; i++) {
            const a = projectGpsToCampusWorld(
              route.campusPathLatLng[i].lat,
              route.campusPathLatLng[i].lng,
            ).local;
            const b = projectGpsToCampusWorld(
              route.campusPathLatLng[i + 1].lat,
              route.campusPathLatLng[i + 1].lng,
            ).local;
            distToPath = Math.min(distToPath, projectPointOntoSegment(localPt, a, b).distance);
          }
        }
        return { pid, distToDest, distToPath };
      }).sort((a, b) => a.distToDest - b.distToDest);

      const best = scored[0];
      const second = scored[1];
      if (best && second && (best.distToDest <= 22 || second.distToDest - best.distToDest >= 10)) {
        setArtGalleryBranchesActive(false);
        setSelectedPlaceId(best.pid);
      }
    }
  }, [
    gpsProjection,
    userCampusContext,
    selectedPlaceId,
    artGalleryBranchesActive,
    calculatingBranchDistances,
    artBranchRoutes,
    artGalleryEntryLocal,
    triggerArtGalleryBranches,
  ]);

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
        setCarAreaPreview(false);
        setArtGalleryBranchesActive(false);
        setCalculatingBranchDistances(false);
        setSelectedPlaceId('spot-parking');
        setSearchFocused(false);
        setPathDropdownOpen(false);
        return;
      }
      const match = CAMPUS_PLACES.find((p) => p.id === placeId || p.buildingId === placeId);
      if (!match) return;
      if (!gpsPosition && gpsStatus !== 'denied') {
        requestPreciseLocation();
      }
      setCarAreaPreview(false);
      setArtGalleryBranchesActive(false);
      setCalculatingBranchDistances(false);
      setSelectedPlaceId(match.id);
      setSearchFocused(false);
      setPathDropdownOpen(false);
      setPathToFilter('');
    },
    [gpsPosition, gpsStatus, requestPreciseLocation],
  );

  const handleClearRoute = useCallback(() => {
    if (branchCalcTimerRef.current) window.clearTimeout(branchCalcTimerRef.current);
    setCarAreaPreview(false);
    setCalculatingBranchDistances(false);
    setArtGalleryBranchesActive(false);
    setSelectedPlaceId(null);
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

      // Auto-stop after 9 seconds if user does not tap Mic manually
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
        // If SpeechRecognition ended quickly (e.g. iframe block), fall back to MediaRecorder + Gemini transcription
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
  }, [gpsStatus, gpsPosition, gpsProjection, userCampusContext, geofenceEvent, errorMessage]);

  const isNight = theme === 'night';
  const isAdmin = activePage === 'admin';
  const originUrl = typeof window !== 'undefined' ? window.location.origin : '';
  const campusMapFullUrl = `${originUrl}/campus-map`;
  const adminTrafficFullUrl = `${originUrl}/admin`;

  return (
    <main
      className="relative h-screen w-screen overflow-hidden bg-sky-50 text-slate-900 dark:bg-[#130b33] dark:text-slate-50"
      data-app-theme={theme}
      data-active-page={activePage}
    >
      {/* Primary Interactive 3D Campus Viewport (immediately visible & unobstructed) */}
      <Campus3DCanvas
        mode={activePage}
        theme={theme}
        gpsPosition={isAdmin ? null : gpsPosition}
        gpsProjection={isAdmin ? null : gpsProjection}
        gpsStatus={isAdmin ? 'unavailable' : gpsStatus}
        viewAngle={viewAngle}
        activeRoute={isAdmin ? null : activeRoute}
        activeRoutes={isAdmin ? [] : activeRoutes}
        trafficSegments={isAdmin ? adminTraffic?.segments ?? [] : []}
        selectedPlaceId={isAdmin ? null : selectedPlaceId}
        selectedPlaceIds={isAdmin ? [] : selectedPlaceIds}
        introActive={!isAdmin && introPhase === 'visible'}
        recenterTrigger={recenterTrigger}
        onSceneReady={() => setSceneReady(true)}
        onSelectPlace={isAdmin ? () => {} : handleSelectPlace}
      />

      {/* Slim Horizontal Top Bar ("Sleeping Line"): Brand + Page Switcher + Creators Dropdown + Day/Night */}
      <header className="pointer-events-none fixed top-2.5 right-2.5 left-2.5 z-20 flex flex-col gap-1.5 sm:top-3 sm:right-4 sm:left-4">
        <div className="pointer-events-auto flex flex-wrap items-center justify-between gap-1.5 rounded-xl border border-slate-200/90 bg-white/95 px-2.5 py-1.5 text-slate-900 shadow-lg backdrop-blur-sm dark:border-fuchsia-400/50 dark:bg-[#14153f]/95 dark:text-slate-50">
          {/* Brand + Live GPS Status (User Mode Only) */}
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
                <span>Admin Crowd Monitor</span>
              </div>
            )}
          </div>

          {/* Right Group: Page Switcher + "Know about the creators" Dropdown + Day/Night Switcher */}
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

            <div ref={creatorsBoxRef} className="relative">
              <button
                type="button"
                onClick={() => setCreatorsMenuOpen((prev) => !prev)}
                data-testid="creators-dropdown-btn"
                aria-expanded={creatorsMenuOpen}
                className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-amber-300/80 bg-amber-50/90 px-2.5 py-1 text-[11px] font-bold text-amber-950 transition-colors hover:bg-amber-100 dark:border-fuchsia-400/50 dark:bg-[#22154b] dark:text-amber-200 dark:hover:bg-[#2d1b63]"
              >
                <Users className="h-3.5 w-3.5 shrink-0 text-amber-700 dark:text-amber-300" />
                <span>Know about the creators</span>
                <ChevronDown
                  className={`h-3.5 w-3.5 shrink-0 transition-transform ${
                    creatorsMenuOpen ? 'rotate-180' : ''
                  }`}
                />
              </button>

              {creatorsMenuOpen && (
                <div
                  data-testid="creators-dropdown-menu"
                  className="absolute top-full right-0 z-40 mt-1.5 w-64 rounded-xl border border-amber-200 bg-white p-3 text-slate-900 shadow-2xl dark:border-fuchsia-400/50 dark:bg-[#171645] dark:text-slate-100"
                >
                  <div className="flex items-center gap-1.5 text-[11px] font-bold tracking-wide text-amber-800 uppercase dark:text-amber-300">
                    <GraduationCap className="h-3.5 w-3.5 shrink-0" />
                    <span>Sanskriti Gurukul</span>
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
          {/* Search Input */}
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
                placeholder="Search (Food Stalls, Dark Room, Simulation, Parking...)"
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

          {/* Horizontal Path Button (Side-by-Side with Search) */}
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
                  {selectedPlace
                    ? `→ ${selectedPlace.name}`
                    : artGalleryBranchesActive
                      ? '→ 4 Next Paths'
                      : '→ Choose venue'}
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
                        placeholder="Food Stalls, Dark Room, Art Gallery..."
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

                <div className="mt-2 max-h-56 overflow-y-auto divide-y divide-slate-100 dark:divide-indigo-900/60">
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

                {(selectedPlaceId || artGalleryBranchesActive) && (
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

        {/* Admin Live Traffic Legend Bar (4-Color Proportional Crowd Areas: Blue, Yellow, Brown, Red) */}
        {isAdmin && (
          <div
            data-testid="admin-traffic-panel"
            className="pointer-events-auto flex flex-wrap items-center justify-between gap-1.5 rounded-xl border border-slate-200/90 bg-white/95 px-2.5 py-1.5 text-xs text-slate-900 shadow-lg backdrop-blur-sm sm:gap-2 sm:px-3 sm:py-2 dark:border-cyan-400/45 dark:bg-[#13173d]/95 dark:text-slate-100"
          >
            <div className="flex flex-wrap items-center gap-2.5 sm:gap-3">
              <span className="font-bold text-slate-900 dark:text-white">
                Crowd Areas
              </span>
              <span className="inline-flex items-center gap-1.5 text-[11px] font-semibold text-slate-700 dark:text-slate-200">
                <span className="h-2.5 w-4 rounded-full bg-sky-600" />
                Blue (Clear)
              </span>
              <span className="inline-flex items-center gap-1.5 text-[11px] font-semibold text-slate-700 dark:text-slate-200">
                <span className="h-2.5 w-4 rounded-full bg-yellow-500" />
                Yellow (Moderate)
              </span>
              <span className="inline-flex items-center gap-1.5 text-[11px] font-semibold text-slate-700 dark:text-slate-200">
                <span className="h-2.5 w-4 rounded-full bg-amber-800" />
                Brown (Dense)
              </span>
              <span className="inline-flex items-center gap-1.5 text-[11px] font-semibold text-slate-700 dark:text-slate-200">
                <span className="h-2.5 w-4 rounded-full bg-red-600" />
                Red (Heavy)
              </span>
            </div>

            <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
              <span
                data-testid="admin-active-visitors"
                className="rounded-md bg-slate-100 px-2.5 py-0.5 font-bold text-slate-900 dark:bg-indigo-950/80 dark:text-cyan-200"
              >
                People Tracked: {adminTraffic?.totalActiveVisitors ?? 0}
              </span>
              {adminTraffic && adminTraffic.hotspots.length > 0 ? (
                adminTraffic.hotspots.slice(0, 4).map((spot) => {
                  const areaBadgeStyle =
                    spot.level === 'red'
                      ? 'bg-red-100 text-red-800 dark:bg-red-950/85 dark:text-red-200'
                      : spot.level === 'brown'
                        ? 'bg-amber-900/15 text-amber-950 border border-amber-800/30 dark:bg-amber-950/90 dark:text-amber-200 dark:border-amber-700/60'
                        : 'bg-yellow-100 text-yellow-900 dark:bg-yellow-950/85 dark:text-yellow-200';
                  const areaLabel =
                    spot.level === 'red'
                      ? 'Red Area'
                      : spot.level === 'brown'
                        ? 'Brown Area'
                        : 'Yellow Area';
                  return (
                    <span
                      key={spot.edgeId}
                      data-testid={`admin-hotspot-${spot.level}`}
                      className={`rounded-md px-2 py-0.5 font-bold ${areaBadgeStyle}`}
                    >
                      {areaLabel} · {spot.placeName} ({spot.visitorCount})
                    </span>
                  );
                })
              ) : (
                <span
                  data-testid="admin-all-clear-text"
                  className="font-semibold text-sky-700 dark:text-sky-300"
                >
                  All areas Blue (Clear)
                </span>
              )}
            </div>
          </div>
        )}
      </header>

      {/* "Open Campus Map?" Prompt & Dual Website Links Panel (/campus-map & /admin) */}
      {openCampusPrompt && (
        <div className="pointer-events-auto fixed inset-x-3 top-24 z-40 mx-auto w-full max-w-md rounded-2xl border border-sky-200 bg-white/95 p-4 text-slate-900 shadow-2xl backdrop-blur-md sm:inset-x-auto sm:right-4 sm:top-16 dark:border-cyan-400/50 dark:bg-[#141642]/95 dark:text-slate-100">
          {openCampusPrompt === 'confirm' ? (
            <div data-testid="open-campus-map-dialog">
              <div className="flex items-start justify-between gap-2">
                <div>
                  <h2 className="text-sm font-bold text-slate-900 dark:text-white">
                    Open Campus Map?
                  </h2>
                  <p className="mt-1 text-xs text-slate-600 dark:text-indigo-200">
                    Open the visitor Campus Map page and view the separate links for both Campus Map
                    and Admin Traffic.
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
                    navigateToPage('user');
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
                    Website Page Links
                  </h2>
                  <p className="mt-0.5 text-[11px] text-slate-500 dark:text-indigo-200/85">
                    Two separate URLs for the Campus Map and Admin Traffic Monitor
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

              <div className="rounded-xl border border-sky-200 bg-sky-50/75 p-2.5 dark:border-cyan-400/40 dark:bg-[#191d52]">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-bold text-sky-900 dark:text-cyan-200">
                    Campus Map (User Website)
                  </span>
                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      data-testid="copy-campus-map-link-btn"
                      onClick={() => void copyWebsiteLink('user', campusMapFullUrl)}
                      className="inline-flex cursor-pointer items-center gap-1 rounded-md border border-sky-300 bg-white px-2 py-0.5 text-[11px] font-semibold text-sky-800 hover:bg-sky-50 dark:border-cyan-400/40 dark:bg-[#11153d] dark:text-cyan-200"
                    >
                      {copiedLinkKey === 'user' ? (
                        <>
                          <Check className="h-3 w-3" />
                          <span>Copied</span>
                        </>
                      ) : (
                        <>
                          <Copy className="h-3 w-3" />
                          <span>Copy</span>
                        </>
                      )}
                    </button>
                    <a
                      href="/campus-map"
                      target="_blank"
                      rel="noopener noreferrer"
                      data-testid="open-campus-map-external-link"
                      className="inline-flex items-center gap-1 rounded-md bg-sky-600 px-2 py-0.5 text-[11px] font-bold text-white hover:bg-sky-500"
                    >
                      <ExternalLink className="h-3 w-3" />
                      <span>Open</span>
                    </a>
                  </div>
                </div>
                <p
                  data-testid="campus-map-url-text"
                  className="mt-1 break-all font-mono text-[11px] text-slate-700 dark:text-indigo-100"
                >
                  {campusMapFullUrl}
                </p>
              </div>

              <div className="rounded-xl border border-slate-200 bg-slate-50/90 p-2.5 dark:border-fuchsia-400/40 dark:bg-[#1e174b]">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-bold text-slate-900 dark:text-fuchsia-200">
                    Admin Traffic Page
                  </span>
                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      data-testid="copy-admin-link-btn"
                      onClick={() => void copyWebsiteLink('admin', adminTrafficFullUrl)}
                      className="inline-flex cursor-pointer items-center gap-1 rounded-md border border-slate-300 bg-white px-2 py-0.5 text-[11px] font-semibold text-slate-800 hover:bg-slate-50 dark:border-fuchsia-400/40 dark:bg-[#141138] dark:text-fuchsia-200"
                    >
                      {copiedLinkKey === 'admin' ? (
                        <>
                          <Check className="h-3 w-3" />
                          <span>Copied</span>
                        </>
                      ) : (
                        <>
                          <Copy className="h-3 w-3" />
                          <span>Copy</span>
                        </>
                      )}
                    </button>
                    <a
                      href="/admin"
                      target="_blank"
                      rel="noopener noreferrer"
                      data-testid="open-admin-external-link"
                      className="inline-flex items-center gap-1 rounded-md bg-slate-900 px-2 py-0.5 text-[11px] font-bold text-white hover:bg-slate-700 dark:bg-fuchsia-600 dark:hover:bg-fuchsia-500"
                    >
                      <ExternalLink className="h-3 w-3" />
                      <span>Open</span>
                    </a>
                  </div>
                </div>
                <p
                  data-testid="admin-url-text"
                  className="mt-1 break-all font-mono text-[11px] text-slate-700 dark:text-indigo-100"
                >
                  {adminTrafficFullUrl}
                </p>
              </div>
            </div>
          )}
        </div>
      )}

      {/* "Calculating distance..." brief banner when entering Art Gallery Walk */}
      {!isAdmin && calculatingBranchDistances && (
        <div
          data-testid="calculating-distance-banner"
          className="pointer-events-auto fixed bottom-14 left-3 z-20 rounded-xl border border-pink-300 bg-white/95 px-4 py-2.5 text-xs font-bold text-pink-900 shadow-xl sm:bottom-4 sm:left-4 dark:border-pink-400/60 dark:bg-[#171645]/95 dark:text-pink-100"
        >
          Finding next routes...
        </div>
      )}

      {/* 4 Concurrent Branch Routes Card at Art Gallery Walk (Clean UI without cluttered numeric metrics) */}
      {!isAdmin && artGalleryBranchesActive && artBranchRoutes.length > 0 && !selectedPlaceId && (
        <section
          aria-label="Art Gallery Next Destinations"
          data-testid="art-branches-card"
          className="pointer-events-auto fixed bottom-14 left-3 z-20 w-[min(420px,calc(100vw-1.5rem))] rounded-xl border border-pink-200 bg-white/95 p-3 text-slate-900 shadow-2xl sm:bottom-4 sm:left-4 dark:border-pink-400/50 dark:bg-[#161542]/95 dark:text-slate-100"
        >
          <div className="flex items-start justify-between gap-2">
            <div>
              <h2 className="text-xs font-bold text-slate-900 sm:text-sm dark:text-white">
                Next from Art Gallery Walk
              </h2>
              <p className="text-[11px] text-slate-500 dark:text-indigo-200/85">
                Walk toward your chosen venue or tap one to lock its path
              </p>
            </div>
            <button
              type="button"
              onClick={handleClearRoute}
              aria-label="Close branch routes"
              className="cursor-pointer rounded-lg p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-900 dark:hover:bg-violet-900/60 dark:hover:text-white"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
          <div className="mt-2 grid grid-cols-1 gap-1.5 sm:grid-cols-2">
            {artBranchRoutes.map((route, idx) => (
              <button
                key={route.targetId}
                type="button"
                data-testid={`branch-option-${route.targetId}`}
                onClick={() => handleSelectPlace(route.targetId)}
                className="flex cursor-pointer items-center justify-between gap-2 rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1.5 text-left text-[11px] font-semibold transition-colors hover:border-sky-400 hover:bg-sky-50 dark:border-indigo-500/35 dark:bg-[#1e1d54]/80 dark:hover:border-cyan-300"
              >
                <span className="flex min-w-0 items-center gap-1.5">
                  <span
                    className="h-2.5 w-2.5 shrink-0 rounded-full"
                    style={{ backgroundColor: BRANCH_COLORS[idx % BRANCH_COLORS.length] }}
                  />
                  <span className="truncate text-slate-900 dark:text-white">
                    {route.targetName}
                  </span>
                </span>
                <Navigation className="h-3 w-3 shrink-0 text-sky-600 dark:text-cyan-300" />
              </button>
            ))}
          </div>
        </section>
      )}

      {/* Active Shortest-Path Walking Route & Description Card (User View Only, Zero Cluttered Numbers) */}
      {!isAdmin && activeRoute && selectedPlace && (
        <section
          aria-label="Walking Directions"
          className="pointer-events-auto fixed bottom-14 left-3 z-20 w-[min(410px,calc(100vw-1.5rem))] rounded-xl border border-blue-200 bg-white/95 p-3 text-slate-900 shadow-2xl sm:bottom-4 sm:left-4 sm:p-3.5 dark:border-cyan-400/55 dark:bg-[#161542]/95 dark:bg-gradient-to-br dark:from-[#171947]/95 dark:to-[#271554]/95 dark:text-slate-100"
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

          <div className="mt-2 flex items-center gap-2 rounded-lg border border-sky-200 bg-sky-50/90 px-3 py-1.5 text-xs font-bold text-sky-800 dark:border-cyan-400/45 dark:bg-[#1f1652] dark:text-cyan-200">
            <Navigation className="h-3.5 w-3.5 shrink-0" />
            <span>Walking Path Shown in Blue</span>
          </div>

          <p
            className="mt-2 text-[11px] leading-relaxed text-slate-600 dark:text-indigo-100/90"
            data-testid="place-description"
          >
            {selectedPlace.description}
          </p>

          {selectedPlace.id === 'spot-registration-desk' && (
            <button
              type="button"
              onClick={() => handleSelectPlace('spot-art-gallery')}
              data-testid="next-art-gallery-btn"
              className="mt-2.5 inline-flex cursor-pointer items-center gap-1.5 rounded-lg bg-pink-600 px-3 py-1.5 text-[11px] font-bold text-white hover:bg-pink-500"
            >
              <Navigation className="h-3.5 w-3.5" />
              Next: Art Gallery Walk (Right of Yoga Pavilion)
            </button>
          )}

          {selectedPlace.id === 'spot-art-gallery' && (
            <button
              type="button"
              onClick={() => triggerArtGalleryBranches(WALK_NODES.artWalk.local)}
              data-testid="show-art-branches-btn"
              className="mt-2.5 inline-flex cursor-pointer items-center gap-1.5 rounded-lg bg-indigo-600 px-3 py-1.5 text-[11px] font-bold text-white hover:bg-indigo-500"
            >
              <Route className="h-3.5 w-3.5" />
              Show Next Routes (Simulations, Thrift, Dark Room)
            </button>
          )}
        </section>
      )}

      {/* Campus Voice & Text Chatbot (Strictly Confined to Campus Map & GPS World) */}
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

      {/* Bottom Controls: Ask AI, Recenter, Look From Above (single clean bottom bar) */}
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

      {/* Full-Screen Animated 3D "Zephyr 2026" Opening Screen */}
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

          {!isNight && (
            <div className="pointer-events-none absolute top-[14%] h-48 w-48 rounded-full bg-gradient-to-br from-amber-300/60 via-yellow-200/45 to-sky-300/35 blur-2xl zephyr-sun-halo" />
          )}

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
