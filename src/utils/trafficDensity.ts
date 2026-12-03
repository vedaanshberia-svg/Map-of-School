import {
  CAMPUS_BUILDINGS,
  CAMPUS_PLACES,
  CENTRAL_GARDEN_BOUNDS,
  GARDEN_UPPER_BAMBOO_BOUNDS,
  SIMULATION_AREA_BOUNDS,
  THRIFT_STORE_BOUNDS,
  WALK_EDGES,
  WALK_NODES,
  latLngToLocal,
  pxToLocal,
  type LocalPoint,
} from '../data/campusGeometry';
import type { GroupId } from './navigationEngine';
import { isOnCampus, localDistance, projectPointOntoSegment } from './pathfinding';

/**
 * Strictly 3 solid traffic levels in the Admin Crowd Monitor:
 * - 'blue': Low occupancy (< 50% capacity)
 * - 'yellow': Moderate occupancy (50% to < 85% capacity)
 * - 'red': High occupancy (>= 85% capacity)
 */
export type TrafficLevel = 'blue' | 'yellow' | 'red';
export type AdminTrafficGroupFilter = 'all' | GroupId;

export interface VisitorTelemetrySample {
  sessionId: string;
  lat: number;
  lng: number;
  accuracy?: number;
  group?: GroupId;
  activeTargetId?: string | null;
  updatedAt: number;
}

export interface CampusZoneDefinition {
  zoneId: string;
  name: string;
  defaultCapacity: number;
  boundsLocal: { minX: number; maxX: number; minZ: number; maxZ: number };
  centerLocal: LocalPoint;
}

export interface CampusZoneTrafficSummary {
  zoneId: string;
  name: string;
  boundsLocal: { minX: number; maxX: number; minZ: number; maxZ: number };
  centerLocal: LocalPoint;
  activeDevices: number;
  capacity: number;
  occupancyPercent: number;
  level: TrafficLevel;
  groupBreakdown: Record<GroupId, number>;
  lastUpdated: number;
}

export interface EdgeTrafficSummary {
  edgeId: string;
  fromNodeId: string;
  toNodeId: string;
  fromLocal: LocalPoint;
  toLocal: LocalPoint;
  lengthMeters: number;
  visitorCount: number;
  level: TrafficLevel;
  nearestPlaceName: string;
}

export interface CampusTrafficSnapshot {
  filterGroup: AdminTrafficGroupFilter;
  totalActiveVisitors: number;
  groupCounts: Record<GroupId, number>;
  zones: CampusZoneTrafficSummary[];
  segments: EdgeTrafficSummary[];
  zoneLevelCounts: Record<TrafficLevel, number>;
  updatedAt: number;
}

function boundsFromCenter(center: LocalPoint, halfW: number, halfD: number) {
  return {
    minX: center.x - halfW,
    maxX: center.x + halfW,
    minZ: center.z - halfD,
    maxZ: center.z + halfD,
  };
}

