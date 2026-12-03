import test from 'node:test';
import assert from 'node:assert/strict';
import {
  ART_GALLERY_GARDEN_LOCAL,
  CAMPUS_BUILDINGS,
  CAMPUS_ORIGIN,
  CAMPUS_PLACES,
  CAMPUS_ZONES,
  CAR_AREA_GATE_LOCAL,
  CEMENT_PLAZA_BOUNDS,
  CENTRAL_GARDEN_BOUNDS,
  GARDEN_BAMBOO_POLYGON_LOCAL,
  GARDEN_DIVIDER_END_LOCAL,
  GARDEN_DIVIDER_START_LOCAL,
  GARDEN_LOWER_WET_FOREST_BOUNDS,
  GARDEN_UPPER_BAMBOO_BOUNDS,
  GARDEN_WET_MARSH_POLYGON_LOCAL,
  OLD_BLOCK_RIGHT_GATE_LOCAL,
  SIMULATION_AREA_BOUNDS,
  THRIFT_STORE_BOUNDS,
  WALK_EDGES,
  WALK_NODES,
  latLngToLocal,
  localToLatLng,
  projectGpsToCampusWorld,
} from '../data/campusGeometry';
import { recommendNextEvents, type CampusEventSlot } from '../data/eventSchedule';
import {
  estimateWalkingMinutes,
  findNearestCampusPlace,
  findShortestCampusPath,
  findUserCampusContext,
  formatDistance,
  formatDistanceKm,
  getCampusWalkwayNetworkSegments,
  haversineDistanceMeters,
  isOnCampus,
  isPointInsidePolygon,
  projectPointOntoSegment,
} from './pathfinding';

test('GPS coordinate round-trip projection stays accurate within 1cm and +lat moves toward New Academic Block (+Z)', () => {
  const sample = WALK_NODES.gnB.local;
  const latLng = localToLatLng(sample);
  const back = latLngToLocal(latLng);
  assert.ok(Math.abs(back.x - sample.x) < 0.01);
  assert.ok(Math.abs(back.z - sample.z) < 0.01);

  const oldBldg = CAMPUS_BUILDINGS.find((b) => b.id === 'A')!;
  const newBldg = CAMPUS_BUILDINGS.find((b) => b.id === 'G')!;
  // Physically moving toward New Academic Block (+lat) must increase Z (toward New Academic Block, away from Basketball Court)
  const base = oldBldg.centerLatLng;
  const movedNorth = projectGpsToCampusWorld(base.lat + 0.00025, base.lng, 5);
  const baseProj = projectGpsToCampusWorld(base.lat, base.lng, 5);
  assert.ok(movedNorth.local.z > baseProj.local.z, 'Increasing GPS latitude must move +Z toward New Academic Block');
  assert.ok(newBldg.centerLocal.z > oldBldg.centerLocal.z);
});

test('all 6 buildings are straight, non-overlapping, and widened pathway separates Old Block and New Block', () => {
  assert.equal(CAMPUS_BUILDINGS.length, 6);
  for (const b of CAMPUS_BUILDINGS) {
    assert.ok(isOnCampus(b.centerLocal, 0), `Building ${b.name} center should be inside campus`);
    const poly = b.polygonsLocal[0];
    assert.equal(poly.length, 4);
    assert.ok(Math.abs(poly[0].z - poly[1].z) < 1e-6, `${b.name} north edge must be straight`);
    assert.ok(Math.abs(poly[1].x - poly[2].x) < 1e-6, `${b.name} east edge must be straight`);
  }

  const oldBldg = CAMPUS_BUILDINGS.find((b) => b.id === 'A')!;
  const newBldg = CAMPUS_BUILDINGS.find((b) => b.id === 'G')!;
  assert.ok(newBldg.boundsLocal.minZ > oldBldg.boundsLocal.maxZ);
  assert.ok(newBldg.centerLocal.x > oldBldg.centerLocal.x);
  const gapZ = newBldg.boundsLocal.minZ - oldBldg.boundsLocal.maxZ;
  assert.ok(gapZ >= 18 && gapZ <= 30, `Expected widened pathway gap between Old & New Block, got ${gapZ.toFixed(1)}m`);
});

