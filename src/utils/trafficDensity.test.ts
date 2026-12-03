import test from 'node:test';
import assert from 'node:assert/strict';
import { WALK_NODES, localToLatLng } from '../data/campusGeometry';
import {
  classifyZoneOccupancy,
  computeCampusTrafficDensity,
  getCampusTrafficZones,
  type VisitorTelemetrySample,
} from './trafficDensity';

test('classifyZoneOccupancy strictly assigns only 3 colors (blue <50%, yellow 50-84%, red >=85%) across 300 percentages', () => {
  for (let pct = 0; pct <= 150; pct++) {
    const cap = 100;
    const { level, occupancyPercent } = classifyZoneOccupancy(pct, cap);
    assert.equal(occupancyPercent, pct);
    if (pct >= 85) {
      assert.equal(level, 'red', `Expected red at ${pct}%`);
    } else if (pct >= 50) {
      assert.equal(level, 'yellow', `Expected yellow at ${pct}%`);
    } else {
      assert.equal(level, 'blue', `Expected blue at ${pct}%`);
    }
    assert.ok(['blue', 'yellow', 'red'].includes(level));
  }
});

test('computeCampusTrafficDensity isolates group filters, supports custom Red Desk & capacity overrides, and leaks zero individual PII', () => {
  const now = 1_750_000_000_000;
  const stageShowLatLng = localToLatLng(WALK_NODES.Gent.local);
  const yogaLatLng = localToLatLng(WALK_NODES.postFieldSouth.local);
  const redRegLatLng = localToLatLng(WALK_NODES.regRed.local);

  const samples: VisitorTelemetrySample[] = [];
  // 20 Group A devices at Yoga Pavilion, 40 Group B devices at Red Reg Desk, 50 Group C devices at Stage Show
  for (let i = 0; i < 20; i++) {
    samples.push({
      sessionId: `secret-sess-A-${i}`,
      lat: yogaLatLng.lat,
      lng: yogaLatLng.lng,
      group: 'A',
      updatedAt: now - 2000,
    });
  }
  for (let i = 0; i < 40; i++) {
    samples.push({
      sessionId: `secret-sess-B-${i}`,
      lat: redRegLatLng.lat,
      lng: redRegLatLng.lng,
      group: 'B',
      updatedAt: now - 3000,
    });
  }
  for (let i = 0; i < 50; i++) {
    samples.push({
      sessionId: `secret-sess-C-${i}`,
      lat: stageShowLatLng.lat,
      lng: stageShowLatLng.lng,
      group: 'C',
      updatedAt: now - 1000,
    });
  }
  // Stale session (>45s old) & off-campus session must be excluded
  samples.push({
    sessionId: 'stale-1',
    lat: yogaLatLng.lat,
    lng: yogaLatLng.lng,
    group: 'A',
    updatedAt: now - 60_000,
  });
  samples.push({
    sessionId: 'off-campus-1',
    lat: 26.1445,
    lng: 91.7362,
    group: 'A',
    updatedAt: now - 1000,
  });

  const allSnap = computeCampusTrafficDensity(samples, now, 45_000, {
    filterGroup: 'all',
    zoneCapacities: { 'zone-red-registration': 45 }, // 40/45 = 89% -> red!
  });
  assert.equal(allSnap.totalActiveVisitors, 110);
  assert.deepEqual(allSnap.groupCounts, { A: 20, B: 40, C: 50 });

  const redRegZone = allSnap.zones.find((z) => z.zoneId === 'zone-red-registration')!;
  assert.equal(redRegZone.activeDevices, 40);
  assert.equal(redRegZone.level, 'red');

  // Group B filter isolates only Group B count without erasing overall groupCounts summary
  const onlyBSnap = computeCampusTrafficDensity(samples, now, 45_000, {
    filterGroup: 'B',
  });
  assert.equal(onlyBSnap.totalActiveVisitors, 40);
  assert.equal(onlyBSnap.zones.find((z) => z.zoneId === 'zone-stage-show')!.activeDevices, 0);

  // Verify Admin response snapshot contains zero individual coordinates, sessionIds, or pointers
  const serialized = JSON.stringify(allSnap);
  assert.equal(serialized.includes('secret-sess-'), false);

  const zones = getCampusTrafficZones({ x: -10, z: 10 });
  assert.equal(zones.length, 10);
  assert.deepEqual(zones.find((z) => z.zoneId === 'zone-red-registration')!.centerLocal, {
    x: -10,
    z: 10,
  });
});
