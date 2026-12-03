import { useCallback, useEffect, useRef, useState } from 'react';
import {
  CoordinateAveragingBuffer,
  GpsKalmanFilter,
  filterGpsSample,
  type RawGpsSample,
} from '../utils/gpsFilter';

export type GeolocationSource = 'gps' | 'network';

export interface LiveGpsPosition {
  lat: number;
  lng: number;
  /** Latest device-reported coordinate, kept separately from the smoothed display point. */
  rawLat?: number;
  rawLng?: number;
  accuracy: number;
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

const HIGH_PRECISION_WATCH_OPTIONS: PositionOptions = {
  enableHighAccuracy: true,
  timeout: 5000,
  maximumAge: 0,
};

export function useGeolocation(enabled = true): UseGeolocationReturn {
  const [status, setStatus] = useState<GeolocationStatus>('idle');
  // Never seed the map with a fictional coordinate. A pointer appears only after a real fix.
  const [position, setPosition] = useState<LiveGpsPosition | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const watchIdRef = useRef<number | null>(null);
  const startedRef = useRef(false);
  const networkFallbackTriedRef = useRef(false);
  const compassHeadingRef = useRef<number | null>(null);
  const lastAcceptedSampleRef = useRef<RawGpsSample | null>(null);
  const kalmanFilterRef = useRef<GpsKalmanFilter>(new GpsKalmanFilter(3.0));
  const averagingBufferRef = useRef<CoordinateAveragingBuffer>(new CoordinateAveragingBuffer(3));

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
    (incoming: RawGpsSample, source: GeolocationSource) => {
      const result = filterGpsSample(lastAcceptedSampleRef.current, incoming);
      if (!result.accepted) {
        if (result.reason === 'stationary-suppressed') {
          lastAcceptedSampleRef.current = result.sample;
          setStatus('granted');
          setErrorMessage(null);
          // Keep the rendered marker anchored, but refresh the actual sample metadata
          // so arrival validation can inspect each distinct stationary GPS fix.
          setPosition((previous) => ({
            lat: previous?.lat ?? result.sample.lat,
            lng: previous?.lng ?? result.sample.lng,
            rawLat: incoming.lat,
            rawLng: incoming.lng,
            accuracy: incoming.accuracy,
            heading: incoming.heading,
            speed: incoming.speed,
            timestamp: incoming.timestamp,
            source,
          }));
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
        rawLat: incoming.lat,
        rawLng: incoming.lng,
        // Preserve the accuracy reported by the device for strict arrival checks.
        accuracy: incoming.accuracy,
        heading: incoming.heading,
        speed: incoming.speed,
        timestamp: incoming.timestamp,
        source,
      });
    },
    [],
  );

  const applyGpsFix = useCallback(
    (pos: GeolocationPosition) => {
      const now = Date.now();
      if (pos.timestamp > 0 && now - pos.timestamp > 15_000) {
        setStatus('error');
        setErrorMessage('The device returned a stale location fix. Waiting for a fresh GPS reading.');
        return;
      }
      const reportedSpeed =
        pos.coords.speed !== null && Number.isFinite(pos.coords.speed) ? pos.coords.speed : null;
      // Device GPS course is meaningful only while moving; compass heading can still
      // update independently while stationary on supported devices.
      const nativeHeading =
        reportedSpeed !== null &&
        reportedSpeed >= 0.5 &&
        pos.coords.heading !== null &&
        Number.isFinite(pos.coords.heading)
          ? pos.coords.heading
          : null;
      const reportedAccuracy = Number.isFinite(pos.coords.accuracy) && pos.coords.accuracy > 0
        ? pos.coords.accuracy
        : 999;
      const incoming: RawGpsSample = {
        lat: pos.coords.latitude,
        lng: pos.coords.longitude,
        accuracy: reportedAccuracy,
        heading: nativeHeading ?? compassHeadingRef.current,
        speed: reportedSpeed,
        timestamp: pos.timestamp || now,
      };
      applySample(incoming, 'gps');
    },
    [applySample],
  );

  // IP / network location is intentionally not used for precise campus navigation.
  const tryNetworkFallback = useCallback(async () => {}, []);

