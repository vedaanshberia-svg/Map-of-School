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

export function useGeolocation(): UseGeolocationReturn {
  const [status, setStatus] = useState<GeolocationStatus>('idle');
  const [position, setPosition] = useState<LiveGpsPosition | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const watchIdRef = useRef<number | null>(null);
  const startedRef = useRef(false);
  const networkFallbackTriedRef = useRef(false);
  const compassHeadingRef = useRef<number | null>(null);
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
    (incoming: RawGpsSample, source: GeolocationSource) => {
      const result = filterGpsSample(lastAcceptedSampleRef.current, incoming);
      if (!result.accepted) {
        if (result.reason === 'stationary-suppressed') {
          const prevAcc = lastAcceptedSampleRef.current?.accuracy ?? result.sample.accuracy;
          lastAcceptedSampleRef.current = result.sample;
          setStatus('granted');
          setErrorMessage(null);
          if (result.sample.accuracy <= prevAcc - 0.5) {
            setPosition({
              lat: result.sample.lat,
              lng: result.sample.lng,
              accuracy: result.sample.accuracy,
              heading: result.sample.heading,
              speed: result.sample.speed,
              timestamp: result.sample.timestamp,
              source,
            });
          }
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
        heading: smoothed.heading,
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
      const nativeHeading =
        pos.coords.heading !== null && Number.isFinite(pos.coords.heading)
          ? pos.coords.heading
          : null;
      const incoming: RawGpsSample = {
        lat: pos.coords.latitude,
        lng: pos.coords.longitude,
        accuracy: Number.isFinite(pos.coords.accuracy) ? pos.coords.accuracy : 12,
        heading: nativeHeading ?? compassHeadingRef.current,
        speed:
          pos.coords.speed !== null && Number.isFinite(pos.coords.speed) ? pos.coords.speed : null,
        timestamp: pos.timestamp || now,
      };
      applySample(incoming, 'gps');
    },
    [applySample],
  );

  const tryNetworkFallback = useCallback(async () => {
    if (networkFallbackTriedRef.current || lastAcceptedSampleRef.current) return;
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
        Number.isFinite(data.lng) &&
        !lastAcceptedSampleRef.current
      ) {
        applySample(
          {
            lat: data.lat,
            lng: data.lng,
            accuracy: typeof data.accuracy === 'number' ? data.accuracy : 45,
            heading: compassHeadingRef.current,
            speed: null,
            timestamp: Date.now(),
          },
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
        lastAcceptedSampleRef.current = null;
        kalmanFilterRef.current.reset();
        averagingBufferRef.current.reset();
        setPosition(null);
        setStatus('denied');
        setErrorMessage(
          'Allow precise device location in browser/OS settings, then reload.',
        );
      } else if (err.code === err.TIMEOUT || err.code === err.POSITION_UNAVAILABLE) {
        if (!lastAcceptedSampleRef.current) {
          setStatus('prompting');
          setErrorMessage('Acquiring high-precision GPS lock...');
          void tryNetworkFallback();
        }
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
    if (!lastAcceptedSampleRef.current) {
      setStatus('prompting');
      setErrorMessage(null);
    }

    // Immediate high-accuracy probe + continuous high-accuracy watch (enableHighAccuracy: true, timeout: 5000, maximumAge: 0)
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
    if (typeof navigator === 'undefined' || !('geolocation' in navigator)) {
      setStatus('unavailable');
      setErrorMessage('Geolocation is not supported by this browser.');
      void tryNetworkFallback();
      return;
    }

    const orientationCtor =
      typeof window !== 'undefined'
        ? (window.DeviceOrientationEvent as
            | (typeof DeviceOrientationEvent & {
                requestPermission?: () => Promise<'granted' | 'denied'>;
              })
            | undefined)
        : undefined;
    if (orientationCtor && typeof orientationCtor.requestPermission === 'function') {
      orientationCtor.requestPermission().catch(() => {
        // Compass optional
      });
    }

    if (!lastAcceptedSampleRef.current) {
      setStatus('prompting');
    }
    setErrorMessage(null);

    navigator.geolocation.getCurrentPosition(
      applyGpsFix,
      handleGpsError,
      HIGH_PRECISION_WATCH_OPTIONS,
    );

    if (watchIdRef.current === null) {
      startedRef.current = false;
      startWatchOnce();
    }
  }, [applyGpsFix, handleGpsError, startWatchOnce, tryNetworkFallback]);

  useEffect(() => {
    startWatchOnce();

    // Live absolute device compass updates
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
        if (prev.speed !== null && prev.speed > 0.7 && prev.heading !== null) return prev;
        if (prev.heading !== null && Math.abs(prev.heading - normalized) < 5) return prev;
        return { ...prev, heading: normalized };
      });
    };

    if (typeof window !== 'undefined') {
      window.addEventListener('deviceorientationabsolute', handleOrientation, true);
    }

    let permissionStatus: PermissionStatus | null = null;
    const handlePermChange = () => {
      if (permissionStatus?.state === 'granted') {
        if (watchIdRef.current === null) {
          startedRef.current = false;
          startWatchOnce();
        }
      } else if (permissionStatus?.state === 'denied') {
        clearExistingWatch();
        lastAcceptedSampleRef.current = null;
        kalmanFilterRef.current.reset();
        averagingBufferRef.current.reset();
        setPosition(null);
        setStatus('denied');
      }
    };

    if (typeof navigator !== 'undefined' && navigator.permissions?.query) {
      navigator.permissions
        .query({ name: 'geolocation' })
        .then((perm) => {
          permissionStatus = perm;
          perm.addEventListener('change', handlePermChange);
          if (perm.state === 'granted' && watchIdRef.current === null) {
            startedRef.current = false;
            startWatchOnce();
          }
        })
        .catch(() => {
          // Permissions API optional in some contexts
        });
    }

    // High-frequency polling strategy: continuous 1.5s high-accuracy refresh across phones, tablets & laptops
    const highFreqPollInterval = window.setInterval(() => {
      if (typeof navigator === 'undefined' || !navigator.geolocation) return;
      if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return;
      if (!startedRef.current) return;
      navigator.geolocation.getCurrentPosition(
        applyGpsFix,
        () => {
          // Primary watch handles persistent error states
        },
        HIGH_PRECISION_WATCH_OPTIONS,
      );
    }, 1500);

    return () => {
      window.clearInterval(highFreqPollInterval);
      clearExistingWatch();
      permissionStatus?.removeEventListener('change', handlePermChange);
      if (typeof window !== 'undefined') {
        window.removeEventListener('deviceorientationabsolute', handleOrientation, true);
      }
    };
  }, [applyGpsFix, clearExistingWatch, startWatchOnce]);

  return {
    status,
    position,
    errorMessage,
    requestPreciseLocation,
  };
}
