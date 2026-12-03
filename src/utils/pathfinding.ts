import {
  CAMPUS_BOUNDARY_LOCAL,
  CAMPUS_BUILDINGS,
  CAMPUS_PLACES,
  CENTRAL_GARDEN_BOUNDS,
  GARDEN_BAMBOO_POLYGON_LOCAL,
  GARDEN_LOWER_WET_FOREST_BOUNDS,
  GARDEN_UPPER_BAMBOO_BOUNDS,
  SIMULATION_AREA_BOUNDS,
  THRIFT_STORE_BOUNDS,
  type CampusPlace,
  LatLng,
  latLngToLocal,
  localToLatLng,
  LocalPoint,
  WALK_EDGES,
  WALK_NODES,
  BLOCKED_WALK_DIRECTIONS,
} from '../data/campusGeometry';

export interface RouteStep {
  instruction: string;
  distanceMeters: number;
  nodeId: string;
}

export interface ComputedCampusRoute {
  targetId: string;
  targetName: string;
  entranceNodeId: string;
  entranceLatLng: LatLng;
  isOffCampus: boolean;
  totalMeters: number;
  campusWalkMeters: number;
  approachMeters: number;
  estimatedWalkMinutes: number;
  campusPathLatLng: LatLng[];
  approachPathLatLng: LatLng[];
  nodeSequence: string[];
  steps: RouteStep[];
  snappedStartLatLng: LatLng;
}

export function haversineDistanceMeters(a: LatLng, b: LatLng): number {
  const R = 6371000;
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const dLat = toRad(b.lat - a.lat);
  const dLng = toRad(b.lng - a.lng);
  const lat1 = toRad(a.lat);
  const lat2 = toRad(b.lat);
  const h =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos(lat1) * Math.cos(lat2) * Math.sin(dLng / 2) * Math.sin(dLng / 2);
  return 2 * R * Math.atan2(Math.sqrt(h), Math.sqrt(1 - h));
}

export function localDistance(a: LocalPoint, b: LocalPoint): number {
  return Math.hypot(a.x - b.x, a.z - b.z);
}

export function findNearestCampusPlace(localPt: LocalPoint): {
  place: CampusPlace;
  distanceMeters: number;
} {
  let bestPlace = CAMPUS_PLACES[0];
  let bestDist = Infinity;
  for (const place of CAMPUS_PLACES) {
    const d = localDistance(localPt, place.local);
    if (d < bestDist) {
      bestDist = d;
      bestPlace = place;
    }
  }
  return { place: bestPlace, distanceMeters: bestDist };
}