  const handleGpsError = useCallback(
    (err: GeolocationPositionError) => {
      if (err.code === err.PERMISSION_DENIED) {
        clearExistingWatch();
        setStatus('denied');
        setErrorMessage('Allow precise device location in browser/OS settings.');
      } else if (err.code === err.TIMEOUT || err.code === err.POSITION_UNAVAILABLE) {
        setStatus('error');
        setErrorMessage(err.code === err.TIMEOUT
          ? 'GPS is taking longer than expected. Keep location enabled and wait for a fresh fix.'
          : 'The device could not determine a GPS location. Move to a clearer area and retry.');
      }
    },
    [clearExistingWatch, tryNetworkFallback],
  );

  const startWatchOnce = useCallback(() => {
    if (startedRef.current) return;
    if (typeof navigator === 'undefined' || !('geolocation' in navigator)) {
      setStatus('unavailable');
      setErrorMessage('Geolocation is not supported by this browser.');
      void tryNetworkFallback();
      return;
    }

    startedRef.current = true;
    setStatus('prompting');
    navigator.geolocation.getCurrentPosition(
      applyGpsFix,
      handleGpsError,
      HIGH_PRECISION_WATCH_OPTIONS,
    );
    watchIdRef.current = navigator.geolocation.watchPosition(
      applyGpsFix,
      handleGpsError,
      HIGH_PRECISION_WATCH_OPTIONS,
    );
  }, [applyGpsFix, handleGpsError, tryNetworkFallback]);

  const requestPreciseLocation = useCallback(() => {
    if (typeof navigator === 'undefined') return;

    if (!('geolocation' in navigator)) {
      setStatus('unavailable');
      setErrorMessage('Geolocation is not supported by this browser.');
      void tryNetworkFallback();
      return;
    }

    setStatus('prompting');
    setErrorMessage(null);

    // iOS Safari requires an explicit user-gesture permission request for motion
    // sensors. Other browsers ignore this optional method and continue with GPS.
    const orientationApi = DeviceOrientationEvent as typeof DeviceOrientationEvent & {
      requestPermission?: () => Promise<'granted' | 'denied'>;
    };
    if (typeof orientationApi?.requestPermission === 'function') {
      void orientationApi.requestPermission().catch(() => undefined);
    }

    if (watchIdRef.current === null) {
      // One high-accuracy one-shot + continuous watch, initiated by the parent action.
      startedRef.current = false;
      startWatchOnce();
    } else {
      navigator.geolocation.getCurrentPosition(
        applyGpsFix,
        handleGpsError,
        HIGH_PRECISION_WATCH_OPTIONS,
      );
    }
  }, [applyGpsFix, handleGpsError, startWatchOnce, tryNetworkFallback]);

  useEffect(() => {
    if (!enabled) {
      clearExistingWatch();
      setPosition(null);
      setStatus('idle');
      setErrorMessage(null);
      return;
    }

    const startWhenVisible = () => {
      if (document.visibilityState !== 'hidden') startWatchOnce();
    };
    startWhenVisible();

    const handleVisibilityChange = () => {
      if (document.visibilityState === 'hidden') {
        clearExistingWatch();
      } else {
        startWatchOnce();
      }
    };
    document.addEventListener('visibilitychange', handleVisibilityChange);

    const handleOrientation = (ev: Event) => {
      const event = ev as CompassDeviceOrientationEvent;
      let heading: number | null = null;
      if (
        typeof event.webkitCompassHeading === 'number' &&
        Number.isFinite(event.webkitCompassHeading)
      ) {
        heading = event.webkitCompassHeading;
      } else if (
        event.absolute === true &&
        typeof event.alpha === 'number' &&
        Number.isFinite(event.alpha)
      ) {
        heading = (360 - event.alpha) % 360;
      }
      if (heading === null) return;
      const normalized = ((heading % 360) + 360) % 360;
      compassHeadingRef.current = normalized;
      setPosition((prev) => {
        if (!prev) return prev;
        return { ...prev, heading: normalized };
      });
    };

    if (typeof window !== 'undefined') {
      window.addEventListener('deviceorientationabsolute', handleOrientation, true);
      window.addEventListener('deviceorientation', handleOrientation, true);
    }

    return () => {
      document.removeEventListener('visibilitychange', handleVisibilityChange);
      clearExistingWatch();
      if (typeof window !== 'undefined') {
        window.removeEventListener('deviceorientationabsolute', handleOrientation, true);
        window.removeEventListener('deviceorientation', handleOrientation, true);
      }
    };
  }, [enabled, applyGpsFix, clearExistingWatch, startWatchOnce]);

  return {
    status,
    position,
    errorMessage,
    requestPreciseLocation,
  };
}