export function getCampusTrafficZones(
  redRegistrationLocal: LocalPoint = WALK_NODES.regRed.local,
): CampusZoneDefinition[] {
  const oldBldg = CAMPUS_BUILDINGS.find((b) => b.id === 'A')!;
  const yogaBldg = CAMPUS_BUILDINGS.find((b) => b.id === 'Y')!;
  const stageShowBldg = CAMPUS_BUILDINGS.find((b) => b.id === 'G')!;
  const forecourtLocal = pxToLocal(1880, 542);
  const dispersalCenter = pxToLocal(1020, 745);
  const liveMusicCenter = pxToLocal(875, 444);
  const simCenter = pxToLocal(690, 444);

  return [
    {
      zoneId: 'zone-main-entrance',
      name: 'Main Entrance & Mime Show Field',
      defaultCapacity: 115,
      boundsLocal: boundsFromCenter(pxToLocal(1720, 542), 34, 34),
      centerLocal: forecourtLocal,
    },
    {
      zoneId: 'zone-yoga-pavilion',
      name: 'Yoga Pavilion (Group A & C Registration)',
      defaultCapacity: 75,
      boundsLocal: {
        minX: yogaBldg.boundsLocal.minX - 5,
        maxX: yogaBldg.boundsLocal.maxX + 5,
        minZ: yogaBldg.boundsLocal.minZ - 5,
        maxZ: yogaBldg.boundsLocal.maxZ + 6,
      },
      centerLocal: yogaBldg.centerLocal,
    },
    {
      zoneId: 'zone-red-registration',
      name: 'Red Registration Desk Walkway (Group B)',
      defaultCapacity: 65,
      boundsLocal: boundsFromCenter(redRegistrationLocal, 10, 9),
      centerLocal: redRegistrationLocal,
    },
    {
      zoneId: 'zone-stage-show',
      name: 'Stage Show Hall',
      defaultCapacity: 240,
      boundsLocal: {
        minX: stageShowBldg.boundsLocal.minX - 3,
        maxX: stageShowBldg.boundsLocal.maxX + 6,
        minZ: stageShowBldg.boundsLocal.minZ - 3,
        maxZ: stageShowBldg.boundsLocal.maxZ + 3,
      },
      centerLocal: stageShowBldg.centerLocal,
    },
    {
      zoneId: 'zone-old-block-food',
      name: 'Old Block · Food Court & Puppet Show',
      defaultCapacity: 160,
      boundsLocal: {
        minX: oldBldg.boundsLocal.minX,
        maxX: oldBldg.boundsLocal.maxX + 4,
        minZ: oldBldg.boundsLocal.minZ,
        maxZ: oldBldg.boundsLocal.maxZ + 4,
      },
      centerLocal: oldBldg.centerLocal,
    },
    {
      zoneId: 'zone-art-walk',
      name: 'Art Walk (Bamboo Garden)',
      defaultCapacity: 75,
      boundsLocal: {
        minX: GARDEN_UPPER_BAMBOO_BOUNDS.minX - 2,
        maxX: CENTRAL_GARDEN_BOUNDS.maxX + 2,
        minZ: CENTRAL_GARDEN_BOUNDS.minZ - 8,
        maxZ: CENTRAL_GARDEN_BOUNDS.maxZ + 2,
      },
      centerLocal: pxToLocal(1047, 446),
    },
    {
      zoneId: 'zone-thrift',
      name: 'Thrift Store (Basketball Court)',
      defaultCapacity: 80,
      boundsLocal: { ...THRIFT_STORE_BOUNDS },
      centerLocal: pxToLocal(790, 255),
    },
    {
      zoneId: 'zone-live-music',
      name: 'Live Music (Gray Plaza East)',
      defaultCapacity: 75,
      boundsLocal: {
        minX: (SIMULATION_AREA_BOUNDS.minX + SIMULATION_AREA_BOUNDS.maxX) / 2,
        maxX: SIMULATION_AREA_BOUNDS.maxX + 2,
        minZ: SIMULATION_AREA_BOUNDS.minZ,
        maxZ: SIMULATION_AREA_BOUNDS.maxZ + 2,
      },
      centerLocal: liveMusicCenter,
    },
    {
      zoneId: 'zone-simulation',
      name: 'Simulation Area (Plaza & Pathway)',
      defaultCapacity: 75,
      boundsLocal: {
        minX: WALK_NODES.oldFrontAve.local.x + 2,
        maxX: (SIMULATION_AREA_BOUNDS.minX + SIMULATION_AREA_BOUNDS.maxX) / 2,
        minZ: SIMULATION_AREA_BOUNDS.minZ,
        maxZ: WALK_NODES.simPathway.local.z + 5,
      },
      centerLocal: simCenter,
    },
    {
      zoneId: 'zone-dispersal',
      name: 'Dispersal Area (South Driveway)',
      defaultCapacity: 110,
      boundsLocal: boundsFromCenter(dispersalCenter, 48, 12),
      centerLocal: dispersalCenter,
    },
  ];
}

export function classifyZoneOccupancy(activeDevices: number, capacity: number): {
  level: TrafficLevel;
  occupancyPercent: number;
} {
  const safeCap = Math.max(1, Math.round(capacity));
  const ratio = Math.max(0, activeDevices) / safeCap;
  const occupancyPercent = Math.round(ratio * 100);
  if (ratio >= 0.85) return { level: 'red', occupancyPercent };
  if (ratio >= 0.5) return { level: 'yellow', occupancyPercent };
  return { level: 'blue', occupancyPercent };
}

function pointInBounds(
  pt: LocalPoint,
  b: { minX: number; maxX: number; minZ: number; maxZ: number },
): boolean {
  return pt.x >= b.minX && pt.x <= b.maxX && pt.z >= b.minZ && pt.z <= b.maxZ;
}

function findZoneForPoint(pt: LocalPoint, zones: CampusZoneDefinition[]): CampusZoneDefinition {
  const direct = zones.find((z) => pointInBounds(pt, z.boundsLocal));
  if (direct) return direct;
  let best = zones[0];
  let bestDist = Infinity;
  for (const z of zones) {
    const d = localDistance(pt, z.centerLocal);
    if (d < bestDist) {
      bestDist = d;
      best = z;
    }
  }
  return best;
}

const INDEXED_EDGES = WALK_EDGES.filter(
  ([u, v]) => Boolean(WALK_NODES[u]) && Boolean(WALK_NODES[v]),
).map(([u, v]) => {
  const a = WALK_NODES[u].local;
  const b = WALK_NODES[v].local;
  const mid = { x: (a.x + b.x) / 2, z: (a.z + b.z) / 2 };
  let nearestPlaceName = 'Campus Walkway';
  let bestDist = Infinity;
  for (const p of CAMPUS_PLACES) {
    const d = localDistance(mid, p.local);
    if (d < bestDist) {
      bestDist = d;
      nearestPlaceName = p.name;
    }
  }
  return {
    edgeId: `${u}--${v}`,
    u,
    v,
    a,
    b,
    lengthMeters: Math.max(1, localDistance(a, b)),
    nearestPlaceName,
  };
});

/**
 * Computes capacity-normalized solid-color campus zone occupancy & walkway summary.
 * Exposes zero individual visitor coordinates, pointers, or session IDs.
 */
