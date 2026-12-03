export interface LatLng {
  lat: number;
  lng: number;
}

export interface LocalPoint {
  x: number;
  z: number;
}

export interface WalkNode {
  id: string;
  label: string;
  local: LocalPoint;
  latLng: LatLng;
}

export type SpotCategory = 'building' | 'food' | 'show' | 'exhibit' | 'service';

export interface CampusBuilding {
  id: string;
  name: string;
  shortName: string;
  floors: number;
  category: 'academic' | 'pavilion' | 'sports' | 'landmark';
  description: string;
  facilities: string[];
  entranceNodeIds: string[];
  entranceGateLocal: LocalPoint;
  entranceGateFacing: 'N' | 'S' | 'E' | 'W';
  centerLocal: LocalPoint;
  centerLatLng: LatLng;
  boundsLocal: { minX: number; maxX: number; minZ: number; maxZ: number };
  polygonsLocal: LocalPoint[][];
  polygonsLatLng: LatLng[][];
  courtyardLocal?: LocalPoint[];
  courtyardLatLng?: LatLng[];
  roofColor: string;
  wallColor: string;
}

export interface CampusZone {
  id: string;
  name: string;
  kind: 'pitch' | 'court' | 'plaza' | 'forecourt' | 'stage' | 'garden' | 'cement' | 'simulation';
  boundsLocal: { minX: number; maxX: number; minZ: number; maxZ: number };
  polygonLocal: LocalPoint[];
  polygonLatLng: LatLng[];
  centerLatLng: LatLng;
  fillColor: string;
  strokeColor: string;
}

export interface CampusPlace {
  id: string;
  name: string;
  category: SpotCategory;
  buildingId: string;
  buildingName: string;
  floor: string;
  description: string;
  keywords?: string[];
  startTime?: string;
  entranceNodeId: string;
  latLng: LatLng;
  local: LocalPoint;
}

export interface EventScheduleConfig {
  eventName: string;
  edition: string;
  venue: string;
  startTime: string;
  subtitle: string;
}

export const CONFLUENCE_EVENT: EventScheduleConfig = {
  eventName: 'Mime Show',
  edition: 'Zephyr 2026',
  venue: 'Football Field Main Stage',
  startTime: '',
  subtitle:
    'Zephyr 2026 Mime Show live main stage and open-air showcase on the Football Field.',
};

// Exact GPS calibration anchored to Sanskriti The Gurukul, Guwahati
export const CAMPUS_ORIGIN: LatLng = {
  lat: 26.1041419,
  lng: 91.7183572,
};

// Geometric center of the calibrated campus for satellite framing
export const CAMPUS_VISUAL_CENTER: LatLng = {
  lat: 26.10407,
  lng: 91.71836,
};

const REF_PX = { x: 951, y: 407 };
// 3D campus scale (25m per 145px) for clear, walkable 3D aisles & buildings
const METERS_PER_PX = 25 / 145;
const METERS_PER_DEG_LON = 111320 * Math.cos((CAMPUS_ORIGIN.lat * Math.PI) / 180);
const METERS_PER_DEG_LAT = 110574;

// Invertible satellite calibration anchoring 3D Old Academic Block center -> real Google Satellite.
// +X = East (+lng), +Z = North (+lat) so walking toward New Academic Block (+Z) tracks true physical direction.
const SAT_ANCHOR_LOCAL = { x: -115.69, z: -13.28 };
const SAT_ANCHOR_LATLNG = { lat: 26.104186, lng: 91.717562 };
const SAT_SCALE_X = 0.742;
const SAT_SCALE_Z = 0.64;
const SAT_ROT_RAD = 0.094; // ~5.4° clockwise
const SAT_COS = Math.cos(SAT_ROT_RAD);
const SAT_SIN = Math.sin(SAT_ROT_RAD);

export function pxToLocal(px: number, py: number): LocalPoint {
  return {
    x: (px - REF_PX.x) * METERS_PER_PX,
    z: (py - REF_PX.y) * METERS_PER_PX,
  };
}

export function localToLatLng(pt: LocalPoint): LatLng {
  const ux = (pt.x - SAT_ANCHOR_LOCAL.x) * SAT_SCALE_X;
  const uz = (pt.z - SAT_ANCHOR_LOCAL.z) * SAT_SCALE_Z;
  const eastM = ux * SAT_COS + uz * SAT_SIN;
  const northM = -ux * SAT_SIN + uz * SAT_COS;
  return {
    lat: SAT_ANCHOR_LATLNG.lat + northM / METERS_PER_DEG_LAT,
    lng: SAT_ANCHOR_LATLNG.lng + eastM / METERS_PER_DEG_LON,
  };
}

export function latLngToLocal(pt: LatLng): LocalPoint {
  const eastM = (pt.lng - SAT_ANCHOR_LATLNG.lng) * METERS_PER_DEG_LON;
  const northM = (pt.lat - SAT_ANCHOR_LATLNG.lat) * METERS_PER_DEG_LAT;
  const ux = eastM * SAT_COS - northM * SAT_SIN;
  const uz = eastM * SAT_SIN + northM * SAT_COS;
  return {
    x: SAT_ANCHOR_LOCAL.x + ux / SAT_SCALE_X,
    z: SAT_ANCHOR_LOCAL.z + uz / SAT_SCALE_Z,
  };
}

function rectLocal(x1: number, y1: number, x2: number, y2: number): LocalPoint[] {
  return [pxToLocal(x1, y1), pxToLocal(x2, y1), pxToLocal(x2, y2), pxToLocal(x1, y2)];
}