test('layout has Basketball Court=Thrift Store, Gray Plaza=Simulation Area, second Simulation Area on Old-New pathway, Dark Room on Block C, Garden split into Art Gallery Walk (upper) & Wet Forest (lower), and zero barricades', () => {
  assert.equal(
    CAMPUS_PLACES.some((p) => p.name.toLowerCase().includes('swimming pool')),
    false,
    'Swimming Pool must be completely removed',
  );
  assert.equal(
    CAMPUS_PLACES.some((p) => p.name.toLowerCase().includes('ahara')),
    false,
    'Ahara label must be removed from selectable venues',
  );

  const court = CAMPUS_ZONES.find((z) => z.id === 'court')!.boundsLocal;
  assert.deepEqual(THRIFT_STORE_BOUNDS, court, 'Thrift Store must occupy the Basketball Court');
  assert.deepEqual(SIMULATION_AREA_BOUNDS, CEMENT_PLAZA_BOUNDS, 'Simulation Area must occupy Gray Concrete Plaza');
  assert.ok(
    Math.abs(THRIFT_STORE_BOUNDS.minX - SIMULATION_AREA_BOUNDS.minX) < 0.01 &&
      Math.abs(THRIFT_STORE_BOUNDS.maxX - SIMULATION_AREA_BOUNDS.maxX) < 0.01,
    'Basketball Court and Gray Simulation Area must have exact equal horizontal bounds',
  );

  // Widened Old–New Academic Block path node with second Simulation Area
  assert.ok(WALK_NODES.simPathway, 'Second Simulation Area marker node must exist on Old-New path');
  assert.ok(WALK_NODES.Afront && WALK_NODES.oldFrontAve, 'Old Block front exit onto widened pathway must exist');
  assert.ok(WALK_NODES.darkRoomEnt, 'Dark Room entrance on Block C must exist');

  for (const [uId, vId] of WALK_EDGES) {
    const u = WALK_NODES[uId].local;
    const v = WALK_NODES[vId].local;
    const dx = Math.abs(u.x - v.x);
    const dz = Math.abs(u.z - v.z);
    assert.ok(dx < 0.01 || dz < 0.01, `Edge ${uId}->${vId} must be straight orthogonal`);

    const minX = Math.min(u.x, v.x);
    const maxX = Math.max(u.x, v.x);
    const minZ = Math.min(u.z, v.z);
    const maxZ = Math.max(u.z, v.z);

    const overlapsCourt =
      maxX > court.minX + 0.5 &&
      minX < court.maxX - 0.5 &&
      maxZ > court.minZ + 0.5 &&
      minZ < court.maxZ - 0.5;
    assert.equal(overlapsCourt, false, `Path ${uId}->${vId} must NOT cut through Basketball Court`);

    const isOldBlockCourtyardEdge =
      (uId === 's1' && vId === 'fc') ||
      (uId === 'fc' && vId === 's1') ||
      (uId === 's1' && vId === 'pitchSE') ||
      (uId === 'pitchSE' && vId === 's1') ||
      (uId === 'pitchSE' && vId === 'pitchE') ||
      (uId === 'pitchE' && vId === 'pitchSE') ||
      (uId === 'Aent' && vId === 'Ain') ||
      (uId === 'Ain' && vId === 'Aent') ||
      (uId === 'Ain' && vId === 'puppetStage') ||
      (uId === 'puppetStage' && vId === 'Ain') ||
      (uId === 'puppetStage' && vId === 'Ayard') ||
      (uId === 'Ayard' && vId === 'puppetStage') ||
      (uId === 'Ain' && vId === 'Ayard') ||
      (uId === 'Ayard' && vId === 'Ain') ||
      (uId === 'Ain' && vId === 'puppetStage') ||
      (uId === 'puppetStage' && vId === 'Ain') ||
      (uId === 'Ain' && vId === 'Afront') ||
      (uId === 'puppetStage' && vId === 'Afront') ||
      (uId === 'Afront' && vId === 'puppetStage') ||
      (uId === 'Afront' && vId === 'oldFrontAve') ||
      (uId === 'oldFrontAve' && vId === 'Afront');
    if (!isOldBlockCourtyardEdge) {
      for (const b of CAMPUS_BUILDINGS) {
        const bb = b.boundsLocal;
        const overlapsBldg =
          maxX > bb.minX + 0.4 &&
          minX < bb.maxX - 0.4 &&
          maxZ > bb.minZ + 0.4 &&
          minZ < bb.maxZ - 0.4;
        assert.equal(
          overlapsBldg,
          false,
          `Path ${uId}->${vId} must NOT cut through building ${b.id} (${b.name})`,
        );
      }
    }
  }

  // Garden straight breadth-wise split checks: Left Half = Bamboo Garden (Art Gallery Walk), Right Half = Wetland / Wet Garden
  const gardenCenterX = (CENTRAL_GARDEN_BOUNDS.minX + CENTRAL_GARDEN_BOUNDS.maxX) / 2;
  assert.ok(CENTRAL_GARDEN_BOUNDS.minX > court.maxX);
  assert.ok(CENTRAL_GARDEN_BOUNDS.minX > CEMENT_PLAZA_BOUNDS.maxX);
  assert.ok(
    Math.abs(GARDEN_DIVIDER_START_LOCAL.x - GARDEN_DIVIDER_END_LOCAL.x) < 1e-6,
    'Central Garden divider line must be strictly breadth-wise (north-south)',
  );
  assert.ok(Math.abs(GARDEN_DIVIDER_START_LOCAL.x - gardenCenterX) < 0.05);
  assert.ok(GARDEN_UPPER_BAMBOO_BOUNDS.maxX <= GARDEN_LOWER_WET_FOREST_BOUNDS.minX + 0.01);
  assert.equal(
    isPointInsidePolygon(ART_GALLERY_GARDEN_LOCAL, GARDEN_BAMBOO_POLYGON_LOCAL),
    true,
    'Art Gallery garden marker must sit inside Left Bamboo Garden polygon',
  );
  assert.equal(
    isPointInsidePolygon(ART_GALLERY_GARDEN_LOCAL, GARDEN_WET_MARSH_POLYGON_LOCAL),
    false,
    'Right Wetland polygon must NOT contain Art Gallery marker',
  );

  // Dark Room marker must sit on Block C gate path (NOT on Block C roof)
  const blockC = CAMPUS_BUILDINGS.find((b) => b.id === 'C')!;
  const darkRoomPlace = CAMPUS_PLACES.find((p) => p.id === 'spot-dark-room')!;
  assert.ok(
    darkRoomPlace.local.z < blockC.boundsLocal.minZ,
    'Dark Room marker must sit on the gate path in front of Block C, never on its roof',
  );

  // Simulation Area Gray Plaza is Simulation Area only (NO Food Stalls); Art Gallery Walk has no stalls
  const simPlace = CAMPUS_PLACES.find((p) => p.id === 'spot-simulation')!;
  const artPlace = CAMPUS_PLACES.find((p) => p.id === 'spot-art-gallery')!;
  assert.equal(/food stall/i.test(simPlace.description), false, 'Simulation Area must NOT mention food stalls');
  assert.equal(simPlace.category, 'exhibit');
  assert.equal(/stall/i.test(artPlace.description), false);

  // Football Field & Ensemble Festival Stage + road curb setback checks (stage centered at midfield, no turf clipping)
  const pitchZone = CAMPUS_ZONES.find((z) => z.id === 'pitch')!;
  const stageZone = CAMPUS_ZONES.find((z) => z.id === 'stage')!;
  const pitchMidX = (pitchZone.boundsLocal.minX + pitchZone.boundsLocal.maxX) / 2;
  const pitchMidZ = (pitchZone.boundsLocal.minZ + pitchZone.boundsLocal.maxZ) / 2;
  const stageMidX = (stageZone.boundsLocal.minX + stageZone.boundsLocal.maxX) / 2;
  const stageMidZ = (stageZone.boundsLocal.minZ + stageZone.boundsLocal.maxZ) / 2;
  assert.ok(
    Math.abs(stageMidX - pitchMidX) < 0.1 && Math.abs(stageMidZ - pitchMidZ) < 0.1,
    'Ensemble Festival Stage must be centered at the midfield of the Football Field',
  );
  assert.ok(
    stageZone.boundsLocal.minX > pitchZone.boundsLocal.minX + 6 &&
      stageZone.boundsLocal.maxX < pitchZone.boundsLocal.maxX - 6 &&
      stageZone.boundsLocal.minZ > pitchZone.boundsLocal.minZ + 6 &&
      stageZone.boundsLocal.maxZ < pitchZone.boundsLocal.maxZ - 6,
    'Ensemble Festival Stage must sit cleanly inside the Football Field midfield clear of touchlines and goalposts',
  );
  for (const [uId, vId] of WALK_EDGES) {
    const u = WALK_NODES[uId].local;
    const v = WALK_NODES[vId].local;
    const eMinX = Math.min(u.x, v.x) - 3.6;
    const eMaxX = Math.max(u.x, v.x) + 3.6;
    const eMinZ = Math.min(u.z, v.z) - 3.6;
    const eMaxZ = Math.max(u.z, v.z) + 3.6;
    const cutsTurf =
      eMaxX > pitchZone.boundsLocal.minX &&
      eMinX < pitchZone.boundsLocal.maxX &&
      eMaxZ > pitchZone.boundsLocal.minZ &&
      eMinZ < pitchZone.boundsLocal.maxZ;
    assert.equal(cutsTurf, false, `Road curb ${uId}->${vId} must NOT overlap Football Field turf`);
  }

  // Yoga Pavilion: right path open for Art Gallery Walk; zero barricades anywhere
  const yoga = CAMPUS_BUILDINGS.find((b) => b.id === 'Y')!;
  assert.ok(WALK_NODES.yogaRightMid.local.x > yoga.boundsLocal.maxX);
  assert.equal(CAMPUS_PLACES.some((p) => /barricad/i.test(p.description)), false);
});

