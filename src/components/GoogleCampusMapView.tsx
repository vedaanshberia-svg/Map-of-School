/// <reference types="google.maps" />
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  APIProvider,
  AdvancedMarker,
  Map as GoogleMap,
  useMap,
} from '@vis.gl/react-google-maps';
import {
  Building2,
  Clapperboard,
  Cpu,
  Flag,
  Music,
  Palette,
  ShoppingBag,
  Sparkles,
  Utensils,
} from 'lucide-react';
import {
  CAMPUS_BOUNDARY_LATLNG,
  CAMPUS_BUILDINGS,
  CAMPUS_PLACES,
  CAMPUS_VISUAL_CENTER,
  WALK_NODES,
  localToLatLng,
  type CampusPlace,
} from '../data/campusGeometry';
import type { GeolocationStatus, LiveGpsPosition } from '../hooks/useGeolocation';
import type { CampusTheme } from '../scene/buildCampusWorld';
import type { ComputedCampusRoute } from '../utils/pathfinding';

export interface GoogleCampusMapViewProps {
  apiKey: string;
  theme: CampusTheme;
  gpsPosition: LiveGpsPosition | null;
  gpsStatus: GeolocationStatus;
  onCampus: boolean;
  activeRoute: ComputedCampusRoute | null;
  selectedPlaceId: string | null;
  recenterTrigger: number;
  onSelectPlace: (placeId: string) => void;
}

const ACCENT_CLASSES: Record<CampusPlace['category'], string> = {
  food: 'border-orange-500 bg-white/95 text-orange-900',
  exhibit: 'border-pink-500 bg-white/95 text-pink-900',
  show: 'border-purple-600 bg-white/95 text-purple-900',
  service: 'border-teal-600 bg-white/95 text-teal-900',
  building: 'border-amber-500 bg-white/95 text-amber-950',
};

function getPlaceBadgeStyle(place: CampusPlace, isSelected: boolean): string {
  if (isSelected) {
    return 'border-blue-600 bg-blue-600 text-white ring-2 ring-sky-300 shadow-xl';
  }
  if (place.id === 'spot-thrift-store') {
    return 'border-teal-600 bg-white/95 text-teal-900 shadow-lg';
  }
  if (place.id === 'spot-simulation' || place.id === 'spot-simulation-pathway') {
    return 'border-indigo-500 bg-white/95 text-indigo-900 shadow-lg';
  }
  if (place.id === 'spot-live-music') {
    return 'border-rose-500 bg-white/95 text-rose-900 shadow-lg';
  }
  if (place.id === 'spot-puppet-show') {
    return 'border-red-600 bg-white/95 text-red-900 shadow-lg';
  }
  return `${ACCENT_CLASSES[place.category]} shadow-lg`;
}

function renderPlaceIcon(place: CampusPlace) {
  if (place.id === 'spot-food-stalls' || place.id === 'spot-food-trucks') {
    return <Utensils className="h-3.5 w-3.5 shrink-0" />;
  }
  if (place.id === 'spot-art-gallery') {
    return <Palette className="h-3.5 w-3.5 shrink-0" />;
  }
  if (place.id === 'spot-thrift-store') {
    return <ShoppingBag className="h-3.5 w-3.5 shrink-0" />;
  }
  if (place.id === 'spot-live-music') {
    return <Music className="h-3.5 w-3.5 shrink-0" />;
  }
  if (place.id === 'spot-simulation' || place.id === 'spot-simulation-pathway') {
    return <Cpu className="h-3.5 w-3.5 shrink-0" />;
  }
  if (place.id === 'spot-puppet-show' || place.id === 'spot-auditorium') {
    return <Clapperboard className="h-3.5 w-3.5 shrink-0" />;
  }
  if (place.id === 'spot-ensemble') {
    return <Sparkles className="h-3.5 w-3.5 shrink-0" />;
  }
  if (place.id === 'spot-parking') {
    return <Flag className="h-3.5 w-3.5 shrink-0" />;
  }
  return <Building2 className="h-3.5 w-3.5 shrink-0" />;
}

interface SatelliteOverlaysProps {
  gpsPosition: LiveGpsPosition | null;
  onCampus: boolean;
  activeRoute: ComputedCampusRoute | null;
  recenterTrigger: number;
}

