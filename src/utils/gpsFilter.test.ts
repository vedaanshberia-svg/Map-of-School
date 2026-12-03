import test from 'node:test';
import assert from 'node:assert/strict';
import { WALK_NODES } from '../data/campusGeometry';
import {
  CoordinateAveragingBuffer,
  GpsKalmanFilter,
  filterGpsSample,
  fuseGpsSamples,
  haversineMeters,
  type RawGpsSample,
} from './gpsFilter';

test('filterGpsSample rejects invalid coordinates, rejects coarse accuracy spikes, suppresses stationary jitter, and accepts real walking', () => {
  const base = WALK_NODES.gate.latLng;
  const t0 = 1_750_000_000_000;

  // Null-island / NaN rejection
  const bad = filterGpsSample(null, {
    lat: 0,
    lng: 0,
    accuracy: 3,
    heading: null,
    speed: null,
    timestamp: t0,
  });
  assert.equal(bad.accepted, false);
  assert.equal(bad.reason, 'invalid');

  const first = filterGpsSample(null, {
    lat: base.lat,
    lng: base.lng,
    accuracy: 5,
    heading: 90,
    speed: 0,
    timestamp: t0,
  });
  assert.equal(first.accepted, true);
  assert.equal(first.reason, 'initial');

  // Coarse 120m cell-tower outlier jump while holding crisp 5m lock
  const spike = filterGpsSample(first.sample, {
    lat: base.lat + 0.002,
    lng: base.lng + 0.002,
    accuracy: 120,
    heading: null,
    speed: null,
    timestamp: t0 + 2000,
  });
  assert.equal(spike.accepted, false);
  assert.equal(spike.reason, 'outlier-rejected');

  // Tiny 0.4m stationary GPS noise is suppressed so pointer remains rock-steady
  const jitter = filterGpsSample(first.sample, {
    lat: base.lat + 0.000003,
    lng: base.lng,
    accuracy: 4.8,
    heading: 95,
    speed: 0.1,
    timestamp: t0 + 1000,
  });
  assert.equal(jitter.accepted, false);
  assert.equal(jitter.reason, 'stationary-suppressed');

  // Real 5m pedestrian walk passes immediately
  const walk = filterGpsSample(first.sample, {
    lat: base.lat + 0.000045,
    lng: base.lng,
    accuracy: 2.5,
    heading: 0,
    speed: 1.3,
    timestamp: t0 + 4000,
  });
  assert.equal(walk.accepted, true);
  assert.equal(walk.reason, 'moved');
  assert.ok(walk.displacementMeters >= 4.0);
});

test('GpsKalmanFilter, CoordinateAveragingBuffer, and fuseGpsSamples converge noisy trajectories across 200 samples', () => {
  const origin = WALK_NODES.pitchE.latLng;
  const kalman = new GpsKalmanFilter(3.0);
  const avgBuffer = new CoordinateAveragingBuffer(5);
  let fused: RawGpsSample | null = null;
  let lastFilteredAccuracy = Infinity;

  for (let i = 0; i < 200; i++) {
    // Oscillating +/-1.8m synthetic jitter around an Eastward 0.4m/step walk
    const jitterLat = (i % 2 === 0 ? 1 : -1) * 0.000015;
    const raw: RawGpsSample = {
      lat: origin.lat + jitterLat,
      lng: origin.lng + i * 0.000004,
      accuracy: 4.5,
      heading: 90,
      speed: 1.0,
      timestamp: 1_750_000_000_000 + i * 1000,
    };
    const kOut = kalman.process(raw);
    const aOut = avgBuffer.push(kOut);
    fused = fused ? fuseGpsSamples(fused, raw) : raw;

    assert.ok(Number.isFinite(kOut.lat) && Number.isFinite(kOut.lng));
    assert.ok(Number.isFinite(aOut.lat) && Number.isFinite(aOut.lng));
    assert.ok(aOut.accuracy >= 2.5 && aOut.accuracy <= 4.5);
    assert.ok(fused.accuracy >= 2.5 && fused.accuracy <= lastFilteredAccuracy + 0.01);
    lastFilteredAccuracy = fused.accuracy;
  }

  const distM = haversineMeters(origin, kalman.process({
    lat: origin.lat,
    lng: origin.lng + 200 * 0.000004,
    accuracy: 2.5,
    heading: 90,
    speed: 1.0,
    timestamp: 1_750_000_200_000,
  }));
  assert.ok(distM > 60 && distM < 110);
});
