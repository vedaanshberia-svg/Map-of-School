import { useCallback, useEffect, useRef, useState } from 'react';
import {
  CoordinateAveragingBuffer,
  GpsKalmanFilter,
  filterGpsSample,
  type RawGpsSample,
} from '../utils/gpsFilter';
import { fuseDirectionalHeading } from '../utils/navigationEngine';

export type GeolocationSource = 'gps' | 'network';

export interface LiveGpsPosition {
  lat: number;
  lng: number;
  accuracy: number;
  /** Raw sensor-reported accuracy before smoothing (used for strict <=3m arrival gating) */
  rawAccuracy: number;
  heading: number | null;
  speed: number | null;
  timestamp: number;
  source: GeolocationSource;
}

export type GeolocationStatus =
  | 'idle'
  | 'prompting'
  | 'granted'
  | 'denied'
  | 'unavailable'
  | 'error';

export interface UseGeolocationReturn {
  status: GeolocationStatus;
  position: LiveGpsPosition | null;
  errorMessage: string | null;
  requestPreciseLocation: () => void;
}

interface CompassDeviceOrientationEvent extends DeviceOrientationEvent {
  webkitCompassHeading?: number;
}

interface DeviceOrientationConstructorWithPermission {
  requestPermission?: () => Promise<'granted' | 'denied'>;
}

const HIGH_PRECISION_WATCH_OPTIONS: PositionOptions = {
  enableHighAccuracy: true,
  timeout: 10000,
  maximumAge: 0,
};

