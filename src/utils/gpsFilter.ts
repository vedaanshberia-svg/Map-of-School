export interface RawGpsSample {
  lat: number;
  lng: number;
  accuracy: number;
  heading: number | null;
  speed: number | null;
  timestamp: number;
}

export interface GpsFilterResult {
  accepted: boolean;
  sample: RawGpsSample;
  reason: 'initial' | 'moved' | 'refined' | 'stationary-suppressed' | 'outlier-rejected' | 'stale' | 'invalid';
  displacementMeters: number;
}

const EARTH_RADIUS_M = 6371000;

export function haversineMeters(
  a: Pick<RawGpsSample, 'lat' | 'lng'>,
  b: Pick<RawGpsSample, 'lat' | 'lng'>,
): number {
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const dLat = toRad(b.lat - a.lat);
  const dLng = toRad(b.lng - a.lng);
  const lat1 = toRad(a.lat);
  const lat2 = toRad(b.lng === a.lng && b.lat === a.lat ? a.lat : b.lat);
  const h =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos(lat1) * Math.cos(lat2) * Math.sin(dLng / 2) * Math.sin(dLng / 2);
  return 2 * EARTH_RADIUS_M * Math.atan2(Math.sqrt(h), Math.sqrt(1 - h));
}

/**
 * Inverse-variance Kalman coordinate fusion: converges consecutive steady samples
 * from coarse initial accuracy (e.g. 30-70m) down toward ~3m precision without faking position.
 */
export function fuseGpsSamples(prev: RawGpsSample, incoming: RawGpsSample): RawGpsSample {
  const sigmaPrev = Math.max(2.5, prev.accuracy);
  const sigmaMeas = Math.max(2.5, incoming.accuracy);
  const wPrev = 1 / (sigmaPrev * sigmaPrev);
  const wMeas = 1 / (sigmaMeas * sigmaMeas);
  const wTotal = wPrev + wMeas;

  const fusedLat = (prev.lat * wPrev + incoming.lat * wMeas) / wTotal;
  const fusedLng = (prev.lng * wPrev + incoming.lng * wMeas) / wTotal;
  const fusedAccuracy = Math.max(2.5, Math.min(sigmaMeas, Math.sqrt(1 / wTotal)));

  return {
    lat: fusedLat,
    lng: fusedLng,
    accuracy: Number(fusedAccuracy.toFixed(2)),
    heading: incoming.heading ?? prev.heading,
    speed: incoming.speed,
    timestamp: incoming.timestamp,
  };
}

export function filterGpsSample(
  prevAccepted: RawGpsSample | null,
  incoming: RawGpsSample,
): GpsFilterResult {
  if (
    !Number.isFinite(incoming.lat) ||
    !Number.isFinite(incoming.lng) ||
    !Number.isFinite(incoming.accuracy) ||
    Math.abs(incoming.lat) > 90 ||
    Math.abs(incoming.lng) > 180 ||
    (Math.abs(incoming.lat) < 1e-6 && Math.abs(incoming.lng) < 1e-6)
  ) {
    return {
      accepted: false,
      sample: prevAccepted ?? incoming,
      reason: 'invalid',
      displacementMeters: 0,
    };
  }

  const cleanIncoming: RawGpsSample = {
    ...incoming,
    accuracy: Math.max(1.5, incoming.accuracy),
  };

  if (!prevAccepted) {
    return {
      accepted: true,
      sample: cleanIncoming,
      reason: 'initial',
      displacementMeters: 0,
    };
  }

  const ageMs = cleanIncoming.timestamp - prevAccepted.timestamp;
  // Geolocation callbacks can be delivered out of order. Never let an older
  // or duplicate timestamp move the marker backwards or overwrite a fresh fix.
  if (ageMs <= 0) {
    return {
      accepted: false,
      sample: prevAccepted,
      reason: 'stale',
      displacementMeters: 0,
    };
  }
  const displacementMeters = haversineMeters(prevAccepted, cleanIncoming);

  // Reject sudden coarse cell-tower/Wi-Fi accuracy spikes when we already hold an accurate fix
  if (
    prevAccepted.accuracy <= 28 &&
    cleanIncoming.accuracy > Math.max(65, prevAccepted.accuracy * 2.5) &&
    ageMs < 30000
  ) {
    return {
      accepted: false,
      sample: prevAccepted,
      reason: 'outlier-rejected',
      displacementMeters,
    };
  }

  // Reject impossible single-second coarse teleport spikes caused by brief multipath glitches
  if (ageMs > 0 && ageMs < 4000) {
    const impliedSpeedMps = displacementMeters / (ageMs / 1000);
    if (
      impliedSpeedMps > 35 &&
      cleanIncoming.accuracy > Math.max(35, prevAccepted.accuracy * 1.8)
    ) {
      return {
        accepted: false,
        sample: prevAccepted,
        reason: 'outlier-rejected',
        displacementMeters,
      };
    }
  }

  // Responsive stationary jitter deadband:
  // - Tight (1.5m .. 2.2m) on crisp satellite fixes (<= 12m accuracy)
  // - Moderate (2.6m .. 6.5m) on laptop Wi-Fi fixes so stationary drift stays still while real walking responds immediately
  const jitterRadius =
    cleanIncoming.accuracy <= 12
      ? Math.max(1.5, cleanIncoming.accuracy * 0.18)
      : Math.min(6.5, Math.max(2.6, cleanIncoming.accuracy * 0.22));
  const isSlowOrStationary = cleanIncoming.speed === null || cleanIncoming.speed < 0.35;
  const elapsedConfirmedMove = ageMs >= 2200 && displacementMeters >= Math.min(4.0, jitterRadius * 0.85);

  if (displacementMeters < jitterRadius && isSlowOrStationary && !elapsedConfirmedMove) {
    // Tighten effective precision via Kalman variance fusion on steady fixes
    const fused = fuseGpsSamples(prevAccepted, cleanIncoming);
    if (cleanIncoming.accuracy <= prevAccepted.accuracy * 0.8) {
      return {
        accepted: true,
        sample: fused,
        reason: 'refined',
        displacementMeters,
      };
    }
    // Hold anchored coordinate steady so stationary jitter doesn't move pointer on its own,
    // while keeping original anchor timestamp so sustained slow walking is detected properly
    return {
      accepted: false,
      sample: {
        ...prevAccepted,
        accuracy: Math.min(prevAccepted.accuracy, fused.accuracy),
        heading: cleanIncoming.heading ?? prevAccepted.heading,
      },
      reason: 'stationary-suppressed',
      displacementMeters,
    };
  }

  return {
    accepted: true,
    sample: cleanIncoming,
    reason: 'moved',
    displacementMeters,
  };
}