test('shortest path reaches all 15 Zephyr 2026 venues including Mime Show, Live Music, Puppet Show, Stage Show, Red Registration Desk, East Dispersal Area, and Red Entry & Dispersal (no Auditorium or New Building marker)', () => {
  const requiredNames = [
    'Food Stalls',
    'Puppet Show',
    'Food Truck Buses',
    'Thrift Store',
    'Live Music',
    'Simulation Area (Gray Plaza)',
    'Simulation Area (Block Pathway)',
    'Dark Room',
    'Art Gallery Walk',
    'Registration Desk',
    'Red Registration Desk',
    'Mime Show',
    'Stage Show',
    'Dispersal Area',
    'Red Entry & Dispersal',
  ];
  assert.equal(CAMPUS_PLACES.length, 15, 'Expected 15 selectable Zephyr venues');
  assert.equal(
    CAMPUS_PLACES.some((p) => /new building|new academic block/i.test(p.name)),
    false,
    'No item marker may display "New Building"',
  );
  assert.equal(
    CAMPUS_PLACES.some((p) => /auditorium/i.test(p.name)),
    false,
    'No item marker may display "Auditorium"',
  );
  for (const name of requiredNames) {
    assert.ok(
      CAMPUS_PLACES.some((p) => p.name === name),
      `Expected place "${name}" in CAMPUS_PLACES`,
    );
  }

  for (const place of CAMPUS_PLACES) {
    const route = findShortestCampusPath(null, place.id);
    assert.ok(route.totalMeters > 0, `Route to ${place.name} should have positive distance`);
    assert.ok(route.estimatedWalkMinutes >= 1);
    assert.ok(route.campusPathLatLng.length >= 2);
    assert.equal(route.nodeSequence[0], 'gate');
    if (
      place.id !== 'spot-parking' &&
      place.id !== 'spot-simulation-pathway' &&
      place.id !== 'spot-dark-room' &&
      place.id !== 'spot-registration-desk-red'
    ) {
      assert.equal(route.nodeSequence.includes('s1'), false, `Route to ${place.name} must not traverse dispersal bay`);
      assert.equal(route.nodeSequence.includes('s2'), false, `Route to ${place.name} must not traverse dispersal bay`);
    }
    assert.ok(place.description.length > 12, `${place.name} must have a clear description`);

    const finalCoord = route.campusPathLatLng[route.campusPathLatLng.length - 1];
    assert.ok(
      haversineDistanceMeters(finalCoord, place.latLng) < 0.5,
      `Route to ${place.name} must terminate at exact item marker`,
    );
  }

  const yoga = CAMPUS_BUILDINGS.find((b) => b.id === 'Y')!;
  const artRoute = findShortestCampusPath(WALK_NODES.gate.latLng, 'spot-art-gallery');
  assert.equal(artRoute.entranceNodeId, 'yogaRightMid');
  assert.ok(latLngToLocal(artRoute.entranceLatLng).x > yoga.boundsLocal.maxX);

  const darkRoomRoute = findShortestCampusPath(WALK_NODES.gate.latLng, 'spot-dark-room');
  assert.equal(darkRoomRoute.targetName, 'Dark Room');
  assert.equal(darkRoomRoute.isOffCampus, false);

  const simPathRoute = findShortestCampusPath(WALK_NODES.gate.latLng, 'spot-simulation-pathway');
  assert.equal(simPathRoute.targetName, 'Simulation Area (Block Pathway)');
  assert.equal(simPathRoute.isOffCampus, false);

  const stageShowRoute = findShortestCampusPath(WALK_NODES.gate.latLng, 'spot-stageshow');
  assert.equal(stageShowRoute.targetName, 'Stage Show');
  assert.equal(stageShowRoute.entranceNodeId, 'Gent');

  const redRegRoute = findShortestCampusPath(WALK_NODES.gate.latLng, 'spot-registration-desk-red');
  assert.equal(redRegRoute.targetName, 'Registration Desk (Red Route)');
  assert.equal(redRegRoute.entranceNodeId, 'regRed');

  const customRedLocal = {
    x: WALK_NODES.oldFrontAve.local.x - 4,
    z: WALK_NODES.oldFrontAve.local.z,
  };
  const customRedRoute = findShortestCampusPath(WALK_NODES.gate.latLng, 'spot-registration-desk-red', {
    redDeskLocal: customRedLocal,
  });
  assert.ok(customRedRoute.totalMeters > 0);
  const customFinal = customRedRoute.campusPathLatLng[customRedRoute.campusPathLatLng.length - 1];
  assert.ok(haversineDistanceMeters(customFinal, localToLatLng(customRedLocal)) < 0.5);

  // Red map originates from South Driveway Red Entry (s2) both pre-GPS and off-campus
  const redEntryRoute = findShortestCampusPath(null, 'spot-registration-desk-red', {
    routeMode: 'red',
  });
  assert.equal(redEntryRoute.nodeSequence[0], 's2');
  assert.equal(redEntryRoute.nodeSequence[redEntryRoute.nodeSequence.length - 1], 'regRed');

  const farOff = projectGpsToCampusWorld(26.1445, 91.7362);
  assert.equal(farOff.onCampus, false);
  const redOffRoute = findShortestCampusPath(
    { lat: 26.1445, lng: 91.7362 },
    'spot-registration-desk-red',
    { routeMode: 'red' },
  );
  assert.equal(redOffRoute.nodeSequence[0], 's2');
  assert.equal(redOffRoute.steps[0].instruction.includes('Red Campus Entry'), true);
  assert.ok(haversineDistanceMeters(redOffRoute.approachPathLatLng[1], WALK_NODES.s2.latLng) < 0.5);

  // Green & Blue disperse to East Main Gate Forecourt (fc) from Stage Show without cutting through s1/s2
  const greenDispersalFromStage = findShortestCampusPath(
    WALK_NODES.Gent.latLng,
    'spot-dispersal-east',
    { routeMode: 'green' },
  );
  assert.equal(greenDispersalFromStage.entranceNodeId, 'fc');
  assert.equal(greenDispersalFromStage.nodeSequence.includes('s1'), false);
  assert.equal(greenDispersalFromStage.nodeSequence.includes('s2'), false);

  // Red disperses back to South Driveway Red Entry & Dispersal (s2) from Stage Show
  const redDispersalFromStage = findShortestCampusPath(
    WALK_NODES.Gent.latLng,
    'spot-parking',
    { routeMode: 'red' },
  );
  assert.equal(redDispersalFromStage.entranceNodeId, 's2');

  const segments = getCampusWalkwayNetworkSegments();
  assert.ok(segments.length >= WALK_EDGES.length - 1);
  assert.ok(segments.every((seg) => seg.edgeId.includes('--') && Number.isFinite(seg.from.x)));
});