function rectBounds(x1: number, y1: number, x2: number, y2: number) {
  const tl = pxToLocal(x1, y1);
  const br = pxToLocal(x2, y2);
  return {
    minX: Math.min(tl.x, br.x),
    maxX: Math.max(tl.x, br.x),
    minZ: Math.min(tl.z, br.z),
    maxZ: Math.max(tl.z, br.z),
  };
}

function rectCenter(x1: number, y1: number, x2: number, y2: number): LocalPoint {
  const a = pxToLocal(x1, y1);
  const b = pxToLocal(x2, y2);
  return { x: (a.x + b.x) / 2, z: (a.z + b.z) / 2 };
}

// Extended orthogonal school perimeter boundary
export const CAMPUS_BOUNDARY_LOCAL: LocalPoint[] = [
  [15, 145],
  [1925, 145],
  [1925, 835],
  [375, 835],
  [375, 575],
  [15, 575],
].map(([px, py]) => pxToLocal(px, py));

export const CAMPUS_BOUNDARY_LATLNG: LatLng[] = CAMPUS_BOUNDARY_LOCAL.map(localToLatLng);

export const CAMPUS_GATE_LOCAL = pxToLocal(1925, 542);

// Campus Layout:
// - Old Block (px 55..515, py 175..485): shifted behind; Food Stalls (side entry, front exit) & Food Truck Buses
// - Widened pathway between Old Block & New Block (py 485..605) with a second Simulation Area marker
// - New Block (px 425..648, py 605..795): front-right relative to Old Block
// - Basketball Court = Thrift Store (px 596..968, py 175..335)
// - Gray Simulation Area Plaza (px 596..968, py 348..524)
// - Block C (px 720..1195, py 600..710): long building next to New Block -> Dark Room (marker on gate path)
// - Central Garden (px 982..1242, py 378..514): Breadth-wise split — Left half (px 982..1112) = Bamboo Garden (Art Gallery Walk), Right half (px 1112..1242) = Wet Garden
// - Yoga Pavilion (px 1316..1420, py 396..508) = Registration Desk; right path connects directly into Art Gallery Walk -> Bamboo Garden entrance
// - Ensemble Festival (px 1522..1796, py 336..718): Football Field & Stage
const RAW_NODES: Record<string, { label: string; local: LocalPoint }> = {
  // Right-Side Entry & Mime Show (Football Field) Loop — wide clear margin from turf on all 4 sides
  gate: { label: 'Main Gate', local: pxToLocal(1925, 542) },
  fc: { label: 'Main Gate Forecourt', local: pxToLocal(1865, 542) },
  pitchE: { label: 'Mime Show Right Entry', local: pxToLocal(1832, 542) },
  pitchNE: { label: 'Mime Show NE Corner', local: pxToLocal(1832, 294) },
  pitchN: { label: 'Mime Show North Path', local: pxToLocal(1658, 294) },
  pitchNW: { label: 'Mime Show NW Corner', local: pxToLocal(1462, 294) },
  artNE: { label: 'Art Gallery NE Connector', local: pxToLocal(1446, 294) },
  pitchSW: { label: 'Mime Show SW Corner', local: pxToLocal(1462, 760) },
  pitchW: { label: 'Mime Show Stage', local: pxToLocal(1462, 542) },

  // Post-Field Connector & Open Right Path Beside Yoga Pavilion
  postFieldSouth: { label: 'Registration Desk Walkway', local: pxToLocal(1365, 542) },
  yogaRightSouth: { label: 'Gallery Walk East Entry', local: pxToLocal(1446, 542) },
  yogaRightMid: { label: 'Art Gallery Walk (Yoga East Path)', local: pxToLocal(1446, 446) },
  yogaRightNorth: { label: 'Gallery Walk North-East', local: pxToLocal(1446, 362) },

  // Left-Half Bamboo Garden Art Gallery Walk + East Garden Connector + Basketball Court (Thrift Store)
  artWalk: { label: 'Art Gallery Walk (Bamboo Garden)', local: pxToLocal(1047, 362) },
  artGardenNorth: { label: 'Bamboo Garden Entrance', local: pxToLocal(1047, 378) },
  bambooRightNorth: { label: 'North Gallery Corridor Mid', local: pxToLocal(1274, 362) },
  bambooRightMid: { label: 'Garden East Walkway', local: pxToLocal(1274, 446) },
  gnB: { label: 'Central North Junction', local: pxToLocal(1005, 362) },
  gnBCourt: { label: 'North Court Connector', local: pxToLocal(1005, 344) },
  thriftEast: { label: 'Thrift Store East Connector', local: pxToLocal(875, 344) },
  thriftEnt: { label: 'Thrift Store (Basketball Court)', local: pxToLocal(790, 344) },
  courtW: { label: 'Old Block East Corridor (Court)', local: pxToLocal(532, 344) },

  // Gray Plaza (Simulation Area on West + Live Music on East)
  simMid: { label: 'Simulation Area (Gray Plaza)', local: pxToLocal(690, 444) },
  cementBridge: { label: 'Gray Plaza Center Walkway', local: pxToLocal(790, 444) },
  liveMusicMid: { label: 'Live Music (Gray Plaza)', local: pxToLocal(875, 444) },
  cementN: { label: 'Old Block East Corridor (Mid)', local: pxToLocal(532, 444) },
  cementE: { label: 'Gray Plaza East', local: pxToLocal(935, 444) },

  // Universal Main Pathway + Widened Old–New Academic Block Pathway (py = 542)
  Dent: { label: 'Block D Junction', local: pxToLocal(1365, 580) },
  gsBC: { label: 'Wet Forest Garden Walkway', local: pxToLocal(1095, 542) },
  Cent: { label: 'Dark Room Wing Junction', local: pxToLocal(935, 542) },
  darkRoomEnt: { label: 'Dark Room Gate Path', local: pxToLocal(935, 592) },
  newDrop: { label: 'Stage Show Wing East Turn', local: pxToLocal(674, 542) },
  regRed: { label: 'Registration Desk (Red Route Walkway)', local: pxToLocal(560, 542) },
  oldRightAve: { label: 'Old Block East Avenue', local: pxToLocal(532, 542) },
  simPathway: { label: 'Simulation Area (Old–New Block Path)', local: pxToLocal(480, 542) },
  oldFrontAve: { label: 'Old Block Front Exit Avenue', local: pxToLocal(405, 542) },

  // Old Academic Block Courtyard (Side Entry from East, Food Stalls behind, Puppet Show Elevated Front Dais & Front Exit)
  Aent: { label: 'Food Stalls Side Courtyard Entry', local: pxToLocal(532, 290) },
  Ain: { label: 'Food Stalls Courtyard (Ground)', local: pxToLocal(405, 290) },
  puppetStage: { label: 'Puppet Show Elevated Front Dais', local: pxToLocal(405, 435) },
  Afront: { label: 'Old Block Front Exit', local: pxToLocal(405, 485) },
  Ayard: { label: 'Food Truck Buses', local: pxToLocal(215, 290) },

  // Stage Show Wing Corridor & South Dispersal Bay
  newCorner: { label: 'Stage Show East Pathway', local: pxToLocal(674, 665) },
  Gent: { label: 'Stage Show Entrance', local: pxToLocal(654, 665) },
  southCorner: { label: 'Dispersal Area Left-Turn', local: pxToLocal(674, 760) },
  s2: { label: 'Dispersal Area Bay', local: pxToLocal(935, 760) },
  s1: { label: 'Dispersal Area East', local: pxToLocal(1365, 760) },
  pitchSE: { label: 'Mime Show SE Corner', local: pxToLocal(1832, 760) },
};

