import {
  WALK_EDGES,
  WALK_NODES,
  type CampusGpsProjection,
  type LocalPoint,
} from '../data/campusGeometry';
import { localDistance, projectPointOntoSegment } from './pathfinding';

export type GroupId = 'A' | 'B' | 'C';
export type RouteColorMode = 'green' | 'red' | 'blue';

export interface GroupThemeSpec {
  groupId: GroupId;
  routeMode: RouteColorMode;
  label: string;
  gradeLabel: string;
  guestCountLabel: string;
  primaryHex: string;
  brightHex: string;
  lightHex: string;
  darkBorderHex: string;
  registrationPlaceId: 'spot-registration-desk' | 'spot-registration-desk-red';
  registrationLocationLabel: string;
  canonicalPath: string;
}

export const GROUP_THEMES: Record<GroupId, GroupThemeSpec> = {
  A: {
    groupId: 'A',
    routeMode: 'green',
    label: 'Group A (Green)',
    gradeLabel: 'Grade 2 A, B & 3 A, B',
    guestCountLabel: '113 students · 226 guests',
    primaryHex: '#16A34A',
    brightHex: '#22c55e',
    lightHex: '#86efac',
    darkBorderHex: '#052e16',
    registrationPlaceId: 'spot-registration-desk',
    registrationLocationLabel: 'Yoga Pavilion Registration Desk',
    canonicalPath: '/group-a',
  },
  B: {
    groupId: 'B',
    routeMode: 'red',
    label: 'Group B (Red)',
    gradeLabel: 'Grade 2 C, D & 3 C, D',
    guestCountLabel: '114 students · 228 guests',
    primaryHex: '#DC2626',
    brightHex: '#ef4444',
    lightHex: '#fca5a5',
    darkBorderHex: '#450a0a',
    registrationPlaceId: 'spot-registration-desk-red',
    registrationLocationLabel: 'Old–New Pathway Registration Desk (Simulation Front)',
    canonicalPath: '/group-b',
  },
  C: {
    groupId: 'C',
    routeMode: 'blue',
    label: 'Group C (Blue)',
    gradeLabel: 'SC 2 E, F & 3 E, F',
    guestCountLabel: '114 students · 228 guests',
    primaryHex: '#2563EB',
    brightHex: '#3b82f6',
    lightHex: '#93c5fd',
    darkBorderHex: '#082f49',
    registrationPlaceId: 'spot-registration-desk',
    registrationLocationLabel: 'Yoga Pavilion Registration Desk',
    canonicalPath: '/group-c',
  },
};

export function routeModeToGroupId(mode: RouteColorMode): GroupId {
  if (mode === 'red') return 'B';
  if (mode === 'blue') return 'C';
  return 'A';
}

export function groupIdToRouteMode(groupId: GroupId): RouteColorMode {
  return GROUP_THEMES[groupId].routeMode;
}

export interface ResolvedAppRoute {
  page: 'user' | 'admin';
  groupId: GroupId;
  routeMode: RouteColorMode;
}

export function resolveAppRouteFromPathname(pathname: string): ResolvedAppRoute {
  const path = pathname.trim().toLowerCase();
  if (path.startsWith('/admin-traffic') || path.startsWith('/admin')) {
    return { page: 'admin', groupId: 'A', routeMode: 'green' };
  }
  if (path.startsWith('/group-b') || path.includes('-red')) {
    return { page: 'user', groupId: 'B', routeMode: 'red' };
  }
  if (path.startsWith('/group-c') || path.includes('-blue')) {
    return { page: 'user', groupId: 'C', routeMode: 'blue' };
  }
  return { page: 'user', groupId: 'A', routeMode: 'green' };
}

export interface GeofenceHysteresisState {
  onCampus: boolean;
  outsideStreak: number;
  insideStreak: number;
}

/**
 * Geofence hysteresis prevents noisy boundary pings from rapidly flipping
 * inside <-> outside school state, and ignores coarse network IP fallbacks for entry confirmation.
 */