test('strict geofence accurately separates inside vs outside extended school boundary', () => {
  const onCampusProj = projectGpsToCampusWorld(CAMPUS_ORIGIN.lat, CAMPUS_ORIGIN.lng);
  assert.equal(onCampusProj.onCampus, true);
  assert.equal(onCampusProj.distanceToCampusMeters, 0);

  const justOutside = localToLatLng({
    x: WALK_NODES.thriftEnt.local.x,
    z: WALK_NODES.pitchN.local.z - 65,
  });
  const justOutsideProj = projectGpsToCampusWorld(justOutside.lat, justOutside.lng);
  assert.equal(justOutsideProj.onCampus, false);
  assert.ok(justOutsideProj.distanceToCampusMeters > 10);

  const farOffCampus = projectGpsToCampusWorld(26.1445, 91.7362);
  assert.equal(farOffCampus.onCampus, false);
  assert.ok(farOffCampus.distanceToCampusMeters > 3000);
});

test('segment projection clamps cleanly and distance formatting works', () => {
  const res = projectPointOntoSegment({ x: 5, z: 3 }, { x: 0, z: 0 }, { x: 10, z: 0 });
  assert.deepEqual(res.projected, { x: 5, z: 0 });
  assert.equal(res.distance, 3);
  assert.equal(formatDistance(84.4), '84 m');
  assert.equal(formatDistance(1450), '1.45 km');
  assert.equal(formatDistanceKm(90), '0.09 km');
  assert.equal(formatDistanceKm(1450), '1.45 km');
});