const SatelliteVectorOverlays: React.FC<SatelliteOverlaysProps> = ({
  gpsPosition,
  onCampus,
  activeRoute,
  recenterTrigger,
}) => {
  const map = useMap();
  const boundaryPolyRef = useRef<google.maps.Polygon | null>(null);
  const buildingPolysRef = useRef<google.maps.Polygon[]>([]);
  const routeOutlineRef = useRef<google.maps.Polyline | null>(null);
  const routeLineRef = useRef<google.maps.Polyline | null>(null);
  const accuracyCircleRef = useRef<google.maps.Circle | null>(null);
  const hasAutoCenteredGpsRef = useRef(false);
  const prevRecenterRef = useRef(recenterTrigger);

  // Subtle campus boundary & building outlines to cross-check live GPS inside buildings
  useEffect(() => {
    if (!map || typeof google === 'undefined' || !google.maps) return;

    const boundary = new google.maps.Polygon({
      paths: CAMPUS_BOUNDARY_LATLNG,
      strokeColor: '#38bdf8',
      strokeOpacity: 0.72,
      strokeWeight: 2,
      fillColor: '#0ea5e9',
      fillOpacity: 0.04,
      clickable: false,
      map,
    });
    boundaryPolyRef.current = boundary;

    const bPolys = CAMPUS_BUILDINGS.map(
      (b) =>
        new google.maps.Polygon({
          paths: b.polygonsLatLng[0],
          strokeColor: b.id === 'A' ? '#fb923c' : '#e2e8f0',
          strokeOpacity: 0.65,
          strokeWeight: 1.5,
          fillColor: b.id === 'A' ? '#f97316' : '#94a3b8',
          fillOpacity: 0.14,
          clickable: false,
          map,
        }),
    );
    buildingPolysRef.current = bPolys;

    // Directional arrow from Yoga Pavilion right side connecting to Art Gallery Walk
    const yogaBldg = CAMPUS_BUILDINGS.find((b) => b.id === 'Y');
    const galleryArrows: google.maps.Polyline[] = [];
    if (yogaBldg) {
      const midZ = WALK_NODES.yogaRightMid.local.z;
      const arrowPairs: Array<[google.maps.LatLngLiteral, google.maps.LatLngLiteral]> = [
        [
          localToLatLng({ x: yogaBldg.boundsLocal.maxX, z: midZ }),
          localToLatLng({ x: WALK_NODES.yogaRightMid.local.x + 0.5, z: midZ }),
        ],
      ];
      arrowPairs.forEach((path) => {
        galleryArrows.push(
          new google.maps.Polyline({
            path,
            strokeColor: '#ec4899',
            strokeOpacity: 0.95,
            strokeWeight: 3,
            icons: [
              {
                icon: {
                  path: google.maps.SymbolPath.FORWARD_CLOSED_ARROW,
                  scale: 3.2,
                  strokeColor: '#ffffff',
                  strokeWeight: 1,
                  fillColor: '#ec4899',
                  fillOpacity: 1,
                },
                offset: '100%',
              },
            ],
            clickable: false,
            zIndex: 22,
            map,
          }),
        );
      });
    }

    return () => {
      boundary.setMap(null);
      bPolys.forEach((p) => p.setMap(null));
      galleryArrows.forEach((a) => a.setMap(null));
      boundaryPolyRef.current = null;
      buildingPolysRef.current = [];
    };
  }, [map]);

  // Subtle pulsing shortest-path route polyline on Google Satellite
  useEffect(() => {
    if (!map || typeof google === 'undefined' || !google.maps) return;

    if (routeOutlineRef.current) {
      routeOutlineRef.current.setMap(null);
      routeOutlineRef.current = null;
    }
    if (routeLineRef.current) {
      routeLineRef.current.setMap(null);
      routeLineRef.current = null;
    }

    if (!activeRoute || activeRoute.campusPathLatLng.length < 2) return;

    const outline = new google.maps.Polyline({
      path: activeRoute.campusPathLatLng,
      geodesic: true,
      strokeColor: '#052e16',
      strokeOpacity: 0.78,
      strokeWeight: 10,
      zIndex: 18,
      map,
    });
    const core = new google.maps.Polyline({
      path: activeRoute.campusPathLatLng,
      geodesic: true,
      strokeColor: '#22c55e',
      strokeOpacity: 0.98,
      strokeWeight: 5.5,
      zIndex: 20,
      map,
    });
    routeOutlineRef.current = outline;
    routeLineRef.current = core;

    let pulseStep = 0;
    const pulseTimer = window.setInterval(() => {
      pulseStep += 0.28;
      const w = 0.5 + 0.5 * Math.sin(pulseStep);
      outline.setOptions({
        strokeOpacity: 0.35 + w * 0.45,
        strokeWeight: 8 + w * 4,
      });
    }, 80);

    return () => {
      window.clearInterval(pulseTimer);
      outline.setMap(null);
      core.setMap(null);
    };
  }, [map, activeRoute]);

  // Real-time circular GPS accuracy halo synced with device location
  useEffect(() => {
    if (!map || typeof google === 'undefined' || !google.maps) return;

    if (!gpsPosition) {
      accuracyCircleRef.current?.setMap(null);
      accuracyCircleRef.current = null;
      return;
    }

    const center = { lat: gpsPosition.lat, lng: gpsPosition.lng };
    const radius = Math.max(4, Math.min(45, gpsPosition.accuracy || 8));

    if (!accuracyCircleRef.current) {
      accuracyCircleRef.current = new google.maps.Circle({
        center,
        radius,
        strokeColor: '#22c55e',
        strokeOpacity: 0.9,
        strokeWeight: 2,
        fillColor: '#22c55e',
        fillOpacity: 0.18,
        clickable: false,
        zIndex: 25,
        map,
      });
    } else {
      accuracyCircleRef.current.setCenter(center);
      accuracyCircleRef.current.setRadius(radius);
    }

    if (onCampus && !hasAutoCenteredGpsRef.current) {
      hasAutoCenteredGpsRef.current = true;
      map.panTo(center);
    }
  }, [map, gpsPosition, onCampus]);

  // Explicit Recenter action -> smoothly pan to live user circular pointer or campus center
  useEffect(() => {
    if (!map) return;
    if (recenterTrigger === prevRecenterRef.current) return;
    prevRecenterRef.current = recenterTrigger;
    if (gpsPosition && onCampus) {
      map.panTo({ lat: gpsPosition.lat, lng: gpsPosition.lng });
      map.setZoom(19);
    } else {
      map.panTo(CAMPUS_VISUAL_CENTER);
      map.setZoom(18);
    }
  }, [map, recenterTrigger, gpsPosition, onCampus]);

  useEffect(() => {
    return () => {
      accuracyCircleRef.current?.setMap(null);
      accuracyCircleRef.current = null;
    };
  }, []);

  return null;
};