export function computeCampusTrafficDensity(
  samples: VisitorTelemetrySample[],
  now = Date.now(),
  ttlMs = 45_000,
  options?: {
    filterGroup?: AdminTrafficGroupFilter;
    zoneCapacities?: Record<string, number>;
    redRegistrationLocal?: LocalPoint;
  },
): CampusTrafficSnapshot {
  const filterGroup = options?.filterGroup ?? 'all';
  const capacityOverrides = options?.zoneCapacities ?? {};
  const zoneDefs = getCampusTrafficZones(options?.redRegistrationLocal);

  // Deduplicate by sessionId taking latest active sample
  const deduped = new Map<string, VisitorTelemetrySample>();
  for (const sample of samples) {
    if (!sample.sessionId || !Number.isFinite(sample.lat) || !Number.isFinite(sample.lng)) continue;
    if (now - sample.updatedAt > ttlMs) continue;
    const prev = deduped.get(sample.sessionId);
    if (!prev || sample.updatedAt > prev.updatedAt) {
      deduped.set(sample.sessionId, sample);
    }
  }

  const groupCounts: Record<GroupId, number> = { A: 0, B: 0, C: 0 };
  const zoneCounts = new Map<string, { total: number; groups: Record<GroupId, number>; lastUpdated: number }>();
  for (const z of zoneDefs) {
    zoneCounts.set(z.zoneId, { total: 0, groups: { A: 0, B: 0, C: 0 }, lastUpdated: now });
  }
  const edgeCounts = new Map<string, number>();

  let filteredActiveTotal = 0;

  for (const sample of deduped.values()) {
    const localPt = latLngToLocal({ lat: sample.lat, lng: sample.lng });
    if (!isOnCampus(localPt, 12)) continue;
    const g: GroupId = sample.group === 'B' || sample.group === 'C' ? sample.group : 'A';
    groupCounts[g] += 1;

    if (filterGroup !== 'all' && g !== filterGroup) continue;
    filteredActiveTotal += 1;

    const assignedZone = findZoneForPoint(localPt, zoneDefs);
    const zRec = zoneCounts.get(assignedZone.zoneId)!;
    zRec.total += 1;
    zRec.groups[g] += 1;
    if (sample.updatedAt > zRec.lastUpdated) zRec.lastUpdated = sample.updatedAt;

    let bestEdgeId: string | null = null;
    let bestDist = Infinity;
    for (const e of INDEXED_EDGES) {
      const dist = projectPointOntoSegment(localPt, e.a, e.b).distance;
      if (dist < bestDist) {
        bestDist = dist;
        bestEdgeId = e.edgeId;
      }
    }
    if (bestEdgeId && bestDist <= 38) {
      edgeCounts.set(bestEdgeId, (edgeCounts.get(bestEdgeId) ?? 0) + 1);
    }
  }

  const zoneLevelCounts: Record<TrafficLevel, number> = { blue: 0, yellow: 0, red: 0 };
  const zones: CampusZoneTrafficSummary[] = zoneDefs.map((def) => {
    const rec = zoneCounts.get(def.zoneId)!;
    const capacity =
      typeof capacityOverrides[def.zoneId] === 'number' && capacityOverrides[def.zoneId] > 0
        ? Math.round(capacityOverrides[def.zoneId])
        : def.defaultCapacity;
    const { level, occupancyPercent } = classifyZoneOccupancy(rec.total, capacity);
    zoneLevelCounts[level] += 1;
    return {
      zoneId: def.zoneId,
      name: def.name,
      boundsLocal: def.boundsLocal,
      centerLocal: def.centerLocal,
      activeDevices: rec.total,
      capacity,
      occupancyPercent,
      level,
      groupBreakdown: rec.groups,
      lastUpdated: rec.lastUpdated,
    };
  });

  // Walkways inherit strictly the 3 traffic levels mapped from zone occupancy nearby
  const zoneByPos = new Map(zones.map((z) => [z.zoneId, z]));
  const segments: EdgeTrafficSummary[] = INDEXED_EDGES.map((edge) => {
    const count = edgeCounts.get(edge.edgeId) ?? 0;
    const mid = { x: (edge.a.x + edge.b.x) / 2, z: (edge.a.z + edge.b.z) / 2 };
    const matchedZoneDef = findZoneForPoint(mid, zoneDefs);
    const matchedZone = zoneByPos.get(matchedZoneDef.zoneId);
    const edgeCapacity = Math.max(12, Math.round((matchedZone?.capacity ?? 60) * 0.35));
    const { level } = classifyZoneOccupancy(count, edgeCapacity);
    return {
      edgeId: edge.edgeId,
      fromNodeId: edge.u,
      toNodeId: edge.v,
      fromLocal: edge.a,
      toLocal: edge.b,
      lengthMeters: Number(edge.lengthMeters.toFixed(1)),
      visitorCount: count,
      level,
      nearestPlaceName: edge.nearestPlaceName,
    };
  });

  return {
    filterGroup,
    totalActiveVisitors: filteredActiveTotal,
    groupCounts,
    zones,
    segments,
    zoneLevelCounts,
    updatedAt: now,
  };
}