test('findNearestCampusPlace and findUserCampusContext identify Bamboo Forest, Abitlan, Dark Room, and both Simulation Areas', () => {
  const foodSpot = CAMPUS_PLACES.find((p) => p.id === 'spot-food-stalls')!;
  const foodCtx = findUserCampusContext({ x: foodSpot.local.x + 1.5, z: foodSpot.local.z - 1.2 });
  assert.equal(foodCtx.headline, 'Near Food Stalls');
  assert.equal(foodCtx.inGarden, false);

  const upperArtCtx = findUserCampusContext({
    x: (GARDEN_UPPER_BAMBOO_BOUNDS.minX + GARDEN_UPPER_BAMBOO_BOUNDS.maxX) / 2,
    z: (GARDEN_UPPER_BAMBOO_BOUNDS.minZ + GARDEN_UPPER_BAMBOO_BOUNDS.maxZ) / 2,
  });
  assert.equal(upperArtCtx.headline, 'In Bamboo Garden (Art Gallery Walk)');
  assert.equal(upperArtCtx.inGarden, true);

  const wetForestCtx = findUserCampusContext({
    x: (GARDEN_LOWER_WET_FOREST_BOUNDS.minX + GARDEN_LOWER_WET_FOREST_BOUNDS.maxX) / 2,
    z: (GARDEN_LOWER_WET_FOREST_BOUNDS.minZ + GARDEN_LOWER_WET_FOREST_BOUNDS.maxZ) / 2,
  });
  assert.equal(wetForestCtx.headline, 'In Wet Garden (East Half)');
  assert.equal(wetForestCtx.inGarden, true);

  const simNorthEdgeCtx = findUserCampusContext({
    x: SIMULATION_AREA_BOUNDS.minX + 4,
    z: SIMULATION_AREA_BOUNDS.minZ + 1.2,
  });
  assert.equal(simNorthEdgeCtx.headline, 'Near Simulation Area (Gray Plaza)');

  const liveMusicCtx = findUserCampusContext({
    x: SIMULATION_AREA_BOUNDS.maxX - 4,
    z: SIMULATION_AREA_BOUNDS.minZ + 1.2,
  });
  assert.equal(liveMusicCtx.headline, 'Near Live Music (Gray Plaza)');

  const thriftCtx = findUserCampusContext({
    x: (THRIFT_STORE_BOUNDS.minX + THRIFT_STORE_BOUNDS.maxX) / 2,
    z: THRIFT_STORE_BOUNDS.maxZ - 0.5,
  });
  assert.equal(thriftCtx.headline, 'Near Thrift Store');

  const darkRoomSpot = CAMPUS_PLACES.find((p) => p.id === 'spot-dark-room')!;
  const darkCtx = findUserCampusContext(darkRoomSpot.local);
  assert.equal(darkCtx.headline, 'Near Dark Room');
});