export const WALK_NODES: Record<string, WalkNode> = Object.fromEntries(
  Object.entries(RAW_NODES).map(([id, data]) => [
    id,
    {
      id,
      label: data.label,
      local: data.local,
      latLng: localToLatLng(data.local),
    },
  ]),
);

// 100% Orthogonal walkway graph:
// - Right-side campus entry through Main Gate -> Football Field East Path
// - Right path beside Yoga Pavilion leads directly into Art Gallery Walk (upper Bamboo Forest garden)
// - Food Stalls side entrance (Aent -> Ain) -> Puppet Show courtyard platform (Ain -> puppetStage) and front exit (Ain -> Afront -> oldFrontAve)
export const WALK_EDGES: Array<[string, string]> = [
  // Right-Side Entry & Mime Show Field Corridor
  ['gate', 'fc'],
  ['fc', 'pitchE'],
  ['pitchE', 'pitchNE'],
  ['pitchNE', 'pitchN'],
  ['pitchN', 'pitchNW'],
  ['pitchNW', 'artNE'],
  ['artNE', 'yogaRightNorth'],
  ['pitchNW', 'pitchW'],

  // Universal Main Pathway & Widened Old–New Academic Block Pathway (py = 542)
  ['pitchW', 'yogaRightSouth'],
  ['yogaRightSouth', 'postFieldSouth'],
  ['postFieldSouth', 'Dent'],
  ['postFieldSouth', 'gsBC'],
  ['gsBC', 'Cent'],
  ['Cent', 'darkRoomEnt'],
  ['Cent', 'newDrop'],
  ['newDrop', 'regRed'],
  ['regRed', 'oldRightAve'],
  ['oldRightAve', 'simPathway'],
  ['simPathway', 'oldFrontAve'],

  // Art Gallery Walk (Right Path beside Registration Desk / Yoga Pavilion + Bamboo Area Right Path -> Upper Bamboo Forest)
  ['yogaRightNorth', 'yogaRightMid'],
  ['yogaRightMid', 'yogaRightSouth'],
  ['yogaRightNorth', 'bambooRightNorth'],
  ['bambooRightNorth', 'bambooRightMid'],
  ['bambooRightNorth', 'artWalk'],
  ['artWalk', 'artGardenNorth'],
  ['artWalk', 'gnB'],
  ['gnB', 'gnBCourt'],
  ['gnBCourt', 'thriftEast'],
  ['thriftEast', 'thriftEnt'],
  ['thriftEnt', 'courtW'],

  // Old Block East Corridor + Side Entry + Food Stalls + Front Dais Puppet Show + Front Exit
  ['courtW', 'Aent'],
  ['Aent', 'Ain'],
  ['Ain', 'Ayard'],
  ['Ain', 'puppetStage'],
  ['puppetStage', 'Afront'],
  ['Afront', 'oldFrontAve'],
  ['Aent', 'cementN'],
  ['cementN', 'oldRightAve'],

  // Gray Plaza (Simulation Area West + Live Music East)
  ['cementN', 'simMid'],
  ['simMid', 'cementBridge'],
  ['cementBridge', 'liveMusicMid'],
  ['liveMusicMid', 'cementE'],
  ['thriftEnt', 'cementBridge'],
  ['thriftEast', 'liveMusicMid'],
  ['cementE', 'Cent'],

  // South Dispersal Bay Driveway & Football Field South Perimeter Exit to Main Gate
  ['newDrop', 'newCorner'],
  ['newCorner', 'Gent'],
  ['newCorner', 'southCorner'],
  ['southCorner', 's2'],
  ['s2', 's1'],
  ['s1', 'pitchSW'],
  ['pitchSW', 'pitchW'],
  ['pitchSW', 'pitchSE'],
  ['pitchSE', 'pitchE'],
];