export function updateGeofenceHysteresis(
  prev: GeofenceHysteresisState | null,
  rawProjection: CampusGpsProjection,
  accuracyMeters: number,
  source: 'gps' | 'network',
): GeofenceHysteresisState {
  if (source === 'network') {
    // Coarse IP geolocation can never confirm inside-campus occupancy on its own
    if (!prev) {
      return { onCampus: false, outsideStreak: 1, insideStreak: 0 };
    }
    return prev;
  }

  const exitBufferMeters = Math.max(10, Math.min(24, accuracyMeters * 0.65));

  if (!prev) {
    return {
      onCampus: rawProjection.onCampus,
      outsideStreak: rawProjection.onCampus ? 0 : 1,
      insideStreak: rawProjection.onCampus ? 1 : 0,
    };
  }

  if (prev.onCampus) {
    if (rawProjection.onCampus || rawProjection.distanceToCampusMeters <= exitBufferMeters) {
      return { onCampus: true, outsideStreak: 0, insideStreak: prev.insideStreak + 1 };
    }
    const nextOutside = prev.outsideStreak + 1;
    // Require 2 consecutive outside-buffer GPS fixes before marking user as having left school
    if (nextOutside >= 2 || rawProjection.distanceToCampusMeters > 32) {
      return { onCampus: false, outsideStreak: nextOutside, insideStreak: 0 };
    }
    return { onCampus: true, outsideStreak: nextOutside, insideStreak: prev.insideStreak };
  }

  // Currently outside
  if (rawProjection.onCampus) {
    return { onCampus: true, outsideStreak: 0, insideStreak: prev.insideStreak + 1 };
  }
  return { onCampus: false, outsideStreak: prev.outsideStreak + 1, insideStreak: 0 };
}

export interface WalkwayMatchResult {
  snapped: boolean;
  displayLocal: LocalPoint;
  edgeId: string | null;
  distanceToWalkwayMeters: number;
}

/**
 * Snaps noisy on-campus GPS coordinates onto nearest walkway centerline with edge hysteresis
 * so intersecting junctions do not flicker, while allowing direct plaza/courtyard movement when farther away.
 */
export function snapToWalkwayWithHysteresis(
  localPt: LocalPoint,
  accuracyMeters: number,
  prevEdgeId: string | null,
): WalkwayMatchResult {
  const maxSnapDistance = Math.max(8, Math.min(18, accuracyMeters * 0.75));
  let bestEdgeId: string | null = null;
  let bestProjected = localPt;
  let bestRawDist = Infinity;
  let bestScore = Infinity;

  for (const [u, v] of WALK_EDGES) {
    if (!WALK_NODES[u] || !WALK_NODES[v]) continue;
    const edgeId = `${u}--${v}`;
    const res = projectPointOntoSegment(localPt, WALK_NODES[u].local, WALK_NODES[v].local);
    // Give +3.2m hysteresis preference to the current walkway segment to prevent intersection jitter
    const score = edgeId === prevEdgeId ? Math.max(0, res.distance - 3.2) : res.distance;
    if (score < bestScore) {
      bestScore = score;
      bestRawDist = res.distance;
      bestProjected = res.projected;
      bestEdgeId = edgeId;
    }
  }

  if (!bestEdgeId || bestRawDist > maxSnapDistance) {
    return {
      snapped: false,
      displayLocal: localPt,
      edgeId: null,
      distanceToWalkwayMeters: Number.isFinite(bestRawDist) ? bestRawDist : Infinity,
    };
  }

  // Smooth pull onto centerline when moderately offset, hard snap when close
  const blend = bestRawDist <= 4.5 ? 1.0 : 0.72;
  return {
    snapped: true,
    displayLocal: {
      x: localPt.x + (bestProjected.x - localPt.x) * blend,
      z: localPt.z + (bestProjected.z - localPt.z) * blend,
    },
    edgeId: bestEdgeId,
    distanceToWalkwayMeters: bestRawDist,
  };
}

export function normalizeHeadingDeg(deg: number): number {
  return ((deg % 360) + 360) % 360;
}

export function smoothAngleDeg(currentDeg: number | null, targetDeg: number, factor = 0.45): number {
  const normTarget = normalizeHeadingDeg(targetDeg);
  if (currentDeg === null || !Number.isFinite(currentDeg)) {
    return normTarget;
  }
  const normCurrent = normalizeHeadingDeg(currentDeg);
  const delta = ((normTarget - normCurrent + 540) % 360) - 180;
  return normalizeHeadingDeg(normCurrent + delta * Math.max(0, Math.min(1, factor)));
}

/**
 * Separates directional heading from position displacement:
 * - Stationary turn-in-place uses compass orientation smoothly without moving coordinates.
 * - Active walking (>0.7 m/s or clear step) blends compass and GPS course-over-ground.
 */