export function findUserCampusContext(localPt: LocalPoint): {
  headline: string;
  nearestPlace: CampusPlace;
  distanceMeters: number;
  inGarden: boolean;
} {
  const nearest = findNearestCampusPlace(localPt);

  // Check Basketball Court (Thrift Store) zone strictly before nearest-point fallback
  const thriftPlace = CAMPUS_PLACES.find((p) => p.id === 'spot-thrift-store');
  if (
    thriftPlace &&
    localPt.x >= THRIFT_STORE_BOUNDS.minX - 1.5 &&
    localPt.x <= THRIFT_STORE_BOUNDS.maxX + 1.5 &&
    localPt.z >= THRIFT_STORE_BOUNDS.minZ - 2.0 &&
    localPt.z <= THRIFT_STORE_BOUNDS.maxZ + 0.5
  ) {
    return {
      headline: 'Near Thrift Store',
      nearestPlace: thriftPlace,
      distanceMeters: localDistance(localPt, thriftPlace.local),
      inGarden: false,
    };
  }

  // Check Gray Concrete Plaza (Simulation Area on West + Live Music on East) strictly before nearest-point fallback
  const simPlace = CAMPUS_PLACES.find((p) => p.id === 'spot-simulation');
  const liveMusicPlace = CAMPUS_PLACES.find((p) => p.id === 'spot-live-music');
  if (
    simPlace &&
    localPt.x >= SIMULATION_AREA_BOUNDS.minX - 1.5 &&
    localPt.x <= SIMULATION_AREA_BOUNDS.maxX + 1.5 &&
    localPt.z >= SIMULATION_AREA_BOUNDS.minZ - 0.6 &&
    localPt.z <= SIMULATION_AREA_BOUNDS.maxZ + 1.5
  ) {
    const midPlazaX = (SIMULATION_AREA_BOUNDS.minX + SIMULATION_AREA_BOUNDS.maxX) / 2;
    if (liveMusicPlace && localPt.x >= midPlazaX) {
      return {
        headline: 'Near Live Music (Gray Plaza)',
        nearestPlace: liveMusicPlace,
        distanceMeters: localDistance(localPt, liveMusicPlace.local),
        inGarden: false,
      };
    }
    return {
      headline: 'Near Simulation Area (Gray Plaza)',
      nearestPlace: simPlace,
      distanceMeters: localDistance(localPt, simPlace.local),
      inGarden: false,
    };
  }

  // Check Dark Room (long building Block C next to New Academic Block)
  const darkRoomBldg = CAMPUS_BUILDINGS.find((b) => b.id === 'C');
  const darkRoomPlace = CAMPUS_PLACES.find((p) => p.id === 'spot-dark-room');
  if (
    darkRoomBldg &&
    darkRoomPlace &&
    localPt.x >= darkRoomBldg.boundsLocal.minX - 1.5 &&
    localPt.x <= darkRoomBldg.boundsLocal.maxX + 1.5 &&
    localPt.z >= darkRoomBldg.boundsLocal.minZ - 2.0 &&
    localPt.z <= darkRoomBldg.boundsLocal.maxZ + 1.5
  ) {
    return {
      headline: 'Near Dark Room',
      nearestPlace: darkRoomPlace,
      distanceMeters: localDistance(localPt, darkRoomPlace.local),
      inGarden: false,
    };
  }

  // Check Garden halves: Left Half = Bamboo Garden (Art Gallery Walk), Right Half = Wet Garden (Wetland)
  const inGarden =
    localPt.x >= CENTRAL_GARDEN_BOUNDS.minX - 2.0 &&
    localPt.x <= CENTRAL_GARDEN_BOUNDS.maxX + 2.0 &&
    localPt.z >= CENTRAL_GARDEN_BOUNDS.minZ - 2.5 &&
    localPt.z <= CENTRAL_GARDEN_BOUNDS.maxZ + 2.5;

  if (inGarden) {
    const inBambooHalf = isPointInsidePolygon(localPt, GARDEN_BAMBOO_POLYGON_LOCAL);
    const artSpot = CAMPUS_PLACES.find((p) => p.id === 'spot-art-gallery');
    return {
      headline: inBambooHalf
        ? 'In Bamboo Garden (Art Gallery Walk)'
        : 'In Wet Garden (East Half)',
      nearestPlace: inBambooHalf && artSpot ? artSpot : nearest.place,
      distanceMeters:
        inBambooHalf && artSpot
          ? localDistance(localPt, WALK_NODES.artGardenNorth.local)
          : nearest.distanceMeters,
      inGarden: true,
    };
  }

  return {
    headline: `Near ${nearest.place.name}`,
    nearestPlace: nearest.place,
    distanceMeters: nearest.distanceMeters,
    inGarden: false,
  };
}

export function isPointInsidePolygon(pt: LocalPoint, polygon: LocalPoint[]): boolean {
  let inside = false;
  for (let i = 0, j = polygon.length - 1; i < polygon.length; j = i++) {
    const xi = polygon[i].x;
    const zi = polygon[i].z;
    const xj = polygon[j].x;
    const zj = polygon[j].z;
    const intersect =
      zi > pt.z !== zj > pt.z &&
      pt.x < ((xj - xi) * (pt.z - zi)) / (zj - zi || 1e-9) + xi;
    if (intersect) inside = !inside;
  }
  return inside;
}

export function projectPointOntoSegment(
  pt: LocalPoint,
  a: LocalPoint,
  b: LocalPoint,
): { projected: LocalPoint; t: number; distance: number } {
  const dx = b.x - a.x;
  const dz = b.z - a.z;
  const lenSq = dx * dx + dz * dz;
  if (lenSq === 0) {
    return { projected: { ...a }, t: 0, distance: localDistance(pt, a) };
  }
  const t = Math.max(0, Math.min(1, ((pt.x - a.x) * dx + (pt.z - a.z) * dz) / lenSq));
  const projected = { x: a.x + t * dx, z: a.z + t * dz };
  return { projected, t, distance: localDistance(pt, projected) };
}

export function isOnCampus(localPt: LocalPoint, marginMeters = 3): boolean {
  if (isPointInsidePolygon(localPt, CAMPUS_BOUNDARY_LOCAL)) {
    return true;
  }
  if (marginMeters <= 0) return false;
  for (let i = 0; i < CAMPUS_BOUNDARY_LOCAL.length; i++) {
    const a = CAMPUS_BOUNDARY_LOCAL[i];
    const b = CAMPUS_BOUNDARY_LOCAL[(i + 1) % CAMPUS_BOUNDARY_LOCAL.length];
    if (projectPointOntoSegment(localPt, a, b).distance <= marginMeters) {
      return true;
    }
  }
  return false;
}