// Food Stalls one-way flow: enter from side (Aent -> Ain), front dais (Ain -> puppetStage), exit from front (puppetStage -> Afront -> oldFrontAve)
// Dispersal bay exit one-way toward Football Field south perimeter (s1 -> pitchSW) so pedestrian walks do not traverse car dispersal bay
export const BLOCKED_WALK_DIRECTIONS = new Set<string>([
  'oldFrontAve->Afront',
  'Afront->puppetStage',
  'puppetStage->Ain',
  'Ain->Aent',
  'pitchSW->s1',
]);

// Straight, axis-aligned buildings:
const OLD_BLDG_LOCAL = rectLocal(55, 175, 515, 485);
const OLD_BLDG_YARD_LOCAL = rectLocal(135, 255, 435, 405);
const BLOCK_B_LOCAL = rectLocal(985, 195, 1345, 315);
const YOGA_LOCAL = rectLocal(1316, 396, 1420, 508);
const BLOCK_C_LOCAL = rectLocal(720, 600, 1195, 710);
const BLOCK_D_LOCAL = rectLocal(1245, 600, 1435, 710);
const NEW_BLDG_LOCAL = rectLocal(425, 605, 648, 795);

export const CAMPUS_BUILDINGS: CampusBuilding[] = [
  {
    id: 'A',
    name: 'Food Stalls (Old Academic Block)',
    shortName: 'Food Stalls',
    floors: 3,
    category: 'academic',
    description:
      'Heritage 3-storey quadrangle shifted further back, housing Zephyr 2026 Food Stalls and Food Truck Buses with side entry and front exit onto the widened Old–New Block pathway.',
    facilities: ['Food Stalls', 'Food Truck Buses', 'Central Courtyard', 'Classrooms'],
    entranceNodeIds: ['Ain', 'Aent', 'Afront', 'Ayard'],
    entranceGateLocal: pxToLocal(522, 330),
    entranceGateFacing: 'E',
    centerLocal: rectCenter(55, 175, 515, 485),
    centerLatLng: localToLatLng(rectCenter(55, 175, 515, 485)),
    boundsLocal: rectBounds(55, 175, 515, 485),
    polygonsLocal: [OLD_BLDG_LOCAL],
    polygonsLatLng: [OLD_BLDG_LOCAL.map(localToLatLng)],
    courtyardLocal: OLD_BLDG_YARD_LOCAL,
    courtyardLatLng: OLD_BLDG_YARD_LOCAL.map(localToLatLng),
    roofColor: '#9e3e33',
    wallColor: '#cbd5e1',
  },
  {
    id: 'B',
    name: 'North Academic Wing',
    shortName: 'North Wing',
    floors: 3,
    category: 'academic',
    description:
      'Long northern academic wing overlooking the Bamboo Forest upper half of the Central Garden and Art Gallery Walk.',
    facilities: ['Classrooms', 'Student Commons'],
    entranceNodeIds: ['gnB'],
    entranceGateLocal: pxToLocal(1095, 325),
    entranceGateFacing: 'S',
    centerLocal: rectCenter(985, 195, 1345, 315),
    centerLatLng: localToLatLng(rectCenter(985, 195, 1345, 315)),
    boundsLocal: rectBounds(985, 195, 1345, 315),
    polygonsLocal: [BLOCK_B_LOCAL],
    polygonsLatLng: [BLOCK_B_LOCAL.map(localToLatLng)],
    roofColor: '#9e3e33',
    wallColor: '#cbd5e1',
  },
  {
    id: 'C',
    name: 'Dark Room Wing (Long Academic Block)',
    shortName: 'Dark Room',
    floors: 2,
    category: 'academic',
    description:
      'Long wing right next to the New Academic Block housing the Zephyr 2026 Dark Room experience.',
    facilities: ['Dark Room', 'Activity Studios'],
    entranceNodeIds: ['darkRoomEnt', 'Cent', 'gsBC'],
    entranceGateLocal: pxToLocal(935, 592),
    entranceGateFacing: 'N',
    centerLocal: rectCenter(720, 600, 1195, 710),
    centerLatLng: localToLatLng(rectCenter(720, 600, 1195, 710)),
    boundsLocal: rectBounds(720, 600, 1195, 710),
    polygonsLocal: [BLOCK_C_LOCAL],
    polygonsLatLng: [BLOCK_C_LOCAL.map(localToLatLng)],
    roofColor: '#9e3e33',
    wallColor: '#cbd5e1',
  },
  {
    id: 'D',
    name: 'Block D',
    shortName: 'Block D',
    floors: 2,
    category: 'academic',
    description:
      '2-storey eastern academic block adjacent to the Universal Pathway and Ensemble Festival Field.',
    facilities: ['Exhibit Hall', 'Workshops', 'First Aid Station'],
    entranceNodeIds: ['Dent'],
    entranceGateLocal: pxToLocal(1365, 590),
    entranceGateFacing: 'N',
    centerLocal: rectCenter(1245, 600, 1435, 710),
    centerLatLng: localToLatLng(rectCenter(1245, 600, 1435, 710)),
    boundsLocal: rectBounds(1245, 600, 1435, 710),
    polygonsLocal: [BLOCK_D_LOCAL],
    polygonsLatLng: [BLOCK_D_LOCAL.map(localToLatLng)],
    roofColor: '#9e3e33',
    wallColor: '#cbd5e1',
  },
  {
    id: 'Y',
    name: 'Registration Desk (Yoga Pavilion)',
    shortName: 'Registration Desk',
    floors: 1,
    category: 'pavilion',
    description:
      'Open-air pillared Yoga Pavilion hosting the Zephyr 2026 Registration Desk beside the Central Garden and Art Gallery Walk.',
    facilities: ['Registration Desk', 'Visitor Check-In'],
    entranceNodeIds: ['postFieldSouth', 'yogaRightMid'],
    entranceGateLocal: pxToLocal(1368, 518),
    entranceGateFacing: 'S',
    centerLocal: rectCenter(1316, 396, 1420, 508),
    centerLatLng: localToLatLng(rectCenter(1316, 396, 1420, 508)),
    boundsLocal: rectBounds(1316, 396, 1420, 508),
    polygonsLocal: [YOGA_LOCAL],
    polygonsLatLng: [YOGA_LOCAL.map(localToLatLng)],
    roofColor: '#b45309',
    wallColor: '#e2e8f0',
  },
  {
    id: 'G',
    name: 'Stage Show Hall',
    shortName: 'Stage Show',
    floors: 4,
    category: 'academic',
    description:
      '4-storey performance hall housing the Zephyr 2026 Stage Show, entered across the southern promenade.',
    facilities: ['Stage Show', 'Main Stage Hall', 'Performance Hall'],
    entranceNodeIds: ['Gent'],
    entranceGateLocal: pxToLocal(658, 665),
    entranceGateFacing: 'E',
    centerLocal: rectCenter(425, 605, 648, 795),
    centerLatLng: localToLatLng(rectCenter(425, 605, 648, 795)),
    boundsLocal: rectBounds(425, 605, 648, 795),
    polygonsLocal: [NEW_BLDG_LOCAL],
    polygonsLatLng: [NEW_BLDG_LOCAL.map(localToLatLng)],
    roofColor: '#475569',
    wallColor: '#cbd5e1',
  },
];