export const GoogleCampusMapView: React.FC<GoogleCampusMapViewProps> = ({
  apiKey,
  gpsPosition,
  gpsStatus,
  onCampus,
  activeRoute,
  selectedPlaceId,
  recenterTrigger,
  onSelectPlace,
}) => {
  const [mapReady, setMapReady] = useState(false);

  const visiblePlaces = useMemo(
    () => CAMPUS_PLACES.filter((p) => p.id !== 'spot-food-trucks'),
    [],
  );

  const handleTilesLoaded = useCallback(() => {
    setMapReady(true);
  }, []);

  return (
    <div
      className="relative h-full w-full overflow-hidden bg-slate-950"
      data-testid="google-satellite-viewport"
      data-map-ready={mapReady ? 'true' : 'false'}
      data-gps-status={gpsStatus}
      data-gps-on-campus={String(onCampus)}
    >
      <APIProvider apiKey={apiKey} libraries={['marker']}>
        <GoogleMap
          mapId="DEMO_MAP_ID"
          defaultCenter={CAMPUS_VISUAL_CENTER}
          defaultZoom={18}
          mapTypeId="satellite"
          tilt={0}
          gestureHandling="greedy"
          disableDefaultUI
          internalUsageAttributionIds={['gmp_mcp_codeassist_v1_aistudio']}
          onTilesLoaded={handleTilesLoaded}
          style={{ width: '100%', height: '100%' }}
        >
          <SatelliteVectorOverlays
            gpsPosition={gpsPosition}
            onCampus={onCampus}
            activeRoute={activeRoute}
            recenterTrigger={recenterTrigger}
          />

          {/* Campus Stall & Venue Markers */}
          {visiblePlaces.map((place) => {
            const isSelected = selectedPlaceId === place.id;
            return (
              <AdvancedMarker
                key={place.id}
                position={place.latLng}
                zIndex={isSelected ? 50 : 20}
                onClick={() => onSelectPlace(place.id)}
              >
                <div className="flex flex-col items-center">
                  <span
                    className={`inline-flex cursor-pointer items-center gap-1.5 whitespace-nowrap rounded-xl border-2 px-2.5 py-1 text-xs font-extrabold tracking-tight ${getPlaceBadgeStyle(
                      place,
                      isSelected,
                    )}`}
                  >
                    {renderPlaceIcon(place)}
                    <span>{place.name}</span>
                  </span>
                </div>
              </AdvancedMarker>
            );
          })}

          {/* Live Device GPS Circular Pointer (moves directly as the user's device moves) */}
          {gpsPosition && (
            <AdvancedMarker
              position={{ lat: gpsPosition.lat, lng: gpsPosition.lng }}
              zIndex={100}
            >
              <div
                data-testid="google-gps-circle-pointer"
                className="relative flex items-center justify-center"
                title="Live GPS Location"
              >
                <span className="absolute h-10 w-10 animate-ping rounded-full bg-green-400/55" />
                <span className="relative h-6 w-6 rounded-full border-[3px] border-green-950 bg-green-500 shadow-[0_0_18px_rgba(34,197,94,0.95)] ring-2 ring-green-300" />
              </div>
            </AdvancedMarker>
          )}
        </GoogleMap>
      </APIProvider>
    </div>
  );
};
