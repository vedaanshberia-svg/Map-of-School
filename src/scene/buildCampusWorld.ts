import * as THREE from 'three';
import {
  ART_GALLERY_GARDEN_LOCAL,
  CAMPUS_BOUNDARY_LOCAL,
  CAMPUS_BUILDINGS,
  CAMPUS_GATE_LOCAL,
  CAMPUS_VISUAL_CENTER,
  CAMPUS_ZONES,
  CEMENT_PLAZA_BOUNDS,
  CENTRAL_GARDEN_BOUNDS,
  GARDEN_BAMBOO_POLYGON_LOCAL,
  GARDEN_DIVIDER_END_LOCAL,
  GARDEN_DIVIDER_START_LOCAL,
  GARDEN_LOWER_WET_FOREST_BOUNDS,
  GARDEN_UPPER_BAMBOO_BOUNDS,
  GARDEN_WET_MARSH_POLYGON_LOCAL,
  SIMULATION_AREA_BOUNDS,
  THRIFT_STORE_BOUNDS,
  WALK_EDGES,
  WALK_NODES,
  latLngToLocal,
  pxToLocal,
  type LocalPoint,
} from '../data/campusGeometry';
import type { CampusTexturePack } from './campusTextures';

export interface IdentifierAnchor {
  id: string;
  placeId?: string;
  label: string;
  accent:
    | 'food'
    | 'art'
    | 'show'
    | 'thrift'
    | 'sim'
    | 'service'
    | 'dark'
    | 'parking'
    | 'music'
    | 'puppet'
    | 'auditorium'
    | 'building';
  visibleForRouteModes?: Array<'green' | 'red' | 'blue'>;
  position: THREE.Vector3;
}

export interface NavigationRouteSpec {
  points: LocalPoint[];
  targetLocal: LocalPoint;
  colorHex?: string;
  haloHex?: string;
}

export interface TrafficSegmentSpec {
  from: LocalPoint;
  to: LocalPoint;
  level: 'blue' | 'yellow' | 'red';
}

export interface TrafficZoneSpec {
  zoneId: string;
  name: string;
  boundsLocal: { minX: number; maxX: number; minZ: number; maxZ: number };
  centerLocal: LocalPoint;
  level: 'blue' | 'yellow' | 'red';
  selected?: boolean;
}

export interface GpsBeaconController {
  group: THREE.Group;
  setPose: (
    x: number,
    z: number,
    accuracyMeters: number,
    headingDeg: number | null,
    onCampus: boolean,
  ) => void;
  tickAnimation: (elapsed: number) => void;
}

export type CampusTheme = 'day' | 'night';

export interface CampusWorldHandle {
  campusCenter: THREE.Vector3;
  campusBounds: { minX: number; maxX: number; minZ: number; maxZ: number };
  skyMesh: THREE.Mesh;
  clickables: THREE.Object3D[];
  zoneClickables: THREE.Object3D[];
  identifierAnchors: IdentifierAnchor[];
  gpsBeacon: GpsBeaconController;
  setTheme: (theme: CampusTheme) => void;
  setRouteMode: (routeMode: 'green' | 'red' | 'blue') => void;
  setRedRegistrationLocal: (pt: LocalPoint) => void;
  setPointMarkersVisible: (visible: boolean) => void;
  setNavigationRoute: (points: LocalPoint[] | null, targetLocal: LocalPoint | null) => void;
  setNavigationRoutes: (routes: NavigationRouteSpec[]) => void;
  setWalkwayNetwork: (
    segments: Array<{ from: LocalPoint; to: LocalPoint }>,
    visible: boolean,
    routeMode: 'green' | 'red' | 'blue',
  ) => void;
  setTrafficSegments: (segments: TrafficSegmentSpec[]) => void;
  setTrafficZones: (zones: TrafficZoneSpec[]) => void;
  updateSimulation: (dt: number, elapsed: number) => void;
  dispose: () => void;
}

function createPolygonShape(points: LocalPoint[]): THREE.Shape {
  const shape = new THREE.Shape();
  points.forEach((pt, idx) => {
    if (idx === 0) shape.moveTo(pt.x, -pt.z);
    else shape.lineTo(pt.x, -pt.z);
  });
  shape.closePath();
  return shape;
}

function pointInPolygon(x: number, z: number, poly: LocalPoint[]): boolean {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const xi = poly[i].x;
    const zi = poly[i].z;
    const xj = poly[j].x;
    const zj = poly[j].z;
    const intersect = zi > z !== zj > z && x < ((xj - xi) * (z - zi)) / (zj - zi + 1e-9) + xi;
    if (intersect) inside = !inside;
  }
  return inside;
}

function distToSegmentSq(
  px: number,
  pz: number,
  ax: number,
  az: number,
  bx: number,
  bz: number,
): number {
  const vx = bx - ax;
  const vz = bz - az;
  const wx = px - ax;
  const wz = pz - az;
  const lenSq = vx * vx + vz * vz;
  const t = lenSq > 1e-6 ? Math.max(0, Math.min(1, (wx * vx + wz * vz) / lenSq)) : 0;
  const dx = px - (ax + vx * t);
  const dz = pz - (az + vz * t);
  return dx * dx + dz * dz;
}

function tagClickable(obj: THREE.Object3D, placeId: string, clickables: THREE.Object3D[]) {
  obj.userData.placeId = placeId;
  obj.traverse((child) => {
    child.userData.placeId = placeId;
  });
  clickables.push(obj);
}