// Zones:
const PITCH_LOCAL = rectLocal(1522, 336, 1796, 718);
const COURT_LOCAL = rectLocal(596, 175, 968, 335);
const CEMENT_PLAZA_LOCAL = rectLocal(596, 348, 968, 524);
const GARDEN_LOCAL = rectLocal(982, 378, 1242, 514);
const FORECOURT_LOCAL = rectLocal(1838, 315, 1922, 755);
const STAGE_CENTER = rectCenter(1522, 336, 1796, 718);
const STAGE_HALF_X = 6.0; // 12m deep along East-West axis (facing Main Gate +X)
const STAGE_HALF_Z = 11.0; // 22m wide along North-South axis across midfield
const STAGE_LOCAL: LocalPoint[] = [
  { x: STAGE_CENTER.x - STAGE_HALF_X, z: STAGE_CENTER.z - STAGE_HALF_Z },
  { x: STAGE_CENTER.x + STAGE_HALF_X, z: STAGE_CENTER.z - STAGE_HALF_Z },
  { x: STAGE_CENTER.x + STAGE_HALF_X, z: STAGE_CENTER.z + STAGE_HALF_Z },
  { x: STAGE_CENTER.x - STAGE_HALF_X, z: STAGE_CENTER.z + STAGE_HALF_Z },
];

export const CEMENT_PLAZA_BOUNDS = rectBounds(596, 348, 968, 524);
export const SIMULATION_AREA_BOUNDS = CEMENT_PLAZA_BOUNDS;
export const CENTRAL_GARDEN_BOUNDS = rectBounds(982, 378, 1242, 514);
// Garden divided BREADTH-WISE by a straight north-south line at px = 1112:
// - Left Half (px 982..1112, py 378..514) = Bamboo Garden (Art Gallery Walk)
// - Right Half (px 1112..1242, py 378..514) = Wet Garden / Wetland (marshy bog & reeds only, zero artwork)
export const GARDEN_DIVIDER_START_LOCAL: LocalPoint = pxToLocal(1112, 378);
export const GARDEN_DIVIDER_END_LOCAL: LocalPoint = pxToLocal(1112, 514);
export const GARDEN_BAMBOO_POLYGON_LOCAL: LocalPoint[] = rectLocal(982, 378, 1112, 514);
export const GARDEN_WET_MARSH_POLYGON_LOCAL: LocalPoint[] = rectLocal(1112, 378, 1242, 514);
export const GARDEN_UPPER_BAMBOO_BOUNDS = rectBounds(982, 378, 1112, 514);
export const GARDEN_LOWER_WET_FOREST_BOUNDS = rectBounds(1112, 378, 1242, 514);
export const GARDEN_LOWER_ABITLAN_BOUNDS = GARDEN_LOWER_WET_FOREST_BOUNDS;
export const THRIFT_STORE_BOUNDS = rectBounds(596, 175, 968, 335);
export const OLD_BLOCK_RIGHT_GATE_LOCAL = pxToLocal(532, 526);
export const CAR_AREA_GATE_LOCAL = pxToLocal(674, 732);

// Art Gallery Walk marker centered in the Left Bamboo Garden half of Central Garden
export const ART_GALLERY_GARDEN_LOCAL: LocalPoint = pxToLocal(1047, 446);
export const NORTH_SPINE_Y = pxToLocal(1000, 362).z;
export const SOUTH_SPINE_Y = pxToLocal(1000, 542).z;

