import {
  CAMPUS_PLACES,
  latLngToLocal,
  type LocalPoint,
  WALK_EDGES,
  WALK_NODES,
} from '../data/campusGeometry';
import { isOnCampus, localDistance, projectPointOntoSegment } from './pathfinding';

export type TrafficLevel = 'blue' | 'yellow' | 'brown' | 'red';

export interface VisitorTelemetrySample {
  sessionId: string;
  lat: number;
  lng: number;
  accuracy?: number;
  mode?: 'green' | 'blue';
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
  blueRouteCount: number;
  segments: EdgeTrafficSummary[];
  hotspots: Array<{
    edgeId: string;
    placeName: string;
    visitorCount: number;
    level: 'yellow' | 'brown' | 'red';
  }>;
  levelCounts: Record<TrafficLevel, number>;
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

/**
 * Classifies a walkway / campus area proportionally into 4 traffic colors:
 *   - 'blue':   Clear / low concentration
 *   - 'yellow': Moderate gathering
 *   - 'brown':  Dense / high crowd
 *   - 'red':    Heavy crowd hotspot
 *
 * Proportional examples guaranteed:
 *   - 5 total visitors -> all 'blue'
 *   - 100 total visitors with 50 in one area -> 'red'
 *   - 3,600 or 6,000 total visitors with 50 in one area -> 'blue' (tiny fraction of crowd)
 *   - 3,600+ / 10,000+ visitors -> scales proportionally by active visitor population N
 */
export function classifySegmentTraffic(
  visitorCount: number,
  totalActiveVisitors: number,
  segmentLengthMeters: number,
): TrafficLevel {
  if (visitorCount <= 0 || totalActiveVisitors < 15) {
    return 'blue';
  }

  const effectivePopulation = Math.max(80, totalActiveVisitors);
  const rawShare = segmentLengthMeters / TOTAL_WALKWAY_LENGTH;
  const lengthShare = Math.min(0.12, Math.max(0.025, rawShare));
  const expectedOnSegment = effectivePopulation * lengthShare;

  const yellowMinCount = Math.max(12, Math.ceil(expectedOnSegment * 1.35));
  const brownMinCount = Math.max(22, Math.ceil(expectedOnSegment * 1.9));
  const redMinCount = Math.max(35, Math.ceil(expectedOnSegment * 2.6));

  if (visitorCount >= redMinCount) return 'red';
  if (visitorCount >= brownMinCount) return 'brown';
  if (visitorCount >= yellowMinCount) return 'yellow';
  return 'blue';
}

const LEVEL_PRIORITY: Record<TrafficLevel, number> = {
  red: 3,
  brown: 2,
  yellow: 1,
  blue: 0,
};

export function computeCampusTrafficDensity(
  samples: VisitorTelemetrySample[],
  now = Date.now(),
  ttlMs = 45_000,
): CampusTrafficSnapshot {
  const counts = new Map<string, number>();
  for (const edge of INDEXED_EDGES) {
    counts.set(edge.edgeId, 0);
  }

  let activeOnCampus = 0;
  let greenRouteCount = 0;
  let blueRouteCount = 0;

  for (const sample of samples) {
    if (!Number.isFinite(sample.lat) || !Number.isFinite(sample.lng)) continue;
    if (now - sample.updatedAt > ttlMs) continue;

    const localPt = latLngToLocal({ lat: sample.lat, lng: sample.lng });
    if (!isOnCampus(localPt, 12)) continue;

    activeOnCampus += 1;
    if (sample.mode === 'blue') {
      blueRouteCount += 1;
    } else {
      greenRouteCount += 1;
    }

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
    brown: 0,
    red: 0,
  };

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
    .filter((s): s is EdgeTrafficSummary & { level: 'yellow' | 'brown' | 'red' } => s.level !== 'blue')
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
    blueRouteCount,
    segments,
    hotspots,
    levelCounts,
    updatedAt: now,
  };
}
