import {
  CAMPUS_BUILDINGS,
  CAMPUS_PLACES,
  CAMPUS_ZONES,
  latLngToLocal,
  type LocalPoint,
  WALK_EDGES,
  WALK_NODES,
} from '../data/campusGeometry';
import { isOnCampus, isPointInsidePolygon, localDistance, projectPointOntoSegment } from './pathfinding';

export type TrafficLevel = 'blue' | 'yellow' | 'red';
export type TrafficGroupFilter = 'all' | 'A' | 'B' | 'C';

export interface VisitorTelemetrySample {
  sessionId: string;
  lat: number;
  lng: number;
  accuracy?: number;
  mode?: 'green' | 'blue';
  groupId?: 'A' | 'B' | 'C';
  updatedAt: number;
}

export interface EdgeTrafficSummary {
  edgeId: string;
  fromNodeId: string;
  toNodeId: string;
  fromLocal: LocalPoint;
  toLocal: LocalPoint;
  lengthMeters: number;
  visitorCount: number;
  proportionalShare: number;
  level: TrafficLevel;
  nearestPlaceName: string;
}

export interface CampusTrafficSnapshot {
  totalActiveVisitors: number;
  greenRouteCount: number;
  redRouteCount: number;
  blueRouteCount: number;
  groupCounts: Record<'A' | 'B' | 'C', number>;
  groupFilter: TrafficGroupFilter;
  segments: EdgeTrafficSummary[];
  hotspots: Array<{
    edgeId: string;
    placeName: string;
    visitorCount: number;
    level: 'yellow' | 'red';
  }>;
  levelCounts: Record<TrafficLevel, number>;
  /** Indicates whether counts are backed by a shared database across instances. */
  storageMode?: 'shared-database' | 'single-process-memory';
  zones: Array<{
    zoneId: string;
    zoneName: string;
    visitorCount: number;
    areaSquareMeters: number;
    configuredCapacity: number | null;
    occupancyPercentage: number | null;
    trafficLevel: TrafficLevel;
    classificationSource: 'relative-density' | 'configured-capacity';
    moderateThresholdPercent: number;
    highThresholdPercent: number;
    updatedAt: number;
  }>;
  updatedAt: number;
}

interface IndexedWalkEdge {
  edgeId: string;
  u: string;
  v: string;
  a: LocalPoint;
  b: LocalPoint;
  lengthMeters: number;
  nearestPlaceName: string;
}

function findEdgePlaceLabel(mid: LocalPoint): string {
  let bestName = 'Campus Walkway';
  let bestDist = Infinity;
  for (const place of CAMPUS_PLACES) {
    const d = localDistance(mid, place.local);
    if (d < bestDist) {
      bestDist = d;
      bestName = place.name;
    }
  }
  return bestName;
}

const INDEXED_EDGES: IndexedWalkEdge[] = WALK_EDGES.filter(
  ([u, v]) => Boolean(WALK_NODES[u]) && Boolean(WALK_NODES[v]),
).map(([u, v]) => {
  const a = WALK_NODES[u].local;
  const b = WALK_NODES[v].local;
  const mid = { x: (a.x + b.x) / 2, z: (a.z + b.z) / 2 };
  return {
    edgeId: `${u}--${v}`,
    u,
    v,
    a,
    b,
    lengthMeters: Math.max(1, localDistance(a, b)),
    nearestPlaceName: findEdgePlaceLabel(mid),
  };
});

const TOTAL_WALKWAY_LENGTH = INDEXED_EDGES.reduce((sum, e) => sum + e.lengthMeters, 0) || 1;

function polygonArea(points: LocalPoint[]): number {
  let twiceArea = 0;
  for (let i = 0; i < points.length; i++) {
    const current = points[i];
    const next = points[(i + 1) % points.length];
    twiceArea += current.x * next.z - next.x * current.z;
  }
  return Math.abs(twiceArea) / 2;
}

const INDEXED_ZONES = [
  ...CAMPUS_ZONES.map((zone) => ({
    id: zone.id,
    name: zone.name,
    polygon: zone.polygonLocal,
    area: Math.max(1, polygonArea(zone.polygonLocal)),
  })),
  ...CAMPUS_BUILDINGS.flatMap((building) => {
    const polygon = building.polygonsLocal[0];
    return polygon && polygon.length >= 3 ? [{
      id: 'building-' + building.id,
      name: building.name,
      polygon,
      area: Math.max(1, polygonArea(polygon)),
    }] : [];
  }),
].sort((a, b) => a.area - b.area);

/**
 * Classifies campus walkway density into exactly three discrete levels:
 * blue (low), yellow (moderate), or red (high / congested).
 * The thresholds account for walkway length and the total active-device count.
 */
export function classifySegmentTraffic(
  visitorCount: number,
  totalActiveVisitors: number,
  segmentLengthMeters: number,
): TrafficLevel {
  if (visitorCount <= 0 || totalActiveVisitors < 15) return 'blue';
  const lengthShare = Math.min(0.12, Math.max(0.025, segmentLengthMeters / TOTAL_WALKWAY_LENGTH));
  const expectedOnSegment = totalActiveVisitors * lengthShare;
  const moderateThreshold = Math.max(3, Math.ceil(expectedOnSegment * 1.5));
  const highThreshold = Math.max(8, Math.ceil(expectedOnSegment * 2.5));
  if (visitorCount >= highThreshold) return 'red';
  if (visitorCount >= moderateThreshold) return 'yellow';
  return 'blue';
}