export const CAMPUS_ZONES: CampusZone[] = [
  {
    id: 'pitch',
    name: 'Mime Show Field',
    kind: 'pitch',
    boundsLocal: rectBounds(1522, 336, 1796, 718),
    polygonLocal: PITCH_LOCAL,
    polygonLatLng: PITCH_LOCAL.map(localToLatLng),
    centerLatLng: localToLatLng(rectCenter(1522, 336, 1796, 718)),
    fillColor: '#1e5631',
    strokeColor: '#14532d',
  },
  {
    id: 'court',
    name: 'Thrift Store (Basketball Court)',
    kind: 'court',
    boundsLocal: THRIFT_STORE_BOUNDS,
    polygonLocal: COURT_LOCAL,
    polygonLatLng: COURT_LOCAL.map(localToLatLng),
    centerLatLng: localToLatLng(rectCenter(596, 175, 968, 335)),
    fillColor: '#9c432d',
    strokeColor: '#1e3a5f',
  },
  {
    id: 'simulation',
    name: 'Gray Plaza (Simulation Area & Live Music)',
    kind: 'simulation',
    boundsLocal: SIMULATION_AREA_BOUNDS,
    polygonLocal: CEMENT_PLAZA_LOCAL,
    polygonLatLng: CEMENT_PLAZA_LOCAL.map(localToLatLng),
    centerLatLng: localToLatLng(rectCenter(596, 348, 968, 524)),
    fillColor: '#475569',
    strokeColor: '#334155',
  },
  {
    id: 'garden',
    name: 'Central Garden (Bamboo Garden & Wet Garden)',
    kind: 'garden',
    boundsLocal: CENTRAL_GARDEN_BOUNDS,
    polygonLocal: GARDEN_LOCAL,
    polygonLatLng: GARDEN_LOCAL.map(localToLatLng),
    centerLatLng: localToLatLng(rectCenter(982, 378, 1242, 514)),
    fillColor: '#14532d',
    strokeColor: '#0f3d20',
  },
  {
    id: 'forecourt',
    name: 'Main Gate Forecourt',
    kind: 'forecourt',
    boundsLocal: rectBounds(1838, 315, 1922, 755),
    polygonLocal: FORECOURT_LOCAL,
    polygonLatLng: FORECOURT_LOCAL.map(localToLatLng),
    centerLatLng: localToLatLng(rectCenter(1838, 315, 1922, 755)),
    fillColor: '#334155',
    strokeColor: '#1e293b',
  },
  {
    id: 'stage',
    name: 'Mime Show Stage · Zephyr 2026',
    kind: 'stage',
    boundsLocal: {
      minX: STAGE_CENTER.x - STAGE_HALF_X,
      maxX: STAGE_CENTER.x + STAGE_HALF_X,
      minZ: STAGE_CENTER.z - STAGE_HALF_Z,
      maxZ: STAGE_CENTER.z + STAGE_HALF_Z,
    },
    polygonLocal: STAGE_LOCAL,
    polygonLatLng: STAGE_LOCAL.map(localToLatLng),
    centerLatLng: localToLatLng(STAGE_CENTER),
    fillColor: '#1e1b4b',
    strokeColor: '#f59e0b',
  },
];

// Exact 3D/2D marker coordinates for every campus stall & venue
const FOOD_STALLS_LOCAL: LocalPoint = pxToLocal(380, 290);
const PUPPET_SHOW_LOCAL: LocalPoint = pxToLocal(405, 435);
const FOOD_TRUCKS_LOCAL = pxToLocal(215, 290);
const THRIFT_STORE_LOCAL: LocalPoint = {
  x: (THRIFT_STORE_BOUNDS.minX + THRIFT_STORE_BOUNDS.maxX) / 2,
  z: (THRIFT_STORE_BOUNDS.minZ + THRIFT_STORE_BOUNDS.maxZ) / 2,
};
const SIMULATION_LOCAL: LocalPoint = pxToLocal(690, 456);
const LIVE_MUSIC_LOCAL: LocalPoint = pxToLocal(875, 456);
const SIMULATION_PATHWAY_LOCAL = WALK_NODES.simPathway.local;
const DARK_ROOM_LOCAL = WALK_NODES.darkRoomEnt.local;
// Art Gallery Walk connects the RIGHT pathway beside Registration Desk (Yoga Pavilion) into the Bamboo Garden
const ART_GALLERY_LOCAL = WALK_NODES.yogaRightMid.local;
const REGISTRATION_DESK_LOCAL = rectCenter(1316, 396, 1420, 508);
const AUDITORIUM_LOCAL = rectCenter(425, 605, 648, 795);
const PITCH_BOUNDS = rectBounds(1522, 336, 1796, 718);
const ENSEMBLE_LOCAL: LocalPoint = {
  x: (PITCH_BOUNDS.minX + PITCH_BOUNDS.maxX) / 2,
  z: (PITCH_BOUNDS.minZ + PITCH_BOUNDS.maxZ) / 2,
};
const PARKING_LOCAL: LocalPoint = pxToLocal(1020, 760);