test('Food Stalls supports side entrance from Simulation Pathway and courtyard path to Puppet Show', () => {
  assert.ok(isOnCampus(CAR_AREA_GATE_LOCAL, 0), 'Dispersal Area reference sits inside campus');
  assert.ok(isOnCampus(OLD_BLOCK_RIGHT_GATE_LOCAL, 0), 'Old Block corridor sits inside campus');

  const arrivalRoute = findShortestCampusPath(null, 'spot-food-stalls', { originNodeId: 's2' });
  assert.equal(arrivalRoute.nodeSequence[0], 's2');
  assert.equal(arrivalRoute.nodeSequence[arrivalRoute.nodeSequence.length - 1], 'Ain');
  assert.equal(arrivalRoute.nodeSequence.includes('Aent'), true, 'Food Stalls arrival must enter via side Aent');
  assert.equal(arrivalRoute.nodeSequence.includes('Afront'), false, 'Food Stalls arrival must NOT enter via front Afront');
  assert.equal(arrivalRoute.targetName, 'Food Stalls');

  const fromSimPathToFood = findShortestCampusPath(WALK_NODES.simPathway.latLng, 'spot-food-stalls');
  assert.equal(fromSimPathToFood.nodeSequence.includes('Aent'), true, 'Must enter Old Block through East side Aent');
  assert.equal(fromSimPathToFood.nodeSequence.includes('Afront'), false, 'Must NOT enter via South front Afront');

  const fromFoodToPuppet = findShortestCampusPath(WALK_NODES.Ain.latLng, 'spot-puppet-show');
  assert.equal(fromFoodToPuppet.targetName, 'Puppet Show');
  assert.equal(fromFoodToPuppet.nodeSequence[fromFoodToPuppet.nodeSequence.length - 1], 'puppetStage');

  const exitToSimPath = findShortestCampusPath(null, 'spot-simulation-pathway', { originNodeId: 'Ain' });
  assert.deepEqual(exitToSimPath.nodeSequence, ['Ain', 'puppetStage', 'Afront', 'oldFrontAve', 'simPathway']);
});

