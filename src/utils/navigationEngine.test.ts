import test from 'node:test';
import assert from 'node:assert/strict';
import { WALK_EDGES, WALK_NODES } from '../data/campusGeometry';
import {
  GROUP_THEMES,
  evaluateArrivalStrict,
  fuseDirectionalHeading,
  normalizeHeadingDeg,
  resolveAppRouteFromPathname,
  smoothAngleDeg,
  snapToWalkwayWithHysteresis,
  updateGeofenceHysteresis,
} from './navigationEngine';

test('Route resolver separates /group-a (Green), /group-b (Red), /group-c (Blue), and /admin-traffic', () => {
  const cases: Array<[string, 'user' | 'admin', 'A' | 'B' | 'C', 'green' | 'red' | 'blue']> = [
    ['/', 'user', 'A', 'green'],
    ['/group-a', 'user', 'A', 'green'],
    ['/campus-map', 'user', 'A', 'green'],
    ['/group-b', 'user', 'B', 'red'],
    ['/campus-map-red', 'user', 'B', 'red'],
    ['/group-c', 'user', 'C', 'blue'],
    ['/campus-map-blue', 'user', 'C', 'blue'],
    ['/admin-traffic', 'admin', 'A', 'green'],
    ['/admin', 'admin', 'A', 'green'],
  ];
  for (const [path, page, groupId, routeMode] of cases) {
    const resolved = resolveAppRouteFromPathname(path);
    assert.equal(resolved.page, page, `Expected page=${page} for ${path}`);
    assert.equal(resolved.groupId, groupId, `Expected group=${groupId} for ${path}`);
    assert.equal(resolved.routeMode, routeMode, `Expected color=${routeMode} for ${path}`);
  }
  assert.equal(GROUP_THEMES.A.primaryHex, '#16A34A');
  assert.equal(GROUP_THEMES.B.primaryHex, '#DC2626');
  assert.equal(GROUP_THEMES.C.primaryHex, '#2563EB');
});

test('Strict <= 3.0m GPS accuracy arrival gating across 250 parameterized trials', () => {
  const now = 1_750_000_000_000;
  for (let i = 0; i < 250; i++) {
    const acc = Number((1.0 + i * 0.04).toFixed(2)); // sweeps 1.00m .. 10.96m
    const dist = i % 5 === 0 ? 9.5 : 4.2;

    // 1st valid reading can NEVER confirm on its own (requires >= 2 consecutive readings)
    const first = evaluateArrivalStrict({
      source: 'gps',
      accuracyMeters: acc,
      distanceToTargetMeters: dist,
      sampleTimestampMs: now - 500,
      nowMs: now,
      consecutiveValidCount: 0,
    });
    assert.equal(first.arrived, false);

    // Network IP source NEVER confirms arrival
    const net = evaluateArrivalStrict({
      source: 'network',
      accuracyMeters: 2.0,
      distanceToTargetMeters: 1.0,
      sampleTimestampMs: now - 100,
      nowMs: now,
      consecutiveValidCount: 5,
    });
    assert.equal(net.arrived, false);
    assert.equal(net.reason, 'non-gps-source');

    // Stale > 8s sample NEVER confirms arrival
    const stale = evaluateArrivalStrict({
      source: 'gps',
      accuracyMeters: 2.0,
      distanceToTargetMeters: 1.0,
      sampleTimestampMs: now - 8500,
      nowMs: now,
      consecutiveValidCount: 2,
    });
    assert.equal(stale.arrived, false);
    assert.equal(stale.reason, 'stale-sample');

    // 2nd consecutive reading checks exact 3.0m threshold and distance threshold
    const second = evaluateArrivalStrict({
      source: 'gps',
      accuracyMeters: acc,
      distanceToTargetMeters: dist,
      sampleTimestampMs: now - 400,
      nowMs: now,
      consecutiveValidCount: first.nextConsecutiveCount,
    });
    if (acc <= 3.0 && dist <= 7.5) {
      assert.equal(second.arrived, true, `acc=${acc}, dist=${dist} should confirm`);
      assert.equal(second.reason, 'confirmed');
    } else {
      assert.equal(second.arrived, false, `acc=${acc}, dist=${dist} must NOT confirm`);
      assert.equal(second.gpsQualityBlocked, acc > 3.0 && dist <= 18);
    }
  }
});