const LEVEL_PRIORITY: Record<TrafficLevel, number> = { red: 2, yellow: 1, blue: 0 };

export function computeCampusTrafficDensity(
  samples: VisitorTelemetrySample[],
  now = Date.now(),
  ttlMs = 45_000,
  groupFilter: TrafficGroupFilter = 'all',
): CampusTrafficSnapshot {
  const counts = new Map<string, number>();
  for (const edge of INDEXED_EDGES) {
    counts.set(edge.edgeId, 0);
  }
  const zoneCounts = new Map<string, number>(INDEXED_ZONES.map((zone) => [zone.id, 0]));

  let activeOnCampus = 0;
  let greenRouteCount = 0;
  let redRouteCount = 0;
  let blueRouteCount = 0;
  const groupCounts: Record<'A' | 'B' | 'C', number> = { A: 0, B: 0, C: 0 };

  for (const sample of samples) {
    if (!Number.isFinite(sample.lat) || !Number.isFinite(sample.lng)) continue;
    const age = now - sample.updatedAt;
    if (age < 0 || age > ttlMs) continue;
    if (typeof sample.accuracy === 'number' && (!Number.isFinite(sample.accuracy) || sample.accuracy > 30)) continue;
    const groupId = sample.groupId ?? (sample.mode === 'blue' ? 'C' : 'A');
    if (groupFilter !== 'all' && groupId !== groupFilter) continue;

    const localPt = latLngToLocal({ lat: sample.lat, lng: sample.lng });
    if (!isOnCampus(localPt, 12)) continue;

    activeOnCampus += 1;
    const containingZone = INDEXED_ZONES.find((zone) => isPointInsidePolygon(localPt, zone.polygon));
    if (containingZone) {
      zoneCounts.set(containingZone.id, (zoneCounts.get(containingZone.id) ?? 0) + 1);
    }
    groupCounts[groupId] += 1;
    if (groupId === 'B') redRouteCount += 1;
    else if (groupId === 'C') blueRouteCount += 1;
    else greenRouteCount += 1;

    let bestEdgeId: string | null = null;
    let bestDist = Infinity;
    for (const edge of INDEXED_EDGES) {
      const dist = projectPointOntoSegment(localPt, edge.a, edge.b).distance;
      if (dist < bestDist) {
        bestDist = dist;
        bestEdgeId = edge.edgeId;
      }
    }

    if (bestEdgeId && bestDist <= 38) {
      counts.set(bestEdgeId, (counts.get(bestEdgeId) ?? 0) + 1);
    }
  }

  const levelCounts: Record<TrafficLevel, number> = {
    blue: 0,
    yellow: 0,
    red: 0,
  };

  const totalZoneArea = INDEXED_ZONES.reduce((sum, zone) => sum + zone.area, 0) || 1;
  const averageDevicesPerSquareMeter = activeOnCampus / totalZoneArea;
  const zones = INDEXED_ZONES.map((zone) => {
    const visitorCount = zoneCounts.get(zone.id) ?? 0;
    const densityRatio = averageDevicesPerSquareMeter > 0
      ? (visitorCount / zone.area) / averageDevicesPerSquareMeter
      : 0;
    const trafficLevel: TrafficLevel = visitorCount === 0
      ? 'blue'
      : densityRatio >= 2.5 && visitorCount >= 3
        ? 'red'
        : densityRatio >= 1.25 && visitorCount >= 2
          ? 'yellow'
          : 'blue';
    return {
      zoneId: zone.id,
      zoneName: zone.name,
      visitorCount,
      areaSquareMeters: Number(zone.area.toFixed(1)),
      configuredCapacity: null,
      occupancyPercentage: null,
      trafficLevel,
      classificationSource: 'relative-density' as const,
      moderateThresholdPercent: 60,
      highThresholdPercent: 85,
      updatedAt: now,
    };
  });

  const segments: EdgeTrafficSummary[] = INDEXED_EDGES.map((edge) => {
    const visitorCount = counts.get(edge.edgeId) ?? 0;
    const proportionalShare =
      activeOnCampus > 0 ? Number((visitorCount / activeOnCampus).toFixed(4)) : 0;
    const level = classifySegmentTraffic(visitorCount, activeOnCampus, edge.lengthMeters);
    levelCounts[level] += 1;
    return {
      edgeId: edge.edgeId,
      fromNodeId: edge.u,
      toNodeId: edge.v,
      fromLocal: edge.a,
      toLocal: edge.b,
      lengthMeters: Number(edge.lengthMeters.toFixed(1)),
      visitorCount,
      proportionalShare,
      level,
      nearestPlaceName: edge.nearestPlaceName,
    };
  });

  const hotspots = segments
    .filter((s): s is EdgeTrafficSummary & { level: 'yellow' | 'red' } => s.level !== 'blue')
    .sort((a, b) => LEVEL_PRIORITY[b.level] - LEVEL_PRIORITY[a.level] || b.visitorCount - a.visitorCount)
    .slice(0, 8)
    .map((s) => ({
      edgeId: s.edgeId,
      placeName: s.nearestPlaceName,
      visitorCount: s.visitorCount,
      level: s.level,
    }));

  return {
    totalActiveVisitors: activeOnCampus,
    greenRouteCount,
    redRouteCount,
    blueRouteCount,
    groupCounts,
    groupFilter,
    segments,
    hotspots,
    levelCounts,
    zones,
    updatedAt: now,
  };
}