interface AdjacencyMap {
  [nodeId: string]: Array<{ to: string; weight: number }>;
}

function buildAdjacencyMap(): AdjacencyMap {
  const adj: AdjacencyMap = {};
  for (const id of Object.keys(WALK_NODES)) {
    adj[id] = [];
  }
  for (const [u, v] of WALK_EDGES) {
    if (!WALK_NODES[u] || !WALK_NODES[v]) continue;
    const w = localDistance(WALK_NODES[u].local, WALK_NODES[v].local);
    if (!BLOCKED_WALK_DIRECTIONS.has(`${u}->${v}`)) {
      adj[u].push({ to: v, weight: w });
    }
    if (!BLOCKED_WALK_DIRECTIONS.has(`${v}->${u}`)) {
      adj[v].push({ to: u, weight: w });
    }
  }
  return adj;
}

const BASE_ADJ = buildAdjacencyMap();

export function runDijkstra(
  adj: AdjacencyMap,
  startId: string,
  endId: string,
): { nodes: string[]; length: number } | null {
  if (!(startId in adj) || !(endId in adj)) return null;
  const dist: Record<string, number> = {};
  const prev: Record<string, string | null> = {};
  const visited = new Set<string>();

  for (const id of Object.keys(adj)) {
    dist[id] = Infinity;
    prev[id] = null;
  }
  dist[startId] = 0;

  while (true) {
    let curr: string | null = null;
    let best = Infinity;
    for (const id of Object.keys(dist)) {
      if (!visited.has(id) && dist[id] < best) {
        best = dist[id];
        curr = id;
      }
    }
    if (curr === null || curr === endId) break;
    visited.add(curr);
    for (const edge of adj[curr]) {
      const alt = dist[curr] + edge.weight;
      if (alt < dist[edge.to]) {
        dist[edge.to] = alt;
        prev[edge.to] = curr;
      }
    }
  }

  if (!Number.isFinite(dist[endId])) return null;
  const path: string[] = [];
  let cursor: string | null = endId;
  while (cursor) {
    path.unshift(cursor);
    cursor = prev[cursor];
  }
  return { nodes: path, length: dist[endId] };
}

export function findNearestWalkwaySnap(localPt: LocalPoint): {
  projectedLocal: LocalPoint;
  edge: [string, string];
  distanceToWalkway: number;
} {
  let bestEdge: [string, string] = WALK_EDGES[0];
  let bestProjected = WALK_NODES[bestEdge[0]].local;
  let bestDist = Infinity;

  for (const [u, v] of WALK_EDGES) {
    const res = projectPointOntoSegment(localPt, WALK_NODES[u].local, WALK_NODES[v].local);
    if (res.distance < bestDist) {
      bestDist = res.distance;
      bestEdge = [u, v];
      bestProjected = res.projected;
    }
  }

  return {
    projectedLocal: bestProjected,
    edge: bestEdge,
    distanceToWalkway: bestDist,
  };
}

function compassDirection(from: LocalPoint, to: LocalPoint): string {
  const dx = to.x - from.x;
  const dz = to.z - from.z; // +z is North, +x is East
  const angle = Math.atan2(dx, dz) * (180 / Math.PI); // 0 = North, 90 = East
  const norm = ((angle % 360) + 360) % 360;
  if (norm < 22.5 || norm >= 337.5) return 'north';
  if (norm < 67.5) return 'northeast';
  if (norm < 112.5) return 'east';
  if (norm < 157.5) return 'southeast';
  if (norm < 202.5) return 'south';
  if (norm < 247.5) return 'southwest';
  if (norm < 292.5) return 'west';
  return 'northwest';
}

export function buildRouteSteps(
  points: Array<{ id: string; label: string; local: LocalPoint }>,
  targetName: string,
  isOffCampus: boolean,
  approachMeters: number,
): RouteStep[] {
  const steps: RouteStep[] = [];
  if (isOffCampus && approachMeters > 1) {
    steps.push({
      instruction: `Head to Sanskriti The Gurukul Main Gate (${formatDistance(approachMeters)})`,
      distanceMeters: Math.round(approachMeters),
      nodeId: 'gate',
    });
  }

  for (let i = 0; i < points.length - 1; i++) {
    const curr = points[i];
    const next = points[i + 1];
    const segDist = localDistance(curr.local, next.local);
    if (segDist < 1.5 && i < points.length - 2) continue;
    const dir = compassDirection(curr.local, next.local);
    const isFinal = i === points.length - 2;
    steps.push({
      instruction: isFinal
        ? `Walk ${dir} to ${targetName} (${next.label})`
        : `Head ${dir} toward ${next.label}`,
      distanceMeters: Math.max(1, Math.round(segDist)),
      nodeId: next.id,
    });
  }
  return steps;
}