export function buildCampusWorld(
  scene: THREE.Scene,
  textures: CampusTexturePack,
  isSoftwareGl: boolean,
  initialTheme: CampusTheme = 'day',
  initialRouteMode: 'green' | 'red' | 'blue' = 'green',
): CampusWorldHandle {
  const disposables: Array<{ dispose: () => void }> = [];
  const trackGeo = <T extends THREE.BufferGeometry>(g: T): T => {
    disposables.push(g);
    return g;
  };
  const trackMat = <T extends THREE.Material>(m: T): T => {
    disposables.push(m);
    return m;
  };

  const castShadow = !isSoftwareGl;
  const minBX = Math.min(...CAMPUS_BOUNDARY_LOCAL.map((p) => p.x));
  const maxBX = Math.max(...CAMPUS_BOUNDARY_LOCAL.map((p) => p.x));
  const minBZ = Math.min(...CAMPUS_BOUNDARY_LOCAL.map((p) => p.z));
  const maxBZ = Math.max(...CAMPUS_BOUNDARY_LOCAL.map((p) => p.z));
  const campusBounds = { minX: minBX, maxX: maxBX, minZ: minBZ, maxZ: maxBZ };
  const campusCenter = new THREE.Vector3((minBX + maxBX) / 2, 0, (minBZ + maxBZ) / 2);

  const clickables: THREE.Object3D[] = [];
  const zoneClickables: THREE.Object3D[] = [];
  const identifierAnchors: IdentifierAnchor[] = [];
  const markerGroups: THREE.Group[] = [];
  let yogaRegMarkerGroup: THREE.Group | null = null;
  let yogaRegAnchor: IdentifierAnchor | null = null;
  let redRegMarkerGroup: THREE.Group | null = null;
  let redRegAnchor: IdentifierAnchor | null = null;
  let redRegKioskGroup: THREE.Group | null = null;
  let parkRedMarkerGroup: THREE.Group | null = null;
  let dispersalEastMarkerGroup: THREE.Group | null = null;
  let currentRouteMode: 'green' | 'red' | 'blue' = initialRouteMode;
  let currentPointMarkersVisible = true;
  const floatingMarkers: Array<{
    diamond: THREE.Object3D;
    ring: THREE.Object3D;
    baseY: number;
    phase: number;
  }> = [];

  // ---------------------------------------------------------------------------
  // 1. Crisp Unobstructed Sky & Grounds (Zero Fog for Full Mobile & Desktop Clarity)
  // ---------------------------------------------------------------------------
  const skyGeo = trackGeo(new THREE.SphereGeometry(3200, 32, 20));
  const skyMat = trackMat(
    new THREE.ShaderMaterial({
      side: THREE.BackSide,
      depthWrite: false,
      fog: false,
      uniforms: {
        uTopColor: { value: new THREE.Color('#020511') },
        uHorizonColor: { value: new THREE.Color('#071024') },
      },
      vertexShader: `
        varying vec3 vWorldPos;
        void main() {
          vec4 wp = modelMatrix * vec4(position, 1.0);
          vWorldPos = wp.xyz;
          gl_Position = projectionMatrix * viewMatrix * wp;
        }
      `,
      fragmentShader: `
        uniform vec3 uTopColor;
        uniform vec3 uHorizonColor;
        varying vec3 vWorldPos;
        void main() {
          float h = clamp(normalize(vWorldPos).y, 0.0, 1.0);
          vec3 col = mix(uHorizonColor, uTopColor, smoothstep(0.0, 0.52, h));
          gl_FragColor = vec4(col, 1.0);
        }
      `,
    }),
  );
  const skyMesh = new THREE.Mesh(skyGeo, skyMat);
  skyMesh.position.copy(campusCenter);
  scene.add(skyMesh);

  // Terrain outside the school boundary
  const outerGroundMat = trackMat(
    new THREE.MeshBasicMaterial({
      color: '#030712',
      fog: false,
      toneMapped: false,
    }),
  );
  const outerGroundGeo = trackGeo(new THREE.CircleGeometry(3400, 64));
  outerGroundGeo.rotateX(-Math.PI / 2);
  const outerGround = new THREE.Mesh(outerGroundGeo, outerGroundMat);
  outerGround.position.set(campusCenter.x, -0.14, campusCenter.z);
  scene.add(outerGround);

  // ---------------------------------------------------------------------------
  // 2. Dual Day / High-Contrast Night Lighting Rig
  // ---------------------------------------------------------------------------
  scene.environmentIntensity = 0.09;

  const hemiLight = new THREE.HemisphereLight('#334e80', '#040908', 0.24);
  hemiLight.position.set(campusCenter.x, 95, campusCenter.z);
  scene.add(hemiLight);

  const moonKeyLight = new THREE.DirectionalLight('#7ea8f8', 0.42);
  moonKeyLight.position.set(campusCenter.x + 95, 132, campusCenter.z + 78);
  moonKeyLight.target.position.copy(campusCenter);
  scene.add(moonKeyLight.target);
  if (castShadow) {
    moonKeyLight.castShadow = true;
    moonKeyLight.shadow.mapSize.set(2048, 2048);
    moonKeyLight.shadow.camera.near = 20;
    moonKeyLight.shadow.camera.far = 380;
    const d = 175;
    moonKeyLight.shadow.camera.left = -d;
    moonKeyLight.shadow.camera.right = d;
    moonKeyLight.shadow.camera.top = d;
    moonKeyLight.shadow.camera.bottom = -d;
    moonKeyLight.shadow.bias = -0.0005;
    moonKeyLight.shadow.normalBias = 0.03;
  }
  scene.add(moonKeyLight);

  const warmRimLight = new THREE.DirectionalLight('#f59e0b', 0.18);
  warmRimLight.position.set(campusCenter.x - 115, 70, campusCenter.z - 85);
  warmRimLight.target.position.copy(campusCenter);
  scene.add(warmRimLight.target);
  scene.add(warmRimLight);

  const nightPointLights: Array<{ light: THREE.PointLight; nightIntensity: number }> = [];
  const registerNightLight = (light: THREE.PointLight, nightIntensity: number) => {
    nightPointLights.push({ light, nightIntensity });
    scene.add(light);
  };

  // Capped strategic night PointLights for clear architectural, garden & stage readability
  const pitchZone = CAMPUS_ZONES.find((z) => z.kind === 'pitch')!;
  const pitchCX = (pitchZone.boundsLocal.minX + pitchZone.boundsLocal.maxX) / 2;
  const pitchCZ = (pitchZone.boundsLocal.minZ + pitchZone.boundsLocal.maxZ) / 2;

  const pitchFloodLight = new THREE.PointLight('#38bdf8', 76, 134, 1.15);
  pitchFloodLight.position.set(pitchCX, 22, pitchCZ);
  registerNightLight(pitchFloodLight, 76);

  const stageZone = CAMPUS_ZONES.find((z) => z.kind === 'stage')!;
  const stagePointLight = new THREE.PointLight('#e879f9', 76, 94, 1.15);
  stagePointLight.position.set(
    (stageZone.boundsLocal.minX + stageZone.boundsLocal.maxX) / 2 + 5.5,
    12.5,
    (stageZone.boundsLocal.minZ + stageZone.boundsLocal.maxZ) / 2,
  );
  registerNightLight(stagePointLight, 76);

  const oldCourtyardLight = new THREE.PointLight('#fb923c', 62, 108, 1.15);
  oldCourtyardLight.position.set(WALK_NODES.Ain.local.x - 12, 14, WALK_NODES.Ain.local.z + 8);
  registerNightLight(oldCourtyardLight, 62);

  const gardenCenterX = (CENTRAL_GARDEN_BOUNDS.minX + CENTRAL_GARDEN_BOUNDS.maxX) / 2;
  const gardenCenterZ = (CENTRAL_GARDEN_BOUNDS.minZ + CENTRAL_GARDEN_BOUNDS.maxZ) / 2;
  const centralWalkLight = new THREE.PointLight('#2dd4bf', 54, 92, 1.2);
  centralWalkLight.position.set(gardenCenterX + 12, 13, gardenCenterZ);
  registerNightLight(centralWalkLight, 54);

  const cementCX = (CEMENT_PLAZA_BOUNDS.minX + CEMENT_PLAZA_BOUNDS.maxX) / 2;
  const cementCZ = (CEMENT_PLAZA_BOUNDS.minZ + CEMENT_PLAZA_BOUNDS.maxZ) / 2;
  const courtPlazaLight = new THREE.PointLight('#a78bfa', 54, 86, 1.2);
  courtPlazaLight.position.set(cementCX, 13, cementCZ - 8);
  registerNightLight(courtPlazaLight, 54);

  // ---------------------------------------------------------------------------
  // 3. Clean Dark Paved School Grounds & Crisp Perimeter Boundary Wall (NO Outer Grass!)
  // ---------------------------------------------------------------------------
  const campusBaseGeo = trackGeo(new THREE.ShapeGeometry(createPolygonShape(CAMPUS_BOUNDARY_LOCAL)));
  campusBaseGeo.rotateX(-Math.PI / 2);
  const campusBaseMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: '#141c2b',
      map: textures.paverMap,
      bumpMap: textures.paverBump,
      bumpScale: 0.03,
      roughness: 0.9,
      metalness: 0.04,
    }),
  );
  const campusBase = new THREE.Mesh(campusBaseGeo, campusBaseMat);
  campusBase.position.y = 0.0;
  campusBase.receiveShadow = true;
  scene.add(campusBase);

  const campusLawnMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: '#1b5031',
      map: textures.lawnMap,
      bumpMap: textures.lawnBump,
      bumpScale: 0.04,
      roughness: 0.9,
      metalness: 0.0,
    }),
  );

  const wallMat = trackMat(
    new THREE.MeshStandardMaterial({ color: '#475569', roughness: 0.85, metalness: 0.08 }),
  );
  const wallCapMat = trackMat(
    new THREE.MeshStandardMaterial({ color: '#78350f', roughness: 0.68, metalness: 0.08 }),
  );
  const wallPostPositions: THREE.Vector3[] = [];
  const wallSegments: Array<{ cx: number; cz: number; len: number; angle: number }> = [];

  for (let i = 0; i < CAMPUS_BOUNDARY_LOCAL.length; i++) {
    const a = CAMPUS_BOUNDARY_LOCAL[i];
    const b = CAMPUS_BOUNDARY_LOCAL[(i + 1) % CAMPUS_BOUNDARY_LOCAL.length];
    const dx = b.x - a.x;
    const dz = b.z - a.z;
    const segLen = Math.hypot(dx, dz);
    const angle = Math.atan2(dz, dx);

    const crossesGate =
      Math.abs(a.x - CAMPUS_GATE_LOCAL.x) < 2 &&
      Math.abs(b.x - CAMPUS_GATE_LOCAL.x) < 2 &&
      CAMPUS_GATE_LOCAL.z > Math.min(a.z, b.z) &&
      CAMPUS_GATE_LOCAL.z < Math.max(a.z, b.z);

    if (crossesGate) {
      const gateHalfGap = 8.2;
      const minZ = Math.min(a.z, b.z);
      const maxZ = Math.max(a.z, b.z);
      const northLen = Math.max(1, CAMPUS_GATE_LOCAL.z - gateHalfGap - minZ);
      const southLen = Math.max(1, maxZ - (CAMPUS_GATE_LOCAL.z + gateHalfGap));
      wallSegments.push({
        cx: CAMPUS_GATE_LOCAL.x,
        cz: minZ + northLen / 2,
        len: northLen,
        angle: Math.PI / 2,
      });
      wallSegments.push({
        cx: CAMPUS_GATE_LOCAL.x,
        cz: maxZ - southLen / 2,
        len: southLen,
        angle: Math.PI / 2,
      });
    } else {
      wallSegments.push({
        cx: (a.x + b.x) / 2,
        cz: (a.z + b.z) / 2,
        len: segLen,
        angle,
      });
    }

    const postCount = Math.max(2, Math.floor(segLen / 14));
    for (let p = 0; p < postCount; p++) {
      const t = p / postCount;
      const px = a.x + dx * t;
      const pz = a.z + dz * t;
      if (Math.hypot(px - CAMPUS_GATE_LOCAL.x, pz - CAMPUS_GATE_LOCAL.z) > 8.6) {
        wallPostPositions.push(new THREE.Vector3(px, 0, pz));
      }
    }
  }

  for (const seg of wallSegments) {
    const body = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(seg.len, 2.2, 0.7)), wallMat);
    body.position.set(seg.cx, 1.1, seg.cz);
    body.rotation.y = -seg.angle;
    body.castShadow = castShadow;
    body.receiveShadow = true;
    scene.add(body);

    const cap = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(seg.len + 0.1, 0.28, 0.9)), wallCapMat);
    cap.position.set(seg.cx, 2.32, seg.cz);
    cap.rotation.y = -seg.angle;
    scene.add(cap);
  }

  if (wallPostPositions.length > 0) {
    const postGeo = trackGeo(new THREE.BoxGeometry(1.0, 2.7, 1.0));
    const postInst = new THREE.InstancedMesh(postGeo, wallMat, wallPostPositions.length);
    const dummy = new THREE.Object3D();
    wallPostPositions.forEach((pos, idx) => {
      dummy.position.set(pos.x, 1.35, pos.z);
      dummy.updateMatrix();
      postInst.setMatrixAt(idx, dummy.matrix);
    });
    postInst.instanceMatrix.needsUpdate = true;
    postInst.computeBoundingSphere();
    postInst.castShadow = castShadow;
    postInst.receiveShadow = true;
    scene.add(postInst);
  }

  // ---------------------------------------------------------------------------
  // 4. Shared Architectural Materials & Wide Orthogonal Pathways
  // ---------------------------------------------------------------------------
  const paverMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: '#283548',
      map: textures.paverMap,
      bumpMap: textures.paverBump,
      bumpScale: 0.05,
      roughness: 0.84,
      metalness: 0.05,
      polygonOffset: true,
      polygonOffsetFactor: -1,
      polygonOffsetUnits: -1,
    }),
  );
  const cementPlazaMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: '#cbd5e1',
      map: textures.cementMap,
      bumpMap: textures.cementBump,
      bumpScale: 0.06,
      emissive: new THREE.Color('#3b495e'),
      emissiveIntensity: 0.38,
      roughness: 0.84,
      metalness: 0.06,
      polygonOffset: true,
      polygonOffsetFactor: -2,
      polygonOffsetUnits: -2,
    }),
  );
  const curbMat = trackMat(
    new THREE.MeshStandardMaterial({ color: '#0b1220', roughness: 0.78, metalness: 0.14 }),
  );
  const plinthMat = trackMat(
    new THREE.MeshStandardMaterial({ color: '#334155', roughness: 0.82, metalness: 0.06 }),
  );
  const trimStoneMat = trackMat(
    new THREE.MeshStandardMaterial({ color: '#475569', roughness: 0.7, metalness: 0.08 }),
  );
  const darkMetalMat = trackMat(
    new THREE.MeshStandardMaterial({ color: '#090e1a', roughness: 0.35, metalness: 0.78 }),
  );
  const heritageWallMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: '#5b6b80',
      map: textures.heritageFacadeMap,
      emissive: new THREE.Color('#ffbe55'),
      emissiveMap: textures.heritageFacadeEmissive,
      emissiveIntensity: 2.2,
      roughness: 0.68,
      metalness: 0.06,
    }),
  );
  const modernWallMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: '#526378',
      map: textures.modernFacadeMap,
      emissive: new THREE.Color('#ffd37a'),
      emissiveMap: textures.modernFacadeEmissive,
      emissiveIntensity: 2.05,
      roughness: 0.45,
      metalness: 0.16,
    }),
  );
  const terracottaRoofMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: '#6e342c',
      map: textures.terracottaMap,
      bumpMap: textures.terracottaBump,
      bumpScale: 0.09,
      roughness: 0.76,
      metalness: 0.05,
    }),
  );
  const yogaRoofMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: '#8f5927',
      map: textures.terracottaMap,
      bumpMap: textures.terracottaBump,
      bumpScale: 0.07,
      roughness: 0.68,
      metalness: 0.06,
    }),
  );
  const gateGlowBarMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: '#fef08a',
      emissive: new THREE.Color('#f59e0b'),
      emissiveIntensity: 1.65,
      roughness: 0.25,
    }),
  );

  // Forecourt Paving
  const forecourt = CAMPUS_ZONES.find((z) => z.kind === 'forecourt')!;
  const fcW = forecourt.boundsLocal.maxX - forecourt.boundsLocal.minX;
  const fcD = forecourt.boundsLocal.maxZ - forecourt.boundsLocal.minZ;
  const fcMesh = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(fcW, 0.08, fcD)), paverMat);
  fcMesh.position.set(
    (forecourt.boundsLocal.minX + forecourt.boundsLocal.maxX) / 2,
    0.04,
    (forecourt.boundsLocal.minZ + forecourt.boundsLocal.maxZ) / 2,
  );
  fcMesh.receiveShadow = true;
  tagClickable(fcMesh, 'spot-dispersal-east', clickables);
  scene.add(fcMesh);

  // Main Gate Architectural Arch ("SANSKRITI THE GURUKUL · ESTD 2003")
  const gateGroup = new THREE.Group();
  gateGroup.position.set(CAMPUS_GATE_LOCAL.x, 0, CAMPUS_GATE_LOCAL.z);
  const gatePillarGeo = trackGeo(new THREE.BoxGeometry(1.6, 7.2, 1.6));
  const gateCapGeo = trackGeo(new THREE.BoxGeometry(2.0, 0.45, 2.0));
  [-7.6, 7.6].forEach((zOff) => {
    const p = new THREE.Mesh(gatePillarGeo, trimStoneMat);
    p.position.set(0, 3.6, zOff);
    p.castShadow = castShadow;
    p.receiveShadow = true;
    gateGroup.add(p);

    const cap = new THREE.Mesh(gateCapGeo, wallCapMat);
    cap.position.set(0, 7.42, zOff);
    gateGroup.add(cap);
  });
  const archBeam = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(1.4, 1.65, 16.8)), trimStoneMat);
  archBeam.position.set(0, 7.1, 0);
  archBeam.castShadow = castShadow;
  gateGroup.add(archBeam);

  const gateBannerMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: '#ffffff',
      map: textures.gateSignMap,
      emissive: new THREE.Color('#f59e0b'),
      emissiveMap: textures.gateSignMap,
      emissiveIntensity: 1.2,
      roughness: 0.4,
      metalness: 0.25,
    }),
  );
  const bannerGeo = trackGeo(new THREE.PlaneGeometry(13.5, 2.4));
  const bannerWest = new THREE.Mesh(bannerGeo, gateBannerMat);
  bannerWest.position.set(-0.74, 7.25, 0);
  bannerWest.rotation.y = -Math.PI / 2;
  gateGroup.add(bannerWest);
  const bannerEast = new THREE.Mesh(bannerGeo, gateBannerMat);
  bannerEast.position.set(0.74, 7.25, 0);
  bannerEast.rotation.y = Math.PI / 2;
  gateGroup.add(bannerEast);
  scene.add(gateGroup);

  // Wide Orthogonal Pathways (3.4m trim corridor hugging Basketball Court; 5.4m along Old Block; 6.2m around Football Field so pitch never clips; 10.2m main avenues)
  const rightCorridorNodes = new Set(['courtW', 'Aent', 'cementN', 'oldRightAve']);
  const courtEdgeNodes = new Set(['gnB', 'gnBCourt', 'thriftEast', 'thriftEnt', 'courtW']);
  const pitchEdgeNodes = new Set(['pitchE', 'pitchNE', 'pitchN', 'pitchNW', 'pitchW', 'pitchSW', 'artNE', 's1']);
  for (const [uId, vId] of WALK_EDGES) {
    const u = WALK_NODES[uId].local;
    const v = WALK_NODES[vId].local;
    const dx = v.x - u.x;
    const dz = v.z - u.z;
    const len = Math.hypot(dx, dz);
    if (len < 0.2) continue;
    const isCourtEdge = courtEdgeNodes.has(uId) && courtEdgeNodes.has(vId);
    const isRightCorridor = rightCorridorNodes.has(uId) && rightCorridorNodes.has(vId);
    const isPitchEdge = pitchEdgeNodes.has(uId) && pitchEdgeNodes.has(vId);
    const pathWidth = isCourtEdge ? 3.4 : isRightCorridor ? 5.4 : isPitchEdge ? 6.2 : 10.2;
    const curbWidth = isCourtEdge ? 4.0 : isRightCorridor ? 6.2 : isPitchEdge ? 7.0 : 11.2;
    const angle = Math.atan2(dz, dx);
    const cx = (u.x + v.x) / 2;
    const cz = (u.z + v.z) / 2;

    const curb = new THREE.Mesh(
      trackGeo(new THREE.BoxGeometry(len + curbWidth * 0.45, 0.05, curbWidth)),
      curbMat,
    );
    curb.position.set(cx, 0.025, cz);
    curb.rotation.y = -angle;
    curb.receiveShadow = true;
    scene.add(curb);

    const pathMesh = new THREE.Mesh(
      trackGeo(new THREE.BoxGeometry(len + pathWidth * 0.35, 0.072, pathWidth)),
      paverMat,
    );
    pathMesh.position.set(cx, 0.038, cz);
    pathMesh.rotation.y = -angle;
    pathMesh.receiveShadow = true;
    scene.add(pathMesh);
  }

  // Consecutive Gray Simulation Area Promenade + 3 Gaming & Simulation Stalls (just like Food Stalls)
  {
    const cb = SIMULATION_AREA_BOUNDS;
    const cw = cb.maxX - cb.minX;
    const cd = cb.maxZ - cb.minZ;
    const ccx = (cb.minX + cb.maxX) / 2;
    const ccz = (cb.minZ + cb.maxZ) / 2;

    const simGroup = new THREE.Group();
    const cementBorder = new THREE.Mesh(
      trackGeo(new THREE.BoxGeometry(cw + 1.4, 0.088, cd + 1.4)),
      curbMat,
    );
    cementBorder.position.set(ccx, 0.044, ccz);
    cementBorder.receiveShadow = true;
    simGroup.add(cementBorder);

    const cementDeck = new THREE.Mesh(
      trackGeo(new THREE.BoxGeometry(cw, 0.115, cd)),
      cementPlazaMat,
    );
    cementDeck.position.set(ccx, 0.068, ccz);
    cementDeck.receiveShadow = true;
    simGroup.add(cementDeck);

    // West Gray Plaza: 3 Sleek Simulation Area Pods + Simulation Signboard (NO Food Stalls)
    const simCenterX = WALK_NODES.simMid.local.x;
    const simPodConfigs = [
      { xOff: -9.5, canopyHex: '#4f46e5', glowHex: '#818cf8' },
      { xOff: 0, canopyHex: '#0284c7', glowHex: '#38bdf8' },
      { xOff: 9.5, canopyHex: '#6366f1', glowHex: '#a5b4fc' },
    ];
    const boothBodyMat = trackMat(
      new THREE.MeshStandardMaterial({
        color: '#1e293b',
        emissive: new THREE.Color('#0f172a'),
        emissiveIntensity: 0.25,
        roughness: 0.42,
      }),
    );
    const consoleMat = trackMat(new THREE.MeshStandardMaterial({ color: '#e2e8f0', roughness: 0.3 }));
    const simScreenMat = trackMat(
      new THREE.MeshStandardMaterial({
        color: '#0f172a',
        emissive: new THREE.Color('#38bdf8'),
        emissiveIntensity: 1.15,
        roughness: 0.2,
      }),
    );

    simPodConfigs.forEach((cfg) => {
      const pod = new THREE.Group();
      pod.position.set(simCenterX + cfg.xOff, 0.13, ccz - cd * 0.14);

      const canopyMat = trackMat(
        new THREE.MeshStandardMaterial({
          color: cfg.canopyHex,
          emissive: new THREE.Color(cfg.glowHex),
          emissiveIntensity: 0.22,
          roughness: 0.38,
        }),
      );
      const headerGlowMat = trackMat(
        new THREE.MeshStandardMaterial({
          color: '#e0e7ff',
          emissive: new THREE.Color(cfg.glowHex),
          emissiveIntensity: 1.25,
          roughness: 0.2,
        }),
      );

      const cabin = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(5.4, 2.6, 3.2)), boothBodyMat);
      cabin.position.y = 1.3;
      cabin.castShadow = castShadow;
      pod.add(cabin);

      const consoleDesk = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(5.6, 0.24, 1.5)), consoleMat);
      consoleDesk.position.set(0, 1.16, 2.05);
      pod.add(consoleDesk);

      [-1.5, 0, 1.5].forEach((mx) => {
        const monitor = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(1.0, 0.62, 0.16)), simScreenMat);
        monitor.position.set(mx, 1.58, 1.9);
        pod.add(monitor);
      });

      const frontBanner = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(4.8, 0.52, 0.2)), headerGlowMat);
      frontBanner.position.set(0, 2.5, 1.68);
      pod.add(frontBanner);

      const awning = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(6.0, 0.42, 4.3)), canopyMat);
      awning.position.set(0, 3.12, 0.42);
      awning.castShadow = castShadow;
      pod.add(awning);

      [-2.6, 2.6].forEach((px) => {
        const post = new THREE.Mesh(trackGeo(new THREE.CylinderGeometry(0.11, 0.11, 3.0, 8)), darkMetalMat);
        post.position.set(px, 1.5, 2.3);
        pod.add(post);
      });

      simGroup.add(pod);
    });

    const simSign = new THREE.Mesh(
      trackGeo(new THREE.BoxGeometry(7.8, 1.75, 0.3)),
      trackMat(
        new THREE.MeshStandardMaterial({
          color: '#ffffff',
          map: textures.simSignMap,
          emissive: new THREE.Color('#818cf8'),
          emissiveMap: textures.simSignMap,
          emissiveIntensity: 0.95,
          roughness: 0.32,
        }),
      ),
    );
    simSign.position.set(simCenterX, 4.45, ccz - cd * 0.14);
    simGroup.add(simSign);

    tagClickable(simGroup, 'spot-simulation', clickables);
    scene.add(simGroup);

    const simMarkerPt = pxToLocal(690, 456);
    addLarge3DMarker(
      'spot-simulation',
      'Simulation Area',
      'sim',
      simMarkerPt.x,
      0.13,
      simMarkerPt.z,
      '#818cf8',
      1.9,
      8.4,
    );

    // East Gray Plaza: Live Music Acoustic Stage + Speaker Stacks + Signboard
    const liveMusicCenterX = WALK_NODES.liveMusicMid.local.x;
    const liveMusicGroup = new THREE.Group();
    const liveStageDeck = new THREE.Mesh(
      trackGeo(new THREE.BoxGeometry(9.6, 0.48, 5.8)),
      trackMat(new THREE.MeshStandardMaterial({ color: '#1e1b2e', roughness: 0.58, metalness: 0.15 })),
    );
    liveStageDeck.position.set(liveMusicCenterX, 0.36, ccz - cd * 0.14);
    liveStageDeck.castShadow = castShadow;
    liveStageDeck.receiveShadow = true;
    liveMusicGroup.add(liveStageDeck);

    const liveTrimMat = trackMat(
      new THREE.MeshStandardMaterial({
        color: '#fda4af',
        emissive: new THREE.Color('#f43f5e'),
        emissiveIntensity: 1.2,
        roughness: 0.25,
      }),
    );
    const liveRim = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(9.8, 0.12, 6.0)), liveTrimMat);
    liveRim.position.set(liveMusicCenterX, 0.56, ccz - cd * 0.14);
    liveMusicGroup.add(liveRim);

    const liveSpeakerMat = trackMat(new THREE.MeshStandardMaterial({ color: '#0f172a', roughness: 0.72 }));
    [-3.9, 3.9].forEach((sx) => {
      const spk = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(1.1, 1.9, 1.0)), liveSpeakerMat);
      spk.position.set(liveMusicCenterX + sx, 1.55, ccz - cd * 0.14 + 1.8);
      spk.castShadow = castShadow;
      const trussPost = new THREE.Mesh(trackGeo(new THREE.CylinderGeometry(0.12, 0.14, 4.1, 8)), darkMetalMat);
      trussPost.position.set(liveMusicCenterX + sx, 2.45, ccz - cd * 0.14 - 2.3);
      liveMusicGroup.add(spk, trussPost);
    });

    const micPole = new THREE.Mesh(trackGeo(new THREE.CylinderGeometry(0.05, 0.06, 1.75, 8)), darkMetalMat);
    micPole.position.set(liveMusicCenterX, 1.48, ccz - cd * 0.14 + 1.3);
    const micHead = new THREE.Mesh(trackGeo(new THREE.SphereGeometry(0.11, 8, 8)), liveTrimMat);
    micHead.position.set(liveMusicCenterX, 2.36, ccz - cd * 0.14 + 1.3);
    const crossBeam = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(8.6, 0.22, 0.26)), darkMetalMat);
    crossBeam.position.set(liveMusicCenterX, 4.45, ccz - cd * 0.14 - 2.3);
    liveMusicGroup.add(micPole, micHead, crossBeam);

    const liveSign = new THREE.Mesh(
      trackGeo(new THREE.BoxGeometry(7.2, 1.7, 0.28)),
      trackMat(
        new THREE.MeshStandardMaterial({
          color: '#ffffff',
          map: textures.liveMusicSignMap,
          emissive: new THREE.Color('#f43f5e'),
          emissiveMap: textures.liveMusicSignMap,
          emissiveIntensity: 0.95,
          roughness: 0.32,
        }),
      ),
    );
    liveSign.position.set(liveMusicCenterX, 4.45, ccz - cd * 0.14 - 2.0);
    liveMusicGroup.add(liveSign);

    tagClickable(liveMusicGroup, 'spot-live-music', clickables);
    scene.add(liveMusicGroup);

    const liveMarkerPt = pxToLocal(875, 456);
    addLarge3DMarker(
      'spot-live-music',
      'Live Music',
      'music',
      liveMarkerPt.x,
      0.13,
      liveMarkerPt.z,
      '#f43f5e',
      1.4,
      8.8,
    );

    // Second Simulation Area marker on the widened pathway between Old Academic Block & New Academic Block
    const simPathPt = WALK_NODES.simPathway.local;
    const simPadBorder = new THREE.Mesh(
      trackGeo(new THREE.BoxGeometry(10.8, 0.085, 7.6)),
      curbMat,
    );
    simPadBorder.position.set(simPathPt.x, 0.042, simPathPt.z);
    scene.add(simPadBorder);
    const simPadDeck = new THREE.Mesh(
      trackGeo(new THREE.BoxGeometry(9.6, 0.105, 6.4)),
      cementPlazaMat,
    );
    simPadDeck.position.set(simPathPt.x, 0.055, simPathPt.z);
    scene.add(simPadDeck);
    addLarge3DMarker(
      'spot-simulation-pathway',
      'Simulation Area',
      'sim',
      simPathPt.x,
      0.11,
      simPathPt.z,
      '#818cf8',
      2.4,
      10.5,
      'spot-simulation-pathway',
    );
  }

  // Helper: Sleek Normal-Big Far-Visible 3D Markers (crisp octagonal beacon pin + tall beam + luminous ring)
  function addLarge3DMarker(
    placeId: string,
    label: string,
    accent: IdentifierAnchor['accent'],
    x: number,
    baseSurfaceY: number,
    z: number,
    colorHex: string,
    phase = 0,
    beaconHeight = 16.0,
    anchorId?: string,
    hideBaseHalo = false,
    visibleForRouteModes?: Array<'green' | 'red' | 'blue'>,
  ) {
    const markerGroup = new THREE.Group();
    markerGroup.position.set(x, baseSurfaceY, z);

    const pinMat = trackMat(
      new THREE.MeshStandardMaterial({
        color: colorHex,
        emissive: new THREE.Color(colorHex),
        emissiveIntensity: 1.55,
        roughness: 0.14,
        metalness: 0.32,
      }),
    );
    const brightRingMat = trackMat(
      new THREE.MeshStandardMaterial({
        color: '#ffffff',
        emissive: new THREE.Color(colorHex),
        emissiveIntensity: 1.25,
        roughness: 0.12,
        metalness: 0.35,
      }),
    );
    const beamMat = trackMat(
      new THREE.MeshBasicMaterial({
        color: colorHex,
        transparent: true,
        opacity: 0.48,
        depthWrite: false,
      }),
    );

    const mast = new THREE.Mesh(
      trackGeo(new THREE.CylinderGeometry(0.28, 0.52, beaconHeight, 12)),
      beamMat,
    );
    mast.position.y = beaconHeight / 2;
    markerGroup.add(mast);

    // Dual concentric radar ring on ground for crisp visibility from far away
    if (!hideBaseHalo) {
      const baseHalo = new THREE.Mesh(
        trackGeo(new THREE.RingGeometry(2.5, 3.6, 32)),
        trackMat(
          new THREE.MeshBasicMaterial({
            color: colorHex,
            transparent: true,
            opacity: 0.92,
            side: THREE.DoubleSide,
            depthWrite: false,
          }),
        ),
      );
      baseHalo.rotation.x = -Math.PI / 2;
      baseHalo.position.y = 0.24;
      markerGroup.add(baseHalo);
    }

    // Distinct Normal-Big 3D Beacon Crystal + Inverted Pointer Crown
    const pinY = beaconHeight + 2.2;
    const pinHolder = new THREE.Group();
    pinHolder.position.y = pinY;

    const pointerCone = new THREE.Mesh(trackGeo(new THREE.ConeGeometry(2.2, 3.8, 8)), pinMat);
    pointerCone.rotation.x = Math.PI;
    pointerCone.position.y = -1.95;
    pointerCone.castShadow = castShadow;
    pinHolder.add(pointerCone);

    const crownGem = new THREE.Mesh(trackGeo(new THREE.OctahedronGeometry(2.35, 0)), pinMat);
    crownGem.position.y = 0.55;
    crownGem.castShadow = castShadow;
    pinHolder.add(crownGem);

    const innerDot = new THREE.Mesh(
      trackGeo(new THREE.SphereGeometry(0.95, 14, 12)),
      trackMat(
        new THREE.MeshBasicMaterial({
          color: '#ffffff',
        }),
      ),
    );
    innerDot.position.y = 0.55;
    pinHolder.add(innerDot);
    markerGroup.add(pinHolder);

    // Luminous double-bevel orbital collar around the beacon crown
    const halo = new THREE.Mesh(trackGeo(new THREE.TorusGeometry(3.65, 0.3, 12, 32)), brightRingMat);
    halo.rotation.x = Math.PI / 2;
    halo.position.y = pinY + 0.4;
    markerGroup.add(halo);

    tagClickable(markerGroup, placeId, clickables);
    scene.add(markerGroup);
    markerGroups.push(markerGroup);
    floatingMarkers.push({ diamond: pinHolder, ring: halo, baseY: pinY, phase });

    const anchor: IdentifierAnchor = {
      id: anchorId ?? placeId,
      placeId,
      label,
      accent,
      visibleForRouteModes,
      position: new THREE.Vector3(x, baseSurfaceY + pinY + 4.3, z),
    };
    identifierAnchors.push(anchor);
    return { markerGroup, anchor };
  }

  // ---------------------------------------------------------------------------
  // 5. Straight 3D Academic Buildings (3 gates near New & Old Block removed) + Food Stalls & Trucks ONLY in Old Block
  // ---------------------------------------------------------------------------
  const columnMat = trackMat(
    new THREE.MeshStandardMaterial({ color: '#f7f3eb', roughness: 0.55, metalness: 0.05 }),
  );
  const railingMat = trackMat(
    new THREE.MeshStandardMaterial({ color: '#e7e0d3', roughness: 0.62, metalness: 0.08 }),
  );
  const dormerMat = trackMat(
    new THREE.MeshStandardMaterial({ color: '#f4efe6', roughness: 0.6, metalness: 0.04 }),
  );
  const roofCapMat = trackMat(
    new THREE.MeshStandardMaterial({ color: '#8f3728', roughness: 0.65, metalness: 0.08 }),
  );

  function addHippedRoof(
    parent: THREE.Group,
    cx: number,
    baseY: number,
    cz: number,
    width: number,
    depth: number,
    peakHeight: number,
    mat: THREE.Material,
  ) {
    const overhang = 0.85;
    const hw = width / 2 + overhang;
    const hd = depth / 2 + overhang;
    const ridgeHalfLen = Math.max(0.6, Math.abs(hw - hd));
    const alongX = hw >= hd;
    const rx = alongX ? ridgeHalfLen : 0;
    const rz = alongX ? 0 : ridgeHalfLen;

    const verts = new Float32Array([
      -hw, 0, hd, hw, 0, hd, rx, peakHeight, rz,
      -hw, 0, hd, rx, peakHeight, rz, -rx, peakHeight, -rz,
      hw, 0, -hd, -hw, 0, -hd, -rx, peakHeight, -rz,
      hw, 0, -hd, -rx, peakHeight, -rz, rx, peakHeight, rz,
      hw, 0, hd, hw, 0, -hd, rx, peakHeight, rz,
      -hw, 0, -hd, -hw, 0, hd, -rx, peakHeight, -rz,
    ]);
    if (!alongX) {
      verts.set(
        new Float32Array([
          hw, 0, hd, hw, 0, -hd, 0, peakHeight, -ridgeHalfLen,
          hw, 0, hd, 0, peakHeight, -ridgeHalfLen, 0, peakHeight, ridgeHalfLen,
          -hw, 0, -hd, -hw, 0, hd, 0, peakHeight, ridgeHalfLen,
          -hw, 0, -hd, 0, peakHeight, ridgeHalfLen, 0, peakHeight, -ridgeHalfLen,
          -hw, 0, hd, hw, 0, hd, 0, peakHeight, ridgeHalfLen,
          hw, 0, -hd, -hw, 0, -hd, 0, peakHeight, -ridgeHalfLen,
        ]),
      );
    }

    const geo = trackGeo(new THREE.BufferGeometry());
    geo.setAttribute('position', new THREE.BufferAttribute(verts, 3));
    const uvs = new Float32Array((verts.length / 3) * 2);
    for (let i = 0; i < verts.length / 3; i++) {
      uvs[i * 2] = (verts[i * 3] + hw) * 0.14;
      uvs[i * 2 + 1] = (verts[i * 3 + 2] + hd) * 0.14;
    }
    geo.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
    geo.computeVertexNormals();

    const roof = new THREE.Mesh(geo, mat);
    roof.position.set(cx, baseY, cz);
    roof.castShadow = castShadow;
    roof.receiveShadow = true;
    parent.add(roof);

    const ridge = new THREE.Mesh(
      trackGeo(
        new THREE.BoxGeometry(
          alongX ? ridgeHalfLen * 2 + 0.3 : 0.34,
          0.24,
          alongX ? 0.34 : ridgeHalfLen * 2 + 0.3,
        ),
      ),
      roofCapMat,
    );
    ridge.position.set(cx, baseY + peakHeight, cz);
    parent.add(ridge);

    const fascia = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(hw * 2, 0.26, hd * 2)), trimStoneMat);
    fascia.position.set(cx, baseY - 0.1, cz);
    parent.add(fascia);
  }

  function buildStraightRectangularBlock(
    bId: string,
    bounds: { minX: number; maxX: number; minZ: number; maxZ: number },
    floors: number,
    options: { isModern?: boolean; roofMat?: THREE.Material } = {},
  ) {
    const group = new THREE.Group();
    const w = bounds.maxX - bounds.minX;
    const d = bounds.maxZ - bounds.minZ;
    const cx = (bounds.minX + bounds.maxX) / 2;
    const cz = (bounds.minZ + bounds.maxZ) / 2;
    const floorH = options.isModern ? 3.7 : 3.55;
    const totalH = floors * floorH;
    const plinthH = 0.68;

    const apron = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(w + 2.4, 0.14, d + 2.4)), paverMat);
    apron.position.set(cx, 0.07, cz);
    apron.receiveShadow = true;
    group.add(apron);

    const plinth = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(w + 0.65, plinthH, d + 0.65)), plinthMat);
    plinth.position.set(cx, plinthH / 2, cz);
    plinth.castShadow = castShadow;
    plinth.receiveShadow = true;
    group.add(plinth);

    const mat = options.isModern ? modernWallMat : heritageWallMat;
    for (let f = 0; f < floors; f++) {
      const yBase = plinthH + f * floorH;
      const body = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(w, floorH - 0.18, d)), mat);
      body.position.set(cx, yBase + (floorH - 0.18) / 2, cz);
      body.castShadow = castShadow;
      body.receiveShadow = true;
      group.add(body);

      const slab = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(w + 0.45, 0.22, d + 0.45)), trimStoneMat);
      slab.position.set(cx, yBase + floorH - 0.09, cz);
      slab.castShadow = castShadow;
      slab.receiveShadow = true;
      group.add(slab);
    }

    const solarFrameMat = trackMat(
      new THREE.MeshStandardMaterial({ color: '#94a3b8', roughness: 0.35, metalness: 0.72 }),
    );
    const solarCellMat = trackMat(
      new THREE.MeshStandardMaterial({
        color: '#ffffff',
        map: textures.solarPanelMap,
        emissive: new THREE.Color('#0ea5e9'),
        emissiveIntensity: 0.14,
        roughness: 0.16,
        metalness: 0.58,
      }),
    );

    function addSolarArrayOnSlope(
      parent: THREE.Group,
      cx: number,
      baseY: number,
      cz: number,
      spanW: number,
      slopeOffsetZ: number,
      tiltX: number,
    ) {
      const panelW = 5.4;
      const panelD = 3.1;
      const cols = Math.max(2, Math.floor((spanW - 5) / (panelW + 1.1)));
      const startX = cx - ((cols - 1) * (panelW + 1.1)) / 2;
      for (let i = 0; i < cols; i++) {
        const px = startX + i * (panelW + 1.1);
        const rack = new THREE.Group();
        rack.position.set(px, baseY, cz + slopeOffsetZ);
        rack.rotation.x = tiltX;

        const strutL = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(0.18, 0.7, 0.18)), darkMetalMat);
        strutL.position.set(-panelW * 0.35, 0.35, 0);
        const strutR = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(0.18, 0.7, 0.18)), darkMetalMat);
        strutR.position.set(panelW * 0.35, 0.35, 0);

        const frame = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(panelW, 0.14, panelD)), solarFrameMat);
        frame.position.y = 0.72;
        frame.castShadow = castShadow;

        const cellFace = new THREE.Mesh(
          trackGeo(new THREE.PlaneGeometry(panelW - 0.18, panelD - 0.18)),
          solarCellMat,
        );
        cellFace.rotation.x = -Math.PI / 2;
        cellFace.position.y = 0.8;

        rack.add(strutL, strutR, frame, cellFace);
        parent.add(rack);
      }
    }

    const roofY = plinthH + totalH;
    if (options.isModern) {
      const pThick = 0.48;
      const pHeight = 1.1;
      const pNorth = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(w + 0.4, pHeight, pThick)), trimStoneMat);
      pNorth.position.set(cx, roofY + pHeight / 2, bounds.minZ);
      const pSouth = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(w + 0.4, pHeight, pThick)), trimStoneMat);
      pSouth.position.set(cx, roofY + pHeight / 2, bounds.maxZ);
      const pWest = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(pThick, pHeight, d + 0.4)), trimStoneMat);
      pWest.position.set(bounds.minX, roofY + pHeight / 2, cz);
      const pEast = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(pThick, pHeight, d + 0.4)), trimStoneMat);
      pEast.position.set(bounds.maxX, roofY + pHeight / 2, cz);
      group.add(pNorth, pSouth, pWest, pEast);

      const terraceLawn = new THREE.Mesh(
        trackGeo(new THREE.BoxGeometry(w * 0.72, 0.16, d * 0.72)),
        campusLawnMat,
      );
      terraceLawn.position.set(cx, roofY + 0.09, cz);
      group.add(terraceLawn);

      const atriumBody = new THREE.Mesh(
        trackGeo(new THREE.BoxGeometry(w * 0.36, 2.4, d * 0.32)),
        modernWallMat,
      );
      atriumBody.position.set(cx, roofY + 1.25, cz);
      atriumBody.castShadow = castShadow;
      group.add(atriumBody);

      const atriumCap = new THREE.Mesh(
        trackGeo(new THREE.BoxGeometry(w * 0.4, 0.34, d * 0.36)),
        darkMetalMat,
      );
      atriumCap.position.set(cx, roofY + 2.55, cz);
      group.add(atriumCap);
    } else {
      const peakH = Math.min(4.0, Math.min(w, d) * 0.22);
      addHippedRoof(
        group,
        cx,
        roofY,
        cz,
        w,
        d,
        peakH,
        options.roofMat ?? terracottaRoofMat,
      );
      const dormerBody = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(2.4, 1.25, 2.0)), dormerMat);
      dormerBody.position.set(cx, roofY + 0.85, bounds.maxZ - d * 0.16);
      const dormerCap = new THREE.Mesh(trackGeo(new THREE.ConeGeometry(1.75, 0.85, 4)), roofCapMat);
      dormerCap.rotation.y = Math.PI / 4;
      dormerCap.position.set(cx, roofY + 1.88, bounds.maxZ - d * 0.16);
      const dormerPane = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(1.2, 0.72, 0.12)), darkMetalMat);
      dormerPane.position.set(cx, roofY + 0.88, bounds.maxZ - d * 0.16 + 1.02);
      group.add(dormerBody, dormerCap, dormerPane);

      // Realistic Monocrystalline Solar Panels on North Academic Wing (Block B) rooftop
      if (bId === 'B') {
        addSolarArrayOnSlope(group, cx, roofY + peakH * 0.48, cz, w, -d * 0.22, -0.32);
        addSolarArrayOnSlope(group, cx, roofY + peakH * 0.48, cz, w, d * 0.22, 0.32);
      }
    }

    // Block C (Long Wing Next to New Academic Block) houses the Dark Room pinpoint & signboard
    if (bId === 'C') {
      const drEntranceX = WALK_NODES.darkRoomEnt.local.x;
      const darkPortal = new THREE.Mesh(
        trackGeo(new THREE.BoxGeometry(6.4, 3.6, 1.2)),
        trackMat(new THREE.MeshStandardMaterial({ color: '#090d1f', roughness: 0.5 })),
      );
      darkPortal.position.set(drEntranceX, 1.85, bounds.minZ - 0.35);
      group.add(darkPortal);

      const darkSign = new THREE.Mesh(
        trackGeo(new THREE.BoxGeometry(7.2, 1.65, 0.26)),
        trackMat(
          new THREE.MeshStandardMaterial({
            color: '#ffffff',
            map: textures.darkRoomSignMap,
            emissive: new THREE.Color('#818cf8'),
            emissiveMap: textures.darkRoomSignMap,
            emissiveIntensity: 0.95,
            roughness: 0.32,
          }),
        ),
      );
      darkSign.position.set(drEntranceX, 4.65, bounds.minZ - 0.55);
      group.add(darkSign);

      tagClickable(group, 'spot-dark-room', clickables);
      // Pin sits directly on Block C's front gate path (never on the roof)
      const drGatePt = WALK_NODES.darkRoomEnt.local;
      addLarge3DMarker(
        'spot-dark-room',
        'Dark Room',
        'dark',
        drGatePt.x,
        0.12,
        drGatePt.z,
        '#6366f1',
        1.6,
        6.8,
      );
    }

    // Auditorium Wing (Block G): East doorway marquee canopy + Auditorium item marker (never labeled New Building)
    if (bId === 'G') {
      const audEntZ = WALK_NODES.Gent.local.z;
      const audCanopy = new THREE.Mesh(
        trackGeo(new THREE.BoxGeometry(3.6, 0.48, 8.6)),
        trackMat(new THREE.MeshStandardMaterial({ color: '#312e81', roughness: 0.42 })),
      );
      audCanopy.position.set(bounds.maxX + 1.4, 4.1, audEntZ);
      audCanopy.castShadow = castShadow;
      group.add(audCanopy);

      [-3.4, 3.4].forEach((zOff) => {
        const pillar = new THREE.Mesh(trackGeo(new THREE.CylinderGeometry(0.18, 0.22, 4.0, 10)), columnMat);
        pillar.position.set(bounds.maxX + 2.7, 2.0, audEntZ + zOff);
        group.add(pillar);
      });

      const audSign = new THREE.Mesh(
        trackGeo(new THREE.BoxGeometry(0.28, 1.65, 6.8)),
        trackMat(
          new THREE.MeshStandardMaterial({
            color: '#ffffff',
            map: textures.auditoriumSignMap,
            emissive: new THREE.Color('#a855f7'),
            emissiveMap: textures.auditoriumSignMap,
            emissiveIntensity: 0.95,
            roughness: 0.3,
          }),
        ),
      );
      audSign.position.set(bounds.maxX + 3.25, 4.65, audEntZ);
      audSign.rotation.y = Math.PI / 2;
      group.add(audSign);

      tagClickable(group, 'spot-stageshow', clickables);
      addLarge3DMarker(
        'spot-stageshow',
        'Stage Show',
        'auditorium',
        cx,
        roofY + 0.1,
        cz,
        '#a855f7',
        1.5,
        5.4,
      );
    }

    scene.add(group);
  }

  // --- Old Academic Block (A) + Courtyard Food Truck Buses & Food Stalls ONLY here ---
  const oldBldg = CAMPUS_BUILDINGS.find((b) => b.id === 'A')!;
  {
    const group = new THREE.Group();
    const ob = oldBldg.boundsLocal;
    const cy = oldBldg.courtyardLocal!;
    const yardMinX = Math.min(...cy.map((p) => p.x));
    const yardMaxX = Math.max(...cy.map((p) => p.x));
    const yardMinZ = Math.min(...cy.map((p) => p.z));
    const yardMaxZ = Math.max(...cy.map((p) => p.z));

    const totalW = ob.maxX - ob.minX;
    const totalD = ob.maxZ - ob.minZ;
    const cx = (ob.minX + ob.maxX) / 2;
    const cz = (ob.minZ + ob.maxZ) / 2;
    const floorH = 3.65;
    const floors = oldBldg.floors;
    const wingH = floors * floorH;
    const plinthH = 0.72;

    const apron = new THREE.Mesh(
      trackGeo(new THREE.BoxGeometry(totalW + 2.8, 0.14, totalD + 2.8)),
      paverMat,
    );
    apron.position.set(cx, 0.07, cz);
    apron.receiveShadow = true;
    group.add(apron);

    // Paved courtyard inside Old Block for Food Stalls & Food Truck Buses
    const yardFloor = new THREE.Mesh(
      trackGeo(new THREE.BoxGeometry(yardMaxX - yardMinX + 2, 0.12, yardMaxZ - yardMinZ + 2)),
      cementPlazaMat,
    );
    yardFloor.position.set((yardMinX + yardMaxX) / 2, 0.09, (yardMinZ + yardMaxZ) / 2);
    yardFloor.receiveShadow = true;
    group.add(yardFloor);

    // Split East Wing around side entrance (Aent) AND South Wing around front exit (Afront) onto the widened Old-New pathway
    const gateHalfOpen = 4.6;
    const gateZ = oldBldg.entranceGateLocal.z;
    const frontExitX = WALK_NODES.Afront.local.x;
    const wings: Array<{ minX: number; maxX: number; minZ: number; maxZ: number }> = [
      { minX: ob.minX, maxX: ob.maxX, minZ: ob.minZ, maxZ: yardMinZ },
      { minX: ob.minX, maxX: Math.max(ob.minX + 2, frontExitX - gateHalfOpen), minZ: yardMaxZ, maxZ: ob.maxZ },
      { minX: Math.min(ob.maxX - 2, frontExitX + gateHalfOpen), maxX: ob.maxX, minZ: yardMaxZ, maxZ: ob.maxZ },
      { minX: ob.minX, maxX: yardMinX, minZ: yardMinZ, maxZ: yardMaxZ },
      { minX: yardMaxX, maxX: ob.maxX, minZ: yardMinZ, maxZ: Math.max(yardMinZ + 2, gateZ - gateHalfOpen) },
      { minX: yardMaxX, maxX: ob.maxX, minZ: Math.min(yardMaxZ - 2, gateZ + gateHalfOpen), maxZ: yardMaxZ },
    ];

    for (const wing of wings) {
      const ww = wing.maxX - wing.minX;
      const wd = wing.maxZ - wing.minZ;
      if (ww < 1 || wd < 1) continue;
      const wx = (wing.minX + wing.maxX) / 2;
      const wz = (wing.minZ + wing.maxZ) / 2;

      const plinth = new THREE.Mesh(
        trackGeo(new THREE.BoxGeometry(ww + 0.4, plinthH, wd + 0.4)),
        plinthMat,
      );
      plinth.position.set(wx, plinthH / 2, wz);
      plinth.castShadow = castShadow;
      plinth.receiveShadow = true;
      group.add(plinth);

      for (let f = 0; f < floors; f++) {
        const yBase = plinthH + f * floorH;
        const wall = new THREE.Mesh(
          trackGeo(new THREE.BoxGeometry(ww, floorH - 0.18, wd)),
          heritageWallMat,
        );
        wall.position.set(wx, yBase + (floorH - 0.18) / 2, wz);
        wall.castShadow = castShadow;
        wall.receiveShadow = true;
        group.add(wall);

        const slab = new THREE.Mesh(
          trackGeo(new THREE.BoxGeometry(ww + 0.4, 0.22, wd + 0.4)),
          trimStoneMat,
        );
        slab.position.set(wx, yBase + floorH - 0.09, wz);
        slab.receiveShadow = true;
        group.add(slab);
      }

      addHippedRoof(group, wx, plinthH + wingH, wz, ww, wd, 3.3, terracottaRoofMat);

      // Realistic Solar Panels on Old Academic Block North & South wing rooftops
      if (ww > 40) {
        const sFrameMat = trackMat(
          new THREE.MeshStandardMaterial({ color: '#cbd5e1', roughness: 0.32, metalness: 0.74 }),
        );
        const sCellMat = trackMat(
          new THREE.MeshStandardMaterial({
            color: '#ffffff',
            map: textures.solarPanelMap,
            emissive: new THREE.Color('#38bdf8'),
            emissiveIntensity: 0.22,
            roughness: 0.16,
            metalness: 0.58,
          }),
        );
        const pW = 5.4;
        const pD = 3.0;
        const cols = 7;
        const startX = wx - ((cols - 1) * (pW + 1.6)) / 2;
        for (let i = 0; i < cols; i++) {
          const rack = new THREE.Group();
          rack.position.set(startX + i * (pW + 1.6), plinthH + wingH + 1.82, wz + wd * 0.18);
          rack.rotation.x = 0.32;
          const sL = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(0.18, 0.65, 0.18)), darkMetalMat);
          sL.position.set(-pW * 0.35, 0.32, 0);
          const sR = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(0.18, 0.65, 0.18)), darkMetalMat);
          sR.position.set(pW * 0.35, 0.32, 0);
          const fr = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(pW, 0.14, pD)), sFrameMat);
          fr.position.y = 0.68;
          const cell = new THREE.Mesh(trackGeo(new THREE.PlaneGeometry(pW - 0.18, pD - 0.18)), sCellMat);
          cell.rotation.x = -Math.PI / 2;
          cell.position.y = 0.76;
          rack.add(sL, sR, fr, cell);
          group.add(rack);
        }
      }
    }

    // Courtyard Colonnade Pillars
    const pillarGeo = trackGeo(new THREE.CylinderGeometry(0.26, 0.3, wingH + 0.2, 10));
    [
      [yardMinX + 0.5, yardMinZ + 0.5],
      [(yardMinX + yardMaxX) / 2, yardMinZ + 0.5],
      [yardMaxX - 0.5, yardMinZ + 0.5],
      [yardMinX + 0.5, yardMaxZ - 0.5],
      [(yardMinX + yardMaxX) / 2, yardMaxZ - 0.5],
      [yardMaxX - 0.5, yardMaxZ - 0.5],
    ].forEach(([px, pz]) => {
      const col = new THREE.Mesh(pillarGeo, columnMat);
      col.position.set(px, plinthH + wingH / 2, pz);
      group.add(col);
    });

    // Overhead bridges above East Side Entry and South Front Exit doorways
    const archBridgeW = ob.maxX - yardMaxX;
    const archBridge = new THREE.Mesh(
      trackGeo(new THREE.BoxGeometry(archBridgeW, floorH * 1.4, gateHalfOpen * 2 + 0.4)),
      heritageWallMat,
    );
    archBridge.position.set((yardMaxX + ob.maxX) / 2, plinthH + wingH - floorH * 0.7, gateZ);
    group.add(archBridge);

    const frontBridgeD = ob.maxZ - yardMaxZ;
    const frontBridge = new THREE.Mesh(
      trackGeo(new THREE.BoxGeometry(gateHalfOpen * 2 + 0.4, floorH * 1.4, frontBridgeD)),
      heritageWallMat,
    );
    frontBridge.position.set(frontExitX, plinthH + wingH - floorH * 0.7, (yardMaxZ + ob.maxZ) / 2);
    group.add(frontBridge);

    // East Portico Canopy
    const porticoX = ob.maxX + 1.8;
    const porticoDeck = new THREE.Mesh(
      trackGeo(new THREE.BoxGeometry(4.0, 0.2, 10.6)),
      plinthMat,
    );
    porticoDeck.position.set(porticoX, 0.1, gateZ);
    porticoDeck.receiveShadow = true;
    group.add(porticoDeck);

    const porticoRoof = new THREE.Mesh(
      trackGeo(new THREE.BoxGeometry(4.4, 0.65, 11.0)),
      terracottaRoofMat,
    );
    porticoRoof.position.set(porticoX, plinthH + floorH * 1.45, gateZ);
    porticoRoof.castShadow = castShadow;
    group.add(porticoRoof);

    const portColGeo = trackGeo(new THREE.CylinderGeometry(0.28, 0.34, floorH * 1.4, 12));
    [-4.2, -1.8, 1.8, 4.2].forEach((zOff) => {
      const col = new THREE.Mesh(portColGeo, columnMat);
      col.position.set(ob.maxX + 3.4, plinthH + (floorH * 1.4) / 2, gateZ + zOff);
      col.castShadow = castShadow;
      group.add(col);
    });
    const rail = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(4.2, 0.55, 10.7)), railingMat);
    rail.position.set(porticoX, plinthH + floorH * 1.45 + 0.55, gateZ);
    group.add(rail);

    tagClickable(group, 'bldg-A', clickables);
    scene.add(group);

    // 2 Composite 3D Food Truck Buses on West Side of Old Building Courtyard
    const truckBaseX = pxToLocal(196, 330).x;
    const ycz = (yardMinZ + yardMaxZ) / 2;
    const truckConfigs: Array<{ x: number; z: number; rotY: number; bodyHex: string; stripeHex: string }> = [
      { x: truckBaseX, z: ycz - 5.2, rotY: 0, bodyHex: '#f97316', stripeHex: '#fef3c7' },
      { x: truckBaseX, z: ycz + 5.2, rotY: Math.PI, bodyHex: '#0ea5e9', stripeHex: '#e0f2fe' },
    ];
    const tireMat = trackMat(new THREE.MeshStandardMaterial({ color: '#111827', roughness: 0.85 }));
    const rimMat = trackMat(new THREE.MeshStandardMaterial({ color: '#e2e8f0', roughness: 0.3, metalness: 0.8 }));
    const glassMat = trackMat(new THREE.MeshStandardMaterial({ color: '#1e293b', roughness: 0.15, metalness: 0.5 }));
    const truckGlowMat = trackMat(
      new THREE.MeshStandardMaterial({
        color: '#fef08a',
        emissive: new THREE.Color('#f59e0b'),
        emissiveIntensity: 1.1,
        roughness: 0.25,
      }),
    );

    truckConfigs.forEach((tc) => {
      const bus = new THREE.Group();
      bus.position.set(tc.x, 0.15, tc.z);
      bus.rotation.y = tc.rotY;

      const bodyMat = trackMat(
        new THREE.MeshStandardMaterial({ color: tc.bodyHex, roughness: 0.42, metalness: 0.18 }),
      );
      const stripeMat = trackMat(new THREE.MeshStandardMaterial({ color: tc.stripeHex, roughness: 0.5 }));

      const hull = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(8.6, 2.8, 3.2)), bodyMat);
      hull.position.y = 1.85;
      hull.castShadow = castShadow;
      bus.add(hull);

      const stripe = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(8.68, 0.44, 3.26)), stripeMat);
      stripe.position.y = 1.15;
      bus.add(stripe);

      const windshield = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(0.16, 1.1, 2.6)), glassMat);
      windshield.position.set(4.32, 2.25, 0);
      bus.add(windshield);

      const counterGlow = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(4.4, 1.15, 0.18)), truckGlowMat);
      counterGlow.position.set(-0.4, 1.95, 1.62);
      bus.add(counterGlow);

      const awning = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(4.8, 0.16, 1.6)), stripeMat);
      awning.position.set(-0.4, 2.72, 2.25);
      awning.rotation.x = 0.26;
      bus.add(awning);

      const wheelGeo = trackGeo(new THREE.CylinderGeometry(0.58, 0.58, 0.4, 16));
      wheelGeo.rotateX(Math.PI / 2);
      const hubGeo = trackGeo(new THREE.CylinderGeometry(0.3, 0.3, 0.44, 12));
      hubGeo.rotateX(Math.PI / 2);
      [
        [-2.6, 1.5],
        [2.6, 1.5],
        [-2.6, -1.5],
        [2.6, -1.5],
      ].forEach(([wx, wz]) => {
        const tire = new THREE.Mesh(wheelGeo, tireMat);
        tire.position.set(wx, 0.58, wz);
        const hub = new THREE.Mesh(hubGeo, rimMat);
        hub.position.set(wx, 0.58, wz);
        bus.add(tire, hub);
      });

      const sign = new THREE.Mesh(
        trackGeo(new THREE.BoxGeometry(4.0, 0.78, 0.22)),
        trackMat(
          new THREE.MeshStandardMaterial({
            color: '#ffffff',
            map: textures.foodSignMap,
            emissive: new THREE.Color('#f59e0b'),
            emissiveMap: textures.foodSignMap,
            emissiveIntensity: 0.75,
          }),
        ),
      );
      sign.position.set(-0.2, 3.65, 0);
      bus.add(sign);

      tagClickable(bus, 'spot-food-trucks', clickables);
      scene.add(bus);
    });

    // Elevated Dais Platform at the Front of Old Academic Block Courtyard (Puppet Show Stage)
    {
      const daisPt = WALK_NODES.puppetStage.local; // pxToLocal(405, 435) - front of academic block near Afront
      const daisGroup = new THREE.Group();
      daisGroup.position.set(daisPt.x, 0.12, daisPt.z);

      const daisSkirtMat = trackMat(new THREE.MeshStandardMaterial({ color: '#7f1d1d', roughness: 0.75 }));
      const daisDeckWoodMat = trackMat(new THREE.MeshStandardMaterial({ color: '#78350f', roughness: 0.55 }));
      const carpetRunnerMat = trackMat(
        new THREE.MeshStandardMaterial({
          color: '#991b1b',
          roughness: 0.82,
        }),
      );
      const curtainMat = trackMat(new THREE.MeshStandardMaterial({ color: '#b91c1c', roughness: 0.68 }));
      const puppetGoldMat = trackMat(
        new THREE.MeshStandardMaterial({
          color: '#fbbf24',
          emissive: new THREE.Color('#f59e0b'),
          emissiveIntensity: 0.85,
          roughness: 0.3,
        }),
      );

      // Raised elevated dais platform (8.8m wide x 1.3m high x 5.8m deep)
      const daisBase = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(8.6, 1.22, 5.6)), daisSkirtMat);
      daisBase.position.y = 0.61;
      daisBase.castShadow = castShadow;
      daisBase.receiveShadow = true;
      daisGroup.add(daisBase);

      const daisDeck = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(9.0, 0.16, 6.0)), daisDeckWoodMat);
      daisDeck.position.y = 1.28;
      daisDeck.castShadow = castShadow;
      daisDeck.receiveShadow = true;
      daisGroup.add(daisDeck);

      // Red carpet runner along the center of the dais
      const carpetRunner = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(3.6, 0.04, 6.0)), carpetRunnerMat);
      carpetRunner.position.y = 1.38;
      carpetRunner.receiveShadow = true;
      daisGroup.add(carpetRunner);

      // Ceremonial stairs facing South (+Z toward front exit Afront)
      for (let s = 0; s < 3; s++) {
        const stairZ = 3.2 + s * 0.45;
        const stairH = (3 - s) * 0.38;
        const stair = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(4.2, stairH, 0.5)), daisDeckWoodMat);
        stair.position.set(0, stairH / 2, stairZ);
        stair.castShadow = castShadow;
        stair.receiveShadow = true;
        daisGroup.add(stair);
      }

      // Open-air puppet theatre proscenium arch & side drapes on the dais
      [-3.0, 3.0].forEach((xOff) => {
        const pillar = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(0.38, 3.6, 0.38)), daisDeckWoodMat);
        pillar.position.set(xOff, 3.08, -1.8);
        pillar.castShadow = castShadow;
        const drape = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(0.95, 3.0, 0.28)), curtainMat);
        drape.position.set(xOff * 0.82, 2.8, -1.6);
        daisGroup.add(pillar, drape);
      });

      const daisBackdrop = new THREE.Mesh(
        trackGeo(new THREE.BoxGeometry(5.8, 2.8, 0.22)),
        trackMat(new THREE.MeshStandardMaterial({ color: '#1e1b4b', roughness: 0.65 })),
      );
      daisBackdrop.position.set(0, 2.7, -2.6);
      daisGroup.add(daisBackdrop);

      const prosceniumBeam = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(6.8, 0.48, 0.45)), daisDeckWoodMat);
      prosceniumBeam.position.set(0, 4.88, -1.8);
      daisGroup.add(prosceniumBeam);

      // Puppet marionettes on the elevated dais stage
      [-1.2, 0, 1.2].forEach((xOff, idx) => {
        const puppetColor = idx === 0 ? '#f43f5e' : idx === 1 ? '#fbbf24' : '#38bdf8';
        const puppetBody = new THREE.Mesh(
          trackGeo(new THREE.ConeGeometry(0.28, 0.9, 8)),
          trackMat(new THREE.MeshStandardMaterial({ color: puppetColor, roughness: 0.45 })),
        );
        puppetBody.position.set(xOff, 1.82, -1.2);
        const puppetHead = new THREE.Mesh(
          trackGeo(new THREE.SphereGeometry(0.2, 10, 10)),
          puppetGoldMat,
        );
        puppetHead.position.set(xOff, 2.36, -1.2);
        daisGroup.add(puppetBody, puppetHead);
      });

      // Puppet Show Signboard
      const puppetSign = new THREE.Mesh(
        trackGeo(new THREE.BoxGeometry(6.2, 1.35, 0.26)),
        trackMat(
          new THREE.MeshStandardMaterial({
            color: '#ffffff',
            map: textures.puppetSignMap,
            emissive: new THREE.Color('#f59e0b'),
            emissiveMap: textures.puppetSignMap,
            emissiveIntensity: 0.9,
            roughness: 0.32,
          }),
        ),
      );
      puppetSign.position.set(0, 5.65, -1.8);
      daisGroup.add(puppetSign);

      tagClickable(daisGroup, 'spot-puppet-show', clickables);
      scene.add(daisGroup);

      addLarge3DMarker(
        'spot-puppet-show',
        'Puppet Show',
        'puppet',
        daisPt.x,
        1.42,
        daisPt.z,
        '#e11d48',
        1.3,
        13.5,
      );
    }

    // 4 Colorful Illuminated Food Stalls MOVED BEHIND onto Courtyard Ground
    const stallCenterPt = pxToLocal(380, 290);
    const awningColors = ['#ef4444', '#f59e0b', '#10b981', '#0ea5e9'];
    const stallOffsets: Array<[number, number, number]> = [
      [-3.8, -5.4, 0],
      [2.6, -5.4, 0],
      [-3.8, 5.4, Math.PI],
      [2.6, 5.4, Math.PI],
    ];
    stallOffsets.forEach(([ox, oz, rotY], idx) => {
      const stall = new THREE.Group();
      stall.position.set(stallCenterPt.x + ox, 0.15, stallCenterPt.z + oz);
      stall.rotation.y = rotY;

      const booth = new THREE.Mesh(
        trackGeo(new THREE.BoxGeometry(4.4, 2.45, 2.8)),
        trackMat(new THREE.MeshStandardMaterial({ color: '#f8fafc', roughness: 0.5 })),
      );
      booth.position.y = 1.22;
      booth.castShadow = castShadow;
      stall.add(booth);

      const windowStrip = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(3.6, 0.9, 0.16)), truckGlowMat);
      windowStrip.position.set(0, 1.38, 1.42);
      stall.add(windowStrip);

      const awning = new THREE.Mesh(
        trackGeo(new THREE.BoxGeometry(4.8, 0.58, 3.6)),
        trackMat(new THREE.MeshStandardMaterial({ color: awningColors[idx], roughness: 0.45 })),
      );
      awning.position.set(0, 2.68, 0.25);
      awning.castShadow = castShadow;
      stall.add(awning);

      tagClickable(stall, 'spot-food-stalls', clickables);
      scene.add(stall);
    });

    const foodSignMesh = new THREE.Mesh(
      trackGeo(new THREE.BoxGeometry(6.8, 1.55, 0.3)),
      trackMat(
        new THREE.MeshStandardMaterial({
          color: '#ffffff',
          map: textures.foodSignMap,
          emissive: new THREE.Color('#fb923c'),
          emissiveMap: textures.foodSignMap,
          emissiveIntensity: 0.85,
          roughness: 0.35,
        }),
      ),
    );
    foodSignMesh.position.set(stallCenterPt.x, 4.4, stallCenterPt.z - 7.5);
    tagClickable(foodSignMesh, 'spot-food-stalls', clickables);
    scene.add(foodSignMesh);

    // Food Stalls marker
    addLarge3DMarker(
      'spot-food-stalls',
      'Food Stalls',
      'food',
      stallCenterPt.x,
      0.2,
      stallCenterPt.z,
      '#f97316',
      1.1,
      15.5,
    );
  }

  // --- Yoga Pavilion (Y) — Between Block B & Block C/D and Behind Football Field ---
  const yoga = CAMPUS_BUILDINGS.find((b) => b.id === 'Y')!;
  {
    const group = new THREE.Group();
    const yb = yoga.boundsLocal;
    const w = yb.maxX - yb.minX;
    const d = yb.maxZ - yb.minZ;
    const cx = (yb.minX + yb.maxX) / 2;
    const cz = (yb.minZ + yb.maxZ) / 2;
    const deckH = 0.85;
    const colH = 4.1;

    const deck = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(w, deckH, d)), plinthMat);
    deck.position.set(cx, deckH / 2, cz);
    deck.castShadow = castShadow;
    deck.receiveShadow = true;
    group.add(deck);

    for (let s = 0; s < 3; s++) {
      const step = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(0.65, 0.24, 5.2)), paverMat);
      step.position.set(yb.minX - 0.9 + s * 0.42, 0.12 + s * 0.22, cz);
      group.add(step);
    }

    const colGeo = trackGeo(new THREE.CylinderGeometry(0.24, 0.28, colH, 10));
    for (let ix = 0; ix < 4; ix++) {
      for (let iz = 0; iz < 4; iz++) {
        if (ix > 0 && ix < 3 && iz > 0 && iz < 3) continue;
        const px = yb.minX + 0.85 + (ix / 3) * (w - 1.7);
        const pz = yb.minZ + 0.85 + (iz / 3) * (d - 1.7);
        const col = new THREE.Mesh(colGeo, columnMat);
        col.position.set(px, deckH + colH / 2, pz);
        col.castShadow = castShadow;
        group.add(col);
      }
    }

    addHippedRoof(group, cx, deckH + colH, cz, w, d, 3.3, yogaRoofMat);

    // 3D Check-In & Registration Desk Counter on the front edge of Yoga Pavilion
    const regDeskBody = new THREE.Mesh(
      trackGeo(new THREE.BoxGeometry(5.8, 1.15, 1.35)),
      trackMat(new THREE.MeshStandardMaterial({ color: '#1e293b', roughness: 0.45, metalness: 0.2 })),
    );
    regDeskBody.position.set(cx, deckH + 0.58, yb.maxZ - 1.75);
    regDeskBody.castShadow = castShadow;
    group.add(regDeskBody);

    const regDeskCounterTop = new THREE.Mesh(
      trackGeo(new THREE.BoxGeometry(6.2, 0.16, 1.7)),
      trackMat(
        new THREE.MeshStandardMaterial({
          color: '#fef3c7',
          emissive: new THREE.Color('#f59e0b'),
          emissiveIntensity: 0.65,
          roughness: 0.3,
        }),
      ),
    );
    regDeskCounterTop.position.set(cx, deckH + 1.22, yb.maxZ - 1.75);
    group.add(regDeskCounterTop);

    const regSignBoard = new THREE.Mesh(
      trackGeo(new THREE.BoxGeometry(5.6, 1.15, 0.2)),
      trackMat(
        new THREE.MeshStandardMaterial({
          color: '#ffffff',
          map: textures.yogaSignMap,
          emissive: new THREE.Color('#fbbf24'),
          emissiveMap: textures.yogaSignMap,
          emissiveIntensity: 0.85,
          roughness: 0.3,
        }),
      ),
    );
    regSignBoard.position.set(cx, deckH + 2.95, yb.maxZ - 0.65);
    group.add(regSignBoard);

    tagClickable(group, 'spot-registration-desk', clickables);
    scene.add(group);

    const yogaMarker = addLarge3DMarker(
      'spot-registration-desk',
      'Registration Desk',
      'service',
      cx - 2.4,
      deckH,
      cz + 1.2,
      '#f59e0b',
      1.35,
      20.5,
      'spot-registration-desk',
      false,
      ['green', 'blue'],
    );
    yogaRegMarkerGroup = yogaMarker.markerGroup;
    yogaRegAnchor = yogaMarker.anchor;
    yogaRegMarkerGroup.visible = currentRouteMode !== 'red';
  }

  // --- Group B (Red) Registration Desk on Old–New Pathway Directly in Front of Simulation Area ---
  {
    const redRegPt = WALK_NODES.regRed.local;
    const redRegGroup = new THREE.Group();
    redRegGroup.position.set(redRegPt.x, 0.12, redRegPt.z);

    const redCanopyMat = trackMat(
      new THREE.MeshStandardMaterial({
        color: '#dc2626',
        emissive: new THREE.Color('#b91c1c'),
        emissiveIntensity: 0.42,
        roughness: 0.36,
      }),
    );
    const kioskFrameMat = trackMat(
      new THREE.MeshStandardMaterial({ color: '#f8fafc', roughness: 0.28, metalness: 0.55 }),
    );
    const counterMat = trackMat(
      new THREE.MeshStandardMaterial({ color: '#ef4444', roughness: 0.38 }),
    );

    const plinth = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(6.6, 0.16, 5.2)), kioskFrameMat);
    plinth.position.y = 0.08;
    plinth.receiveShadow = true;
    redRegGroup.add(plinth);

    [-2.8, 2.8].forEach((xOff) => {
      [-2.1, 2.1].forEach((zOff) => {
        const post = new THREE.Mesh(trackGeo(new THREE.CylinderGeometry(0.12, 0.12, 3.4, 8)), kioskFrameMat);
        post.position.set(xOff, 1.7, zOff);
        post.castShadow = castShadow;
        redRegGroup.add(post);
      });
    });

    const canopyRoof = new THREE.Mesh(trackGeo(new THREE.ConeGeometry(4.6, 1.5, 4)), redCanopyMat);
    canopyRoof.position.y = 4.15;
    canopyRoof.rotation.y = Math.PI / 4;
    canopyRoof.castShadow = castShadow;
    redRegGroup.add(canopyRoof);

    const frontCounter = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(5.2, 1.1, 1.1)), counterMat);
    frontCounter.position.set(0, 0.65, 1.2);
    frontCounter.castShadow = castShadow;
    redRegGroup.add(frontCounter);

    [-1.5, 0, 1.5].forEach((xOff) => {
      const laptop = new THREE.Mesh(
        trackGeo(new THREE.BoxGeometry(0.7, 0.08, 0.5)),
        trackMat(new THREE.MeshStandardMaterial({ color: '#334155', roughness: 0.2, metalness: 0.8 })),
      );
      laptop.position.set(xOff, 1.24, 1.2);
      redRegGroup.add(laptop);
    });

    const signMesh = new THREE.Mesh(
      trackGeo(new THREE.BoxGeometry(5.6, 1.35, 0.22)),
      trackMat(
        new THREE.MeshStandardMaterial({
          color: '#ffffff',
          map: textures.redRegSignMap,
          emissive: new THREE.Color('#f87171'),
          emissiveMap: textures.redRegSignMap,
          emissiveIntensity: 0.9,
          roughness: 0.3,
        }),
      ),
    );
    signMesh.position.set(0, 3.25, 2.15);
    redRegGroup.add(signMesh);

    tagClickable(redRegGroup, 'spot-registration-desk-red', clickables);
    scene.add(redRegGroup);
    redRegKioskGroup = redRegGroup;
    redRegGroup.visible = currentRouteMode === 'red';

    const redMarker = addLarge3DMarker(
      'spot-registration-desk-red',
      'Red Registration Desk',
      'service',
      redRegPt.x,
      0.18,
      redRegPt.z,
      '#dc2626',
      1.4,
      29.5,
      'spot-registration-desk-red',
      false,
      ['red'],
    );
    redRegMarkerGroup = redMarker.markerGroup;
    redRegAnchor = redMarker.anchor;
    redRegMarkerGroup.visible = currentRouteMode === 'red';
  }

  // --- Straight Academic Blocks B, C, D & New Block (G, front-right of Old Block) ---
  // Note: 3 entrance gate structures near New Academic Block & Old Academic Block intentionally removed.
  for (const b of CAMPUS_BUILDINGS) {
    if (b.id === 'A' || b.id === 'Y') continue;
    buildStraightRectangularBlock(b.id, b.boundsLocal, b.floors, {
      isModern: b.id === 'G',
    });
  }

  // ---------------------------------------------------------------------------
  // 6. Art Gallery Walk (Right Path Beside Yoga Pavilion + Upper Bamboo Forest Half of Central Garden)
  // ---------------------------------------------------------------------------
  {
    const artWoodMat = trackMat(new THREE.MeshStandardMaterial({ color: '#78350f', roughness: 0.7 }));
    const easelGoldMat = trackMat(
      new THREE.MeshStandardMaterial({
        color: '#f59e0b',
        emissive: new THREE.Color('#f59e0b'),
        emissiveIntensity: 0.65,
        roughness: 0.3,
        metalness: 0.65,
      }),
    );
    const galleryArchMat = trackMat(
      new THREE.MeshStandardMaterial({ color: '#475569', roughness: 0.4, metalness: 0.65 }),
    );
    const galleryNeonMat = trackMat(
      new THREE.MeshStandardMaterial({
        color: '#f9a8d4',
        emissive: new THREE.Color('#ec4899'),
        emissiveIntensity: 1.35,
        roughness: 0.25,
      }),
    );

    const yR = WALK_NODES.yogaRightMid.local.x;
    const yNorthZ = WALK_NODES.yogaRightNorth.local.z;
    const yMidZ = WALK_NODES.yogaRightMid.local.z;
    const yogaB = CAMPUS_BUILDINGS.find((b) => b.id === 'Y')!.boundsLocal;

    // Entire red carpet removed; Art Gallery Walk runs continuously from Yoga Pavilion right path -> Garden Entrance -> Bamboo Forest
    const bambooRightMidPt = WALK_NODES.bambooRightMid.local;
    const bambooMidX = (GARDEN_UPPER_BAMBOO_BOUNDS.minX + GARDEN_UPPER_BAMBOO_BOUNDS.maxX) / 2;
    const bambooMidZ = (GARDEN_UPPER_BAMBOO_BOUNDS.minZ + GARDEN_UPPER_BAMBOO_BOUNDS.maxZ) / 2;
    const artWalkPt = WALK_NODES.artWalk.local;

    // Dedicated Gallery Lighting Pools along the full Yoga Pavilion -> Garden Entrance -> Bamboo Forest walk
    const galleryLightR = new THREE.PointLight('#f472b6', 38, 42, 1.4);
    galleryLightR.position.set(yR + 1.0, 6.2, yMidZ);
    registerNightLight(galleryLightR, 38);

    const galleryLightCorridor = new THREE.PointLight('#f472b6', 36, 44, 1.4);
    galleryLightCorridor.position.set((bambooRightMidPt.x + artWalkPt.x) / 2, 6.2, yNorthZ);
    registerNightLight(galleryLightCorridor, 36);

    const galleryLightBamboo = new THREE.PointLight('#f472b6', 38, 44, 1.4);
    galleryLightBamboo.position.set(bambooMidX, 6.4, bambooMidZ);
    registerNightLight(galleryLightBamboo, 38);

    // Overhead walk-through gate arches starting from Yoga Pavilion right path through the north corridor removed per user request.

    const bambooEaselCoords: Array<[number, number, number]> = [
      [bambooMidX - 3.6, bambooMidZ - 6.0, Math.PI / 2],
      [bambooMidX - 3.6, bambooMidZ, Math.PI / 2],
      [bambooMidX - 3.6, bambooMidZ + 6.0, Math.PI / 2],
      [bambooMidX + 3.8, bambooMidZ - 6.0, -Math.PI / 2],
      [bambooMidX + 3.8, bambooMidZ, -Math.PI / 2],
      [bambooMidX + 3.8, bambooMidZ + 6.0, -Math.PI / 2],
    ];

    const easelPlacements: Array<{ x: number; z: number; rotY: number; yBase?: number }> = [
      // Open Right-Side Art Gallery Walk beside Yoga Pavilion (Registration Desk)
      { x: yogaB.maxX + 1.9, z: yNorthZ + 4.0, rotY: Math.PI / 2 },
      { x: yogaB.maxX + 1.9, z: yMidZ - 3.6, rotY: Math.PI / 2 },
      { x: yogaB.maxX + 1.9, z: yMidZ + 2.4, rotY: Math.PI / 2 },
      { x: yogaB.maxX + 1.9, z: yMidZ + 8.8, rotY: Math.PI / 2 },
      { x: yR + 4.0, z: yNorthZ + 4.8, rotY: -Math.PI / 2 },
      { x: yR + 4.0, z: yMidZ - 3.0, rotY: -Math.PI / 2 },
      { x: yR + 4.0, z: yMidZ + 3.2, rotY: -Math.PI / 2 },
      { x: yR + 4.0, z: yMidZ + 9.2, rotY: -Math.PI / 2 },
      // Continuous North Corridor from Yoga Pavilion right corner all the way to Bamboo Garden Entrance
      { x: pxToLocal(1418, 362).x, z: yNorthZ - 3.5, rotY: 0 },
      { x: pxToLocal(1374, 362).x, z: yNorthZ - 3.5, rotY: 0 },
      { x: pxToLocal(1330, 362).x, z: yNorthZ - 3.5, rotY: 0 },
      { x: pxToLocal(1284, 362).x, z: yNorthZ - 3.5, rotY: 0 },
      { x: pxToLocal(1234, 362).x, z: yNorthZ - 3.5, rotY: 0 },
      { x: pxToLocal(1184, 362).x, z: yNorthZ - 3.5, rotY: 0 },
      { x: pxToLocal(1134, 362).x, z: yNorthZ - 3.5, rotY: 0 },
      { x: pxToLocal(1084, 362).x, z: yNorthZ - 3.5, rotY: 0 },
      { x: pxToLocal(1405, 362).x, z: yNorthZ + 3.3, rotY: Math.PI },
      { x: pxToLocal(1365, 362).x, z: yNorthZ + 3.3, rotY: Math.PI },
      { x: pxToLocal(1325, 362).x, z: yNorthZ + 3.3, rotY: Math.PI },
      // Bamboo Forest Gallery Easels (strictly inside Left Bamboo half, never in Right Wetland)
      ...bambooEaselCoords.map(([x, z, rotY]) => ({ x, z, rotY, yBase: 0.84 })),
    ];

    easelPlacements.forEach((ep, idx) => {
      const easel = new THREE.Group();
      easel.position.set(ep.x, ep.yBase ?? 0.08, ep.z);
      easel.rotation.y = ep.rotY;

      const legL = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(0.14, 2.9, 0.14)), artWoodMat);
      legL.position.set(-0.65, 1.4, 0);
      legL.rotation.z = -0.14;
      const legR = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(0.14, 2.9, 0.14)), artWoodMat);
      legR.position.set(0.65, 1.4, 0);
      legR.rotation.z = 0.14;
      const tray = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(2.25, 0.16, 0.38)), easelGoldMat);
      tray.position.set(0, 1.22, 0.14);

      const artMat = trackMat(
        new THREE.MeshStandardMaterial({
          color: '#ffffff',
          map: textures.artGalleryMaps[idx % textures.artGalleryMaps.length],
          emissive: new THREE.Color('#ffffff'),
          emissiveMap: textures.artGalleryMaps[idx % textures.artGalleryMaps.length],
          emissiveIntensity: 0.58,
          roughness: 0.38,
        }),
      );
      const canvasFrame = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(2.1, 1.75, 0.16)), artMat);
      canvasFrame.position.set(0, 2.15, 0.12);
      canvasFrame.castShadow = castShadow;

      easel.add(legL, legR, tray, canvasFrame);
      tagClickable(easel, 'spot-art-gallery', clickables);
      scene.add(easel);
    });

    // Illuminated Sculpture Pedestals along open right Art Gallery Walk -> Garden Entrance -> Bamboo Forest
    [
      [yR, yNorthZ + 1.8, 0.62],
      [yR + 4.1, yMidZ + 0.2, 0.62],
      [yR + 4.1, yMidZ + 6.4, 0.62],
      [pxToLocal(1352, 362).x, yNorthZ + 2.8, 0.62],
      [artWalkPt.x + 2.8, yNorthZ - 2.6, 0.62],
      [bambooMidX, bambooMidZ - 3.2, 1.38],
      [bambooMidX, bambooMidZ + 3.2, 1.38],
    ].forEach(([sx, sz, yBase], idx) => {
      const plinth = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(1.4, 1.2, 1.4)), trimStoneMat);
      plinth.position.set(sx, yBase, sz);
      plinth.castShadow = castShadow;
      const sculpture = new THREE.Mesh(
        trackGeo(new THREE.TorusKnotGeometry(0.62, 0.18, 36, 8)),
        idx % 2 === 0 ? easelGoldMat : galleryArchMat,
      );
      sculpture.position.set(sx, yBase + 1.38, sz);
      sculpture.castShadow = castShadow;
      tagClickable(plinth, 'spot-art-gallery', clickables);
      tagClickable(sculpture, 'spot-art-gallery', clickables);
      scene.add(plinth, sculpture);
    });

    // Illuminated 3D directional arrow ONLY toward the open right Art Gallery Walk beside Yoga Pavilion
    const dirSign = 1;
    const span = Math.abs(yR + 0.6 - (yogaB.maxX + 0.1));
    const shaftLen = Math.max(2.4, span - 1.25);
    const arrowGroup = new THREE.Group();
    arrowGroup.position.set(yogaB.maxX + 0.1, 0.1, yMidZ);

    const anchorPost = new THREE.Mesh(
      trackGeo(new THREE.CylinderGeometry(0.16, 0.2, 3.1, 10)),
      darkMetalMat,
    );
    anchorPost.position.set(0, 1.55, 0);
    anchorPost.castShadow = castShadow;
    arrowGroup.add(anchorPost);

    const shaft = new THREE.Mesh(
      trackGeo(new THREE.BoxGeometry(shaftLen, 0.38, 0.78)),
      galleryNeonMat,
    );
    shaft.position.set(dirSign * (shaftLen / 2), 3.15, 0);
    shaft.castShadow = castShadow;
    arrowGroup.add(shaft);

    const head = new THREE.Mesh(
      trackGeo(new THREE.ConeGeometry(1.15, 1.75, 4)),
      galleryNeonMat,
    );
    head.rotation.z = -Math.PI / 2;
    head.rotation.x = Math.PI / 4;
    head.position.set(dirSign * (shaftLen + 0.75), 3.15, 0);
    head.castShadow = castShadow;
    arrowGroup.add(head);

    tagClickable(arrowGroup, 'spot-art-gallery', clickables);
    scene.add(arrowGroup);

    // Highlight ring on Yoga Pavilion right path opening (no duplicate floating label overlapping Registration Desk)
    const agPos = WALK_NODES.yogaRightMid.local;
    const yogaPathGlow = new THREE.Mesh(
      trackGeo(new THREE.RingGeometry(1.4, 1.9, 28)),
      trackMat(
        new THREE.MeshBasicMaterial({
          color: '#ec4899',
          transparent: true,
          opacity: 0.75,
          side: THREE.DoubleSide,
        }),
      ),
    );
    yogaPathGlow.rotation.x = -Math.PI / 2;
    yogaPathGlow.position.set(agPos.x + 0.5, 0.24, agPos.z);
    tagClickable(yogaPathGlow, 'spot-art-gallery', clickables);
    scene.add(yogaPathGlow);

    // Single clear Art Gallery Walk marker centered over the Upper Bamboo Forest Half of Central Garden
    addLarge3DMarker(
      'spot-art-gallery',
      'Art Gallery Walk',
      'art',
      ART_GALLERY_GARDEN_LOCAL.x,
      0.55,
      ART_GALLERY_GARDEN_LOCAL.z,
      '#ec4899',
      1.9,
      11.0,
    );
  }

  // ---------------------------------------------------------------------------
  // 7. Lengthened Basketball Court = Thrift Store (Direct Path from Old Block, ZERO Glass Arches)
  // ---------------------------------------------------------------------------
  const courtZone = CAMPUS_ZONES.find((z) => z.kind === 'court')!;
  {
    const cb = courtZone.boundsLocal;
    const cw = cb.maxX - cb.minX;
    const cd = cb.maxZ - cb.minZ;
    const ccx = (cb.minX + cb.maxX) / 2;
    const ccz = (cb.minZ + cb.maxZ) / 2;

    const courtGroup = new THREE.Group();
    const courtMat = trackMat(
      new THREE.MeshStandardMaterial({
        color: '#b8c4d4',
        map: textures.courtMap,
        roughness: 0.68,
        metalness: 0.04,
        polygonOffset: true,
        polygonOffsetFactor: -2,
        polygonOffsetUnits: -2,
      }),
    );
    const courtBase = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(cw + 1.0, 0.16, cd + 1.0)), curbMat);
    courtBase.position.set(ccx, 0.08, ccz);
    courtBase.receiveShadow = true;
    courtGroup.add(courtBase);

    const courtSurface = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(cw, 0.06, cd)), courtMat);
    courtSurface.position.set(ccx, 0.21, ccz);
    courtSurface.receiveShadow = true;
    courtGroup.add(courtSurface);

    const backboardMat = trackMat(
      new THREE.MeshStandardMaterial({ color: '#e2e8f0', roughness: 0.3, metalness: 0.1 }),
    );
    const rimMat = trackMat(
      new THREE.MeshStandardMaterial({ color: '#ea580c', roughness: 0.35, metalness: 0.6 }),
    );
    const netMat = trackMat(
      new THREE.MeshStandardMaterial({ color: '#cbd5e1', roughness: 0.75, wireframe: true }),
    );
    [-1, 1].forEach((dir) => {
      const hoop = new THREE.Group();
      hoop.position.set(ccx + dir * (cw / 2 - 0.7), 0.24, ccz);
      if (dir === -1) hoop.rotation.y = Math.PI;

      const pole = new THREE.Mesh(trackGeo(new THREE.CylinderGeometry(0.12, 0.15, 3.8, 8)), darkMetalMat);
      pole.position.set(0.42, 1.9, 0);
      pole.castShadow = castShadow;
      const arm = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(1.2, 0.13, 0.13)), darkMetalMat);
      arm.position.set(-0.1, 3.45, 0);
      const board = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(0.12, 1.15, 1.85)), backboardMat);
      board.position.set(-0.66, 3.5, 0);
      const rim = new THREE.Mesh(trackGeo(new THREE.TorusGeometry(0.28, 0.035, 8, 18)), rimMat);
      rim.rotation.x = Math.PI / 2;
      rim.position.set(-0.98, 3.22, 0);
      const net = new THREE.Mesh(trackGeo(new THREE.CylinderGeometry(0.26, 0.15, 0.48, 10, 1, true)), netMat);
      net.position.set(-0.98, 2.98, 0);
      hoop.add(pole, arm, board, rim, net);
      courtGroup.add(hoop);
    });

    // Thrift Store pop-up canopies & glowing counters arranged inside the lengthened Basketball Court
    const thriftAwningMat = trackMat(
      new THREE.MeshStandardMaterial({ color: '#0d9488', roughness: 0.45 }),
    );
    const thriftGlowMat = trackMat(
      new THREE.MeshStandardMaterial({
        color: '#99f6e4',
        emissive: new THREE.Color('#14b8a6'),
        emissiveIntensity: 1.05,
        roughness: 0.25,
      }),
    );
    [-12, -4, 4, 12].forEach((xOff) => {
      const booth = new THREE.Group();
      booth.position.set(ccx + xOff, 0.24, ccz - cd * 0.24);
      const table = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(4.8, 1.35, 2.2)), darkMetalMat);
      table.position.y = 0.68;
      table.castShadow = castShadow;
      const glow = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(4.1, 0.45, 2.28)), thriftGlowMat);
      glow.position.y = 1.0;
      const canopy = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(5.2, 0.38, 3.0)), thriftAwningMat);
      canopy.position.y = 2.65;
      canopy.castShadow = castShadow;
      [-2.2, 2.2].forEach((px) => {
        const post = new THREE.Mesh(trackGeo(new THREE.CylinderGeometry(0.08, 0.08, 2.6, 6)), darkMetalMat);
        post.position.set(px, 1.3, 1.2);
        booth.add(post);
      });
      booth.add(table, glow, canopy);
      courtGroup.add(booth);
    });

    const thriftSign = new THREE.Mesh(
      trackGeo(new THREE.BoxGeometry(8.2, 1.65, 0.24)),
      trackMat(
        new THREE.MeshStandardMaterial({
          color: '#ffffff',
          map: textures.thriftSignMap,
          emissive: new THREE.Color('#2dd4bf'),
          emissiveMap: textures.thriftSignMap,
          emissiveIntensity: 0.9,
          roughness: 0.35,
        }),
      ),
    );
    thriftSign.position.set(ccx, 3.85, ccz - cd * 0.24);
    courtGroup.add(thriftSign);

    tagClickable(courtGroup, 'spot-thrift-store', clickables);
    scene.add(courtGroup);

    addLarge3DMarker(
      'spot-thrift-store',
      'Thrift Store',
      'thrift',
      ccx + 9.0,
      0.2,
      ccz - 1.5,
      '#14b8a6',
      0.8,
      14.5,
    );
  }

  // ---------------------------------------------------------------------------
  // 8. Football Field, 4 Floodlight Towers & Zephyr 2026 Confluence Stage
  // ---------------------------------------------------------------------------
  const nightBulbMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: '#fffbeb',
      emissive: new THREE.Color('#fbbf24'),
      emissiveIntensity: 2.2,
      roughness: 0.2,
    }),
  );
  const floodHeadMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: '#f8fafc',
      emissive: new THREE.Color('#e0f2fe'),
      emissiveIntensity: 2.6,
      roughness: 0.15,
    }),
  );
  const stageSpotMat = trackMat(
    new THREE.MeshBasicMaterial({
      color: '#c084fc',
      transparent: true,
      opacity: 0.2,
      depthWrite: false,
      side: THREE.DoubleSide,
    }),
  );

  {
    const pb = pitchZone.boundsLocal;
    const pw = pb.maxX - pb.minX;
    const pd = pb.maxZ - pb.minZ;

    const pitchGroup = new THREE.Group();
    const turfMat = trackMat(
      new THREE.MeshStandardMaterial({
        color: '#ffffff',
        map: textures.pitchMap,
        roughness: 0.78,
        metalness: 0.02,
        polygonOffset: true,
        polygonOffsetFactor: -2,
        polygonOffsetUnits: -2,
      }),
    );
    const pitchCurb = new THREE.Mesh(
      trackGeo(new THREE.BoxGeometry(pw + 2.8, 0.1, pd + 2.8)),
      curbMat,
    );
    pitchCurb.position.set(pitchCX, 0.05, pitchCZ);
    pitchCurb.receiveShadow = true;
    pitchGroup.add(pitchCurb);

    const turf = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(pw, 0.14, pd)), turfMat);
    turf.position.set(pitchCX, 0.13, pitchCZ);
    turf.receiveShadow = true;
    pitchGroup.add(turf);

    // Goalposts West & East (standing cleanly on turf top y = 0.20, zero Stage overlap)
    const goalMat = trackMat(new THREE.MeshStandardMaterial({ color: '#ffffff', roughness: 0.3 }));
    const postGeo = trackGeo(new THREE.CylinderGeometry(0.11, 0.11, 2.7, 8));
    const barGeo = trackGeo(new THREE.CylinderGeometry(0.11, 0.11, 7.6, 8));
    barGeo.rotateX(Math.PI / 2);
    [-1, 1].forEach((side) => {
      const gx = pitchCX + side * (pw / 2 - 2.1);
      const p1 = new THREE.Mesh(postGeo, goalMat);
      p1.position.set(gx, 1.55, pitchCZ - 3.8);
      const p2 = new THREE.Mesh(postGeo, goalMat);
      p2.position.set(gx, 1.55, pitchCZ + 3.8);
      const bar = new THREE.Mesh(barGeo, goalMat);
      bar.position.set(gx, 2.85, pitchCZ);
      pitchGroup.add(p1, p2, bar);
    });

    // 4 Corner Stadium Floodlight Towers (mounted on outer pitch curb, never clipping the green field)
    const towerCorners: Array<[number, number, number]> = [
      [pb.minX - 0.85, pb.minZ - 0.85, Math.atan2(pitchCX - pb.minX, pitchCZ - pb.minZ)],
      [pb.maxX + 0.85, pb.minZ - 0.85, Math.atan2(pitchCX - pb.maxX, pitchCZ - pb.minZ)],
      [pb.minX - 0.85, pb.maxZ + 0.85, Math.atan2(pitchCX - pb.minX, pitchCZ - pb.maxZ)],
      [pb.maxX + 0.85, pb.maxZ + 0.85, Math.atan2(pitchCX - pb.maxX, pitchCZ - pb.maxZ)],
    ];
    towerCorners.forEach(([tx, tz, rotY]) => {
      const tower = new THREE.Group();
      tower.position.set(tx, 0.1, tz);
      tower.rotation.y = rotY;

      const mast = new THREE.Mesh(trackGeo(new THREE.CylinderGeometry(0.24, 0.4, 15.5, 10)), darkMetalMat);
      mast.position.y = 7.75;
      mast.castShadow = castShadow;
      tower.add(mast);

      const bank = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(3.4, 1.45, 0.85)), darkMetalMat);
      bank.position.set(0, 15.6, 0.4);
      bank.rotation.x = 0.45;
      tower.add(bank);

      const panel = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(3.15, 1.25, 0.16)), floodHeadMat);
      panel.position.set(0, 15.42, 0.78);
      panel.rotation.x = 0.45;
      tower.add(panel);

      pitchGroup.add(tower);
    });

    // Perimeter Festoon Light Poles & Warm Bulbs along outer pitch curb (never overlapping turf)
    const poleCoords: Array<[number, number]> = [
      [pb.minX - 0.7, pb.minZ + 9],
      [pitchCX, pb.minZ - 0.7],
      [pb.maxX + 0.7, pb.minZ + 9],
      [pb.maxX + 0.7, pitchCZ],
      [pb.maxX + 0.7, pb.maxZ - 9],
      [pitchCX, pb.maxZ + 0.7],
      [pb.minX - 0.7, pb.maxZ - 9],
    ];
    const poleGeo = trackGeo(new THREE.CylinderGeometry(0.1, 0.14, 6.4, 8));
    const poleInst = new THREE.InstancedMesh(poleGeo, darkMetalMat, poleCoords.length);
    const dummy = new THREE.Object3D();
    poleCoords.forEach(([x, z], idx) => {
      dummy.position.set(x, 3.2, z);
      dummy.updateMatrix();
      poleInst.setMatrixAt(idx, dummy.matrix);
    });
    poleInst.instanceMatrix.needsUpdate = true;
    poleInst.computeBoundingSphere();
    pitchGroup.add(poleInst);

    const bulbCoords: THREE.Vector3[] = [];
    for (let i = 0; i < poleCoords.length; i++) {
      const a = poleCoords[i];
      const b = poleCoords[(i + 1) % poleCoords.length];
      for (let s = 0; s < 4; s++) {
        const t = s / 4;
        const sag = Math.sin(t * Math.PI) * 0.4;
        bulbCoords.push(
          new THREE.Vector3(a[0] + (b[0] - a[0]) * t, 6.3 - sag, a[1] + (b[1] - a[1]) * t),
        );
      }
    }
    const bulbGeo = trackGeo(new THREE.SphereGeometry(0.28, 8, 8));
    const bulbInst = new THREE.InstancedMesh(bulbGeo, nightBulbMat, bulbCoords.length);
    bulbCoords.forEach((pos, idx) => {
      dummy.position.copy(pos);
      dummy.updateMatrix();
      bulbInst.setMatrixAt(idx, dummy.matrix);
    });
    bulbInst.instanceMatrix.needsUpdate = true;
    bulbInst.computeBoundingSphere();
    pitchGroup.add(bulbInst);

    tagClickable(pitchGroup, 'spot-ensemble', clickables);
    scene.add(pitchGroup);

    // Zephyr 2026 Ensemble Festival Main Stage (centered right at midfield of Football Field, facing East +X toward Main Gate)
    const sb = stageZone.boundsLocal;
    const sw = 22.0; // Stage front width (spans North-South along World Z once rotated +90 deg)
    const sd = 12.0; // Stage depth (spans East-West along World X once rotated +90 deg)
    const scx = (sb.minX + sb.maxX) / 2;
    const scz = (sb.minZ + sb.maxZ) / 2;

    const stageGroup = new THREE.Group();
    stageGroup.position.set(scx, 0.20, scz); // Grounded flush on turf top (y = 0.20)
    stageGroup.rotation.y = Math.PI / 2; // Rotate local +Z front (thrust, stairs, marquee) to face East (+X, Main Gate)

    const aluminumTrussMat = trackMat(
      new THREE.MeshStandardMaterial({
        color: '#cbd5e1',
        roughness: 0.26,
        metalness: 0.85,
      }),
    );
    const stageSkirtMat = trackMat(
      new THREE.MeshStandardMaterial({
        color: '#0b101d',
        roughness: 0.92,
        metalness: 0.05,
      }),
    );
    const stageFloorMat = trackMat(
      new THREE.MeshStandardMaterial({
        color: '#1e2433',
        roughness: 0.54,
        metalness: 0.10,
      }),
    );
    const stageCanopyMat = trackMat(
      new THREE.MeshStandardMaterial({
        color: '#111827',
        roughness: 0.86,
        metalness: 0.08,
      }),
    );
    const speakerBoxMat = trackMat(
      new THREE.MeshStandardMaterial({
        color: '#11131a',
        roughness: 0.78,
        metalness: 0.14,
      }),
    );
    const brassCymbalMat = trackMat(
      new THREE.MeshStandardMaterial({
        color: '#fbbf24',
        roughness: 0.18,
        metalness: 0.88,
      }),
    );
    const amberLedMat = trackMat(
      new THREE.MeshStandardMaterial({
        color: '#fef08a',
        emissive: new THREE.Color('#f59e0b'),
        emissiveIntensity: 1.55,
        roughness: 0.2,
      }),
    );
    const cyanLedMat = trackMat(
      new THREE.MeshStandardMaterial({
        color: '#e0f2fe',
        emissive: new THREE.Color('#38bdf8'),
        emissiveIntensity: 1.45,
        roughness: 0.2,
      }),
    );
    const magentaLedMat = trackMat(
      new THREE.MeshStandardMaterial({
        color: '#fae8ff',
        emissive: new THREE.Color('#e879f9'),
        emissiveIntensity: 1.5,
        roughness: 0.2,
      }),
    );

    const deckH = 1.75; // Top of deck at y = 1.97 (relative y = 1.87)

    // 1. Grounded Substructure Pad, Pleated Skirting, Scaffolding Legs & Main Performance Deck
    const baseMat = new THREE.Mesh(
      trackGeo(new THREE.BoxGeometry(sw + 1.4, 0.10, sd + 1.4)),
      stageSkirtMat,
    );
    baseMat.position.set(0, 0.05, 0);
    baseMat.receiveShadow = true;
    stageGroup.add(baseMat);

    const skirt = new THREE.Mesh(
      trackGeo(new THREE.BoxGeometry(sw - 0.5, deckH - 0.1, sd - 0.5)),
      stageSkirtMat,
    );
    skirt.position.set(0, (deckH - 0.1) / 2, 0);
    skirt.castShadow = castShadow;
    skirt.receiveShadow = true;
    stageGroup.add(skirt);

    const deck = new THREE.Mesh(
      trackGeo(new THREE.BoxGeometry(sw + 0.3, 0.24, sd + 0.3)),
      stageFloorMat,
    );
    deck.position.set(0, deckH, 0);
    deck.castShadow = castShadow;
    deck.receiveShadow = true;
    stageGroup.add(deck);

    // Front & side illuminated amber stage apron trim
    const frontApronTrim = new THREE.Mesh(
      trackGeo(new THREE.BoxGeometry(sw + 0.38, 0.14, 0.16)),
      amberLedMat,
    );
    frontApronTrim.position.set(0, deckH, sd / 2 + 0.16);
    stageGroup.add(frontApronTrim);

    // 2. Central Front Thrust Runway / Catwalk (+Z toward midfield audience)
    const thrustW = 5.6;
    const thrustD = 4.8;
    const thrustCenterZ = sd / 2 + thrustD / 2;

    const thrustSkirt = new THREE.Mesh(
      trackGeo(new THREE.BoxGeometry(thrustW - 0.4, deckH - 0.1, thrustD - 0.2)),
      stageSkirtMat,
    );
    thrustSkirt.position.set(0, (deckH - 0.1) / 2, thrustCenterZ);
    thrustSkirt.castShadow = castShadow;
    thrustSkirt.receiveShadow = true;
    stageGroup.add(thrustSkirt);

    const thrustDeck = new THREE.Mesh(
      trackGeo(new THREE.BoxGeometry(thrustW, 0.24, thrustD)),
      stageFloorMat,
    );
    thrustDeck.position.set(0, deckH, thrustCenterZ);
    thrustDeck.castShadow = castShadow;
    thrustDeck.receiveShadow = true;
    stageGroup.add(thrustDeck);

    // Thrust perimeter neon runner bars
    const thrustFrontTrim = new THREE.Mesh(
      trackGeo(new THREE.BoxGeometry(thrustW + 0.12, 0.14, 0.14)),
      cyanLedMat,
    );
    thrustFrontTrim.position.set(0, deckH, sd / 2 + thrustD + 0.02);
    stageGroup.add(thrustFrontTrim);
    [-1, 1].forEach((side) => {
      const sideTrim = new THREE.Mesh(
        trackGeo(new THREE.BoxGeometry(0.14, 0.14, thrustD)),
        cyanLedMat,
      );
      sideTrim.position.set(side * (thrustW / 2 + 0.02), deckH, thrustCenterZ);
      stageGroup.add(sideTrim);
    });

    // 3. Twin Stepped Front Staircases with Handrails flanking the Thrust Runway
    const stairStepCount = 5;
    const stairRun = 2.6;
    const stairW = 2.4;
    const stepH = deckH / stairStepCount;
    const stepD = stairRun / stairStepCount;
    [-1, 1].forEach((side) => {
      const sx = side * (thrustW / 2 + 2.3);
      for (let s = 0; s < stairStepCount; s++) {
        const hTop = (stairStepCount - s) * stepH;
        const stepZ = sd / 2 + 0.15 + (s + 0.5) * stepD;
        const tread = new THREE.Mesh(
          trackGeo(new THREE.BoxGeometry(stairW, hTop, stepD + 0.02)),
          stageFloorMat,
        );
        tread.position.set(sx, hTop / 2, stepZ);
        tread.castShadow = castShadow;
        tread.receiveShadow = true;
        stageGroup.add(tread);

        const nosing = new THREE.Mesh(
          trackGeo(new THREE.BoxGeometry(stairW + 0.04, 0.06, 0.07)),
          amberLedMat,
        );
        nosing.position.set(sx, hTop + 0.01, stepZ + stepD / 2);
        stageGroup.add(nosing);
      }

      // Stair handrails
      [-stairW / 2 + 0.08, stairW / 2 - 0.08].forEach((hxOff) => {
        const postTop = new THREE.Mesh(
          trackGeo(new THREE.CylinderGeometry(0.05, 0.05, 0.95, 8)),
          aluminumTrussMat,
        );
        postTop.position.set(sx + hxOff, deckH + 0.47, sd / 2 + 0.25);
        const postBot = new THREE.Mesh(
          trackGeo(new THREE.CylinderGeometry(0.05, 0.05, 0.95, 8)),
          aluminumTrussMat,
        );
        postBot.position.set(sx + hxOff, stepH + 0.47, sd / 2 + stairRun);
        const railLen = Math.hypot(stairRun - 0.25, deckH - stepH);
        const railAngle = Math.atan2(deckH - stepH, stairRun - 0.25);
        const rail = new THREE.Mesh(
          trackGeo(new THREE.CylinderGeometry(0.045, 0.045, railLen, 8)),
          aluminumTrussMat,
        );
        rail.position.set(
          sx + hxOff,
          (deckH + stepH) / 2 + 0.92,
          sd / 2 + 0.25 + (stairRun - 0.25) / 2,
        );
        rail.rotation.x = Math.PI / 2 + railAngle;
        stageGroup.add(postTop, postBot, rail);
      });
    });

    // 4. Upstage Elevated Band/Drum Riser + Live Performance Gear (Drums, Synth, Amps, Mics, Wedge Monitors)
    const deckTopY = deckH + 0.12;
    const riserH = 0.56;
    const riser = new THREE.Mesh(
      trackGeo(new THREE.BoxGeometry(7.6, riserH, 3.2)),
      stageSkirtMat,
    );
    riser.position.set(0, deckTopY + riserH / 2, -2.1);
    riser.castShadow = castShadow;
    riser.receiveShadow = true;
    stageGroup.add(riser);

    const riserTop = new THREE.Mesh(
      trackGeo(new THREE.BoxGeometry(7.7, 0.08, 3.3)),
      stageFloorMat,
    );
    riserTop.position.set(0, deckTopY + riserH, -2.1);
    stageGroup.add(riserTop);

    const riserTrim = new THREE.Mesh(
      trackGeo(new THREE.BoxGeometry(7.72, 0.08, 0.09)),
      magentaLedMat,
    );
    riserTrim.position.set(0, deckTopY + riserH, -0.45);
    stageGroup.add(riserTrim);

    const riserTopY = deckTopY + riserH + 0.04;
    // Drum Kit on Riser Center
    const kick = new THREE.Mesh(
      trackGeo(new THREE.CylinderGeometry(0.55, 0.55, 0.58, 18)),
      speakerBoxMat,
    );
    kick.rotation.x = Math.PI / 2;
    kick.position.set(0, riserTopY + 0.55, -2.0);
    const kickHead = new THREE.Mesh(
      trackGeo(new THREE.CylinderGeometry(0.49, 0.49, 0.60, 18)),
      trackMat(new THREE.MeshStandardMaterial({ color: '#f8fafc', roughness: 0.4 })),
    );
    kickHead.rotation.x = Math.PI / 2;
    kickHead.position.set(0, riserTopY + 0.55, -2.0);
    stageGroup.add(kick, kickHead);

    [-0.95, 0.95].forEach((cxOff) => {
      const stand = new THREE.Mesh(
        trackGeo(new THREE.CylinderGeometry(0.03, 0.04, 1.45, 8)),
        aluminumTrussMat,
      );
      stand.position.set(cxOff, riserTopY + 0.72, -1.9);
      const cymbal = new THREE.Mesh(
        trackGeo(new THREE.CylinderGeometry(0.42, 0.44, 0.03, 18)),
        brassCymbalMat,
      );
      cymbal.position.set(cxOff, riserTopY + 1.46, -1.9);
      cymbal.rotation.x = 0.22;
      stageGroup.add(stand, cymbal);
    });

    // Keyboard / Synth Stand Stage-Right & Guitar Amps
    const synthStand = new THREE.Mesh(
      trackGeo(new THREE.BoxGeometry(2.1, 0.92, 0.65)),
      darkMetalMat,
    );
    synthStand.position.set(5.4, deckTopY + 0.46, -0.8);
    const synthKeys = new THREE.Mesh(
      trackGeo(new THREE.BoxGeometry(2.2, 0.14, 0.55)),
      trackMat(new THREE.MeshStandardMaterial({ color: '#f8fafc', roughness: 0.3 })),
    );
    synthKeys.position.set(5.4, deckTopY + 0.96, -0.8);
    stageGroup.add(synthStand, synthKeys);

    [-6.6, 6.6].forEach((ax) => {
      const amp = new THREE.Mesh(
        trackGeo(new THREE.BoxGeometry(1.5, 1.4, 0.85)),
        speakerBoxMat,
      );
      amp.position.set(ax, deckTopY + 0.7, -2.8);
      stageGroup.add(amp);
    });

    // 3 Vocal Mic Stands (front center on thrust runway + left + right)
    [
      [0, sd / 2 + thrustD - 1.1],
      [-4.2, sd / 2 - 1.6],
      [4.2, sd / 2 - 1.6],
    ].forEach(([mx, mz]) => {
      const micBase = new THREE.Mesh(
        trackGeo(new THREE.CylinderGeometry(0.24, 0.26, 0.06, 12)),
        darkMetalMat,
      );
      micBase.position.set(mx, deckTopY + 0.03, mz);
      const micPole = new THREE.Mesh(
        trackGeo(new THREE.CylinderGeometry(0.025, 0.03, 1.55, 8)),
        aluminumTrussMat,
      );
      micPole.position.set(mx, deckTopY + 0.8, mz);
      const micHead = new THREE.Mesh(
        trackGeo(new THREE.SphereGeometry(0.075, 10, 8)),
        aluminumTrussMat,
      );
      micHead.position.set(mx, deckTopY + 1.58, mz);
      stageGroup.add(micBase, micPole, micHead);
    });

    // 5 Angled Stage Floor Wedge Monitors along front lip
    [-7.2, -3.6, 0, 3.6, 7.2].forEach((wx) => {
      const wedge = new THREE.Mesh(
        trackGeo(new THREE.BoxGeometry(0.95, 0.36, 0.56)),
        speakerBoxMat,
      );
      const wz = wx === 0 ? sd / 2 + thrustD - 0.55 : sd / 2 - 0.65;
      wedge.position.set(wx, deckTopY + 0.16, wz);
      wedge.rotation.x = -0.42;
      stageGroup.add(wedge);
    });

    // Side & Back Safety Guardrails along Stage Perimeter
    const railH = 1.0;
    const backRail = new THREE.Mesh(
      trackGeo(new THREE.BoxGeometry(sw, 0.08, 0.08)),
      aluminumTrussMat,
    );
    backRail.position.set(0, deckTopY + railH, -sd / 2 + 0.15);
    stageGroup.add(backRail);
    [-1, 1].forEach((side) => {
      const sideRail = new THREE.Mesh(
        trackGeo(new THREE.BoxGeometry(0.08, 0.08, sd - 0.4)),
        aluminumTrussMat,
      );
      sideRail.position.set(side * (sw / 2 - 0.15), deckTopY + railH, 0);
      stageGroup.add(sideRail);
    });

    // 5. Proscenium Box-Truss Columns, Overhead Rigging Grid & Outrigger Speaker Wings
    const trussTopY = 9.75;
    const trussH = trussTopY - deckTopY;
    const trussColCoords: Array<[number, number]> = [
      [-sw / 2 + 0.65, sd / 2 - 0.65],
      [sw / 2 - 0.65, sd / 2 - 0.65],
      [-sw / 2 + 0.65, 0],
      [sw / 2 - 0.65, 0],
      [-sw / 2 + 0.65, -sd / 2 + 0.65],
      [sw / 2 - 0.65, -sd / 2 + 0.65],
    ];
    const chordGeo = trackGeo(new THREE.CylinderGeometry(0.075, 0.075, trussH, 8));
    const trussCollarGeo = trackGeo(new THREE.BoxGeometry(0.76, 0.12, 0.76));
    trussColCoords.forEach(([tx, tz]) => {
      const tower = new THREE.Group();
      tower.position.set(tx, deckTopY, tz);
      [
        [-0.28, -0.28],
        [0.28, -0.28],
        [-0.28, 0.28],
        [0.28, 0.28],
      ].forEach(([ox, oz]) => {
        const chord = new THREE.Mesh(chordGeo, aluminumTrussMat);
        chord.position.set(ox, trussH / 2, oz);
        chord.castShadow = castShadow;
        tower.add(chord);
      });
      for (let ry = 1.2; ry < trussH; ry += 1.6) {
        const collar = new THREE.Mesh(trussCollarGeo, aluminumTrussMat);
        collar.position.y = ry;
        tower.add(collar);
      }
      stageGroup.add(tower);
    });

    // Horizontal Overhead Cross-Trusses & Outrigger Wings
    [sd / 2 - 0.65, 0.2, -sd / 2 + 0.65].forEach((tz, idx) => {
      const spanW = idx === 0 ? sw + 4.4 : sw - 0.4;
      const beam = new THREE.Mesh(
        trackGeo(new THREE.BoxGeometry(spanW, 0.56, 0.56)),
        aluminumTrussMat,
      );
      beam.position.set(0, trussTopY - 0.28, tz);
      beam.castShadow = castShadow;
      stageGroup.add(beam);
    });
    [-sw / 2 + 0.65, sw / 2 - 0.65].forEach((tx) => {
      const sideBeam = new THREE.Mesh(
        trackGeo(new THREE.BoxGeometry(0.56, 0.56, sd - 0.4)),
        aluminumTrussMat,
      );
      sideBeam.position.set(tx, trussTopY - 0.28, 0);
      stageGroup.add(sideBeam);
    });

    // 6. Pitched / Gabled Festival Roof Canopy + Front Marquee Crest
    const roofW = sw + 2.2;
    const roofD = sd + 1.8;
    const roofRidgeRise = 2.15;
    const roofPeakY = trussTopY + roofRidgeRise; // ~11.30 above turf

    const gableShape = new THREE.Shape();
    gableShape.moveTo(-roofW / 2, 0);
    gableShape.lineTo(0, roofRidgeRise);
    gableShape.lineTo(roofW / 2, 0);
    gableShape.lineTo(roofW / 2 - 0.35, -0.35);
    gableShape.lineTo(0, roofRidgeRise - 0.32);
    gableShape.lineTo(-roofW / 2 + 0.35, -0.35);
    gableShape.closePath();

    const canopyGeo = trackGeo(
      new THREE.ExtrudeGeometry(gableShape, {
        depth: roofD,
        bevelEnabled: false,
      }),
    );
    canopyGeo.translate(0, 0, -roofD / 2);
    const canopyRoof = new THREE.Mesh(canopyGeo, stageCanopyMat);
    canopyRoof.position.set(0, trussTopY + 0.15, 0);
    canopyRoof.castShadow = castShadow;
    canopyRoof.receiveShadow = true;
    stageGroup.add(canopyRoof);

    // Glowing roof valance & Front Marquee Banner
    const valanceMat = trackMat(
      new THREE.MeshStandardMaterial({
        color: '#31105f',
        emissive: new THREE.Color('#7c3aed'),
        emissiveIntensity: 0.45,
        roughness: 0.4,
      }),
    );
    const roofValance = new THREE.Mesh(
      trackGeo(new THREE.BoxGeometry(roofW + 0.2, 0.42, 0.20)),
      valanceMat,
    );
    roofValance.position.set(0, trussTopY - 0.12, roofD / 2 + 0.04);
    stageGroup.add(roofValance);

    const marqueeMat = trackMat(
      new THREE.MeshStandardMaterial({
        color: '#ffffff',
        map: textures.stageBackdropMap,
        emissive: new THREE.Color('#c084fc'),
        emissiveMap: textures.stageBackdropMap,
        emissiveIntensity: 0.95,
        roughness: 0.28,
      }),
    );
    const topMarquee = new THREE.Mesh(
      trackGeo(new THREE.BoxGeometry(10.6, 1.15, 0.24)),
      marqueeMat,
    );
    topMarquee.position.set(0, trussTopY + 0.72, roofD / 2 + 0.14);
    stageGroup.add(topMarquee);

    // 7. Giant Backstage LED Wall + Twin Angled Side IMAG LED Wings
    const backdropMat = trackMat(
      new THREE.MeshStandardMaterial({
        color: '#ffffff',
        map: textures.stageBackdropMap,
        emissive: new THREE.Color('#c084fc'),
        emissiveMap: textures.stageBackdropMap,
        emissiveIntensity: 1.15,
        roughness: 0.28,
      }),
    );
    const ledFrame = new THREE.Mesh(
      trackGeo(new THREE.BoxGeometry(15.2, 6.2, 0.42)),
      darkMetalMat,
    );
    ledFrame.position.set(0, deckTopY + 3.6, -sd / 2 + 0.85);
    ledFrame.castShadow = castShadow;
    stageGroup.add(ledFrame);

    const backdrop = new THREE.Mesh(
      trackGeo(new THREE.PlaneGeometry(14.5, 5.6)),
      backdropMat,
    );
    backdrop.position.set(0, deckTopY + 3.6, -sd / 2 + 1.09);
    stageGroup.add(backdrop);

    // Side IMAG LED screens flanking the proscenium wings (grounded on truss towers)
    [-1, 1].forEach((side) => {
      const wing = new THREE.Group();
      wing.position.set(side * (sw / 2 + 2.3), 0, sd / 2 - 1.1);
      wing.rotation.y = -side * 0.28;

      const wingBase = new THREE.Mesh(
        trackGeo(new THREE.BoxGeometry(3.7, 0.18, 1.3)),
        stageSkirtMat,
      );
      wingBase.position.y = 0.09;
      wingBase.receiveShadow = true;
      wing.add(wingBase);

      const wingPostH = deckTopY + 5.5;
      [-1.4, 1.4].forEach((px) => {
        const wPost = new THREE.Mesh(
          trackGeo(new THREE.BoxGeometry(0.24, wingPostH, 0.24)),
          aluminumTrussMat,
        );
        wPost.position.set(px, wingPostH / 2, 0);
        wPost.castShadow = castShadow;
        wing.add(wPost);
      });

      const wFrame = new THREE.Mesh(
        trackGeo(new THREE.BoxGeometry(3.4, 4.6, 0.36)),
        darkMetalMat,
      );
      wFrame.position.y = deckTopY + 3.2;
      wFrame.castShadow = castShadow;
      const wScreen = new THREE.Mesh(
        trackGeo(new THREE.PlaneGeometry(3.0, 4.1)),
        backdropMat,
      );
      wScreen.position.set(0, deckTopY + 3.2, 0.20);
      wing.add(wFrame, wScreen);
      stageGroup.add(wing);
    });

    // 8. Hanging Line-Array Speaker Clusters & Ground Subwoofer Stacks
    [-1, 1].forEach((side) => {
      const arrayX = side * (sw / 2 + 0.55);
      const arrayZ = sd / 2 - 0.65;
      for (let c = 0; c < 5; c++) {
        const cab = new THREE.Mesh(
          trackGeo(new THREE.BoxGeometry(1.35, 0.42, 0.92)),
          speakerBoxMat,
        );
        cab.position.set(arrayX, trussTopY - 1.1 - c * 0.46, arrayZ + c * 0.08);
        cab.rotation.x = 0.08 + c * 0.07;
        stageGroup.add(cab);
      }

      // Grounded Twin Subwoofer Cabinets flanking stage front
      const subX = side * (sw / 2 - 1.6);
      const subZ = sd / 2 + 1.35;
      const subStack = new THREE.Mesh(
        trackGeo(new THREE.BoxGeometry(2.1, 1.55, 1.25)),
        speakerBoxMat,
      );
      subStack.position.set(subX, 0.775, subZ);
      subStack.castShadow = castShadow;
      stageGroup.add(subStack);
    });

    // 9. Overhead PAR-Can Spotlight Fixtures & Downward Volumetric Stage Beams
    const spotXOffsets = [-7.8, -5.2, -2.6, 0, 2.6, 5.2, 7.8];
    spotXOffsets.forEach((lx, idx) => {
      const lensMat = idx % 3 === 0 ? magentaLedMat : idx % 3 === 1 ? cyanLedMat : amberLedMat;
      const can = new THREE.Mesh(
        trackGeo(new THREE.CylinderGeometry(0.18, 0.22, 0.45, 10)),
        darkMetalMat,
      );
      can.position.set(lx, trussTopY - 0.68, sd / 2 - 0.65);
      can.rotation.x = 0.35;
      const lens = new THREE.Mesh(
        trackGeo(new THREE.CircleGeometry(0.18, 10)),
        lensMat,
      );
      lens.position.set(lx, trussTopY - 0.88, sd / 2 - 0.74);
      lens.rotation.x = Math.PI / 2 + 0.35;
      stageGroup.add(can, lens);

      if (idx % 2 === 1) {
        const beamCone = new THREE.Mesh(
          trackGeo(new THREE.ConeGeometry(1.45, 6.2, 16, 1, true)),
          stageSpotMat,
        );
        beamCone.position.set(lx, deckTopY + 3.4, sd / 2 - 1.8);
        beamCone.rotation.x = 0.28;
        stageGroup.add(beamCone);
      }
    });

    tagClickable(stageGroup, 'spot-ensemble', clickables);
    scene.add(stageGroup);

    addLarge3DMarker(
      'spot-ensemble',
      'Mime Show',
      'show',
      pitchCX,
      0.20 + roofPeakY + 0.1,
      pitchCZ,
      '#a855f7',
      1.8,
      6.4,
      undefined,
      true,
    );
  }

  // ---------------------------------------------------------------------------
  // 9. Unified Connected Rectangular Central Garden (Sharp Corners, NO Circular Shape, NO Wooden Pergolas)
  // ---------------------------------------------------------------------------
  const gardenLampMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: '#fffbeb',
      emissive: new THREE.Color('#fbbf24'),
      emissiveIntensity: 2.2,
      roughness: 0.2,
    }),
  );

  {
    const gb = CENTRAL_GARDEN_BOUNDS;
    const gWidth = gb.maxX - gb.minX;
    const gDepth = gb.maxZ - gb.minZ;
    const gCenterX = (gb.minX + gb.maxX) / 2;
    const gCenterZ = (gb.minZ + gb.maxZ) / 2;

    const createRectShape = (w: number, d: number): THREE.Shape => {
      const hw = w / 2;
      const hd = d / 2;
      const shape = new THREE.Shape();
      shape.moveTo(-hw, -hd);
      shape.lineTo(hw, -hd);
      shape.lineTo(hw, hd);
      shape.lineTo(-hw, hd);
      shape.closePath();
      return shape;
    };

    const createRectLoopRingShape = (
      outerW: number,
      outerD: number,
      innerW: number,
      innerD: number,
    ): THREE.Shape => {
      const outer = createRectShape(outerW, outerD);
      const ihw = innerW / 2;
      const ihd = innerD / 2;
      const hole = new THREE.Path();
      hole.moveTo(-ihw, -ihd);
      hole.lineTo(-ihw, ihd);
      hole.lineTo(ihw, ihd);
      hole.lineTo(ihw, -ihd);
      hole.closePath();
      outer.holes.push(hole);
      return outer;
    };

    const planterWallMat = trackMat(new THREE.MeshStandardMaterial({ color: '#78869b', roughness: 0.84 }));
    const lushGardenTurfMat = trackMat(
      new THREE.MeshStandardMaterial({
        color: '#22653b',
        map: textures.lawnMap,
        bumpMap: textures.lawnBump,
        bumpScale: 0.06,
        roughness: 0.88,
      }),
    );
    const hedgeMat = trackMat(new THREE.MeshStandardMaterial({ color: '#246b3e', roughness: 0.86 }));
    const benchWoodMat = trackMat(new THREE.MeshStandardMaterial({ color: '#9a5426', roughness: 0.7 }));
    const gardenRockMat = trackMat(new THREE.MeshStandardMaterial({ color: '#64748b', roughness: 0.9 }));
    const loopWalkMat = trackMat(
      new THREE.MeshStandardMaterial({
        color: '#cbd5e1',
        map: textures.cementMap,
        roughness: 0.8,
      }),
    );
    const shrubLeafMat = trackMat(new THREE.MeshStandardMaterial({ color: '#ffffff', roughness: 0.82 }));

    const gardenFillL = new THREE.PointLight('#fde68a', 42, 48, 1.7);
    gardenFillL.position.set(gCenterX - gWidth * 0.24, 7.5, gCenterZ);
    const gardenFillR = new THREE.PointLight('#fde68a', 42, 48, 1.7);
    gardenFillR.position.set(gCenterX + gWidth * 0.24, 7.5, gCenterZ);
    registerNightLight(gardenFillL, 42);
    registerNightLight(gardenFillR, 42);

    // 1. Unified Rectangular Planter Base
    const outerPlanterGeo = trackGeo(
      new THREE.ExtrudeGeometry(createRectShape(gWidth, gDepth), {
        depth: 0.44,
        bevelEnabled: false,
      }),
    );
    outerPlanterGeo.rotateX(-Math.PI / 2);
    const outerPlanter = new THREE.Mesh(outerPlanterGeo, planterWallMat);
    outerPlanter.position.set(gCenterX, 0, gCenterZ);
    outerPlanter.castShadow = castShadow;
    outerPlanter.receiveShadow = true;
    scene.add(outerPlanter);

    // 2. Unified Rectangular Lush Turf Bed
    const innerLawnGeo = trackGeo(
      new THREE.ExtrudeGeometry(createRectShape(gWidth - 1.1, gDepth - 1.1), {
        depth: 0.18,
        bevelEnabled: false,
      }),
    );
    innerLawnGeo.rotateX(-Math.PI / 2);
    const innerLawn = new THREE.Mesh(innerLawnGeo, lushGardenTurfMat);
    innerLawn.position.set(gCenterX, 0.38, gCenterZ);
    innerLawn.receiveShadow = true;
    scene.add(innerLawn);

    // 3. Connected Rectangular Loop Walkway Path
    const loopWalkGeo = trackGeo(
      new THREE.ExtrudeGeometry(
        createRectLoopRingShape(gWidth - 3.2, gDepth - 3.0, gWidth - 7.0, gDepth - 6.8),
        {
          depth: 0.08,
          bevelEnabled: false,
        },
      ),
    );
    loopWalkGeo.rotateX(-Math.PI / 2);
    const loopWalkMesh = new THREE.Mesh(loopWalkGeo, loopWalkMat);
    loopWalkMesh.position.set(gCenterX, 0.52, gCenterZ);
    loopWalkMesh.receiveShadow = true;
    scene.add(loopWalkMesh);

    // 4. Elevated Rectangular Central Botanical Bed inside the Loop
    const islandGeo = trackGeo(
      new THREE.ExtrudeGeometry(createRectShape(gWidth - 7.8, gDepth - 7.6), {
        depth: 0.28,
        bevelEnabled: false,
      }),
    );
    islandGeo.rotateX(-Math.PI / 2);
    const islandMesh = new THREE.Mesh(islandGeo, lushGardenTurfMat);
    islandMesh.position.set(gCenterX, 0.5, gCenterZ);
    islandMesh.receiveShadow = true;
    scene.add(islandMesh);

    // Sculpted border hedges along the north & south straight runs
    const hedgeLen = gWidth * 0.34;
    [-1, 1].forEach((side) => {
      [-1, 1].forEach((hSide) => {
        const hedge = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(hedgeLen, 0.56, 0.62)), hedgeMat);
        hedge.position.set(gCenterX + hSide * (gWidth * 0.18), 0.76, gCenterZ + side * (gDepth / 2 - 0.85));
        hedge.castShadow = castShadow;
        scene.add(hedge);
      });
    });

    // Ornamental Garden Rocks around the unified island
    for (let r = 0; r < 8; r++) {
      const rx = gb.minX + 4.5 + (((r * 37) % 100) / 100) * Math.max(2, gWidth - 9.0);
      const rz = gCenterZ + ((((r * 53) % 100) / 100) - 0.5) * Math.max(2, gDepth - 4.5);
      const rock = new THREE.Mesh(
        trackGeo(new THREE.DodecahedronGeometry(0.38 + (r % 3) * 0.14, 0)),
        gardenRockMat,
      );
      rock.scale.set(1.2, 0.65, 1.0);
      rock.position.set(rx, 0.72, rz);
      rock.rotation.y = r * 0.9;
      scene.add(rock);
    }

    // Split Central Garden cleanly by a STRAIGHT BREADTH-WISE north-south divider at gCenterX:
    // - Left Half (px 982..1112): Bamboo Garden = Art Gallery Walk
    // - Right Half (px 1112..1242): Wetland / Wet Garden (marshy bog, moss, reeds & cattails — NO water pool, NO artwork)
    const divA = GARDEN_DIVIDER_START_LOCAL;
    const divB = GARDEN_DIVIDER_END_LOCAL;
    const divLen = Math.hypot(divB.x - divA.x, divB.z - divA.z);
    const divAngle = -Math.atan2(divB.z - divA.z, divB.x - divA.x);

    const bambooPoly: LocalPoint[] = [
      { x: gb.minX + 0.75, z: gb.minZ + 0.75 },
      { x: gCenterX - 0.38, z: gb.minZ + 0.75 },
      { x: gCenterX - 0.38, z: gb.maxZ - 0.75 },
      { x: gb.minX + 0.75, z: gb.maxZ - 0.75 },
    ];
    const marshPoly: LocalPoint[] = [
      { x: gCenterX + 0.38, z: gb.minZ + 0.75 },
      { x: gb.maxX - 0.75, z: gb.minZ + 0.75 },
      { x: gb.maxX - 0.75, z: gb.maxZ - 0.75 },
      { x: gCenterX + 0.38, z: gb.maxZ - 0.75 },
    ];

    // Left Half Bamboo Garden ground seated ABOVE islandMesh (y = 0.78)
    const bambooFloorMat = trackMat(
      new THREE.MeshStandardMaterial({
        color: '#6b9436',
        roughness: 0.82,
        metalness: 0.02,
      }),
    );
    const bambooGeo = trackGeo(
      new THREE.ExtrudeGeometry(createPolygonShape(bambooPoly), {
        depth: 0.08,
        bevelEnabled: false,
      }),
    );
    bambooGeo.rotateX(-Math.PI / 2);
    const bambooFloor = new THREE.Mesh(bambooGeo, bambooFloorMat);
    bambooFloor.position.y = 0.78;
    bambooFloor.receiveShadow = true;
    scene.add(bambooFloor);

    // Right Half Wetland / Wet Garden boggy earth base seated ABOVE islandMesh (y = 0.78) — earthy peat-olive bog, NOT watered-down blue
    const marshFloorMat = trackMat(
      new THREE.MeshStandardMaterial({
        color: '#3a4626',
        roughness: 0.9,
        metalness: 0.02,
      }),
    );
    const marshGeo = trackGeo(
      new THREE.ExtrudeGeometry(createPolygonShape(marshPoly), {
        depth: 0.08,
        bevelEnabled: false,
      }),
    );
    marshGeo.rotateX(-Math.PI / 2);
    const marshFloor = new THREE.Mesh(marshGeo, marshFloorMat);
    marshFloor.position.y = 0.78;
    marshFloor.receiveShadow = true;
    scene.add(marshFloor);

    // Crisp STRAIGHT BREADTH-WISE stone-and-timber divider wall splitting Left Bamboo Garden & Right Wetland
    const dividerWall = new THREE.Mesh(
      trackGeo(new THREE.BoxGeometry(divLen - 1.5, 0.68, 0.95)),
      planterWallMat,
    );
    dividerWall.position.set(gCenterX, 1.06, (divA.z + divB.z) / 2);
    dividerWall.rotation.y = divAngle;
    dividerWall.receiveShadow = true;
    dividerWall.castShadow = castShadow;
    scene.add(dividerWall);

    const dividerCap = new THREE.Mesh(
      trackGeo(new THREE.BoxGeometry(divLen - 1.3, 0.14, 1.18)),
      trimStoneMat,
    );
    dividerCap.position.set(gCenterX, 1.43, (divA.z + divB.z) / 2);
    dividerCap.rotation.y = divAngle;
    dividerCap.receiveShadow = true;
    scene.add(dividerCap);

    // Organic Mossy Bog Mounds & Subtle Damp Peat Puddles (strictly inside Right Wetland — zero artwork)
    const mossMat = trackMat(new THREE.MeshStandardMaterial({ color: '#557a2e', roughness: 0.92 }));
    const mudMat = trackMat(new THREE.MeshStandardMaterial({ color: '#2d2418', roughness: 0.68 }));
    const dampMudMat = trackMat(
      new THREE.MeshStandardMaterial({
        color: '#34422e',
        roughness: 0.26,
        metalness: 0.1,
      }),
    );

    const marshSedgeSpots: Array<{ x: number; z: number; scale: number; tint: string; hasCattail: boolean }> = [];
    const sedgeTints = ['#557a1f', '#65a30d', '#3f6212', '#4d7c0f', '#728c2c'];

    for (let i = 0; i < 64; i++) {
      const mx = gCenterX + 1.4 + (((i * 47) % 97) / 97) * Math.max(2, gWidth / 2 - 3.0);
      const mz = gb.minZ + 1.6 + (((i * 71) % 89) / 89) * Math.max(2, gDepth - 3.2);
      if (!pointInPolygon(mx, mz, marshPoly)) continue;
      if (Math.abs(mx - gCenterX) < 1.3) continue;

      if (i % 7 === 0) {
        const mudPatch = new THREE.Mesh(
          trackGeo(new THREE.CircleGeometry(1.25 + (i % 3) * 0.48, 14)),
          i % 14 === 0 ? dampMudMat : mudMat,
        );
        mudPatch.rotation.x = -Math.PI / 2;
        mudPatch.scale.set(1.25, 0.85, 1);
        mudPatch.position.set(mx, 0.865, mz);
        mudPatch.receiveShadow = true;
        scene.add(mudPatch);
      } else if (i % 5 === 0) {
        const mossHump = new THREE.Mesh(
          trackGeo(new THREE.DodecahedronGeometry(0.68 + (i % 3) * 0.16, 1)),
          mossMat,
        );
        mossHump.scale.set(1.4, 0.36, 1.1);
        mossHump.position.set(mx, 0.89, mz);
        scene.add(mossHump);
      }

      marshSedgeSpots.push({
        x: mx,
        z: mz,
        scale: 0.78 + (i % 4) * 0.18,
        tint: sedgeTints[i % sedgeTints.length],
        hasCattail: i % 3 === 0,
      });
    }

    if (marshSedgeSpots.length > 0) {
      const reedBladeGeo = trackGeo(new THREE.ConeGeometry(0.18, 1.55, 5));
      const reedLeafMat = trackMat(new THREE.MeshStandardMaterial({ color: '#ffffff', roughness: 0.84 }));
      const cattailStemGeo = trackGeo(new THREE.CylinderGeometry(0.035, 0.045, 1.75, 5));
      const cattailHeadGeo = trackGeo(new THREE.CylinderGeometry(0.11, 0.11, 0.44, 6));
      const cattailMat = trackMat(new THREE.MeshStandardMaterial({ color: '#6b4226', roughness: 0.9 }));

      const reedInst = new THREE.InstancedMesh(reedBladeGeo, reedLeafMat, marshSedgeSpots.length * 3);
      const dummy = new THREE.Object3D();
      const col = new THREE.Color();
      let rIdx = 0;

      const cattailList = marshSedgeSpots.filter((s) => s.hasCattail);
      const catStemInst =
        cattailList.length > 0
          ? new THREE.InstancedMesh(cattailStemGeo, reedLeafMat, cattailList.length)
          : null;
      const catHeadInst =
        cattailList.length > 0
          ? new THREE.InstancedMesh(cattailHeadGeo, cattailMat, cattailList.length)
          : null;
      let cIdx = 0;

      for (let i = 0; i < marshSedgeSpots.length; i++) {
        const sp = marshSedgeSpots[i];
        col.set(sp.tint);
        for (let b = 0; b < 3; b++) {
          const ang = (b * Math.PI * 2) / 3 + i * 0.4;
          dummy.position.set(
            sp.x + Math.cos(ang) * 0.22,
            0.86 + 0.55 * sp.scale,
            sp.z + Math.sin(ang) * 0.22,
          );
          dummy.scale.set(sp.scale, sp.scale * (0.85 + b * 0.14), sp.scale);
          dummy.rotation.set(((b - 1) * 0.14), ang, ((b % 2 === 0 ? 1 : -1) * 0.12));
          dummy.updateMatrix();
          reedInst.setMatrixAt(rIdx, dummy.matrix);
          reedInst.setColorAt(rIdx, col);
          rIdx += 1;
        }
        if (sp.hasCattail && catStemInst && catHeadInst) {
          dummy.position.set(sp.x, 0.86 + 0.78 * sp.scale, sp.z);
          dummy.scale.set(1, sp.scale, 1);
          dummy.rotation.set(0.06, i * 0.5, -0.05);
          dummy.updateMatrix();
          catStemInst.setMatrixAt(cIdx, dummy.matrix);
          catStemInst.setColorAt(cIdx, col.set('#3f6212'));

          dummy.position.set(sp.x - 0.06, 0.86 + 1.42 * sp.scale, sp.z + 0.05);
          dummy.scale.set(1, 1, 1);
          dummy.updateMatrix();
          catHeadInst.setMatrixAt(cIdx, dummy.matrix);
          cIdx += 1;
        }
      }

      reedInst.instanceMatrix.needsUpdate = true;
      if (reedInst.instanceColor) reedInst.instanceColor.needsUpdate = true;
      reedInst.computeBoundingSphere();
      scene.add(reedInst);

      if (catStemInst && catHeadInst) {
        catStemInst.instanceMatrix.needsUpdate = true;
        if (catStemInst.instanceColor) catStemInst.instanceColor.needsUpdate = true;
        catStemInst.computeBoundingSphere();
        catHeadInst.instanceMatrix.needsUpdate = true;
        catHeadInst.computeBoundingSphere();
        scene.add(catStemInst, catHeadInst);
      }
    }

    // 3D Bamboo Garden culms & feathery green canopies STRICTLY inside Left Half (clear of easels, sculptures & breadth-wise divider)
    const bambooHalfMidX = (GARDEN_UPPER_BAMBOO_BOUNDS.minX + GARDEN_UPPER_BAMBOO_BOUNDS.maxX) / 2;
    const bambooHalfMidZ = (GARDEN_UPPER_BAMBOO_BOUNDS.minZ + GARDEN_UPPER_BAMBOO_BOUNDS.maxZ) / 2;
    const gardenEaselClearance: Array<[number, number]> = [
      [bambooHalfMidX - 3.6, bambooHalfMidZ - 6.0],
      [bambooHalfMidX - 3.6, bambooHalfMidZ],
      [bambooHalfMidX - 3.6, bambooHalfMidZ + 6.0],
      [bambooHalfMidX + 3.8, bambooHalfMidZ - 6.0],
      [bambooHalfMidX + 3.8, bambooHalfMidZ],
      [bambooHalfMidX + 3.8, bambooHalfMidZ + 6.0],
      [bambooHalfMidX, bambooHalfMidZ - 3.2],
      [bambooHalfMidX, bambooHalfMidZ + 3.2],
    ];
    const bambooSpots: Array<{ x: number; z: number; height: number; tiltX: number; tiltZ: number }> = [];
    for (let i = 0; i < 84; i++) {
      const bx = gb.minX + 1.6 + (((i * 41) % 97) / 97) * Math.max(2, gWidth / 2 - 3.2);
      const bz = gb.minZ + 1.6 + (((i * 67) % 89) / 89) * Math.max(2, gDepth - 3.2);
      if (!pointInPolygon(bx, bz, bambooPoly)) continue;
      if (Math.abs(bx - gCenterX) < 1.35) continue;
      if (Math.abs(bx - bambooHalfMidX) < 1.35) continue;
      if (gardenEaselClearance.some(([ex, ez]) => Math.hypot(bx - ex, bz - ez) < 2.2)) continue;
      bambooSpots.push({
        x: bx,
        z: bz,
        height: 4.9 + (i % 5) * 0.72,
        tiltX: (((i * 13) % 7) - 3) * 0.02,
        tiltZ: (((i * 17) % 7) - 3) * 0.02,
      });
    }
    if (bambooSpots.length > 0) {
      const culmGeo = trackGeo(new THREE.CylinderGeometry(0.11, 0.15, 1, 7));
      const culmMat = trackMat(new THREE.MeshStandardMaterial({ color: '#4d7c0f', roughness: 0.62 }));
      const leafGeo = trackGeo(new THREE.DodecahedronGeometry(0.95, 0));
      const leafMat = trackMat(new THREE.MeshStandardMaterial({ color: '#84cc16', roughness: 0.74 }));
      const culmInst = new THREE.InstancedMesh(culmGeo, culmMat, bambooSpots.length);
      const leafInst = new THREE.InstancedMesh(leafGeo, leafMat, bambooSpots.length);
      const bDummy = new THREE.Object3D();
      bambooSpots.forEach((bm, idx) => {
        bDummy.position.set(bm.x, 0.84 + bm.height / 2, bm.z);
        bDummy.scale.set(1, bm.height, 1);
        bDummy.rotation.set(bm.tiltX, idx * 0.5, bm.tiltZ);
        bDummy.updateMatrix();
        culmInst.setMatrixAt(idx, bDummy.matrix);

        bDummy.position.set(bm.x + bm.tiltZ * 1.4, 0.84 + bm.height + 0.2, bm.z + bm.tiltX * 1.4);
        bDummy.scale.set(1.22, 0.7, 1.22);
        bDummy.rotation.set(0, idx * 0.9, 0);
        bDummy.updateMatrix();
        leafInst.setMatrixAt(idx, bDummy.matrix);
      });
      culmInst.instanceMatrix.needsUpdate = true;
      leafInst.instanceMatrix.needsUpdate = true;
      culmInst.castShadow = castShadow;
      leafInst.castShadow = castShadow;
      culmInst.computeBoundingSphere();
      leafInst.computeBoundingSphere();
      scene.add(culmInst, leafInst);
    }

    // Warm Garden Bollard Lights & Wooden Benches along the unified loop border
    const lampPositions: Array<[number, number]> = [];
    for (let lx = gb.minX + 3.5; lx <= gb.maxX - 3.5; lx += 8.2) {
      lampPositions.push([lx, gb.minZ - 0.6]);
      lampPositions.push([lx + 3.0, gb.maxZ + 0.6]);
    }
    const lampPostGeo = trackGeo(new THREE.CylinderGeometry(0.08, 0.12, 2.2, 8));
    const lampGlobeGeo = trackGeo(new THREE.SphereGeometry(0.28, 10, 10));
    const lampPostInst = new THREE.InstancedMesh(lampPostGeo, darkMetalMat, lampPositions.length);
    const lampGlobeInst = new THREE.InstancedMesh(lampGlobeGeo, gardenLampMat, lampPositions.length);
    const dummy = new THREE.Object3D();
    lampPositions.forEach(([x, z], idx) => {
      dummy.position.set(x, 1.1, z);
      dummy.scale.set(1, 1, 1);
      dummy.updateMatrix();
      lampPostInst.setMatrixAt(idx, dummy.matrix);
      dummy.position.set(x, 2.35, z);
      dummy.updateMatrix();
      lampGlobeInst.setMatrixAt(idx, dummy.matrix);
    });
    lampPostInst.instanceMatrix.needsUpdate = true;
    lampPostInst.computeBoundingSphere();
    lampGlobeInst.instanceMatrix.needsUpdate = true;
    lampGlobeInst.computeBoundingSphere();
    scene.add(lampPostInst, lampGlobeInst);

    [
      [gb.minX + 8, gb.minZ - 0.9, 0],
      [gb.maxX - 8, gb.maxZ + 0.9, Math.PI],
    ].forEach(([bx, bz, rotY]) => {
      const bench = new THREE.Group();
      bench.position.set(bx, 0.04, bz);
      bench.rotation.y = rotY;
      const seat = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(2.1, 0.12, 0.62)), benchWoodMat);
      seat.position.y = 0.5;
      const back = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(2.1, 0.48, 0.1)), benchWoodMat);
      back.position.set(0, 0.8, 0.27);
      const legL = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(0.12, 0.5, 0.58)), darkMetalMat);
      legL.position.set(-0.8, 0.25, 0);
      const legR = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(0.12, 0.5, 0.58)), darkMetalMat);
      legR.position.set(0.8, 0.25, 0);
      bench.add(seat, back, legL, legR);
      scene.add(bench);
    });
  }

  // ---------------------------------------------------------------------------
  // 9b. 3D Dispersal Area Along South Outer Driveway (Zero Parked Cars)
  // ---------------------------------------------------------------------------
  {
    const carAreaGroup = new THREE.Group();
    const carZ = WALK_NODES.s2.local.z;
    const bayStartX = WALK_NODES.southCorner.local.x + 4;
    const bayEndX = WALK_NODES.s1.local.x + 18;
    const bayLen = bayEndX - bayStartX;
    const bayCX = (bayStartX + bayEndX) / 2;

    const asphaltMat = trackMat(
      new THREE.MeshStandardMaterial({ color: '#334155', roughness: 0.85, metalness: 0.06 }),
    );
    const bayLineMat = trackMat(
      new THREE.MeshStandardMaterial({ color: '#f8fafc', roughness: 0.55 }),
    );
    const bayPad = new THREE.Mesh(
      trackGeo(new THREE.BoxGeometry(bayLen, 0.1, 12.6)),
      asphaltMat,
    );
    bayPad.position.set(bayCX, 0.06, carZ);
    bayPad.receiveShadow = true;
    carAreaGroup.add(bayPad);

    const baySlotXs = [
      WALK_NODES.southCorner.local.x + 10,
      WALK_NODES.southCorner.local.x + 21,
      WALK_NODES.s2.local.x - 16,
      WALK_NODES.s2.local.x - 5,
      WALK_NODES.s2.local.x + 6,
      WALK_NODES.s2.local.x + 17,
      WALK_NODES.s1.local.x - 22,
      WALK_NODES.s1.local.x - 11,
      WALK_NODES.s1.local.x + 0,
      WALK_NODES.s1.local.x + 11,
    ];

    baySlotXs.forEach((cx) => {
      const slotStripe = new THREE.Mesh(
        trackGeo(new THREE.BoxGeometry(0.18, 0.03, 7.2)),
        bayLineMat,
      );
      slotStripe.position.set(cx - 4.4, 0.125, carZ);
      carAreaGroup.add(slotStripe);
    });

    tagClickable(carAreaGroup, 'spot-parking', clickables);
    scene.add(carAreaGroup);

    const parkRedMarker = addLarge3DMarker(
      'spot-parking',
      'Red Entry & Dispersal',
      'parking',
      bayCX,
      0.14,
      carZ,
      '#e11d48',
      1.2,
      11.5,
      'spot-parking',
      false,
      ['red'],
    );
    parkRedMarkerGroup = parkRedMarker.markerGroup;
    parkRedMarkerGroup.visible = currentPointMarkersVisible && currentRouteMode === 'red';

    const dispersalEastMarker = addLarge3DMarker(
      'spot-dispersal-east',
      'Dispersal Area',
      'parking',
      WALK_NODES.fc.local.x,
      0.14,
      WALK_NODES.fc.local.z,
      '#0ea5e9',
      1.2,
      11.5,
      'spot-dispersal-east',
      false,
      ['green', 'blue'],
    );
    dispersalEastMarkerGroup = dispersalEastMarker.markerGroup;
    dispersalEastMarkerGroup.visible = currentPointMarkersVisible && currentRouteMode !== 'red';
  }

  // ---------------------------------------------------------------------------
  // 10. Lush Realistic Trees Inside Central Garden + Campus Perimeter
  // ---------------------------------------------------------------------------
  const treeSpots: Array<{ x: number; z: number; scale: number; tint: string; yBase?: number }> = [];
  const treeTints = ['#1d663c', '#247947', '#2b8c52', '#195834', '#319659'];

  // North garden walkway kept clear of perimeter trees so the Art Gallery Walk into Bamboo Garden stays 100% unobstructed

  if (treeSpots.length > 0) {
    const trunkGeo = trackGeo(new THREE.CylinderGeometry(0.18, 0.3, 2.7, 7));
    const trunkMat = trackMat(new THREE.MeshStandardMaterial({ color: '#5c3c22', roughness: 0.9 }));
    const crownLowerGeo = trackGeo(new THREE.DodecahedronGeometry(1.65, 1));
    const crownUpperGeo = trackGeo(new THREE.DodecahedronGeometry(1.22, 1));
    const foliageMat = trackMat(new THREE.MeshStandardMaterial({ color: '#ffffff', roughness: 0.85 }));

    const trunkInst = new THREE.InstancedMesh(trunkGeo, trunkMat, treeSpots.length);
    const lowerInst = new THREE.InstancedMesh(crownLowerGeo, foliageMat, treeSpots.length);
    const upperInst = new THREE.InstancedMesh(crownUpperGeo, foliageMat, treeSpots.length);

    const dummy = new THREE.Object3D();
    const col = new THREE.Color();
    treeSpots.forEach((t, idx) => {
      const s = t.scale;
      const y0 = t.yBase ?? 0;
      dummy.position.set(t.x, y0 + 1.35 * s, t.z);
      dummy.scale.set(s, s, s);
      dummy.rotation.y = (idx * 1.1) % (Math.PI * 2);
      dummy.updateMatrix();
      trunkInst.setMatrixAt(idx, dummy.matrix);

      dummy.position.set(t.x, y0 + 3.35 * s, t.z);
      dummy.scale.set(s, s * 0.88, s);
      dummy.updateMatrix();
      lowerInst.setMatrixAt(idx, dummy.matrix);
      lowerInst.setColorAt(idx, col.set(t.tint));

      dummy.position.set(t.x + 0.2 * s, y0 + 4.45 * s, t.z - 0.1 * s);
      dummy.scale.set(s, s * 0.92, s);
      dummy.updateMatrix();
      upperInst.setMatrixAt(idx, dummy.matrix);
      upperInst.setColorAt(idx, col.set(t.tint).offsetHSL(0.01, 0.04, 0.05));
    });
    [trunkInst, lowerInst, upperInst].forEach((inst) => {
      inst.instanceMatrix.needsUpdate = true;
      inst.computeBoundingSphere();
      inst.castShadow = castShadow;
      inst.receiveShadow = true;
      scene.add(inst);
    });
    if (lowerInst.instanceColor) lowerInst.instanceColor.needsUpdate = true;
    if (upperInst.instanceColor) upperInst.instanceColor.needsUpdate = true;
  }

  // ---------------------------------------------------------------------------
  // 10b. Continuously Moving Animated People Across the 3D Campus Ground
  // ---------------------------------------------------------------------------
  const animatedPeople: Array<{
    sprite: THREE.Sprite;
    ax: number;
    az: number;
    bx: number;
    bz: number;
    yBase: number;
    spriteH: number;
    speed: number;
    phase: number;
  }> = [];

  {
    const spriteMats = textures.personFigureMaps.map((tex) =>
      trackMat(
        new THREE.SpriteMaterial({
          map: tex,
          transparent: true,
          alphaTest: 0.08,
          depthWrite: true,
        }),
      ),
    );

    const yR = WALK_NODES.yogaRightMid.local.x;
    const yMidZ = WALK_NODES.yogaRightMid.local.z;
    const yNorthZ = WALK_NODES.yogaRightNorth.local.z;
    const gCX = (CENTRAL_GARDEN_BOUNDS.minX + CENTRAL_GARDEN_BOUNDS.maxX) / 2;

    const peoplePatrols: Array<{
      ax: number;
      az: number;
      bx: number;
      bz: number;
      yBase?: number;
      speed?: number;
    }> = [
      // Old Block Courtyard (Food Stalls, Elevated Puppet Show Platform, Food Trucks & Front Exit)
      { ax: WALK_NODES.Ain.local.x - 4, az: WALK_NODES.Ain.local.z - 2.0, bx: WALK_NODES.Ain.local.x + 5, bz: WALK_NODES.Ain.local.z + 2.0 },
      { ax: WALK_NODES.puppetStage.local.x + 4, az: WALK_NODES.puppetStage.local.z - 2.4, bx: WALK_NODES.Ain.local.x - 3, bz: WALK_NODES.Ain.local.z + 1.8 },
      { ax: WALK_NODES.Ayard.local.x + 3, az: WALK_NODES.Ayard.local.z - 2.2, bx: WALK_NODES.puppetStage.local.x - 4, bz: WALK_NODES.puppetStage.local.z + 1.8 },
      { ax: WALK_NODES.Ain.local.x, az: WALK_NODES.Ain.local.z + 4, bx: WALK_NODES.Afront.local.x, bz: WALK_NODES.oldFrontAve.local.z },
      { ax: WALK_NODES.Aent.local.x, az: WALK_NODES.Aent.local.z - 3.0, bx: WALK_NODES.Aent.local.x, bz: WALK_NODES.cementN.local.z + 3.0 },
      // Basketball Court (Thrift Store)
      { ax: WALK_NODES.thriftEnt.local.x - 16, az: WALK_NODES.thriftEnt.local.z - 8.5, bx: WALK_NODES.thriftEnt.local.x - 4, bz: WALK_NODES.thriftEnt.local.z - 7.5, yBase: 0.24 },
      { ax: WALK_NODES.thriftEnt.local.x - 3, az: WALK_NODES.thriftEnt.local.z - 9.0, bx: WALK_NODES.thriftEnt.local.x + 9, bz: WALK_NODES.thriftEnt.local.z - 8.0, yBase: 0.24 },
      { ax: WALK_NODES.thriftEnt.local.x + 15, az: WALK_NODES.thriftEnt.local.z - 7.5, bx: WALK_NODES.thriftEnt.local.x + 4, bz: WALK_NODES.thriftEnt.local.z - 9.5, yBase: 0.24 },
      { ax: WALK_NODES.thriftEnt.local.x - 8, az: WALK_NODES.thriftEnt.local.z + 0.6, bx: WALK_NODES.thriftEnt.local.x + 12, bz: WALK_NODES.thriftEnt.local.z - 0.6 },
      // Gray Plaza (Simulation Area West + Live Music East) & Widened Old-New Block Simulation Pathway
      { ax: WALK_NODES.simMid.local.x - 9, az: cementCZ + 2.5, bx: WALK_NODES.simMid.local.x + 7, bz: cementCZ + 4.8 },
      { ax: WALK_NODES.liveMusicMid.local.x - 6, az: cementCZ + 2.8, bx: WALK_NODES.liveMusicMid.local.x + 8, bz: cementCZ + 4.6 },
      { ax: WALK_NODES.oldFrontAve.local.x + 2, az: WALK_NODES.simPathway.local.z - 1.2, bx: WALK_NODES.oldRightAve.local.x + 4, bz: WALK_NODES.simPathway.local.z + 1.2 },
      { ax: WALK_NODES.oldRightAve.local.x + 4, az: WALK_NODES.oldRightAve.local.z - 1.2, bx: WALK_NODES.Cent.local.x - 4, bz: WALK_NODES.Cent.local.z + 1.2 },
      { ax: WALK_NODES.newCorner.local.x, az: WALK_NODES.newDrop.local.z + 4, bx: WALK_NODES.Gent.local.x, bz: WALK_NODES.Gent.local.z },
      // Abitlan Garden & Dark Room Wing Pathway
      { ax: gCX - 14, az: CENTRAL_GARDEN_BOUNDS.minZ - 2.2, bx: gCX + 6, bz: CENTRAL_GARDEN_BOUNDS.minZ - 2.0 },
      { ax: gCX + 10, az: WALK_NODES.gsBC.local.z + 1.2, bx: gCX - 10, bz: WALK_NODES.gsBC.local.z - 1.2 },
      { ax: WALK_NODES.Cent.local.x - 4, az: WALK_NODES.Cent.local.z + 1.0, bx: WALK_NODES.darkRoomEnt.local.x + 6, bz: WALK_NODES.darkRoomEnt.local.z - 1.0 },
      { ax: WALK_NODES.postFieldSouth.local.x - 6, az: WALK_NODES.postFieldSouth.local.z - 1.2, bx: WALK_NODES.postFieldSouth.local.x + 8, bz: WALK_NODES.postFieldSouth.local.z + 1.2 },
      // Art Gallery Walk (Open Right Path Beside Yoga Pavilion -> Bamboo Forest Upper Garden)
      { ax: yR - 0.8, az: yMidZ - 7, bx: yR - 0.8, bz: yMidZ + 8 },
      { ax: yR + 1.2, az: yMidZ + 7, bx: yR - 0.4, bz: yNorthZ + 2 },
      { ax: WALK_NODES.artWalk.local.x, az: yNorthZ - 1.0, bx: yR + 2, bz: yNorthZ + 1.0 },
      { ax: WALK_NODES.artWalk.local.x - 4, az: WALK_NODES.artGardenNorth.local.z, bx: WALK_NODES.artWalk.local.x + 4, bz: WALK_NODES.artGardenNorth.local.z + 1.5 },
      // Ensemble Festival (Audience gathering East in front of Midfield Stage facing Main Gate + flanks)
      { ax: pitchCX + 12.5, az: pitchCZ - 11, bx: pitchCX + 18.5, bz: pitchCZ - 2, yBase: 0.22 },
      { ax: pitchCX + 13.0, az: pitchCZ + 2, bx: pitchCX + 19.0, bz: pitchCZ + 11, yBase: 0.22 },
      { ax: pitchCX + 6.5, az: pitchCZ - 18, bx: pitchCX + 15.0, bz: pitchCZ - 14, yBase: 0.22 },
      { ax: pitchCX + 6.5, az: pitchCZ + 14, bx: pitchCX + 15.0, bz: pitchCZ + 18, yBase: 0.22 },
      { ax: WALK_NODES.pitchE.local.x, az: WALK_NODES.pitchE.local.z - 8, bx: WALK_NODES.fc.local.x, bz: WALK_NODES.fc.local.z + 4 },
      { ax: WALK_NODES.gate.local.x - 2, az: WALK_NODES.gate.local.z - 2, bx: WALK_NODES.pitchE.local.x + 2, bz: WALK_NODES.pitchE.local.z + 2 },
    ];

    peoplePatrols.forEach((pt, idx) => {
      const spriteH = 2.65;
      const spriteW = 1.32;
      const yBase = pt.yBase ?? 0.09;
      const sprite = new THREE.Sprite(spriteMats[idx % spriteMats.length]);
      sprite.scale.set(spriteW, spriteH, 1);
      sprite.position.set(pt.ax, yBase + spriteH / 2, pt.az);
      scene.add(sprite);
      animatedPeople.push({
        sprite,
        ax: pt.ax,
        az: pt.az,
        bx: pt.bx,
        bz: pt.bz,
        yBase,
        spriteH,
        speed: pt.speed ?? (0.14 + (idx % 5) * 0.025),
        phase: idx * 0.73,
      });
    });
  }

  // ---------------------------------------------------------------------------
  // 11. Animated Glowing Shortest-Path Route Ribbon & Moving Walk Pulses (Terrain-Aware, Clip-Proof)
  // ---------------------------------------------------------------------------
  const routeGroup = new THREE.Group();
  routeGroup.renderOrder = 8;
  scene.add(routeGroup);
  const isBlueRouteMode = initialRouteMode === 'blue';
  const isRedRouteMode = initialRouteMode === 'red';
  const defaultRouteBorder = isBlueRouteMode ? '#020617' : isRedRouteMode ? '#450a0a' : '#052e16';
  const defaultRouteColor = isBlueRouteMode ? '#2563eb' : isRedRouteMode ? '#ef4444' : '#22c55e';
  const defaultRouteEmissive = isBlueRouteMode ? '#1d4ed8' : isRedRouteMode ? '#dc2626' : '#16a34a';
  const defaultRouteHalo = isBlueRouteMode ? '#38bdf8' : isRedRouteMode ? '#fca5a5' : '#86efac';
  const defaultRoutePulse = isBlueRouteMode ? '#93c5fd' : isRedRouteMode ? '#fee2e2' : '#bbf7d0';

  const routeBorderMat = trackMat(
    new THREE.MeshBasicMaterial({
      color: defaultRouteBorder,
      polygonOffset: true,
      polygonOffsetFactor: -2,
      polygonOffsetUnits: -2,
    }),
  );
  const routeRibbonMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: defaultRouteColor,
      emissive: new THREE.Color(defaultRouteEmissive),
      emissiveIntensity: 2.1,
      roughness: 0.16,
      toneMapped: false,
      polygonOffset: true,
      polygonOffsetFactor: -4,
      polygonOffsetUnits: -4,
    }),
  );
  const routeHaloMat = trackMat(
    new THREE.MeshBasicMaterial({
      color: defaultRouteHalo,
      transparent: true,
      opacity: 0.82,
      depthWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: -3,
      polygonOffsetUnits: -3,
    }),
  );
  const routePulseMat = trackMat(
    new THREE.MeshBasicMaterial({
      color: defaultRoutePulse,
    }),
  );

  const getRouteSurfaceY = (x: number, z: number): number => {
    const gb = CENTRAL_GARDEN_BOUNDS;
    if (x >= gb.minX - 1.2 && x <= gb.maxX + 1.2 && z >= gb.minZ - 1.2 && z <= gb.maxZ + 1.2) {
      return 0.94;
    }
    return 0.22;
  };

  let dynamicRouteDisposables: Array<{ dispose: () => void }> = [];
  interface ActiveRouteAnimationTrack {
    points: LocalPoint[];
    totalLength: number;
    segLengths: number[];
    beads: THREE.Mesh[];
    destPulseRing: THREE.Mesh;
    ribbonMat: THREE.MeshStandardMaterial;
    haloMat: THREE.MeshBasicMaterial;
  }
  let routeTracks: ActiveRouteAnimationTrack[] = [];

  const setNavigationRoutes = (routes: NavigationRouteSpec[]) => {
    while (routeGroup.children.length > 0) {
      routeGroup.remove(routeGroup.children[0]);
    }
    dynamicRouteDisposables.forEach((d) => d.dispose());
    dynamicRouteDisposables = [];
    routeTracks = [];

    if (!routes || routes.length === 0) return;

    const xAxis = new THREE.Vector3(1, 0, 0);
    const dirVec = new THREE.Vector3();

    routes.forEach((routeSpec, routeIdx) => {
      const { points, targetLocal, colorHex, haloHex } = routeSpec;
      if (!points || points.length < 2) return;

      const usePrimary = routeIdx === 0 && !colorHex;
      const ribbonMat = usePrimary
        ? routeRibbonMat
        : trackMatLocal(
            new THREE.MeshStandardMaterial({
              color: colorHex ?? defaultRouteColor,
              emissive: new THREE.Color(colorHex ?? defaultRouteEmissive),
              emissiveIntensity: currentTheme === 'day' ? 1.05 : 2.1,
              roughness: 0.18,
              toneMapped: false,
              polygonOffset: true,
              polygonOffsetFactor: -4,
              polygonOffsetUnits: -4,
            }),
          );
      const haloMat = usePrimary
        ? routeHaloMat
        : trackMatLocal(
            new THREE.MeshBasicMaterial({
              color: haloHex ?? colorHex ?? defaultRouteHalo,
              transparent: true,
              opacity: currentTheme === 'day' ? 0.65 : 0.85,
              depthWrite: false,
              polygonOffset: true,
              polygonOffsetFactor: -3,
              polygonOffsetUnits: -3,
            }),
          );

      // Subdivide segments <= 6m so slopes over garden beds & thresholds never clip or get half-cut on zoom
      const subdivided: LocalPoint[] = [points[0]];
      for (let i = 0; i < points.length - 1; i++) {
        const a = points[i];
        const b = points[i + 1];
        const len = Math.hypot(b.x - a.x, b.z - a.z);
        const chunks = Math.max(1, Math.ceil(len / 6));
        for (let c = 1; c <= chunks; c++) {
          const t = c / chunks;
          subdivided.push({ x: a.x + (b.x - a.x) * t, z: a.z + (b.z - a.z) * t });
        }
      }

      const segLengths: number[] = [];
      let totalLength = 0;

      for (let i = 0; i < subdivided.length - 1; i++) {
        const a = subdivided[i];
        const b = subdivided[i + 1];
        const yA = getRouteSurfaceY(a.x, a.z);
        const yB = getRouteSurfaceY(b.x, b.z);
        const dx = b.x - a.x;
        const dy = yB - yA;
        const dz = b.z - a.z;
        const flatLen = Math.hypot(dx, dz);
        segLengths.push(flatLen);
        totalLength += flatLen;
        const len3d = Math.hypot(dx, dy, dz);
        if (len3d < 0.12) continue;

        const cx = (a.x + b.x) / 2;
        const cy = (yA + yB) / 2 + routeIdx * 0.03;
        const cz = (a.z + b.z) / 2;
        dirVec.set(dx, dy, dz).normalize();
        const quat = new THREE.Quaternion().setFromUnitVectors(xAxis, dirVec);

        // Dark forest-green contrast underlay prevents bright green path from blending into grass or light stone
        const borderGeo = new THREE.BoxGeometry(len3d + 1.0, 0.14, 3.25);
        dynamicRouteDisposables.push(borderGeo);
        const border = new THREE.Mesh(borderGeo, routeBorderMat);
        border.position.set(cx, cy + 0.15, cz);
        border.quaternion.copy(quat);
        border.renderOrder = 7;
        border.frustumCulled = false;
        routeGroup.add(border);

        const haloGeo = new THREE.BoxGeometry(len3d + 0.75, 0.18, 2.55);
        dynamicRouteDisposables.push(haloGeo);
        const halo = new THREE.Mesh(haloGeo, haloMat);
        halo.position.set(cx, cy + 0.23, cz);
        halo.quaternion.copy(quat);
        halo.renderOrder = 8;
        halo.frustumCulled = false;
        routeGroup.add(halo);

        const coreGeo = new THREE.BoxGeometry(len3d + 0.55, 0.34, 1.82);
        dynamicRouteDisposables.push(coreGeo);
        const core = new THREE.Mesh(coreGeo, ribbonMat);
        core.position.set(cx, cy + 0.35, cz);
        core.quaternion.copy(quat);
        core.renderOrder = 9;
        core.frustumCulled = false;
        routeGroup.add(core);
      }

      const jointBorderGeo = new THREE.CylinderGeometry(1.62, 1.62, 0.14, 14);
      const jointGeo = new THREE.CylinderGeometry(0.92, 0.92, 0.34, 14);
      dynamicRouteDisposables.push(jointBorderGeo, jointGeo);
      points.forEach((pt) => {
        const yPt = getRouteSurfaceY(pt.x, pt.z) + routeIdx * 0.03;
        const jb = new THREE.Mesh(jointBorderGeo, routeBorderMat);
        jb.position.set(pt.x, yPt + 0.15, pt.z);
        jb.renderOrder = 7;
        jb.frustumCulled = false;
        const j = new THREE.Mesh(jointGeo, ribbonMat);
        j.position.set(pt.x, yPt + 0.35, pt.z);
        j.renderOrder = 9;
        j.frustumCulled = false;
        routeGroup.add(jb, j);
      });

      const beads: THREE.Mesh[] = [];
      const beadGeo = new THREE.SphereGeometry(0.62, 10, 10);
      dynamicRouteDisposables.push(beadGeo);
      const beadCount = Math.max(4, Math.min(10, Math.floor(totalLength / 18)));
      for (let i = 0; i < beadCount; i++) {
        const bead = new THREE.Mesh(beadGeo, routePulseMat);
        bead.position.y = 0.86 + routeIdx * 0.03;
        bead.renderOrder = 10;
        bead.frustumCulled = false;
        routeGroup.add(bead);
        beads.push(bead);
      }

      const destPt = targetLocal ?? points[points.length - 1];
      const destY = getRouteSurfaceY(destPt.x, destPt.z);
      const destRingGeo = new THREE.RingGeometry(2.6, 4.0, 32);
      destRingGeo.rotateX(-Math.PI / 2);
      dynamicRouteDisposables.push(destRingGeo);
      const destPulseRing = new THREE.Mesh(destRingGeo, ribbonMat);
      destPulseRing.position.set(destPt.x, destY + 0.42 + routeIdx * 0.03, destPt.z);
      destPulseRing.renderOrder = 9;
      destPulseRing.frustumCulled = false;
      routeGroup.add(destPulseRing);

      routeTracks.push({
        points: subdivided,
        totalLength,
        segLengths,
        beads,
        destPulseRing,
        ribbonMat,
        haloMat,
      });
    });

    function trackMatLocal<T extends THREE.Material>(m: T): T {
      dynamicRouteDisposables.push(m);
      return m;
    }
  };

  const setNavigationRoute = (points: LocalPoint[] | null, targetLocal: LocalPoint | null) => {
    if (!points || points.length < 2) {
      setNavigationRoutes([]);
      return;
    }
    setNavigationRoutes([{ points, targetLocal: targetLocal ?? points[points.length - 1] }]);
  };

  // ---------------------------------------------------------------------------
  // 11a. Off-Campus Full Walkway Network Light-Group Highlight
  // ---------------------------------------------------------------------------
  const networkGroup = new THREE.Group();
  networkGroup.renderOrder = 5;
  scene.add(networkGroup);
  let dynamicNetworkDisposables: Array<{ dispose: () => void }> = [];

  const setWalkwayNetwork = (
    segments: Array<{ from: LocalPoint; to: LocalPoint }>,
    visible: boolean,
    mode: 'green' | 'red' | 'blue',
  ) => {
    while (networkGroup.children.length > 0) {
      networkGroup.remove(networkGroup.children[0]);
    }
    dynamicNetworkDisposables.forEach((d) => d.dispose());
    dynamicNetworkDisposables = [];

    if (!visible || !segments || segments.length === 0) return;

    const hex = mode === 'red' ? '#fca5a5' : mode === 'blue' ? '#93c5fd' : '#86efac';
    const mat = new THREE.MeshBasicMaterial({
      color: hex,
      transparent: true,
      opacity: 0.65,
      depthWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: -1,
      polygonOffsetUnits: -1,
    });
    dynamicNetworkDisposables.push(mat);

    const xAxis = new THREE.Vector3(1, 0, 0);
    const dirVec = new THREE.Vector3();

    for (const seg of segments) {
      const dx = seg.to.x - seg.from.x;
      const dz = seg.to.z - seg.from.z;
      const yA = getRouteSurfaceY(seg.from.x, seg.from.z);
      const yB = getRouteSurfaceY(seg.to.x, seg.to.z);
      const dy = yB - yA;
      const len3d = Math.hypot(dx, dy, dz);
      if (len3d < 0.2) continue;

      const geo = new THREE.BoxGeometry(len3d + 0.5, 0.08, 1.35);
      dynamicNetworkDisposables.push(geo);
      const mesh = new THREE.Mesh(geo, mat);
      dirVec.set(dx, dy, dz).normalize();
      mesh.position.set((seg.from.x + seg.to.x) / 2, (yA + yB) / 2 + 0.08, (seg.from.z + seg.to.z) / 2);
      mesh.quaternion.setFromUnitVectors(xAxis, dirVec);
      mesh.renderOrder = 5;
      mesh.frustumCulled = false;
      networkGroup.add(mesh);
    }
  };

  // ---------------------------------------------------------------------------
  // 11b. Admin 3-Color Solid Traffic Zone & Walkway Overlay (Blue = Low, Yellow = Moderate, Red = High)
  // ---------------------------------------------------------------------------
  const trafficGroup = new THREE.Group();
  trafficGroup.renderOrder = 7;
  scene.add(trafficGroup);

  const trafficLevelMats: Record<'blue' | 'yellow' | 'red', THREE.MeshStandardMaterial> = {
    blue: trackMat(
      new THREE.MeshStandardMaterial({
        color: '#2563eb',
        emissive: new THREE.Color('#3b82f6'),
        emissiveIntensity: 0.9,
        roughness: 0.25,
        toneMapped: false,
        polygonOffset: true,
        polygonOffsetFactor: -4,
        polygonOffsetUnits: -4,
      }),
    ),
    yellow: trackMat(
      new THREE.MeshStandardMaterial({
        color: '#eab308',
        emissive: new THREE.Color('#facc15'),
        emissiveIntensity: 1.15,
        roughness: 0.25,
        toneMapped: false,
        polygonOffset: true,
        polygonOffsetFactor: -4,
        polygonOffsetUnits: -4,
      }),
    ),
    red: trackMat(
      new THREE.MeshStandardMaterial({
        color: '#dc2626',
        emissive: new THREE.Color('#ef4444'),
        emissiveIntensity: 1.45,
        roughness: 0.22,
        toneMapped: false,
        polygonOffset: true,
        polygonOffsetFactor: -4,
        polygonOffsetUnits: -4,
      }),
    ),
  };

  const trafficAreaMats: Record<'blue' | 'yellow' | 'red', THREE.MeshBasicMaterial> = {
    blue: trackMat(
      new THREE.MeshBasicMaterial({
        color: '#2563eb',
        transparent: true,
        opacity: 0.42,
        depthWrite: false,
      }),
    ),
    yellow: trackMat(
      new THREE.MeshBasicMaterial({
        color: '#eab308',
        transparent: true,
        opacity: 0.58,
        depthWrite: false,
      }),
    ),
    red: trackMat(
      new THREE.MeshBasicMaterial({
        color: '#dc2626',
        transparent: true,
        opacity: 0.66,
        depthWrite: false,
      }),
    ),
  };

  let dynamicTrafficDisposables: Array<{ dispose: () => void }> = [];
  let cachedSegments: TrafficSegmentSpec[] = [];
  let cachedZones: TrafficZoneSpec[] = [];

  const rebuildTrafficVisuals = () => {
    while (trafficGroup.children.length > 0) {
      trafficGroup.remove(trafficGroup.children[0]);
    }
    zoneClickables.length = 0;
    dynamicTrafficDisposables.forEach((d) => d.dispose());
    dynamicTrafficDisposables = [];

    // 1. Render clickable solid 3-color Admin occupancy zones
    if (cachedZones.length > 0) {
      const outlineMatNormal = new THREE.MeshBasicMaterial({
        color: '#ffffff',
        transparent: true,
        opacity: 0.72,
      });
      const outlineMatSelected = new THREE.MeshBasicMaterial({
        color: '#f8fafc',
      });
      dynamicTrafficDisposables.push(outlineMatNormal, outlineMatSelected);

      for (const zone of cachedZones) {
        const w = Math.max(4, zone.boundsLocal.maxX - zone.boundsLocal.minX);
        const d = Math.max(4, zone.boundsLocal.maxZ - zone.boundsLocal.minZ);
        const cx = (zone.boundsLocal.minX + zone.boundsLocal.maxX) / 2;
        const cz = (zone.boundsLocal.minZ + zone.boundsLocal.maxZ) / 2;
        const baseY = getRouteSurfaceY(cx, cz);

        const zoneGeo = new THREE.BoxGeometry(w, 0.34, d);
        dynamicTrafficDisposables.push(zoneGeo);
        const zoneMesh = new THREE.Mesh(zoneGeo, trafficAreaMats[zone.level]);
        zoneMesh.position.set(cx, baseY + 0.25, cz);
        zoneMesh.renderOrder = 6;
        zoneMesh.userData.zoneId = zone.zoneId;
        trafficGroup.add(zoneMesh);
        zoneClickables.push(zoneMesh);

        // Perimeter border edges for clean polygon readability
        const borderThickness = zone.selected ? 0.85 : 0.42;
        const borderMat = zone.selected ? outlineMatSelected : outlineMatNormal;
        const nGeo = new THREE.BoxGeometry(w + borderThickness, 0.28, borderThickness);
        const eGeo = new THREE.BoxGeometry(borderThickness, 0.28, d + borderThickness);
        dynamicTrafficDisposables.push(nGeo, eGeo);

        const north = new THREE.Mesh(nGeo, borderMat);
        north.position.set(cx, baseY + 0.42, zone.boundsLocal.maxZ);
        const south = new THREE.Mesh(nGeo, borderMat);
        south.position.set(cx, baseY + 0.42, zone.boundsLocal.minZ);
        const east = new THREE.Mesh(eGeo, borderMat);
        east.position.set(zone.boundsLocal.maxX, baseY + 0.42, cz);
        const west = new THREE.Mesh(eGeo, borderMat);
        west.position.set(zone.boundsLocal.minX, baseY + 0.42, cz);
        north.userData.zoneId = zone.zoneId;
        south.userData.zoneId = zone.zoneId;
        east.userData.zoneId = zone.zoneId;
        west.userData.zoneId = zone.zoneId;
        trafficGroup.add(north, south, east, west);
        zoneClickables.push(north, south, east, west);

        // Zone clickable beacon orb at zone center
        const orbGeo = new THREE.CylinderGeometry(1.75, 1.75, 0.9, 20);
        dynamicTrafficDisposables.push(orbGeo);
        const orb = new THREE.Mesh(orbGeo, trafficLevelMats[zone.level]);
        orb.position.set(zone.centerLocal.x, baseY + 1.0, zone.centerLocal.z);
        orb.userData.zoneId = zone.zoneId;
        trafficGroup.add(orb);
        zoneClickables.push(orb);
      }
    }

    // 2. Render walkway crowd segments in strictly 3 levels (blue / yellow / red)
    if (cachedSegments.length > 0) {
      const xAxis = new THREE.Vector3(1, 0, 0);
      const dirVec = new THREE.Vector3();
      const jointGeo = new THREE.CylinderGeometry(1.1, 1.1, 0.22, 12);
      dynamicTrafficDisposables.push(jointGeo);

      for (const seg of cachedSegments) {
        const mat = trafficLevelMats[seg.level] ?? trafficLevelMats.blue;
        const dx = seg.to.x - seg.from.x;
        const dz = seg.to.z - seg.from.z;
        const len = Math.hypot(dx, dz);
        if (len < 0.2) continue;

        const yA = getRouteSurfaceY(seg.from.x, seg.from.z);
        const yB = getRouteSurfaceY(seg.to.x, seg.to.z);
        const dy = yB - yA;
        const len3d = Math.hypot(dx, dy, dz);
        const yOffset = seg.level === 'red' ? 0.56 : seg.level === 'yellow' ? 0.52 : 0.48;
        const lineWidth = seg.level === 'red' ? 2.6 : seg.level === 'yellow' ? 2.1 : 1.7;

        dirVec.set(dx, dy, dz).normalize();
        const quat = new THREE.Quaternion().setFromUnitVectors(xAxis, dirVec);

        const lineGeo = new THREE.BoxGeometry(len3d + 0.6, 0.2, lineWidth);
        dynamicTrafficDisposables.push(lineGeo);
        const lineMesh = new THREE.Mesh(lineGeo, mat);
        lineMesh.position.set((seg.from.x + seg.to.x) / 2, (yA + yB) / 2 + yOffset, (seg.from.z + seg.to.z) / 2);
        lineMesh.quaternion.copy(quat);
        lineMesh.renderOrder = 8;
        lineMesh.frustumCulled = false;
        trafficGroup.add(lineMesh);

        const jFrom = new THREE.Mesh(jointGeo, mat);
        jFrom.position.set(seg.from.x, yA + yOffset, seg.from.z);
        jFrom.renderOrder = 8;
        const jTo = new THREE.Mesh(jointGeo, mat);
        jTo.position.set(seg.to.x, yB + yOffset, seg.to.z);
        jTo.renderOrder = 8;
        trafficGroup.add(jFrom, jTo);
      }
    }
  };

  const setTrafficSegments = (segments: TrafficSegmentSpec[]) => {
    cachedSegments = segments ?? [];
    rebuildTrafficVisuals();
  };

  const setTrafficZones = (zones: TrafficZoneSpec[]) => {
    cachedZones = zones ?? [];
    rebuildTrafficVisuals();
  };

  // ---------------------------------------------------------------------------
  // 12. High-Visibility Neon Cyan + Gold 3D GPS Pointer Beacon (On-Campus Only)
  // ---------------------------------------------------------------------------
  const gpsGroup = new THREE.Group();
  gpsGroup.visible = false;

  const shadowDiscMat = trackMat(
    new THREE.MeshBasicMaterial({
      map: textures.contactShadowMap,
      transparent: true,
      opacity: 0.65,
      depthWrite: false,
    }),
  );
  const beaconShadow = new THREE.Mesh(trackGeo(new THREE.CircleGeometry(3.4, 24)), shadowDiscMat);
  beaconShadow.rotation.x = -Math.PI / 2;
  beaconShadow.position.y = 0.12;
  gpsGroup.add(beaconShadow);

  const accDiscMat = trackMat(
    new THREE.MeshBasicMaterial({
      color: '#22c55e',
      transparent: true,
      opacity: 0.20,
      depthWrite: false,
    }),
  );
  const accDisc = new THREE.Mesh(trackGeo(new THREE.CircleGeometry(1, 36)), accDiscMat);
  accDisc.rotation.x = -Math.PI / 2;
  accDisc.position.y = 0.14;
  gpsGroup.add(accDisc);

  const accRingMat = trackMat(
    new THREE.MeshBasicMaterial({
      color: '#4ade80',
      transparent: true,
      opacity: 0.95,
      depthWrite: false,
    }),
  );
  const accRing = new THREE.Mesh(trackGeo(new THREE.RingGeometry(0.9, 1.0, 40)), accRingMat);
  accRing.rotation.x = -Math.PI / 2;
  accRing.position.y = 0.16;
  gpsGroup.add(accRing);

  const pulseWaveMat = trackMat(
    new THREE.MeshBasicMaterial({
      color: '#4ade80',
      transparent: true,
      opacity: 0.90,
      depthWrite: false,
    }),
  );
  const pulseWave = new THREE.Mesh(trackGeo(new THREE.RingGeometry(2.8, 3.9, 32)), pulseWaveMat);
  pulseWave.rotation.x = -Math.PI / 2;
  pulseWave.position.y = 0.2;
  gpsGroup.add(pulseWave);

  const isBlueBeacon = initialRouteMode === 'blue';
  const isRedBeacon = initialRouteMode === 'red';
  const beaconNeonColor = isBlueBeacon ? '#2563eb' : isRedBeacon ? '#ef4444' : '#22c55e';
  const beaconNeonEmissive = isBlueBeacon ? '#1d4ed8' : isRedBeacon ? '#dc2626' : '#22c55e';
  const beaconMintColor = isBlueBeacon ? '#38bdf8' : isRedBeacon ? '#fca5a5' : '#86efac';
  const beaconMintEmissive = isBlueBeacon ? '#0284c7' : isRedBeacon ? '#b91c1c' : '#4ade80';
  const beaconContrastColor = isBlueBeacon ? '#030712' : isRedBeacon ? '#450a0a' : '#052e16';
  const beaconBeamColor = isBlueBeacon ? '#2563eb' : isRedBeacon ? '#ef4444' : '#22c55e';
  const beaconPulseColor = isBlueBeacon ? '#60a5fa' : isRedBeacon ? '#f87171' : '#4ade80';

  const neonGreenMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: beaconNeonColor,
      emissive: new THREE.Color(beaconNeonEmissive),
      emissiveIntensity: 2.2,
      roughness: 0.14,
      toneMapped: false,
    }),
  );
  const mintGreenMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: beaconMintColor,
      emissive: new THREE.Color(beaconMintEmissive),
      emissiveIntensity: 2.2,
      roughness: 0.14,
      toneMapped: false,
    }),
  );
  const gpsContrastMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: beaconContrastColor,
      emissive: new THREE.Color(beaconContrastColor),
      emissiveIntensity: 0.35,
      roughness: 0.45,
    }),
  );
  const greenBeamMat = trackMat(
    new THREE.MeshBasicMaterial({
      color: beaconBeamColor,
      transparent: true,
      opacity: 0.52,
      depthWrite: false,
    }),
  );

  // High-contrast circular GPS pointer (dark collar + vivid glowing core + tall vertical beacon)
  const gpsOuterDisc = new THREE.Mesh(
    trackGeo(new THREE.CylinderGeometry(2.9, 2.9, 0.38, 36)),
    gpsContrastMat,
  );
  gpsOuterDisc.position.y = 1.32;
  gpsOuterDisc.castShadow = castShadow;
  gpsGroup.add(gpsOuterDisc);

  const gpsInnerCircle = new THREE.Mesh(
    trackGeo(new THREE.CylinderGeometry(2.2, 2.2, 0.46, 36)),
    neonGreenMat,
  );
  gpsInnerCircle.position.y = 1.40;
  gpsGroup.add(gpsInnerCircle);

  const collar = new THREE.Mesh(trackGeo(new THREE.TorusGeometry(2.85, 0.28, 12, 36)), mintGreenMat);
  collar.rotation.x = Math.PI / 2;
  collar.position.y = 1.45;
  gpsGroup.add(collar);

  const gpsCore = new THREE.Mesh(trackGeo(new THREE.CylinderGeometry(0.95, 0.95, 0.56, 28)), mintGreenMat);
  gpsCore.position.y = 1.50;
  gpsGroup.add(gpsCore);

  // Far-visible tall glowing beacon column + elevated spinning diamond pin above buildings
  const gpsBeam = new THREE.Mesh(
    trackGeo(new THREE.CylinderGeometry(0.32, 0.62, 10.2, 16)),
    greenBeamMat,
  );
  gpsBeam.position.y = 6.7;
  gpsGroup.add(gpsBeam);

  const gpsBeamCore = new THREE.Mesh(
    trackGeo(new THREE.CylinderGeometry(0.14, 0.14, 10.6, 12)),
    mintGreenMat,
  );
  gpsBeamCore.position.y = 6.9;
  gpsGroup.add(gpsBeamCore);

  const gpsSkyDiamond = new THREE.Mesh(
    trackGeo(new THREE.OctahedronGeometry(1.55, 0)),
    neonGreenMat,
  );
  gpsSkyDiamond.position.y = 12.6;
  gpsGroup.add(gpsSkyDiamond);

  const gpsSkyOrbit = new THREE.Mesh(
    trackGeo(new THREE.TorusGeometry(2.15, 0.22, 12, 32)),
    mintGreenMat,
  );
  gpsSkyOrbit.rotation.x = Math.PI / 2;
  gpsSkyOrbit.position.y = 12.6;
  gpsGroup.add(gpsSkyOrbit);

  // Always-visible X-ray circular GPS overlay so pointer shines cleanly even inside buildings
  const xrayGreenMat = trackMat(
    new THREE.MeshBasicMaterial({
      color: beaconNeonColor,
      transparent: true,
      opacity: 0.92,
      depthTest: false,
      depthWrite: false,
      side: THREE.DoubleSide,
    }),
  );
  const xrayContrastMat = trackMat(
    new THREE.MeshBasicMaterial({
      color: beaconContrastColor,
      transparent: true,
      opacity: 0.95,
      depthTest: false,
      depthWrite: false,
      side: THREE.DoubleSide,
    }),
  );
  const xrayMintMat = trackMat(
    new THREE.MeshBasicMaterial({
      color: beaconMintColor,
      transparent: true,
      opacity: 0.96,
      depthTest: false,
      depthWrite: false,
      side: THREE.DoubleSide,
    }),
  );
  const xrayPulseMat = trackMat(
    new THREE.MeshBasicMaterial({
      color: beaconPulseColor,
      transparent: true,
      opacity: 0.82,
      depthTest: false,
      depthWrite: false,
      side: THREE.DoubleSide,
    }),
  );

  const xrayContrastRing = new THREE.Mesh(trackGeo(new THREE.RingGeometry(2.25, 3.15, 40)), xrayContrastMat);
  xrayContrastRing.rotation.x = -Math.PI / 2;
  xrayContrastRing.position.y = 1.65;
  xrayContrastRing.renderOrder = 30;
  gpsGroup.add(xrayContrastRing);

  const xrayGreenDisc = new THREE.Mesh(trackGeo(new THREE.CircleGeometry(2.2, 36)), xrayGreenMat);
  xrayGreenDisc.rotation.x = -Math.PI / 2;
  xrayGreenDisc.position.y = 1.65;
  xrayGreenDisc.renderOrder = 31;
  gpsGroup.add(xrayGreenDisc);

  const xrayMintDot = new THREE.Mesh(trackGeo(new THREE.CircleGeometry(0.9, 28)), xrayMintMat);
  xrayMintDot.rotation.x = -Math.PI / 2;
  xrayMintDot.position.y = 1.66;
  xrayMintDot.renderOrder = 32;
  gpsGroup.add(xrayMintDot);

  const xrayPulseRing = new THREE.Mesh(trackGeo(new THREE.RingGeometry(3.1, 3.85, 36)), xrayPulseMat);
  xrayPulseRing.rotation.x = -Math.PI / 2;
  xrayPulseRing.position.y = 1.64;
  xrayPulseRing.renderOrder = 29;
  gpsGroup.add(xrayPulseRing);

  const headingPivot = new THREE.Group();
  headingPivot.position.y = 1.68;
  const headingArrowCone = new THREE.Mesh(
    trackGeo(new THREE.ConeGeometry(1.15, 2.8, 4)),
    mintGreenMat,
  );
  headingArrowCone.rotation.x = Math.PI / 2; // +Z tip = 0° North
  headingArrowCone.position.z = 3.85;
  headingPivot.add(headingArrowCone);

  const headingArrowBase = new THREE.Mesh(
    trackGeo(new THREE.BoxGeometry(0.55, 0.14, 2.1)),
    neonGreenMat,
  );
  headingArrowBase.position.z = 2.1;
  headingPivot.add(headingArrowBase);
  gpsGroup.add(headingPivot);
  scene.add(gpsGroup);

  const gpsBeacon: GpsBeaconController = {
    group: gpsGroup,
    setPose: (x, z, accuracyMeters, headingDeg, onCampus) => {
      if (onCampus) {
        gpsGroup.visible = true;
        gpsGroup.position.set(x, 0, z);
        const clampedR = Math.max(2.8, Math.min(8.0, accuracyMeters));
        accDisc.scale.set(clampedR, clampedR, 1);
        accRing.scale.set(clampedR, clampedR, 1);
        if (headingDeg !== null && Number.isFinite(headingDeg)) {
          headingPivot.visible = true;
          headingPivot.rotation.y = (headingDeg * Math.PI) / 180;
        } else {
          headingPivot.visible = false;
        }
      } else {
        gpsGroup.visible = false;
      }
    },
    tickAnimation: (elapsed) => {
      if (gpsGroup.visible) {
        const pulseScale = 1 + Math.sin(elapsed * 3.2) * 0.08;
        gpsOuterDisc.scale.set(pulseScale, 1, pulseScale);
        gpsInnerCircle.scale.set(pulseScale, 1, pulseScale);
        collar.scale.set(pulseScale, pulseScale, 1);
        xrayContrastRing.scale.set(pulseScale, pulseScale, 1);
        xrayGreenDisc.scale.set(pulseScale, pulseScale, 1);
        const bobY = 12.6 + Math.sin(elapsed * 2.4) * 0.45;
        gpsSkyDiamond.position.y = bobY;
        gpsSkyDiamond.rotation.y = elapsed * 1.4;
        gpsSkyOrbit.position.y = bobY;
        gpsSkyOrbit.scale.set(pulseScale, pulseScale, 1);
        const p = (elapsed * 0.9) % 1;
        const s = 1 + p * 2.4;
        pulseWave.scale.set(s, s, 1);
        pulseWaveMat.opacity = (1 - p) * 0.85;
        xrayPulseRing.scale.set(s, s, 1);
        xrayPulseMat.opacity = (1 - p) * 0.78;
      }
    },
  };

  let currentTheme: CampusTheme = initialTheme;

  // ---------------------------------------------------------------------------
  // 13. Animated Beacons, Subtle Pulsing Route Line & GPS Pulse Loop
  // ---------------------------------------------------------------------------
  const updateSimulation = (_dt: number, elapsed: number) => {
    for (const fm of floatingMarkers) {
      fm.diamond.position.y = fm.baseY + Math.sin(elapsed * 2.2 + fm.phase) * 0.35;
      fm.diamond.rotation.y = elapsed * 1.15 + fm.phase;
      fm.ring.position.y = fm.diamond.position.y;
    }

    for (const person of animatedPeople) {
      const t = 0.5 - 0.5 * Math.cos(elapsed * person.speed + person.phase);
      const px = person.ax + (person.bx - person.ax) * t;
      const pz = person.az + (person.bz - person.az) * t;
      const strideBob = Math.abs(Math.sin(elapsed * person.speed * 14 + person.phase)) * 0.14;
      person.sprite.position.set(px, person.yBase + person.spriteH / 2 + strideBob, pz);
    }

    const wave = 0.5 + 0.5 * Math.sin(elapsed * 3.4);
    const isDay = currentTheme === 'day';
    for (const track of routeTracks) {
      if (track.points.length >= 2 && track.totalLength > 0.5) {
        track.ribbonMat.emissiveIntensity = (isDay ? 0.95 : 1.75) + wave * (isDay ? 0.55 : 1.15);
        track.haloMat.opacity = (isDay ? 0.50 : 0.62) + wave * (isDay ? 0.25 : 0.30);
        const n = track.beads.length;
        for (let b = 0; b < n; b++) {
          const progress = ((elapsed * 18) / track.totalLength + b / n) % 1;
          let targetDist = progress * track.totalLength;
          for (let s = 0; s < track.segLengths.length; s++) {
            const segL = track.segLengths[s];
            if (targetDist <= segL || s === track.segLengths.length - 1) {
              const frac = segL > 0 ? Math.min(1, targetDist / segL) : 0;
              const p0 = track.points[s];
              const p1 = track.points[s + 1];
              const bx = p0.x + (p1.x - p0.x) * frac;
              const bz = p0.z + (p1.z - p0.z) * frac;
              track.beads[b].position.set(bx, getRouteSurfaceY(bx, bz) + 0.62, bz);
              break;
            }
            targetDist -= segL;
          }
        }
      }
      const s = 1 + Math.sin(elapsed * 3.8) * 0.18;
      track.destPulseRing.scale.set(s, s, 1);
    }

    gpsBeacon.tickAnimation(elapsed);
  };

  // Colorful Zephyr 2026 Festival Lights Along Main Avenue (vibrant multi-hue glow in Night mode)
  const festivalBulbPalette = ['#f472b6', '#22d3ee', '#fbbf24', '#34d399', '#a78bfa'];
  const festivalBulbMats = festivalBulbPalette.map((hex) =>
    trackMat(
      new THREE.MeshStandardMaterial({
        color: '#ffffff',
        emissive: new THREE.Color(hex),
        emissiveIntensity: 0.14,
        roughness: 0.25,
      }),
    ),
  );
  {
    const lanternPostGeo = trackGeo(new THREE.CylinderGeometry(0.08, 0.11, 3.6, 8));
    const lanternBulbGeo = trackGeo(new THREE.SphereGeometry(0.36, 10, 10));
    const postPositions: Array<[number, number]> = [];
    for (
      let lx = WALK_NODES.oldRightAve.local.x + 6;
      lx <= WALK_NODES.pitchE.local.x - 4;
      lx += 16
    ) {
      postPositions.push([lx, WALK_NODES.gsBC.local.z + 5.6]);
    }
    postPositions.forEach(([px, pz], idx) => {
      const post = new THREE.Mesh(lanternPostGeo, darkMetalMat);
      post.position.set(px, 1.8, pz);
      const bulb = new THREE.Mesh(
        lanternBulbGeo,
        festivalBulbMats[idx % festivalBulbMats.length],
      );
      bulb.position.set(px, 3.78, pz);
      scene.add(post, bulb);
    });
  }

  const setTheme = (theme: CampusTheme) => {
    currentTheme = theme;
    const isDay = theme === 'day';

    skyMat.uniforms.uTopColor.value.set(isDay ? '#3b82f6' : '#1b1154');
    skyMat.uniforms.uHorizonColor.value.set(isDay ? '#bfdbfe' : '#5b21b6');
    outerGroundMat.color.set(isDay ? '#8fa896' : '#1b1447');

    scene.environmentIntensity = isDay ? 0.32 : 0.24;
    hemiLight.color.set(isDay ? '#d6ecff' : '#818cf8');
    hemiLight.groundColor.set(isDay ? '#47664e' : '#2e1065');
    hemiLight.intensity = isDay ? 0.62 : 0.62;

    moonKeyLight.color.set(isDay ? '#fff8e7' : '#a5b4fc');
    moonKeyLight.intensity = isDay ? 1.38 : 0.78;

    warmRimLight.color.set(isDay ? '#bae6fd' : '#f472b6');
    warmRimLight.intensity = isDay ? 0.26 : 0.58;

    for (const item of nightPointLights) {
      item.light.intensity = isDay ? item.nightIntensity * 0.1 : item.nightIntensity * 1.45;
    }

    campusBaseMat.color.set(isDay ? '#7f91a6' : '#253563');
    campusLawnMat.color.set(isDay ? '#25683b' : '#16874e');
    wallMat.color.set(isDay ? '#7e8fa6' : '#6378a3');
    wallCapMat.color.set(isDay ? '#a16207' : '#f59e0b');
    paverMat.color.set(isDay ? '#9aa7b8' : '#3d4f78');

    cementPlazaMat.color.set(isDay ? '#b8c4d4' : '#cbd5e1');
    cementPlazaMat.emissiveIntensity = isDay ? 0.02 : 0.48;

    curbMat.color.set(isDay ? '#566478' : '#232e59');
    plinthMat.color.set(isDay ? '#7c8ba1' : '#4a5c8a');
    trimStoneMat.color.set(isDay ? '#b0bccd' : '#6f82ad');

    heritageWallMat.color.set(isDay ? '#e4dccb' : '#8195b8');
    heritageWallMat.emissiveIntensity = isDay ? 0.05 : 2.5;

    modernWallMat.color.set(isDay ? '#cbd5e1' : '#768eb3');
    modernWallMat.emissiveIntensity = isDay ? 0.05 : 2.4;

    terracottaRoofMat.color.set(isDay ? '#a34031' : '#b24838');
    yogaRoofMat.color.set(isDay ? '#b66c2c' : '#d97706');

    nightBulbMat.emissiveIntensity = isDay ? 0.08 : 2.6;
    floodHeadMat.emissiveIntensity = isDay ? 0.12 : 3.0;
    gardenLampMat.emissiveIntensity = isDay ? 0.08 : 2.65;
    stageSpotMat.opacity = isDay ? 0.02 : 0.14;
    for (const mat of festivalBulbMats) {
      mat.emissiveIntensity = isDay ? 0.1 : 2.85;
    }

    const applyActiveGroupColors = () => {
      const isBlue = currentRouteMode === 'blue';
      const isRed = currentRouteMode === 'red';

      const borderHex = isBlue ? '#020617' : isRed ? '#450a0a' : '#052e16';
      const ribbonHex = isBlue ? '#2563eb' : isRed ? '#ef4444' : isDay ? '#22c55e' : '#4ade80';
      const ribbonEmissiveHex = isBlue ? '#1d4ed8' : isRed ? '#dc2626' : isDay ? '#16a34a' : '#22c55e';
      const haloHex = isBlue ? '#60a5fa' : isRed ? '#fca5a5' : isDay ? '#86efac' : '#4ade80';
      const pulseHex = isBlue ? '#93c5fd' : isRed ? '#fee2e2' : '#bbf7d0';

      routeBorderMat.color.set(borderHex);
      routeRibbonMat.color.set(ribbonHex);
      routeRibbonMat.emissive.set(ribbonEmissiveHex);
      routeRibbonMat.emissiveIntensity = isDay ? 1.05 : 2.45;
      routeHaloMat.color.set(haloHex);
      routeHaloMat.opacity = isDay ? 0.65 : 0.85;
      routePulseMat.color.set(pulseHex);

      // Update GPS beacon + directional cone materials to active group color
      const bNeon = isBlue ? '#2563eb' : isRed ? '#ef4444' : '#22c55e';
      const bNeonEm = isBlue ? '#1d4ed8' : isRed ? '#dc2626' : '#22c55e';
      const bMint = isBlue ? '#60a5fa' : isRed ? '#fca5a5' : '#86efac';
      const bMintEm = isBlue ? '#0284c7' : isRed ? '#b91c1c' : '#4ade80';
      const bContrast = isBlue ? '#030712' : isRed ? '#450a0a' : '#052e16';

      accDiscMat.color.set(bNeon);
      accRingMat.color.set(bMint);
      pulseWaveMat.color.set(bMint);
      neonGreenMat.color.set(bNeon);
      neonGreenMat.emissive.set(bNeonEm);
      mintGreenMat.color.set(bMint);
      mintGreenMat.emissive.set(bMintEm);
      gpsContrastMat.color.set(bContrast);
      gpsContrastMat.emissive.set(bContrast);
      greenBeamMat.color.set(bNeon);
      xrayGreenMat.color.set(bNeon);
      xrayContrastMat.color.set(bContrast);
      xrayMintMat.color.set(bMint);
      xrayPulseMat.color.set(bMint);
    };

    applyActiveGroupColors();
  };

  const setRouteMode = (mode: 'green' | 'red' | 'blue') => {
    currentRouteMode = mode;
    if (yogaRegMarkerGroup) {
      yogaRegMarkerGroup.visible = currentPointMarkersVisible && mode !== 'red';
    }
    if (redRegMarkerGroup) {
      redRegMarkerGroup.visible = currentPointMarkersVisible && mode === 'red';
    }
    if (redRegKioskGroup) {
      redRegKioskGroup.visible = mode === 'red' || !currentPointMarkersVisible;
    }
    if (parkRedMarkerGroup) {
      parkRedMarkerGroup.visible = currentPointMarkersVisible && mode === 'red';
    }
    if (dispersalEastMarkerGroup) {
      dispersalEastMarkerGroup.visible = currentPointMarkersVisible && mode !== 'red';
    }
    setTheme(currentTheme);
  };

  const setRedRegistrationLocal = (pt: LocalPoint) => {
    if (redRegKioskGroup) {
      redRegKioskGroup.position.set(pt.x, 0.12, pt.z);
    }
    if (redRegMarkerGroup) {
      redRegMarkerGroup.position.set(pt.x, 0.18, pt.z);
    }
    if (redRegAnchor) {
      redRegAnchor.position.set(pt.x, 0.18 + 18.0 + 2.2 + 4.3, pt.z);
    }
  };

  const setPointMarkersVisible = (visible: boolean) => {
    currentPointMarkersVisible = visible;
    for (const g of markerGroups) {
      g.visible = visible;
    }
    if (yogaRegMarkerGroup) {
      yogaRegMarkerGroup.visible = visible && currentRouteMode !== 'red';
    }
    if (redRegMarkerGroup) {
      redRegMarkerGroup.visible = visible && currentRouteMode === 'red';
    }
    if (redRegKioskGroup) {
      redRegKioskGroup.visible = currentRouteMode === 'red' || !visible;
    }
    if (parkRedMarkerGroup) {
      parkRedMarkerGroup.visible = visible && currentRouteMode === 'red';
    }
    if (dispersalEastMarkerGroup) {
      dispersalEastMarkerGroup.visible = visible && currentRouteMode !== 'red';
    }
  };

  setTheme(initialTheme);

  return {
    campusCenter,
    campusBounds,
    skyMesh,
    clickables,
    zoneClickables,
    identifierAnchors,
    gpsBeacon,
    setTheme,
    setRouteMode,
    setRedRegistrationLocal,
    setPointMarkersVisible,
    setNavigationRoute,
    setNavigationRoutes,
    setWalkwayNetwork,
    setTrafficSegments,
    setTrafficZones,
    updateSimulation,
    dispose: () => {
      dynamicRouteDisposables.forEach((d) => d.dispose());
      dynamicNetworkDisposables.forEach((d) => d.dispose());
      dynamicTrafficDisposables.forEach((d) => d.dispose());
      disposables.forEach((d) => d.dispose());
    },
  };
}