/**
 * Stateful 1D/2D scalar-variance Kalman filter tuned for pedestrian campus walking.
 * Smooths handheld/tablet/laptop GPS coordinates cleanly while locking on fast movement.
 */
export class GpsKalmanFilter {
  private lat = 0;
  private lng = 0;
  private variance = -1;
  private timestamp = 0;
  private readonly processNoiseM2PerSec: number;

  constructor(processNoiseM2PerSec = 3.0) {
    this.processNoiseM2PerSec = processNoiseM2PerSec;
  }

  reset(): void {
    this.variance = -1;
    this.timestamp = 0;
  }

  process(sample: RawGpsSample): RawGpsSample {
    const sigma = Math.max(2.5, sample.accuracy);
    const measVar = sigma * sigma;

    if (this.variance < 0) {
      this.lat = sample.lat;
      this.lng = sample.lng;
      this.variance = measVar;
      this.timestamp = sample.timestamp;
      return sample;
    }

    const dtSec = Math.max(0, (sample.timestamp - this.timestamp) / 1000);
    // Reset state cleanly after long pause or >25m relocation
    const dist = haversineMeters({ lat: this.lat, lng: this.lng }, sample);
    if (dtSec > 25 || dist > 25) {
      this.lat = sample.lat;
      this.lng = sample.lng;
      this.variance = measVar;
      this.timestamp = sample.timestamp;
      return sample;
    }

    const predictedVar = this.variance + dtSec * this.processNoiseM2PerSec;
    const gain = predictedVar / (predictedVar + measVar);

    this.lat += gain * (sample.lat - this.lat);
    this.lng += gain * (sample.lng - this.lng);
    this.variance = Math.max(6.25, (1 - gain) * predictedVar);
    this.timestamp = sample.timestamp;

    const filteredAccuracy = Number(Math.max(2.5, Math.sqrt(this.variance)).toFixed(2));
    return {
      ...sample,
      lat: this.lat,
      lng: this.lng,
      accuracy: filteredAccuracy,
    };
  }
}

/**
 * Sliding-window coordinate-averaging buffer weighted by inverse accuracy variance.
 * Smooths handheld/tablet/laptop GPS jitter while immediately resetting on real movement > 16m.
 */
export class CoordinateAveragingBuffer {
  private buffer: RawGpsSample[] = [];
  private readonly maxSize: number;

  constructor(maxSize = 5) {
    this.maxSize = Math.max(2, maxSize);
  }

  reset(): void {
    this.buffer = [];
  }

  push(sample: RawGpsSample): RawGpsSample {
    const last = this.buffer[this.buffer.length - 1];
    if (last) {
      const jump = haversineMeters(last, sample);
      const age = sample.timestamp - last.timestamp;
      if (jump > 16 || age > 20000) {
        this.buffer = [];
      }
    }

    this.buffer.push(sample);
    if (this.buffer.length > this.maxSize) {
      this.buffer.shift();
    }

    if (this.buffer.length === 1) {
      return sample;
    }

    let weightSum = 0;
    let latSum = 0;
    let lngSum = 0;
    let minAcc = sample.accuracy;

    for (let i = 0; i < this.buffer.length; i++) {
      const s = this.buffer[i];
      const recencyWeight = (i + 1) / this.buffer.length;
      const sigma = Math.max(2.5, s.accuracy);
      const w = recencyWeight / (sigma * sigma);
      weightSum += w;
      latSum += s.lat * w;
      lngSum += s.lng * w;
      if (s.accuracy < minAcc) minAcc = s.accuracy;
    }

    return {
      ...sample,
      lat: latSum / weightSum,
      lng: lngSum / weightSum,
      accuracy: Number(Math.max(2.5, Math.min(sample.accuracy, minAcc)).toFixed(2)),
    };
  }
}