export function estimateWalkingMinutes(meters: number): number {
  return Math.max(1, Math.round(meters / 1.25 / 60));
}

export function formatDistance(meters: number): string {
  if (meters < 1000) {
    return `${Math.round(meters)} m`;
  }
  return `${(meters / 1000).toFixed(2)} km`;
}

export function formatDistanceKm(meters: number): string {
  return `${(meters / 1000).toFixed(2)} km`;
}

export function resolveTargetEntrances(targetId: string): {
  targetName: string;
  entranceNodeIds: string[];
  markerLocal: LocalPoint | null;
} {
  const place = CAMPUS_PLACES.find((p) => p.id === targetId || p.buildingId === targetId);
  const building = CAMPUS_BUILDINGS.find((b) => b.id === targetId || `bldg-${b.id}` === targetId);
  if (targetId === 'spot-food-stalls' || targetId === 'bldg-A' || targetId === 'A') {
    const p = CAMPUS_PLACES.find((x) => x.id === 'spot-food-stalls');
    return { targetName: 'Food Stalls', entranceNodeIds: ['Ain'], markerLocal: p?.local ?? null };
  }
  if (targetId === 'spot-puppet-show' || targetId === 'puppet-show') {
    const p = CAMPUS_PLACES.find((x) => x.id === 'spot-puppet-show');
    return {
      targetName: 'Puppet Show',
      entranceNodeIds: ['puppetStage'],
      markerLocal: p?.local ?? null,
    };
  }
  if (targetId === 'spot-food-trucks') {
    const p = CAMPUS_PLACES.find((x) => x.id === 'spot-food-trucks');
    return {
      targetName: 'Food Truck Buses',
      entranceNodeIds: ['Ayard', 'Ain'],
      markerLocal: p?.local ?? null,
    };
  }
  if (targetId === 'spot-thrift-store' || targetId === 'spot-court' || targetId === 'court') {
    const p = CAMPUS_PLACES.find((x) => x.id === 'spot-thrift-store');
    return {
      targetName: 'Thrift Store',
      entranceNodeIds: ['thriftEnt'],
      markerLocal: p?.local ?? null,
    };
  }
  if (targetId === 'spot-live-music' || targetId === 'live-music') {
    const p = CAMPUS_PLACES.find((x) => x.id === 'spot-live-music');
    return {
      targetName: 'Live Music',
      entranceNodeIds: ['liveMusicMid'],
      markerLocal: p?.local ?? null,
    };
  }
  if (targetId === 'spot-simulation' || targetId === 'simulation') {
    const p = CAMPUS_PLACES.find((x) => x.id === 'spot-simulation');
    return {
      targetName: 'Simulation Area (Gray Plaza)',
      entranceNodeIds: ['simMid', 'cementN'],
      markerLocal: p?.local ?? null,
    };
  }
  if (targetId === 'spot-simulation-pathway' || targetId === 'simulation-pathway') {
    const p = CAMPUS_PLACES.find((x) => x.id === 'spot-simulation-pathway');
    return {
      targetName: 'Simulation Area (Block Pathway)',
      entranceNodeIds: ['simPathway'],
      markerLocal: p?.local ?? null,
    };
  }
  if (targetId === 'spot-dark-room' || targetId === 'bldg-C' || targetId === 'C' || targetId === 'dark-room') {
    const p = CAMPUS_PLACES.find((x) => x.id === 'spot-dark-room');
    return {
      targetName: 'Dark Room',
      entranceNodeIds: ['darkRoomEnt', 'Cent', 'gsBC'],
      markerLocal: p?.local ?? null,
    };
  }
  if (targetId === 'spot-art-gallery' || targetId === 'artGallery') {
    const p = CAMPUS_PLACES.find((x) => x.id === 'spot-art-gallery');
    return {
      targetName: 'Art Gallery Walk',
      entranceNodeIds: ['yogaRightMid', 'artWalk', 'artGardenNorth'],
      markerLocal: p?.local ?? null,
    };
  }
  if (
    targetId === 'spot-ensemble' ||
    targetId === 'spot-confluence' ||
    targetId === 'pitch' ||
    targetId === 'stage'
  ) {
    const p = CAMPUS_PLACES.find((x) => x.id === 'spot-ensemble');
    return {
      targetName: 'Mime Show',
      entranceNodeIds: ['pitchE', 'pitchN'],
      markerLocal: p?.local ?? null,
    };
  }
  if (
    targetId === 'spot-stageshow' ||
    targetId === 'spot-auditorium' ||
    targetId === 'bldg-G' ||
    targetId === 'G' ||
    targetId === 'auditorium' ||
    targetId === 'stageshow'
  ) {
    const p = CAMPUS_PLACES.find((x) => x.id === 'spot-stageshow');
    return {
      targetName: 'Stage Show',
      entranceNodeIds: ['Gent'],
      markerLocal: p?.local ?? null,
    };
  }
  if (targetId === 'bldg-B' || targetId === 'B' || targetId === 'ahara') {
    return { targetName: 'North Academic Wing', entranceNodeIds: ['gnB'], markerLocal: null };
  }
  if (
    targetId === 'spot-registration-desk' ||
    targetId === 'bldg-Y' ||
    targetId === 'Y' ||
    targetId === 'yoga'
  ) {
    const p = CAMPUS_PLACES.find((x) => x.id === 'spot-registration-desk');
    return {
      targetName: 'Registration Desk',
      entranceNodeIds: ['postFieldSouth', 'yogaRightMid'],
      markerLocal: p?.local ?? null,
    };
  }
  if (targetId === 'spot-registration-desk-red' || targetId === 'reg-red') {
    const p = CAMPUS_PLACES.find((x) => x.id === 'spot-registration-desk-red');
    return {
      targetName: 'Registration Desk (Red Route)',
      entranceNodeIds: ['regRed'],
      markerLocal: p?.local ?? WALK_NODES.regRed.local,
    };
  }
  if (targetId === 'spot-dispersal-east' || targetId === 'dispersal-east') {
    const p = CAMPUS_PLACES.find((x) => x.id === 'spot-dispersal-east');
    return {
      targetName: 'Dispersal Area',
      entranceNodeIds: ['fc', 'gate'],
      markerLocal: p?.local ?? WALK_NODES.fc.local,
    };
  }
  if (targetId === 'spot-parking' || targetId === 'origin-car-area' || targetId === 'parking') {
    const p = CAMPUS_PLACES.find((x) => x.id === 'spot-parking');
    return {
      targetName: 'Red Entry & Dispersal',
      entranceNodeIds: ['s2', 's1', 'southCorner'],
      markerLocal: p?.local ?? null,
    };
  }
  if (targetId === 'spot-garden' || targetId === 'garden') {
    return {
      targetName: 'Central Garden (Bamboo Garden & Wet Garden)',
      entranceNodeIds: ['gsBC', 'artGardenNorth', 'gnB'],
      markerLocal: null,
    };
  }
  if (targetId === 'gate' || targetId === 'forecourt' || targetId === 'spot-help-gate') {
    return { targetName: 'Main Gate', entranceNodeIds: ['gate'], markerLocal: WALK_NODES.gate.local };
  }
  if (building && (!place || place.id === `bldg-${building.id}`)) {
    return {
      targetName: building.name,
      entranceNodeIds: building.entranceNodeIds,
      markerLocal: building.centerLocal,
    };
  }
  if (place) {
    return {
      targetName: place.name,
      entranceNodeIds: [place.entranceNodeId],
      markerLocal: place.local,
    };
  }
  if (targetId in WALK_NODES) {
    return {
      targetName: WALK_NODES[targetId].label,
      entranceNodeIds: [targetId],
      markerLocal: WALK_NODES[targetId].local,
    };
  }
  const fallbackFood = CAMPUS_PLACES.find((x) => x.id === 'spot-food-stalls');
  return {
    targetName: 'Food Stalls',
    entranceNodeIds: ['Ain'],
    markerLocal: fallbackFood?.local ?? null,
  };
}