export const CAMPUS_PLACES: CampusPlace[] = [
  {
    id: 'spot-food-stalls',
    name: 'Food Stalls',
    category: 'food',
    buildingId: 'A',
    buildingName: 'Old Block Courtyard Ground',
    floor: 'East Courtyard Bay',
    description:
      'Zephyr 2026 Food Stalls positioned inside the Old Academic Block courtyard ground behind the front dais, entered from the right/east side doorway.',
    keywords: ['food', 'stalls', 'food court', 'snacks', 'courtyard', 'eat'],
    entranceNodeId: 'Ain',
    local: FOOD_STALLS_LOCAL,
    latLng: localToLatLng(FOOD_STALLS_LOCAL),
  },
  {
    id: 'spot-puppet-show',
    name: 'Puppet Show',
    category: 'show',
    buildingId: 'A',
    buildingName: 'Old Block Front Dais',
    floor: 'Front Elevated Platform',
    description:
      'Elevated dais stage positioned at the front of Old Academic Block hosting the Zephyr 2026 Puppet Show.',
    keywords: ['puppet', 'puppet show', 'dais', 'platform', 'stage', 'courtyard', 'old block'],
    entranceNodeId: 'puppetStage',
    local: PUPPET_SHOW_LOCAL,
    latLng: localToLatLng(PUPPET_SHOW_LOCAL),
  },
  {
    id: 'spot-food-trucks',
    name: 'Food Truck Buses',
    category: 'food',
    buildingId: 'A',
    buildingName: 'Old Block Courtyard',
    floor: 'West Courtyard',
    description:
      'Food Truck Buses parked inside the food courtyard right beside the Puppet Show platform and Food Stalls.',
    keywords: ['food truck', 'buses', 'trucks', 'snacks'],
    entranceNodeId: 'Ayard',
    local: FOOD_TRUCKS_LOCAL,
    latLng: localToLatLng(FOOD_TRUCKS_LOCAL),
  },
  {
    id: 'spot-thrift-store',
    name: 'Thrift Store',
    category: 'exhibit',
    buildingId: 'court',
    buildingName: 'Basketball Court Stalls',
    floor: 'North Sports Zone',
    description:
      'Zephyr 2026 Thrift Store stalls hosted across the Basketball Court, directly opposite Live Music and Simulation Area.',
    keywords: ['thrift', 'store', 'basketball', 'court', 'shopping', 'clothes'],
    entranceNodeId: 'thriftEnt',
    local: THRIFT_STORE_LOCAL,
    latLng: localToLatLng(THRIFT_STORE_LOCAL),
  },
  {
    id: 'spot-live-music',
    name: 'Live Music',
    category: 'show',
    buildingId: 'simulation',
    buildingName: 'Gray Plaza (East Stage)',
    floor: 'Gray Plaza',
    description:
      'Open-air Live Music acoustic zone on the east side of the Gray Concrete Plaza beside Simulation Area.',
    keywords: ['live music', 'music', 'band', 'acoustic', 'gray plaza', 'singing'],
    entranceNodeId: 'liveMusicMid',
    local: LIVE_MUSIC_LOCAL,
    latLng: localToLatLng(LIVE_MUSIC_LOCAL),
  },
  {
    id: 'spot-simulation',
    name: 'Simulation Area (Gray Plaza)',
    category: 'exhibit',
    buildingId: 'simulation',
    buildingName: 'Gray Simulation Plaza',
    floor: 'Gray Plaza',
    description:
      'Gray Simulation Area plaza beside Live Music between the Thrift Store and the Central Garden.',
    keywords: ['simulation', 'simulation area', 'gray', 'plaza', 'vr', 'tech'],
    entranceNodeId: 'simMid',
    local: SIMULATION_LOCAL,
    latLng: localToLatLng(SIMULATION_LOCAL),
  },
  {
    id: 'spot-simulation-pathway',
    name: 'Simulation Area (Block Pathway)',
    category: 'exhibit',
    buildingId: 'simulation-pathway',
    buildingName: 'Old–New Academic Block Pathway',
    floor: 'Widened Promenade',
    description:
      'Simulation Area showcase along the widened pathway between Old Academic Block and the Auditorium Wing.',
    keywords: ['simulation', 'old block', 'pathway', 'academic'],
    entranceNodeId: 'simPathway',
    local: SIMULATION_PATHWAY_LOCAL,
    latLng: localToLatLng(SIMULATION_PATHWAY_LOCAL),
  },
  {
    id: 'spot-dark-room',
    name: 'Dark Room',
    category: 'exhibit',
    buildingId: 'C',
    buildingName: 'Long Wing (Block C)',
    floor: 'Gate Path Entrance',
    description:
      'Immersive Dark Room attraction accessed from the Block C gate path beside the Auditorium Wing.',
    keywords: ['dark room', 'darkroom', 'dark', 'long building', 'gate'],
    entranceNodeId: 'darkRoomEnt',
    local: DARK_ROOM_LOCAL,
    latLng: localToLatLng(DARK_ROOM_LOCAL),
  },
  {
    id: 'spot-art-gallery',
    name: 'Art Gallery Walk',
    category: 'exhibit',
    buildingId: 'artGallery',
    buildingName: 'Registration Desk Path to Bamboo Garden',
    floor: 'Bamboo Garden & Pavilion Right Path',
    description:
      'Open-air Art Gallery Walk connecting the right pathway beside Registration Desk (Yoga Pavilion) straight into the Bamboo Garden half of Central Garden beside the Wet Garden.',
    keywords: ['art', 'gallery', 'walk', 'paintings', 'bamboo', 'garden', 'wet garden'],
    entranceNodeId: 'yogaRightMid',
    local: ART_GALLERY_LOCAL,
    latLng: localToLatLng(ART_GALLERY_LOCAL),
  },
  {
    id: 'spot-registration-desk',
    name: 'Registration Desk',
    category: 'service',
    buildingId: 'Y',
    buildingName: 'Yoga Pavilion (Group A & Group C)',
    floor: 'Check-In & Info Pavilion',
    description:
      'Zephyr 2026 Registration Desk at the Yoga Pavilion for Group A (Green) and Group C (Blue) check-in.',
    keywords: ['registration', 'desk', 'yoga', 'pavilion', 'check-in', 'entry', 'pass', 'group a', 'group c'],
    entranceNodeId: 'postFieldSouth',
    local: REGISTRATION_DESK_LOCAL,
    latLng: localToLatLng(REGISTRATION_DESK_LOCAL),
  },
  {
    id: 'spot-ensemble',
    name: 'Mime Show',
    category: 'show',
    buildingId: 'pitch',
    buildingName: 'Football Field Main Stage',
    floor: 'Main Ground',
    description: CONFLUENCE_EVENT.subtitle,
    keywords: ['mime', 'mime show', 'stage', 'football', 'show', 'main ground'],
    entranceNodeId: 'pitchE',
    local: ENSEMBLE_LOCAL,
    latLng: localToLatLng(ENSEMBLE_LOCAL),
  },
  {
    id: 'spot-stageshow',
    name: 'Stage Show',
    category: 'show',
    buildingId: 'G',
    buildingName: 'Stage Show Hall (East Wing)',
    floor: 'Main Stage Hall',
    description:
      'Zephyr 2026 Stage Show hall entered from the east doorway across the southern promenade.',
    keywords: ['stage show', 'show', 'main hall', 'performance', 'auditorium'],
    entranceNodeId: 'Gent',
    local: AUDITORIUM_LOCAL,
    latLng: localToLatLng(AUDITORIUM_LOCAL),
  },
  {
    id: 'spot-registration-desk-red',
    name: 'Red Registration Desk',
    category: 'service',
    buildingId: 'G',
    buildingName: 'Old–New Pathway (Simulation Front)',
    floor: 'Check-In Pavilion (Group B)',
    description:
      'Zephyr 2026 Group B (Red) Registration Desk on the walkable Old–New Block pathway directly in front of the Simulation Area.',
    keywords: ['registration', 'desk', 'red', 'group b', 'check-in', 'entry', 'simulation'],
    entranceNodeId: 'regRed',
    local: WALK_NODES.regRed.local,
    latLng: localToLatLng(WALK_NODES.regRed.local),
  },
  {
    id: 'spot-dispersal-east',
    name: 'Dispersal Area',
    category: 'service',
    buildingId: 'forecourt',
    buildingName: 'Main Gate Entry & Dispersal Forecourt',
    floor: 'East Gate Exit (Group A & C)',
    description:
      'Main Gate Dispersal Area for Group A (Green) and Group C (Blue), located at the campus entrance beside the Football Field.',
    keywords: ['dispersal', 'dispersal area', 'exit', 'main gate', 'green', 'blue'],
    entranceNodeId: 'fc',
    local: WALK_NODES.fc.local,
    latLng: WALK_NODES.fc.latLng,
  },
  {
    id: 'spot-parking',
    name: 'Red Entry & Dispersal',
    category: 'service',
    buildingId: 'parking',
    buildingName: 'South Driveway (Group B Entry)',
    floor: 'South Entry & Dispersal Bay',
    description:
      'Group B (Red) campus entry and dispersal bay along the south driveway in front of Block C and Block D.',
    keywords: ['red entry', 'dispersal', 'dispersal area', 'exit', 'pickup', 'parking', 'south driveway'],
    entranceNodeId: 's2',
    local: PARKING_LOCAL,
    latLng: localToLatLng(PARKING_LOCAL),
  },
];