test('Geofence hysteresis rejects network fallbacks and absorbs single noisy outside glitches', () => {
  const netInit = updateGeofenceHysteresis(
    null,
    { local: { x: 0, z: 0 }, onCampus: true, distanceToCampusMeters: 0, bearingDeg: 0 },
    15,
    'network',
  );
  assert.equal(netInit.onCampus, false);

  let state = updateGeofenceHysteresis(
    null,
    { local: { x: 0, z: 0 }, onCampus: true, distanceToCampusMeters: 0, bearingDeg: 0 },
    3,
    'gps',
  );
  assert.equal(state.onCampus, true);

  // Single outside glitch at 20m -> stays on campus because outsideStreak === 1
  state = updateGeofenceHysteresis(
    state,
    { local: { x: 0, z: -200 }, onCampus: false, distanceToCampusMeters: 20, bearingDeg: 180 },
    3,
    'gps',
  );
  assert.equal(state.onCampus, true);

  // Second consecutive outside reading -> transitions off campus cleanly
  state = updateGeofenceHysteresis(
    state,
    { local: { x: 0, z: -200 }, onCampus: false, distanceToCampusMeters: 20, bearingDeg: 180 },
    3,
    'gps',
  );
  assert.equal(state.onCampus, false);
});

test('Directional heading fusion separates compass rotation from position and handles 0/360 wraparound', () => {
  const norm = normalizeHeadingDeg(-15);
  assert.equal(norm, 345);

  const wrapped = smoothAngleDeg(355, 5, 0.5);
  assert.ok(wrapped >= 359 || wrapped <= 1, `Expected wrap across North, got ${wrapped}`);

  // Turning in place uses compass smoothly without GPS movement
  let heading: number | null = 10;
  for (let i = 0; i < 6; i++) {
    heading = fuseDirectionalHeading({
      currentHeadingDeg: heading,
      compassHeadingDeg: 190,
      gpsCourseDeg: null,
      speedMps: 0.05,
      displacementMeters: 0.1,
    });
  }
  assert.ok(heading !== null && Math.abs(heading - 180) < 35);

  // Active walking blends GPS course + compass across 100 steps
  for (let deg = 0; deg < 360; deg += 3.6) {
    const res = fuseDirectionalHeading({
      currentHeadingDeg: deg,
      compassHeadingDeg: deg + 8,
      gpsCourseDeg: deg,
      speedMps: 1.4,
      displacementMeters: 1.8,
    });
    assert.ok(res !== null && res >= 0 && res < 360);
  }
});

test('Walkway snapping with hysteresis locks onto adjacent edges cleanly without junction jitter across all edges', () => {
  let prevEdge: string | null = null;
  for (const [u, v] of WALK_EDGES) {
    if (!WALK_NODES[u] || !WALK_NODES[v]) continue;
    const mid = {
      x: (WALK_NODES[u].local.x + WALK_NODES[v].local.x) / 2 + 1.1,
      z: (WALK_NODES[u].local.z + WALK_NODES[v].local.z) / 2 - 0.9,
    };
    const snapped = snapToWalkwayWithHysteresis(mid, 8.0, prevEdge);
    assert.equal(snapped.snapped, true, `Expected edge ${u}--${v} midpoint to snap cleanly`);
    assert.ok(snapped.distanceToWalkwayMeters <= 4.7, `Got dist ${snapped.distanceToWalkwayMeters}`);
    prevEdge = snapped.edgeId;
  }
});
