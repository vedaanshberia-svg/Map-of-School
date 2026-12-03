import test from 'node:test';
import assert from 'node:assert/strict';
import { WALK_NODES, localToLatLng } from '../data/campusGeometry';
import {
  classifySegmentTraffic,
  computeCampusTrafficDensity,
  type VisitorTelemetrySample,
} from './trafficDensity';

test('small crowds such as 5 people never turn any path yellow or red', () => {
  const now = 1_700_000_000_000;
  const darkSpot = WALK_NODES.darkRoomEnt.latLng;
  const fiveVisitors: VisitorTelemetrySample[] = Array.from({ length: 5 }, (_, i) => ({
    sessionId: `v-${i}`,
    lat: darkSpot.lat,
    lng: darkSpot.lng,
    updatedAt: now,
  }));

  const snapshot = computeCampusTrafficDensity(fiveVisitors, now);
  assert.equal(snapshot.totalActiveVisitors, 5);
  assert.equal(snapshot.hotspots.length, 0);
  assert.ok(
    snapshot.segments.every((s) => s.level === 'blue'),
    'All paths must remain blue when only 5 people are active',
  );
});

test('proportional density scales cleanly for 5,000 active visitors with clear yellow & red thresholds', () => {
  const now = 1_700_000_000_000;
  const nodes = Object.values(WALK_NODES);
  const samples: VisitorTelemetrySample[] = [];

  // Spread 4,400 visitors across campus pathways, then concentrate 600 at Food Stalls / Simulation Pathway
  for (let i = 0; i < 4400; i++) {
    const n = nodes[i % nodes.length];
    samples.push({
      sessionId: `spread-${i}`,
      lat: n.latLng.lat,
      lng: n.latLng.lng,
      updatedAt: now,
    });
  }

  const crowdPt = localToLatLng({
    x: (WALK_NODES.simPathway.local.x + WALK_NODES.oldRightAve.local.x) / 2,
    z: WALK_NODES.simPathway.local.z,
  });
  for (let i = 0; i < 600; i++) {
    samples.push({
      sessionId: `crowd-${i}`,
      lat: crowdPt.lat,
      lng: crowdPt.lng,
      updatedAt: now,
    });
  }

  const snapshot = computeCampusTrafficDensity(samples, now);
  assert.equal(snapshot.totalActiveVisitors, 5000);

  const hotSeg = snapshot.segments.find((s) => s.edgeId === 'oldRightAve--simPathway');
  assert.ok(hotSeg, 'Expected oldRightAve--simPathway segment');
  assert.equal(hotSeg.level, 'red', '600 concentrated visitors out of 5,000 must turn that segment red');

  const quietSegs = snapshot.segments.filter((s) => s.level === 'blue');
  assert.ok(quietSegs.length > 0, 'Uncongested paths must remain blue');
});

test('classifySegmentTraffic enforces exactly three traffic levels with area-relative thresholds', () => {
  assert.equal(classifySegmentTraffic(2, 100, 20), 'blue');
  assert.equal(classifySegmentTraffic(4, 100, 20), 'yellow');
  assert.equal(classifySegmentTraffic(8, 100, 20), 'red');
  assert.equal(classifySegmentTraffic(25, 100, 20), 'red');
  assert.equal(classifySegmentTraffic(14, 100, 20), 'red');

  assert.equal(classifySegmentTraffic(50, 3600, 20), 'blue', '50 out of 3,600 people must remain blue');
  assert.equal(classifySegmentTraffic(140, 3600, 20), 'yellow');
  assert.equal(classifySegmentTraffic(200, 3600, 20), 'yellow');
  assert.equal(classifySegmentTraffic(280, 3600, 20), 'red');

  assert.equal(classifySegmentTraffic(50, 6000, 20), 'blue', '50 out of 6,000 people must remain blue');
  assert.equal(classifySegmentTraffic(230, 6000, 20), 'yellow');
  assert.equal(classifySegmentTraffic(320, 6000, 20), 'yellow');
  assert.equal(classifySegmentTraffic(450, 6000, 20), 'red');

  assert.equal(classifySegmentTraffic(0, 10000, 20), 'blue');
  assert.equal(classifySegmentTraffic(150, 10000, 20), 'blue');
  assert.equal(classifySegmentTraffic(380, 10000, 20), 'yellow');
  assert.equal(classifySegmentTraffic(520, 10000, 20), 'yellow');
  assert.equal(classifySegmentTraffic(750, 10000, 20), 'red');
});

test('group filters produce isolated anonymous counts and zone classifications', () => {
  const now = 1_700_000_000_000;
  const point = WALK_NODES.yogaRightMid.latLng;
  const samples: VisitorTelemetrySample[] = [
    { sessionId: 'a1', groupId: 'A', lat: point.lat, lng: point.lng, accuracy: 2, updatedAt: now },
    { sessionId: 'b1', groupId: 'B', lat: point.lat, lng: point.lng, accuracy: 2, updatedAt: now },
    { sessionId: 'c1', groupId: 'C', lat: point.lat, lng: point.lng, accuracy: 2, updatedAt: now },
  ];
  const groupB = computeCampusTrafficDensity(samples, now, 45_000, 'B');
  assert.equal(groupB.totalActiveVisitors, 1);
  assert.deepEqual(groupB.groupCounts, { A: 0, B: 1, C: 0 });
  assert.equal(groupB.groupFilter, 'B');
  assert.ok(groupB.zones.length > 0);
  assert.ok(groupB.zones.every((zone) => zone.configuredCapacity === null && zone.occupancyPercentage === null));
});

test('stale or off-campus samples are excluded from active traffic counts', () => {
  const now = 1_700_000_000_000;
  const samples: VisitorTelemetrySample[] = [
    {
      sessionId: 'stale',
      lat: WALK_NODES.Cent.latLng.lat,
      lng: WALK_NODES.Cent.latLng.lng,
      updatedAt: now - 60_000,
    },
    {
      sessionId: 'off-campus',
      lat: 26.15,
      lng: 91.75,
      updatedAt: now,
    },
  ];
  const snapshot = computeCampusTrafficDensity(samples, now);
  assert.equal(snapshot.totalActiveVisitors, 0);
  assert.equal(snapshot.levelCounts.red, 0);
  assert.equal(snapshot.levelCounts.yellow, 0);
  assert.ok(snapshot.segments.every((s) => s.level === 'blue'));
});

test('deterministic traffic classification stress: 1,000 density inputs use only blue, yellow and red', () => {
  const allowed = new Set(['blue', 'yellow', 'red']);
  for (let i = 0; i < 1000; i++) {
    const total = 20 + i * 11;
    const visitors = (i * 37) % (total + 1);
    const segmentLength = 1 + (i % 55);
    const first = classifySegmentTraffic(visitors, total, segmentLength);
    const second = classifySegmentTraffic(visitors, total, segmentLength);
    assert.ok(allowed.has(first));
    assert.equal(first, second, 'classification must be deterministic');
  }
});