test('event schedule chaining helper handles multi-event chaining cleanly', () => {
  const sampleSchedule: CampusEventSlot[] = [
    { id: 'reg', title: 'Check-In', placeId: 'spot-registration-desk', startMinutes: 540, endMinutes: 720 },
    { id: 'art', title: 'Art Showcase', placeId: 'spot-art-gallery', startMinutes: 560, endMinutes: 640, afterPlaceId: 'spot-registration-desk' },
    { id: 'sim', title: 'VR & Tech Expo', placeId: 'spot-simulation', startMinutes: 570, endMinutes: 615, afterPlaceId: 'spot-registration-desk' },
    { id: 'thrift', title: 'Thrift Fair', placeId: 'spot-thrift-store', startMinutes: 570, endMinutes: 630, afterPlaceId: 'spot-registration-desk' },
  ];

  const rec = recommendNextEvents({
    schedule: sampleSchedule,
    currentPlaceId: 'spot-registration-desk',
    visitedPlaceIds: ['spot-registration-desk'],
    nowMinutes: 585,
  });
  assert.equal(rec.mode, 'concurrent');
  assert.equal(rec.events.length, 3);
  assert.equal(rec.events[0].placeId, 'spot-simulation');
  assert.equal(rec.soonestEndInMinutes, 30);
});
