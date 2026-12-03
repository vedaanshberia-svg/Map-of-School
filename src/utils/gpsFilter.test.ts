import test from 'node:test';
import assert from 'node:assert/strict';
import {
  CoordinateAveragingBuffer,
  GpsKalmanFilter,
  filterGpsSample,
  fuseGpsSamples,
  haversineMeters,
  type RawGpsSample,
} from './gpsFilter';

const BASE: RawGpsSample = {
  lat: 26.1041419,
  lng: 91.7183572,
  accuracy: 6,
  heading: 90,
  speed: 0,
  timestamp: 1000,
};

test('filterGpsSample accepts valid initial GPS coordinate and suppresses stationary micro-jitter', () => {
  const init = filterGpsSample(null, BASE);
  assert.equal(init.accepted, true);
  assert.equal(init.reason, 'initial');

  // ~0.9m jitter while stationary should be suppressed
  const jitter = filterGpsSample(init.sample, {
    ...BASE,
    lat: BASE.lat + 0.000008,
    timestamp: 2000,
  });
  assert.equal(jitter.accepted, false);
  assert.equal(jitter.reason, 'stationary-suppressed');
  assert.ok(jitter.displacementMeters < 1.5);

  // Typical ~3.4m Wi-Fi wobble with coarse 40m accuracy should remain still
  const wifiBase: RawGpsSample = {
    ...BASE,
    accuracy: 40,
    speed: null,
    timestamp: 1000,
  };
  const wifiWobble = filterGpsSample(wifiBase, {
    ...wifiBase,
    lat: wifiBase.lat + 0.00003,
    timestamp: 2500,
  });
  assert.equal(wifiWobble.accepted, false);
  assert.equal(wifiWobble.reason, 'stationary-suppressed');
});

test('filterGpsSample accepts accuracy refinement, Kalman precision tightening, and real walking displacement promptly', () => {
  const coarse: RawGpsSample = {
    ...BASE,
    accuracy: 70,
    timestamp: 1000,
  };
  // Repeated steady fixes converge effective precision down from 70m smoothly via inverse-variance fusion
  let current = coarse;
  for (let i = 1; i <= 8; i++) {
    const res = filterGpsSample(current, {
      ...BASE,
      lat: BASE.lat + (i % 2 === 0 ? 0.000003 : -0.000003),
      accuracy: 18,
      timestamp: 1000 + i * 1000,
    });
    current = res.sample;
  }
  assert.ok(current.accuracy < 10, `Expected converged accuracy < 10m, got ${current.accuracy}`);

  const singleFuse = fuseGpsSamples(
    { ...BASE, accuracy: 6 },
    { ...BASE, accuracy: 5, timestamp: 2000 },
  );
  assert.ok(singleFuse.accuracy <= 4.0, 'Two steady 5-6m fixes fuse cleanly toward ~3-4m');

  // ~7.8m real walking displacement should be accepted immediately
  const walked = filterGpsSample(BASE, {
    ...BASE,
    lat: BASE.lat + 0.00007,
    speed: 1.4,
    timestamp: 3000,
  });
  assert.equal(walked.accepted, true);
  assert.equal(walked.reason, 'moved');
  assert.ok(haversineMeters(BASE, walked.sample) > 5);

  // Even when browser reports speed: null (common on laptops/phones), ~5m displacement after 2.4s must move promptly
  const walkedNullSpeed = filterGpsSample(
    { ...BASE, accuracy: 25, speed: null, timestamp: 1000 },
    { ...BASE, lat: BASE.lat + 0.000045, accuracy: 25, speed: null, timestamp: 3500 },
  );
  assert.equal(walkedNullSpeed.accepted, true);
  assert.equal(walkedNullSpeed.reason, 'moved');

  // Continuous 1.5s polling with steady slow walking (~2.5m per poll) must NOT get stuck in stationary-suppressed
  let pollState: RawGpsSample = { ...BASE, accuracy: 25, speed: null, timestamp: 1000 };
  const poll1 = filterGpsSample(pollState, {
    ...BASE,
    lat: BASE.lat + 0.00002,
    accuracy: 25,
    speed: null,
    timestamp: 2500,
  });
  pollState = poll1.sample;
  const poll2 = filterGpsSample(pollState, {
    ...BASE,
    lat: BASE.lat + 0.000045,
    accuracy: 25,
    speed: null,
    timestamp: 4000,
  });
  assert.equal(poll2.accepted, true);
  assert.equal(poll2.reason, 'moved');
});

test('filterGpsSample rejects coarse accuracy spikes when an accurate fix is active', () => {
  const spike = filterGpsSample(BASE, {
    ...BASE,
    lat: BASE.lat + 0.002,
    accuracy: 180,
    timestamp: 3000,
  });
  assert.equal(spike.accepted, false);
  assert.equal(spike.reason, 'outlier-rejected');
});

test('CoordinateAveragingBuffer and GpsKalmanFilter smooth jitter and track relocation cleanly', () => {
  const kalman = new GpsKalmanFilter(3.0);
  const buf = new CoordinateAveragingBuffer(4);
  const k1 = buf.push(kalman.process({ ...BASE, lat: BASE.lat + 0.00002, timestamp: 1000 }));
  const k2 = buf.push(kalman.process({ ...BASE, lat: BASE.lat - 0.00002, timestamp: 1500 }));
  buf.push(kalman.process({ ...BASE, lat: BASE.lat + 0.00001, timestamp: 2000 }));
  const smoothed = buf.push(kalman.process({ ...BASE, lat: BASE.lat - 0.00001, timestamp: 2500 }));
  assert.ok(Math.abs(smoothed.lat - BASE.lat) < 0.000012, 'Kalman + buffer must damp jitter');
  assert.ok(k2.accuracy <= k1.accuracy, 'Kalman variance converges over steady readings');

  const far = buf.push(kalman.process({ ...BASE, lat: BASE.lat + 0.0004, timestamp: 3000 }));
  assert.ok(Math.abs(far.lat - (BASE.lat + 0.0004)) < 1e-8, 'Kalman + buffer must snap on real >25m move');
});


test('filterGpsSample rejects duplicate and out-of-order GPS timestamps', () => {
  const initial = filterGpsSample(null, BASE);
  const duplicate = filterGpsSample(initial.sample, { ...BASE, timestamp: BASE.timestamp });
  assert.equal(duplicate.accepted, false);
  assert.equal(duplicate.reason, 'stale');
  const older = filterGpsSample(initial.sample, { ...BASE, timestamp: BASE.timestamp - 1 });
  assert.equal(older.accepted, false);
  assert.equal(older.reason, 'stale');
});

test('deterministic GPS movement stress: 1,000 clean pedestrian fixes move promptly and reject replayed timestamps', () => {
  for (let i = 0; i < 1000; i++) {
    const previous: RawGpsSample = {
      ...BASE,
      lat: BASE.lat + i * 0.000001,
      speed: 1.2,
      timestamp: 10_000 + i * 5_000,
    };
    const incoming: RawGpsSample = {
      ...previous,
      lat: previous.lat + 0.00005,
      timestamp: previous.timestamp + 3_000,
    };
    const moved = filterGpsSample(previous, incoming);
    assert.equal(moved.accepted, true, `walking fix ${i} should be accepted`);
    assert.equal(moved.reason, 'moved');
    const replay = filterGpsSample(moved.sample, incoming);
    assert.equal(replay.accepted, false);
    assert.equal(replay.reason, 'stale');
  }
});