export function getCampusWalkwayNetworkSegments(): Array<{
  edgeId: string;
  from: LocalPoint;
  to: LocalPoint;
}> {
  const result: Array<{ edgeId: string; from: LocalPoint; to: LocalPoint }> = [];
  for (const [u, v] of WALK_EDGES) {
    if (!WALK_NODES[u] || !WALK_NODES[v]) continue;
    result.push({
      edgeId: `${u}--${v}`,
      from: WALK_NODES[u].local,
      to: WALK_NODES[v].local,
    });
  }
  return result;
}

export function findShortestCampusPath(
  userLatLng: LatLng | null,
  targetId: string,
  options?: {
    originNodeId?: string;
    redDeskLocal?: LocalPoint | null;
    routeMode?: 'green' | 'red' | 'blue';
  },
): ComputedCampusRoute {
  const resolved = resolveTargetEntrances(targetId);
  const customRedLocal =
    targetId === 'spot-registration-desk-red' && options?.redDeskLocal
      ? options.redDeskLocal
      : null;

  const targetName = resolved.targetName;
  const markerLocal = customRedLocal ?? resolved.markerLocal;

  // Build effective adjacency map; if Red desk has custom admin coordinates, inject a virtual destination node
  const activeAdj: AdjacencyMap = {};
  const restrictCarBayEntry = options?.routeMode !== 'red' && targetId !== 'spot-parking';
  for (const [k, list] of Object.entries(BASE_ADJ)) {
    activeAdj[k] = restrictCarBayEntry && k === 'southCorner'
      ? list.filter((e) => e.to !== 's2').map((e) => ({ ...e }))
      : list.map((e) => ({ ...e }));
  }

  let entranceNodeIds = resolved.entranceNodeIds;
  let virtualDestLocal: LocalPoint | null = null;
  const virtualDestId = '__red_reg_custom__';

  if (customRedLocal) {
    const destSnap = findNearestWalkwaySnap(customRedLocal);
    const [du, dv] = destSnap.edge;
    const distU = localDistance(destSnap.projectedLocal, WALK_NODES[du].local);
    const distV = localDistance(destSnap.projectedLocal, WALK_NODES[dv].local);
    activeAdj[virtualDestId] = [
      { to: du, weight: distU },
      { to: dv, weight: distV },
    ];
    activeAdj[du].push({ to: virtualDestId, weight: distU });
    activeAdj[dv].push({ to: virtualDestId, weight: distV });
    entranceNodeIds = [virtualDestId];
    virtualDestLocal = destSnap.projectedLocal;
  }

  const getNodeMeta = (id: string): { id: string; label: string; local: LocalPoint; latLng: LatLng } => {
    if (id === virtualDestId && virtualDestLocal) {
      return {
        id: virtualDestId,
        label: 'Registration Desk (Red Route Walkway)',
        local: virtualDestLocal,
        latLng: localToLatLng(virtualDestLocal),
      };
    }
    return {
      id,
      label: WALK_NODES[id].label,
      local: WALK_NODES[id].local,
      latLng: WALK_NODES[id].latLng,
    };
  };

  const appendMarkerTail = (
    pathLatLng: LatLng[],
    points: Array<{ id: string; label: string; local: LocalPoint }>,
    endNodeId: string,
  ): {
    finalPathLatLng: LatLng[];
    finalPoints: Array<{ id: string; label: string; local: LocalPoint }>;
    tailMeters: number;
    finalTargetLatLng: LatLng;
  } => {
    const endNodeMeta = endNodeId in activeAdj ? getNodeMeta(endNodeId) : undefined;
    const endNodeLocal = endNodeMeta?.local ?? points[points.length - 1]?.local;
    if (!markerLocal || !endNodeLocal) {
      return {
        finalPathLatLng: pathLatLng,
        finalPoints: points,
        tailMeters: 0,
        finalTargetLatLng: endNodeMeta?.latLng ?? pathLatLng[pathLatLng.length - 1],
      };
    }
    const tailMeters = localDistance(endNodeLocal, markerLocal);
    const markerLatLng = localToLatLng(markerLocal);
    if (tailMeters < 0.5) {
      return {
        finalPathLatLng: pathLatLng,
        finalPoints: points,
        tailMeters: 0,
        finalTargetLatLng: markerLatLng,
      };
    }
    return {
      finalPathLatLng: [...pathLatLng, markerLatLng],
      finalPoints: [...points, { id: '__marker__', label: `${targetName} Marker`, local: markerLocal }],
      tailMeters,
      finalTargetLatLng: markerLatLng,
    };
  };

  const pickBestEntranceRoute = (
    adj: AdjacencyMap,
    startId: string,
  ): { nodes: string[]; length: number } | null => {
    let bestRoute: { nodes: string[]; length: number } | null = null;
    let bestScore = Infinity;
    for (const ent of entranceNodeIds) {
      const candidate = runDijkstra(adj, startId, ent);
      if (!candidate) continue;
      const entLocal = ent in WALK_NODES ? WALK_NODES[ent].local : virtualDestLocal;
      const tail = markerLocal && entLocal ? localDistance(entLocal, markerLocal) : 0;
      const score = candidate.length + tail;
      if (score < bestScore) {
        bestScore = score;
        bestRoute = candidate;
      }
    }
    return bestRoute;
  };

  const userLocal = userLatLng ? latLngToLocal(userLatLng) : null;
  const onCampus = userLocal ? isOnCampus(userLocal, 8) : false;

  const entryNodeId = options?.originNodeId && options.originNodeId in activeAdj
    ? options.originNodeId
    : options?.routeMode === 'red'
      ? 's2'
      : 'gate';
  const entryLabel = options?.routeMode === 'red' ? 'Red Campus Entry (South Driveway)' : 'Sanskriti The Gurukul Main Gate';

  // If no on-campus GPS yet and a campus origin override (such as Red Entry 's2' or Food Stalls exit 'Ain') is given
  if (!onCampus && options?.originNodeId && options.originNodeId in activeAdj) {
    const startId = options.originNodeId;
    const bestRoute = pickBestEntranceRoute(activeAdj, startId);
    const nodes = bestRoute?.nodes ?? [startId];
    const baseLen = bestRoute?.length ?? 0;
    const points = nodes.map(getNodeMeta);
    const endId = nodes[nodes.length - 1];
    const tail = appendMarkerTail(
      points.map((p) => p.latLng),
      points,
      endId,
    );
    const total = baseLen + tail.tailMeters;

    return {
      targetId,
      targetName,
      entranceNodeId: endId,
      entranceLatLng: tail.finalTargetLatLng,
      isOffCampus: false,
      totalMeters: total,
      campusWalkMeters: total,
      approachMeters: 0,
      estimatedWalkMinutes: estimateWalkingMinutes(total),
      campusPathLatLng: tail.finalPathLatLng,
      approachPathLatLng: [],
      nodeSequence: nodes,
      steps: buildRouteSteps(tail.finalPoints, targetName, false, 0),
      snappedStartLatLng: WALK_NODES[startId].latLng,
    };
  }

  // If no GPS yet, compute shortest path starting from the active group's campus entry ('s2' for Red, 'gate' for Green & Blue)
  if (!userLatLng || !userLocal) {
    const bestRoute = pickBestEntranceRoute(activeAdj, entryNodeId);
    const nodes = bestRoute?.nodes ?? [entryNodeId];
    const baseLen = bestRoute?.length ?? 0;
    const points = nodes.map(getNodeMeta);
    const endId = nodes[nodes.length - 1];
    const tail = appendMarkerTail(
      points.map((p) => p.latLng),
      points,
      endId,
    );
    const total = baseLen + tail.tailMeters;

    return {
      targetId,
      targetName,
      entranceNodeId: endId,
      entranceLatLng: tail.finalTargetLatLng,
      isOffCampus: false,
      totalMeters: total,
      campusWalkMeters: total,
      approachMeters: 0,
      estimatedWalkMinutes: estimateWalkingMinutes(total),
      campusPathLatLng: tail.finalPathLatLng,
      approachPathLatLng: [],
      nodeSequence: nodes,
      steps: buildRouteSteps(tail.finalPoints, targetName, false, 0),
      snappedStartLatLng: WALK_NODES[entryNodeId].latLng,
    };
  }

  if (!onCampus) {
    // Route from outside campus -> active group's entry point ('s2' for Red, 'gate' for Green/Blue), then -> exact venue marker
    const bestRoute = pickBestEntranceRoute(activeAdj, entryNodeId);
    const nodes = bestRoute?.nodes ?? [entryNodeId];
    const baseCampusMeters = bestRoute?.length ?? 0;
    const approachMeters = haversineDistanceMeters(userLatLng, WALK_NODES[entryNodeId].latLng);
    const endId = nodes[nodes.length - 1];
    const points = nodes.map(getNodeMeta);
    const tail = appendMarkerTail(
      points.map((p) => p.latLng),
      points,
      endId,
    );
    const campusMeters = baseCampusMeters + tail.tailMeters;
    const totalMeters = approachMeters + campusMeters;
    const approachSteps = buildRouteSteps(tail.finalPoints, targetName, true, approachMeters);
    if (approachSteps.length > 0 && approachMeters > 1) {
      approachSteps[0].instruction = `Head to ${entryLabel} (${formatDistance(approachMeters)})`;
    }

    return {
      targetId,
      targetName,
      entranceNodeId: endId,
      entranceLatLng: tail.finalTargetLatLng,
      isOffCampus: true,
      totalMeters,
      campusWalkMeters: campusMeters,
      approachMeters,
      estimatedWalkMinutes: estimateWalkingMinutes(totalMeters),
      campusPathLatLng: tail.finalPathLatLng,
      approachPathLatLng: [userLatLng, WALK_NODES[entryNodeId].latLng],
      nodeSequence: nodes,
      steps: approachSteps,
      snappedStartLatLng: WALK_NODES[entryNodeId].latLng,
    };
  }

  // On-campus: inject a virtual node snapped onto the closest walkway segment
  const snap = findNearestWalkwaySnap(userLocal);
  const [edgeU, edgeV] = snap.edge;
  const virtualAdj: AdjacencyMap = {};
  for (const [k, list] of Object.entries(activeAdj)) {
    virtualAdj[k] = list.map((e) => ({ ...e }));
  }
  const snapId = '__gps_snap__';
  const distToU = localDistance(snap.projectedLocal, WALK_NODES[edgeU].local);
  const distToV = localDistance(snap.projectedLocal, WALK_NODES[edgeV].local);
  virtualAdj[snapId] = [
    { to: edgeU, weight: distToU },
    { to: edgeV, weight: distToV },
  ];
  virtualAdj[edgeU].push({ to: snapId, weight: distToU });
  virtualAdj[edgeV].push({ to: snapId, weight: distToV });

  // If user is already right inside the target venue zone / closer directly to markerLocal than via walkway,
  // allow direct line from user GPS to the exact item marker!
  const bestRoute = pickBestEntranceRoute(virtualAdj, snapId);

  const rawNodes = bestRoute?.nodes ?? [snapId, entranceNodeIds[0]];
  const campusNodesOnly = rawNodes.filter((id) => id !== snapId);
  const endId = campusNodesOnly[campusNodesOnly.length - 1] ?? entranceNodeIds[0];
  const snapLatLng = localToLatLng(snap.projectedLocal);

  if (markerLocal && localDistance(userLocal, markerLocal) <= 5.5) {
    const directMeters = localDistance(userLocal, markerLocal);
    const markerLatLng = localToLatLng(markerLocal);
    return {
      targetId,
      targetName,
      entranceNodeId: endId,
      entranceLatLng: markerLatLng,
      isOffCampus: false,
      totalMeters: directMeters,
      campusWalkMeters: directMeters,
      approachMeters: 0,
      estimatedWalkMinutes: estimateWalkingMinutes(directMeters),
      campusPathLatLng: [userLatLng, markerLatLng],
      approachPathLatLng: [],
      nodeSequence: campusNodesOnly,
      steps: buildRouteSteps(
        [
          { id: 'gps', label: 'your GPS location', local: userLocal },
          { id: '__marker__', label: `${targetName} Marker`, local: markerLocal },
        ],
        targetName,
        false,
        0,
      ),
      snappedStartLatLng: snapLatLng,
    };
  }

  const pathLatLng: LatLng[] = [userLatLng];
  if (snap.distanceToWalkway > 1.5) {
    pathLatLng.push(snapLatLng);
  }
  const resolvedStepNodes = campusNodesOnly.map(getNodeMeta);
  for (const nodeMeta of resolvedStepNodes) {
    pathLatLng.push(nodeMeta.latLng);
  }

  const stepPoints = [
    { id: 'gps', label: 'your GPS location', local: userLocal },
    ...(snap.distanceToWalkway > 2
      ? [{ id: snapId, label: 'nearest walkway', local: snap.projectedLocal }]
      : []),
    ...resolvedStepNodes.map((n) => ({
      id: n.id,
      label: n.label,
      local: n.local,
    })),
  ];

  const tail = appendMarkerTail(pathLatLng, stepPoints, endId);
  const totalMeters = snap.distanceToWalkway + (bestRoute?.length ?? 0) + tail.tailMeters;

  return {
    targetId,
    targetName,
    entranceNodeId: endId,
    entranceLatLng: tail.finalTargetLatLng,
    isOffCampus: false,
    totalMeters,
    campusWalkMeters: totalMeters,
    approachMeters: 0,
    estimatedWalkMinutes: estimateWalkingMinutes(totalMeters),
    campusPathLatLng: tail.finalPathLatLng,
    approachPathLatLng: [],
    nodeSequence: campusNodesOnly,
    steps: buildRouteSteps(tail.finalPoints, targetName, false, 0),
    snappedStartLatLng: snapLatLng,
  };
}