export function fuseDirectionalHeading(params: {
  currentHeadingDeg: number | null;
  compassHeadingDeg: number | null;
  gpsCourseDeg: number | null;
  speedMps: number | null;
  displacementMeters: number;
}): number | null {
  const { currentHeadingDeg, compassHeadingDeg, gpsCourseDeg, speedMps, displacementMeters } = params;
  const hasCompass = compassHeadingDeg !== null && Number.isFinite(compassHeadingDeg);
  const hasCourse = gpsCourseDeg !== null && Number.isFinite(gpsCourseDeg);
  const isActivelyWalking = (speedMps !== null && speedMps >= 0.7) || displacementMeters >= 0.9;

  if (!isActivelyWalking) {
    if (hasCompass) {
      return smoothAngleDeg(currentHeadingDeg, compassHeadingDeg!, 0.55);
    }
    return currentHeadingDeg;
  }

  if (hasCourse && hasCompass) {
    const course = normalizeHeadingDeg(gpsCourseDeg!);
    const compass = normalizeHeadingDeg(compassHeadingDeg!);
    const diff = ((compass - course + 540) % 360) - 180;
    const fused = normalizeHeadingDeg(course + diff * 0.35);
    return smoothAngleDeg(currentHeadingDeg, fused, 0.5);
  }

  if (hasCourse) {
    return smoothAngleDeg(currentHeadingDeg, gpsCourseDeg!, 0.5);
  }
  if (hasCompass) {
    return smoothAngleDeg(currentHeadingDeg, compassHeadingDeg!, 0.5);
  }
  return currentHeadingDeg;
}

export type ArrivalEvaluationReason =
  | 'confirmed'
  | 'confirming-first-reading'
  | 'accuracy-exceeds-3m'
  | 'out-of-range'
  | 'non-gps-source'
  | 'stale-sample';

export interface ArrivalEvaluationResult {
  arrived: boolean;
  nextConsecutiveCount: number;
  reason: ArrivalEvaluationReason;
  gpsQualityBlocked: boolean;
  accuracyMeters: number;
  distanceMeters: number;
}

/**
 * Strict <= 3m GPS accuracy arrival detector.
 * - Rejects network IP geolocation, stale readings (>8s), and readings with accuracy > 3.0m.
 * - Requires >= 2 consecutive valid readings inside arrival threshold so single multipath spikes never advance steps.
 */
export function evaluateArrivalStrict(params: {
  source: 'gps' | 'network';
  accuracyMeters: number;
  distanceToTargetMeters: number;
  sampleTimestampMs: number;
  nowMs: number;
  consecutiveValidCount: number;
  arrivalRadiusMeters?: number;
  requiredConsecutiveReadings?: number;
}): ArrivalEvaluationResult {
  const {
    source,
    accuracyMeters,
    distanceToTargetMeters,
    sampleTimestampMs,
    nowMs,
    consecutiveValidCount,
    arrivalRadiusMeters = 7.5,
    requiredConsecutiveReadings = 2,
  } = params;

  if (source !== 'gps') {
    return {
      arrived: false,
      nextConsecutiveCount: 0,
      reason: 'non-gps-source',
      gpsQualityBlocked: distanceToTargetMeters <= 25,
      accuracyMeters,
      distanceMeters: distanceToTargetMeters,
    };
  }

  if (nowMs - sampleTimestampMs > 8000) {
    return {
      arrived: false,
      nextConsecutiveCount: 0,
      reason: 'stale-sample',
      gpsQualityBlocked: false,
      accuracyMeters,
      distanceMeters: distanceToTargetMeters,
    };
  }

  if (!Number.isFinite(accuracyMeters) || accuracyMeters > 3.0) {
    return {
      arrived: false,
      nextConsecutiveCount: 0,
      reason: 'accuracy-exceeds-3m',
      gpsQualityBlocked: distanceToTargetMeters <= 18,
      accuracyMeters,
      distanceMeters: distanceToTargetMeters,
    };
  }

  if (!Number.isFinite(distanceToTargetMeters) || distanceToTargetMeters > arrivalRadiusMeters) {
    return {
      arrived: false,
      nextConsecutiveCount: 0,
      reason: 'out-of-range',
      gpsQualityBlocked: false,
      accuracyMeters,
      distanceMeters: distanceToTargetMeters,
    };
  }

  const nextCount = consecutiveValidCount + 1;
  if (nextCount < requiredConsecutiveReadings) {
    return {
      arrived: false,
      nextConsecutiveCount: nextCount,
      reason: 'confirming-first-reading',
      gpsQualityBlocked: false,
      accuracyMeters,
      distanceMeters: distanceToTargetMeters,
    };
  }

  return {
    arrived: true,
    nextConsecutiveCount: nextCount,
    reason: 'confirmed',
    gpsQualityBlocked: false,
    accuracyMeters,
    distanceMeters: distanceToTargetMeters,
  };
}

export function computeLocalDistanceMeters(a: LocalPoint, b: LocalPoint): number {
  return localDistance(a, b);
}