export function useGeolocation(): UseGeolocationReturn {
  const [status, setStatus] = useState<GeolocationStatus>('idle');
  const [position, setPosition] = useState<LiveGpsPosition | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  const watchIdRef = useRef<number | null>(null);
  const startedRef = useRef(false);
  const networkFallbackTriedRef = useRef(false);
  const compassHeadingRef = useRef<number | null>(null);
  const currentHeadingRef = useRef<number | null>(null);
  const lastAcceptedSampleRef = useRef<RawGpsSample | null>(null);
  const kalmanFilterRef = useRef<GpsKalmanFilter>(new GpsKalmanFilter(3.0));
  const averagingBufferRef = useRef<CoordinateAveragingBuffer>(new CoordinateAveragingBuffer(5));

  const clearExistingWatch = useCallback(() => {
    if (typeof navigator !== 'undefined' && navigator.geolocation) {
      if (watchIdRef.current !== null) {
        navigator.geolocation.clearWatch(watchIdRef.current);
        watchIdRef.current = null;
      }
    }
    startedRef.current = false;
  }, []);

  const applySample = useCallback(
    (incoming: RawGpsSample, rawAccuracy: number, source: GeolocationSource) => {
      const result = filterGpsSample(lastAcceptedSampleRef.current, incoming);
      const fusedHeading = fuseDirectionalHeading({
        currentHeadingDeg: currentHeadingRef.current,
        compassHeadingDeg: compassHeadingRef.current,
        gpsCourseDeg: incoming.heading,
        speedMps: incoming.speed,
        displacementMeters: result.displacementMeters,
      });
      currentHeadingRef.current = fusedHeading;

      if (!result.accepted) {
        if (result.reason === 'stationary-suppressed') {
          lastAcceptedSampleRef.current = result.sample;
          setStatus('granted');
          setErrorMessage(null);
          setPosition((prev) => {
            if (!prev) return prev;
            return {
              ...prev,
              rawAccuracy,
              accuracy: Math.min(prev.accuracy, result.sample.accuracy),
              heading: fusedHeading ?? prev.heading,
              timestamp: incoming.timestamp,
              source,
            };
          });
        }
        return;
      }

      const kalmanFiltered = kalmanFilterRef.current.process(result.sample);
      const smoothed = averagingBufferRef.current.push(kalmanFiltered);
      lastAcceptedSampleRef.current = smoothed;
      setStatus('granted');
      setErrorMessage(null);
      setPosition({
        lat: smoothed.lat,
        lng: smoothed.lng,
        accuracy: smoothed.accuracy,
        rawAccuracy,
        heading: fusedHeading ?? smoothed.heading,
        speed: smoothed.speed,
        timestamp: smoothed.timestamp,
        source,
      });
    },
    [],
  );

  const applyGpsFix = useCallback(
    (pos: GeolocationPosition) => {
      const now = Date.now();
      const rawAcc = Number.isFinite(pos.coords.accuracy) ? pos.coords.accuracy : 18;
      const nativeHeading =
        pos.coords.heading !== null && Number.isFinite(pos.coords.heading)
          ? pos.coords.heading
          : null;
      const incoming: RawGpsSample = {
        lat: pos.coords.latitude,
        lng: pos.coords.longitude,
        accuracy: rawAcc,
        heading: nativeHeading ?? compassHeadingRef.current,
        speed:
          pos.coords.speed !== null && Number.isFinite(pos.coords.speed) ? pos.coords.speed : null,
        timestamp: pos.timestamp || now,
      };
      applySample(incoming, rawAcc, 'gps');
    },
    [applySample],
  );

  const tryNetworkFallback = useCallback(async () => {
    if (networkFallbackTriedRef.current) return;
    networkFallbackTriedRef.current = true;
    try {
      const resp = await fetch('/api/geolocation/fallback', { method: 'POST' });
      if (!resp.ok) return;
      const data = (await resp.json()) as {
        lat?: number;
        lng?: number;
        accuracy?: number;
      };
      if (
        typeof data.lat === 'number' &&
        Number.isFinite(data.lat) &&
        typeof data.lng === 'number' &&
        Number.isFinite(data.lng)
      ) {
        const netAcc = typeof data.accuracy === 'number' ? data.accuracy : 120;
        applySample(
          {
            lat: data.lat,
            lng: data.lng,
            accuracy: netAcc,
            heading: compassHeadingRef.current,
            speed: null,
            timestamp: Date.now(),
          },
          netAcc,
          'network',
        );
      }
    } catch {
      // Optional network fallback unavailable
    }
  }, [applySample]);

  const handleGpsError = useCallback(
    (err: GeolocationPositionError) => {
      if (err.code === err.PERMISSION_DENIED) {
        clearExistingWatch();
        setStatus('denied');
        setErrorMessage('Precise device GPS permission denied. Enable location access to track movement.');
      } else if (err.code === err.POSITION_UNAVAILABLE || err.code === err.TIMEOUT) {
        setStatus((prev) => (prev === 'idle' || prev === 'prompting' ? 'error' : prev));
        setErrorMessage('GPS signal weak or timed out — move outdoors under open sky.');
        void tryNetworkFallback();
      }
    },
    [clearExistingWatch, tryNetworkFallback],
  );

  const beginWatch = useCallback(() => {
    if (startedRef.current) return;
    if (typeof navigator === 'undefined' || !('geolocation' in navigator)) {
      setStatus('unavailable');
      setErrorMessage('Device geolocation is not supported in this browser.');
      return;
    }

    startedRef.current = true;
    navigator.geolocation.getCurrentPosition(applyGpsFix, handleGpsError, HIGH_PRECISION_WATCH_OPTIONS);
    watchIdRef.current = navigator.geolocation.watchPosition(
      applyGpsFix,
      handleGpsError,
      HIGH_PRECISION_WATCH_OPTIONS,
    );
  }, [applyGpsFix, handleGpsError]);

  const requestPreciseLocation = useCallback(() => {
    if (typeof navigator === 'undefined') return;

    // Request iOS Safari compass orientation permission cleanly from user gesture if present
    const doCtor = (typeof DeviceOrientationEvent !== 'undefined'
      ? DeviceOrientationEvent
      : undefined) as unknown as DeviceOrientationConstructorWithPermission | undefined;
    if (doCtor && typeof doCtor.requestPermission === 'function') {
      void doCtor.requestPermission().catch(() => {});
    }

    if (!('geolocation' in navigator)) {
      setStatus('unavailable');
      setErrorMessage('Device geolocation is not supported in this browser.');
      return;
    }

    setStatus('prompting');
    setErrorMessage(null);
    clearExistingWatch();
    beginWatch();
  }, [beginWatch, clearExistingWatch]);

  useEffect(() => {
    // Only auto-start watchPosition if browser already granted permission (never fake coordinates!)
    if (typeof navigator !== 'undefined' && navigator.permissions?.query) {
      navigator.permissions
        .query({ name: 'geolocation' })
        .then((res) => {
          if (res.state === 'granted') {
            beginWatch();
          } else if (res.state === 'denied') {
            setStatus('denied');
            setErrorMessage('Precise GPS location is blocked in browser settings.');
          }
        })
        .catch(() => {
          // Permissions API unsupported -> remain 'idle' until user clicks Enable Live GPS
        });
    }

    const handleOrientation = (ev: Event) => {
      const event = ev as CompassDeviceOrientationEvent;
      let heading: number | null = null;
      if (
        typeof event.webkitCompassHeading === 'number' &&
        Number.isFinite(event.webkitCompassHeading)
      ) {
        heading = event.webkitCompassHeading;
      } else if (
        (ev.type === 'deviceorientationabsolute' || event.absolute === true) &&
        typeof event.alpha === 'number' &&
        Number.isFinite(event.alpha)
      ) {
        heading = (360 - event.alpha) % 360;
      }
      if (heading === null) return;
      const fused = fuseDirectionalHeading({
        currentHeadingDeg: currentHeadingRef.current,
        compassHeadingDeg: heading,
        gpsCourseDeg: null,
        speedMps: null,
        displacementMeters: 0,
      });
      compassHeadingRef.current = ((heading % 360) + 360) % 360;
      currentHeadingRef.current = fused;

      setPosition((prev) => {
        if (!prev) return prev;
        return { ...prev, heading: fused };
      });
    };

    if (typeof window !== 'undefined') {
      window.addEventListener('deviceorientationabsolute', handleOrientation, true);
      window.addEventListener('deviceorientation', handleOrientation, true);
    }

    return () => {
      clearExistingWatch();
      if (typeof window !== 'undefined') {
        window.removeEventListener('deviceorientationabsolute', handleOrientation, true);
        window.removeEventListener('deviceorientation', handleOrientation, true);
      }
    };
  }, [beginWatch, clearExistingWatch]);

  return {
    status,
    position,
    errorMessage,
    requestPreciseLocation,
  };
}