export interface CampusGpsProjection {
  local: LocalPoint;
  onCampus: boolean;
  distanceToCampusMeters: number;
  bearingDeg: number;
}

function pointInSchoolPolygon(x: number, z: number): boolean {
  let inside = false;
  for (let i = 0, j = CAMPUS_BOUNDARY_LOCAL.length - 1; i < CAMPUS_BOUNDARY_LOCAL.length; j = i++) {
    const xi = CAMPUS_BOUNDARY_LOCAL[i].x;
    const zi = CAMPUS_BOUNDARY_LOCAL[i].z;
    const xj = CAMPUS_BOUNDARY_LOCAL[j].x;
    const zj = CAMPUS_BOUNDARY_LOCAL[j].z;
    const intersect = zi > z !== zj > z && x < ((xj - xi) * (z - zi)) / (zj - zi || 1e-9) + xi;
    if (intersect) inside = !inside;
  }
  return inside;
}

function distanceToSchoolBoundaryMeters(x: number, z: number): number {
  let best = Infinity;
  for (let i = 0; i < CAMPUS_BOUNDARY_LOCAL.length; i++) {
    const a = CAMPUS_BOUNDARY_LOCAL[i];
    const b = CAMPUS_BOUNDARY_LOCAL[(i + 1) % CAMPUS_BOUNDARY_LOCAL.length];
    const dx = b.x - a.x;
    const dz = b.z - a.z;
    const lenSq = dx * dx + dz * dz;
    const t = lenSq > 0 ? Math.max(0, Math.min(1, ((x - a.x) * dx + (z - a.z) * dz) / lenSq)) : 0;
    const px = a.x + t * dx;
    const pz = a.z + t * dz;
    best = Math.min(best, Math.hypot(x - px, z - pz));
  }
  return best;
}

export function projectGpsToCampusWorld(
  lat: number,
  lng: number,
  accuracyMeters = 8,
): CampusGpsProjection {
  const local = latLngToLocal({ lat, lng });
  const gate = CAMPUS_GATE_LOCAL;
  const dx = local.x - gate.x;
  const dz = local.z - gate.z;

  const insideExact = pointInSchoolPolygon(local.x, local.z);
  const edgeDist = insideExact ? 0 : distanceToSchoolBoundaryMeters(local.x, local.z);
  const tolerance = Math.min(14, Math.max(8, accuracyMeters * 0.25));
  const onCampus = insideExact || edgeDist <= tolerance;

  const bearingDeg = ((Math.atan2(dx, dz) * 180) / Math.PI + 360) % 360;

  return {
    local,
    onCampus,
    distanceToCampusMeters: onCampus ? 0 : edgeDist,
    bearingDeg,
  };
}
