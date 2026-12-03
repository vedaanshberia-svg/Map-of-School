import React, { useEffect, useRef, useState } from 'react';
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import {
  Building2,
  ClipboardCheck,
  Clapperboard,
  Cpu,
  Flag,
  LocateFixed,
  MoonStar,
  Music,
  Palette,
  ShoppingBag,
  Sparkles,
  Utensils,
} from 'lucide-react';
import { latLngToLocal, type CampusGpsProjection, type LocalPoint } from '../data/campusGeometry';
import type { GeolocationStatus, LiveGpsPosition } from '../hooks/useGeolocation';
import {
  buildCampusWorld,
  type CampusTheme,
  type IdentifierAnchor,
  type TrafficZoneSpec,
} from '../scene/buildCampusWorld';
import { createCampusTextures } from '../scene/campusTextures';
import type { ComputedCampusRoute } from '../utils/pathfinding';
import type { CampusZoneTrafficSummary, EdgeTrafficSummary } from '../utils/trafficDensity';

export interface Campus3DCanvasProps {
  mode?: 'user' | 'admin';
  routeMode?: 'green' | 'red' | 'blue';
  theme: CampusTheme;
  gpsPosition: LiveGpsPosition | null;
  gpsProjection: CampusGpsProjection | null;
  gpsStatus: GeolocationStatus;
  viewAngle: 'perspective' | 'overhead';
  activeRoute: ComputedCampusRoute | null;
  activeRoutes?: ComputedCampusRoute[];
  networkEdges?: Array<{ from: LocalPoint; to: LocalPoint }>;
  showNetworkOverlay?: boolean;
  trafficSegments?: EdgeTrafficSummary[];
  trafficZones?: CampusZoneTrafficSummary[];
  selectedZoneId?: string | null;
  redRegistrationLocal?: LocalPoint | null;
  selectedPlaceId: string | null;
  selectedPlaceIds?: string[];
  introActive?: boolean;
  recenterTrigger?: number;
  onSceneReady?: () => void;
  onSelectPlace: (placeId: string) => void;
  onSelectZone?: (zoneId: string) => void;
  onUserAdjustCamera?: () => void;
}

const _projVec = new THREE.Vector3();
const _forwardVec = new THREE.Vector3();
const _rightVec = new THREE.Vector3();
const _panVec = new THREE.Vector3();
const _raycaster = new THREE.Raycaster();
const _ndc = new THREE.Vector2();
const _recenterCamGoal = new THREE.Vector3();
const _recenterTargetGoal = new THREE.Vector3();

function detectSoftwareWebGL(): boolean {
  try {
    const canvas = document.createElement('canvas');
    const gl = canvas.getContext('webgl2');
    if (!gl) return true;
    const ext = gl.getExtension('WEBGL_debug_renderer_info');
    const param = ext ? ext.UNMASKED_RENDERER_WEBGL : gl.RENDERER;
    const gpu = String(gl.getParameter(param) ?? '');
    gl.getExtension('WEBGL_lose_context')?.loseContext();
    return /SwiftShader|llvmpipe|softpipe|Software|Basic Render/i.test(gpu);
  } catch {
    return true;
  }
}

export const Campus3DCanvas: React.FC<Campus3DCanvasProps> = ({
  mode = 'user',
  routeMode = 'green',
  theme,
  gpsPosition,
  gpsProjection,
  gpsStatus,
  viewAngle,
  activeRoute,
  activeRoutes,
  networkEdges,
  showNetworkOverlay = false,
  trafficSegments,
  trafficZones,
  selectedZoneId,
  redRegistrationLocal,
  selectedPlaceId,
  selectedPlaceIds,
  introActive = false,
  recenterTrigger = 0,
  onSceneReady,
  onSelectPlace,
  onSelectZone,
  onUserAdjustCamera,
}) => {
  const mountRef = useRef<HTMLDivElement | null>(null);
  const labelRefs = useRef<Record<string, HTMLButtonElement | null>>({});
  const gpsLabelRef = useRef<HTMLDivElement | null>(null);
  const [identifierList, setIdentifierList] = useState<IdentifierAnchor[]>([]);
  const [sceneReady, setSceneReady] = useState(false);
  const [renderedTheme, setRenderedTheme] = useState<CampusTheme>(theme);
  const [renderFallbackMessage, setRenderFallbackMessage] = useState<string | null>(null);

  const onSelectPlaceRef = useRef(onSelectPlace);
  onSelectPlaceRef.current = onSelectPlace;

  const onSelectZoneRef = useRef(onSelectZone);
  onSelectZoneRef.current = onSelectZone;

  const onSceneReadyRef = useRef(onSceneReady);
  onSceneReadyRef.current = onSceneReady;

  const onUserAdjustCameraRef = useRef(onUserAdjustCamera);
  onUserAdjustCameraRef.current = onUserAdjustCamera;

  const projectIdentifiersRef = useRef<(() => void) | null>(null);
  const renderImmediateRef = useRef<(() => void) | null>(null);

  const worldHandleRef = useRef<ReturnType<typeof buildCampusWorld> | null>(null);
  const sceneRef = useRef<THREE.Scene | null>(null);
  const rendererRef = useRef<THREE.WebGLRenderer | null>(null);
  const bloomPassRef = useRef<UnrealBloomPass | null>(null);
  const themeRef = useRef<CampusTheme>(theme);
  themeRef.current = theme;
  const modeRef = useRef<'user' | 'admin'>(mode);
  modeRef.current = mode;
  const routeModeRef = useRef<'green' | 'red' | 'blue'>(routeMode);
  routeModeRef.current = routeMode;

  const viewAngleRef = useRef<'perspective' | 'overhead'>(viewAngle);
  const viewPresetDirtyRef = useRef(false);
  const introActiveRef = useRef<boolean>(introActive);
  const introZoomDirtyRef = useRef(false);
  const introPullbackDirtyRef = useRef(false);
  const recenterDirtyRef = useRef(false);
  const prevRecenterRef = useRef(recenterTrigger);

  useEffect(() => {
    const world = worldHandleRef.current;
    const scene = sceneRef.current;
    const renderer = rendererRef.current;
    const bloom = bloomPassRef.current;
    if (!world || !scene || !renderer) return;
    const isDay = theme === 'day';
    world.setTheme(theme);
    scene.background = new THREE.Color(isDay ? '#c7ddf2' : '#130b33');
    renderer.toneMappingExposure = isDay ? 0.86 : 1.04;
    if (bloom) {
      bloom.strength = isDay ? 0.0 : 0.46;
    }
    renderImmediateRef.current?.();
    setRenderedTheme(theme);
  }, [theme, sceneReady]);

  useEffect(() => {
    if (viewAngleRef.current !== viewAngle) {
      viewAngleRef.current = viewAngle;
      viewPresetDirtyRef.current = true;
    }
  }, [viewAngle]);

  useEffect(() => {
    if (introActiveRef.current && !introActive) {
      introZoomDirtyRef.current = true;
      introPullbackDirtyRef.current = false;
    } else if (!introActiveRef.current && introActive) {
      introPullbackDirtyRef.current = true;
      introZoomDirtyRef.current = false;
    }
    introActiveRef.current = introActive;
  }, [introActive]);

  useEffect(() => {
    if (recenterTrigger !== prevRecenterRef.current) {
      prevRecenterRef.current = recenterTrigger;
      recenterDirtyRef.current = true;
    }
  }, [recenterTrigger]);

  const targetGpsRef = useRef<{
    hasFix: boolean;
    x: number;
    z: number;
    accuracy: number;
    headingDeg: number | null;
    onCampus: boolean;
  }>({
    hasFix: false,
    x: 0,
    z: 0,
    accuracy: 8,
    headingDeg: null,
    onCampus: false,
  });

  const lastMovedPosRef = useRef<{ x: number; z: number } | null>(null);
  const derivedHeadingRef = useRef<number | null>(null);

  useEffect(() => {
    if (!gpsPosition || !gpsProjection) {
      targetGpsRef.current.hasFix = false;
      return;
    }

    let headingDeg = gpsPosition.heading;
    const prev = lastMovedPosRef.current;
    if (prev) {
      const dx = gpsProjection.local.x - prev.x;
      const dz = gpsProjection.local.z - prev.z;
      if (Math.hypot(dx, dz) > 0.35) {
        if (headingDeg === null || !Number.isFinite(headingDeg)) {
          derivedHeadingRef.current = ((Math.atan2(dx, dz) * 180) / Math.PI + 360) % 360;
        }
        lastMovedPosRef.current = { x: gpsProjection.local.x, z: gpsProjection.local.z };
      }
    } else {
      lastMovedPosRef.current = { x: gpsProjection.local.x, z: gpsProjection.local.z };
    }

    if (headingDeg === null || !Number.isFinite(headingDeg)) {
      headingDeg = derivedHeadingRef.current;
    }

    targetGpsRef.current = {
      hasFix: true,
      x: gpsProjection.local.x,
      z: gpsProjection.local.z,
      accuracy: gpsPosition.accuracy,
      headingDeg,
      onCampus: gpsProjection.onCampus,
    };
  }, [gpsPosition, gpsProjection]);

  useEffect(() => {
    const world = worldHandleRef.current;
    if (!world) return;
    world.setRouteMode(routeMode);
    if (redRegistrationLocal) {
      world.setRedRegistrationLocal(redRegistrationLocal);
    }
    world.setPointMarkersVisible(mode !== 'admin');

    if (mode === 'admin') {
      world.setNavigationRoutes([]);
      world.setWalkwayNetwork([], false, routeMode);
      const zoneSpecs: TrafficZoneSpec[] = (trafficZones ?? []).map((z) => ({
        zoneId: z.zoneId,
        name: z.name,
        boundsLocal: z.boundsLocal,
        centerLocal: z.centerLocal,
        level: z.level,
        selected: selectedZoneId === z.zoneId,
      }));
      world.setTrafficZones(zoneSpecs);
      world.setTrafficSegments(
        (trafficSegments ?? []).map((seg) => ({
          from: seg.fromLocal,
          to: seg.toLocal,
          level: seg.level,
        })),
      );
      projectIdentifiersRef.current?.();
      renderImmediateRef.current?.();
      return;
    }

    world.setTrafficZones([]);
    world.setTrafficSegments([]);
    world.setWalkwayNetwork(networkEdges ?? [], showNetworkOverlay, routeMode);

    const groupColors =
      routeMode === 'red'
        ? { color: '#ef4444', halo: '#fca5a5' }
        : routeMode === 'blue'
          ? { color: '#2563eb', halo: '#93c5fd' }
          : { color: '#22c55e', halo: '#86efac' };

    const resolvedRoutes =
      activeRoutes && activeRoutes.length > 0
        ? activeRoutes
        : activeRoute && activeRoute.campusPathLatLng.length >= 2
          ? [activeRoute]
          : [];
    if (resolvedRoutes.length === 0) {
      world.setNavigationRoutes([]);
      projectIdentifiersRef.current?.();
      renderImmediateRef.current?.();
      return;
    }
    world.setNavigationRoutes(
      resolvedRoutes
        .filter((r) => r.campusPathLatLng.length >= 2)
        .map((r) => {
          const campusPts = r.campusPathLatLng.map(latLngToLocal);
          if (r.isOffCampus && r.approachPathLatLng.length === 2) {
            const rawStart = latLngToLocal(r.approachPathLatLng[0]);
            const gatePt = latLngToLocal(r.approachPathLatLng[1]);
            const dx = rawStart.x - gatePt.x;
            const dz = rawStart.z - gatePt.z;
            const dist = Math.hypot(dx, dz);
            const capped =
              dist > 220 && dist > 1e-6
                ? { x: gatePt.x + (dx / dist) * 220, z: gatePt.z + (dz / dist) * 220 }
                : rawStart;
            campusPts.unshift(capped);
          }
          return {
            points: campusPts,
            targetLocal: latLngToLocal(r.entranceLatLng),
            colorHex: groupColors.color,
            haloHex: groupColors.halo,
          };
        }),
    );
    projectIdentifiersRef.current?.();
    renderImmediateRef.current?.();
  }, [
    mode,
    routeMode,
    redRegistrationLocal,
    trafficSegments,
    trafficZones,
    selectedZoneId,
    networkEdges,
    showNetworkOverlay,
    activeRoute,
    activeRoutes,
    sceneReady,
  ]);

  useEffect(() => {
    projectIdentifiersRef.current?.();
  }, [identifierList, gpsProjection]);

  useEffect(() => {
    const container = mountRef.current;
    if (!container) return;

    const isSoftwareGl = detectSoftwareWebGL();
    const width = container.clientWidth || window.innerWidth;
    const height = container.clientHeight || window.innerHeight;

    let renderer: THREE.WebGLRenderer;
    try {
      renderer = new THREE.WebGLRenderer({
        antialias: !isSoftwareGl,
        powerPreference: isSoftwareGl ? 'default' : 'high-performance',
      });
    } catch {
      setRenderFallbackMessage('3D WebGL context could not be started on this device.');
      return;
    }

    const isDayStart = themeRef.current === 'day';
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = isDayStart ? 0.86 : 0.96;
    renderer.setPixelRatio(isSoftwareGl ? 1 : Math.min(window.devicePixelRatio, 2));
    renderer.setSize(width, height);
    renderer.shadowMap.enabled = !isSoftwareGl;
    renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    renderer.domElement.style.display = 'block';
    renderer.domElement.style.width = '100%';
    renderer.domElement.style.height = '100%';
    container.appendChild(renderer.domElement);

    const scene = new THREE.Scene();
    scene.background = new THREE.Color(isDayStart ? '#c7ddf2' : '#130b33');
    sceneRef.current = scene;
    rendererRef.current = renderer;

    let envTarget: THREE.WebGLRenderTarget | null = null;
    try {
      const pmremGenerator = new THREE.PMREMGenerator(renderer);
      envTarget = pmremGenerator.fromScene(new RoomEnvironment(), 0.04);
      scene.environment = envTarget.texture;
      pmremGenerator.dispose();
    } catch {
      envTarget = null;
    }

    const camera = new THREE.PerspectiveCamera(45, width / height, 2.0, 4200);

    const maxAnisotropy = Math.min(8, renderer.capabilities.getMaxAnisotropy() || 1);
    const textures = createCampusTextures(maxAnisotropy);
    const world = buildCampusWorld(
      scene,
      textures,
      isSoftwareGl,
      themeRef.current,
      routeModeRef.current,
    );
    world.setPointMarkersVisible(modeRef.current !== 'admin');
    worldHandleRef.current = world;
    setIdentifierList(world.identifierAnchors);

    // Responsive full-campus framing from true campusBounds so Old Block -> Football Field -> Main Gate fit 100% on laptop, tablet, and phone
    const campusSpanW = (world.campusBounds.maxX - world.campusBounds.minX) * 1.12;
    const campusSpanD = (world.campusBounds.maxZ - world.campusBounds.minZ) * 1.24;
    const trueCenterX = (world.campusBounds.minX + world.campusBounds.maxX) / 2;
    const trueCenterZ = (world.campusBounds.minZ + world.campusBounds.maxZ) / 2;
    const halfTanV = Math.tan(THREE.MathUtils.degToRad(45 / 2));
    const basePerspLen = Math.hypot(155, 206);
    const perspUnitY = 155 / basePerspLen;
    const perspUnitZ = 206 / basePerspLen;

    const computeFraming = (w: number, h: number) => {
      const asp = Math.max(0.4, w / Math.max(1, h));
      const halfTanH = halfTanV * asp;
      const perspDist = Math.max(
        276,
        campusSpanW / 2 / halfTanH,
        (campusSpanD * 0.56) / halfTanV,
      );
      const overheadDist = Math.max(
        282,
        campusSpanW / 2 / halfTanH,
        campusSpanD / 2 / halfTanV,
      );
      return {
        perspDist,
        overheadDist,
        aspectScale: perspDist / basePerspLen,
      };
    };

    let framing = computeFraming(width, height);
    let aspectScale = framing.aspectScale;
    const perspTarget = new THREE.Vector3(trueCenterX, 1.5, trueCenterZ - 2);
    const perspCamPos = new THREE.Vector3(
      trueCenterX,
      framing.perspDist * perspUnitY,
      trueCenterZ - 2 + framing.perspDist * perspUnitZ,
    );
    const overheadTarget = new THREE.Vector3(trueCenterX, 0, trueCenterZ - 2);
    const overheadCamPos = new THREE.Vector3(
      trueCenterX,
      framing.overheadDist,
      trueCenterZ + 6,
    );

    const startTop = viewAngleRef.current === 'overhead';
    const baseCamPos = startTop ? overheadCamPos : perspCamPos;
    const baseTarget = startTop ? overheadTarget : perspTarget;

    if (introActiveRef.current) {
      camera.position.set(
        baseCamPos.x - 10,
        baseCamPos.y + 180 * aspectScale,
        baseCamPos.z + 220 * aspectScale,
      );
    } else {
      camera.position.copy(baseCamPos);
    }
    camera.lookAt(baseTarget);

    const controls = new OrbitControls(camera, renderer.domElement);
    controls.target.copy(baseTarget);
    controls.enableDamping = !isSoftwareGl;
    controls.dampingFactor = 0.065;
    controls.zoomToCursor = true;
    controls.minDistance = 22;
    // Allow responsive overview distance on narrow phones/tablets without clamping inward
    controls.maxDistance = Math.max(
      540,
      Math.round(Math.max(framing.perspDist, framing.overheadDist) * 1.35),
    );
    controls.maxPolarAngle = Math.PI * 0.44;
    controls.minPolarAngle = 0.04;
    controls.update();

    let composer: EffectComposer | null = null;
    let bloomPass: UnrealBloomPass | null = null;
    if (!isSoftwareGl) {
      try {
        composer = new EffectComposer(renderer);
        composer.addPass(new RenderPass(scene, camera));
        bloomPass = new UnrealBloomPass(
          new THREE.Vector2(width, height),
          isDayStart ? 0.0 : 0.46,
          0.44,
          0.8,
        );
        bloomPassRef.current = bloomPass;
        composer.addPass(bloomPass);
        composer.addPass(new OutputPass());
        renderer.compile(scene, camera);
      } catch {
        composer?.dispose();
        composer = null;
        bloomPass = null;
      }
    }

    let animatingViewPreset = false;
    let animatingIntroZoom = false;
    let animatingIntroPullback = false;
    let animatingRecenter = false;
    let autoCenterOnFirstOnCampus = false;
    let hadOnCampusFix = false;
    let userAdjustedCamera = false;
    const keysDown = new Set<string>();

    const handleControlStart = () => {
      userAdjustedCamera = true;
      animatingViewPreset = false;
      animatingIntroZoom = false;
      animatingIntroPullback = false;
      animatingRecenter = false;
      autoCenterOnFirstOnCampus = false;
      onUserAdjustCameraRef.current?.();
    };
    controls.addEventListener('start', handleControlStart);

    let pointerDownPos = { x: 0, y: 0 };
    let lastHoverAt = 0;

    const getHitPlaceId = (clientX: number, clientY: number): string | null => {
      const rect = renderer.domElement.getBoundingClientRect();
      if (rect.width === 0 || rect.height === 0) return null;
      _ndc.x = ((clientX - rect.left) / rect.width) * 2 - 1;
      _ndc.y = -((clientY - rect.top) / rect.height) * 2 + 1;
      _raycaster.setFromCamera(_ndc, camera);
      const hits = _raycaster.intersectObjects(world.clickables, true);
      for (const hit of hits) {
        const pid = hit.object.userData?.placeId;
        if (typeof pid === 'string' && pid.length > 0) return pid;
      }
      return null;
    };

    const getHitZoneId = (clientX: number, clientY: number): string | null => {
      const rect = renderer.domElement.getBoundingClientRect();
      if (rect.width === 0 || rect.height === 0) return null;
      _ndc.x = ((clientX - rect.left) / rect.width) * 2 - 1;
      _ndc.y = -((clientY - rect.top) / rect.height) * 2 + 1;
      _raycaster.setFromCamera(_ndc, camera);
      const hits = _raycaster.intersectObjects(world.zoneClickables, true);
      for (const hit of hits) {
        const zid = hit.object.userData?.zoneId;
        if (typeof zid === 'string' && zid.length > 0) return zid;
      }
      return null;
    };

    const handlePointerDown = (e: PointerEvent) => {
      pointerDownPos = { x: e.clientX, y: e.clientY };
    };

    const handlePointerUp = (e: PointerEvent) => {
      if (e.button !== 0) return;
      const moved = Math.hypot(e.clientX - pointerDownPos.x, e.clientY - pointerDownPos.y);
      if (moved > 6) return;
      if (modeRef.current === 'admin') {
        const zoneId = getHitZoneId(e.clientX, e.clientY);
        if (zoneId) {
          onSelectZoneRef.current?.(zoneId);
        }
        return;
      }
      const placeId = getHitPlaceId(e.clientX, e.clientY);
      if (placeId) {
        onSelectPlaceRef.current(placeId);
      }
    };

    const handlePointerMove = (e: PointerEvent) => {
      const now = performance.now();
      if (now - lastHoverAt < 90) return;
      lastHoverAt = now;
      if (modeRef.current === 'admin') {
        const zoneId = getHitZoneId(e.clientX, e.clientY);
        renderer.domElement.style.cursor = zoneId ? 'pointer' : 'grab';
        return;
      }
      const placeId = getHitPlaceId(e.clientX, e.clientY);
      renderer.domElement.style.cursor = placeId ? 'pointer' : 'grab';
    };

    renderer.domElement.addEventListener('pointerdown', handlePointerDown);
    renderer.domElement.addEventListener('pointerup', handlePointerUp);
    renderer.domElement.addEventListener('pointermove', handlePointerMove);

    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement) return;
      if (
        ['KeyW', 'KeyA', 'KeyS', 'KeyD', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'].includes(
          e.code,
        )
      ) {
        keysDown.add(e.code);
        animatingViewPreset = false;
        animatingIntroZoom = false;
        animatingRecenter = false;
        autoCenterOnFirstOnCampus = false;
      }
    };
    const handleKeyUp = (e: KeyboardEvent) => {
      keysDown.delete(e.code);
    };
    window.addEventListener('keydown', handleKeyDown);
    window.addEventListener('keyup', handleKeyUp);

    const handleResize = () => {
      const w = container.clientWidth || window.innerWidth;
      const h = container.clientHeight || window.innerHeight;
      framing = computeFraming(w, h);
      aspectScale = framing.aspectScale;
      perspCamPos.set(
        trueCenterX,
        framing.perspDist * perspUnitY,
        trueCenterZ - 2 + framing.perspDist * perspUnitZ,
      );
      overheadCamPos.set(
        trueCenterX,
        framing.overheadDist,
        trueCenterZ + 6,
      );
      controls.maxDistance = Math.max(
        540,
        Math.round(Math.max(framing.perspDist, framing.overheadDist) * 1.35),
      );
      if (!userAdjustedCamera && !introActiveRef.current) {
        const goalCam = viewAngleRef.current === 'overhead' ? overheadCamPos : perspCamPos;
        const goalTarget = viewAngleRef.current === 'overhead' ? overheadTarget : perspTarget;
        camera.position.copy(goalCam);
        controls.target.copy(goalTarget);
        controls.update();
      }
      camera.aspect = w / h;
      camera.updateProjectionMatrix();
      renderer.setSize(w, h);
      if (composer) {
        composer.setSize(w, h);
        if (bloomPass) bloomPass.resolution.set(w, h);
        composer.render();
      } else {
        if (bloomPass) bloomPass.resolution.set(w, h);
        renderer.render(scene, camera);
      }
      projectIdentifiers();
    };
    window.addEventListener('resize', handleResize);

    let smoothedGpsX = 0;
    let smoothedGpsZ = 0;
    let gpsInitialized = false;

    const startMs = performance.now();
    let prevMs = startMs;
    let frameId = 0;
    let timeoutId = 0;
    let disposed = false;

    const afterDraw = (cb: () => void) => {
      const gl = renderer.getContext() as WebGL2RenderingContext;
      const sync = gl.fenceSync ? gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0) : null;
      gl.flush();
      if (!sync) {
        timeoutId = window.setTimeout(cb, 16);
        return;
      }
      const poll = () => {
        if (disposed) {
          gl.deleteSync(sync);
          return;
        }
        const state = gl.getSyncParameter(sync, gl.SYNC_STATUS);
        if (state === gl.UNSIGNALED) {
          timeoutId = window.setTimeout(poll, 4);
        } else {
          gl.deleteSync(sync);
          timeoutId = window.setTimeout(cb, 16);
        }
      };
      timeoutId = window.setTimeout(poll, 4);
    };

    // Exact frame-by-frame 3D-to-2D screen projection (no viewport clamping or artificial label drift on zoom/pan)
    const projectIdentifiers = () => {
      const cw = container.clientWidth || window.innerWidth;
      const ch = container.clientHeight || window.innerHeight;
      camera.updateMatrixWorld();

      // Project live on-campus GPS "YOU" badge ONLY in user mode (never in admin mode)
      const gpsEl = gpsLabelRef.current;
      const gState = targetGpsRef.current;
      if (gpsEl) {
        if (modeRef.current === 'user' && gState.hasFix && gState.onCampus && gpsInitialized) {
          _projVec.set(smoothedGpsX, 14.5, smoothedGpsZ).project(camera);
          if (_projVec.z <= 1 && _projVec.z >= -1) {
            const gx = (_projVec.x * 0.5 + 0.5) * cw;
            const gy = (-_projVec.y * 0.5 + 0.5) * ch;
            if (gx >= 0 && gx <= cw && gy >= 16 && gy <= ch - 10) {
              gpsEl.style.opacity = '1';
              gpsEl.style.transform = `translate3d(${gx.toFixed(1)}px, ${gy.toFixed(1)}px, 0) translate(-50%, -100%)`;
            } else {
              gpsEl.style.opacity = '0';
            }
          } else {
            gpsEl.style.opacity = '0';
          }
        } else {
          gpsEl.style.opacity = '0';
        }
      }

      const hidePointBadges = modeRef.current === 'admin';
      for (const anchor of world.identifierAnchors) {
        const el = labelRefs.current[anchor.id];
        if (!el) continue;
        const hiddenForMode =
          anchor.visibleForRouteModes && !anchor.visibleForRouteModes.includes(routeModeRef.current);
        if (hidePointBadges || hiddenForMode) {
          el.style.opacity = '0';
          el.style.pointerEvents = 'none';
          continue;
        }
        _projVec.copy(anchor.position).project(camera);
        if (_projVec.z > 1 || _projVec.z < -1) {
          el.style.opacity = '0';
          el.style.pointerEvents = 'none';
          continue;
        }
        const sx = (_projVec.x * 0.5 + 0.5) * cw;
        const sy = (-_projVec.y * 0.5 + 0.5) * ch;
        const onScreen = sx >= 0 && sx <= cw && sy >= 24 && sy <= ch - 10;
        if (!onScreen) {
          el.style.opacity = '0';
          el.style.pointerEvents = 'none';
          continue;
        }

        el.style.opacity = '1';
        el.style.pointerEvents = 'auto';
        el.style.transform = `translate3d(${sx.toFixed(1)}px, ${sy.toFixed(1)}px, 0) translate(-50%, -100%)`;
      }
    };
    projectIdentifiersRef.current = projectIdentifiers;

    const clampCameraToCampus = () => {
      const padX = 8;
      const padZ = 8;
      const clampedX = Math.max(
        world.campusBounds.minX + padX,
        Math.min(world.campusBounds.maxX - padX, controls.target.x),
      );
      const clampedZ = Math.max(
        world.campusBounds.minZ + padZ,
        Math.min(world.campusBounds.maxZ - padZ, controls.target.z),
      );
      const dx = clampedX - controls.target.x;
      const dz = clampedZ - controls.target.z;
      if (dx !== 0 || dz !== 0) {
        controls.target.x = clampedX;
        controls.target.z = clampedZ;
        camera.position.x += dx;
        camera.position.z += dz;
      }
    };

    const tick = () => {
      if (disposed) return;
      const nowMs = performance.now();
      const dt = Math.min((nowMs - prevMs) / 1000, 0.1);
      prevMs = nowMs;
      const elapsed = (nowMs - startMs) / 1000;

      // 0. Intro 3D Pullback & Zoom-In Animation when Zephyr 2026 opens or replays
      if (introPullbackDirtyRef.current) {
        introPullbackDirtyRef.current = false;
        animatingIntroPullback = true;
        animatingIntroZoom = false;
        animatingRecenter = false;
        animatingViewPreset = false;
      }
      if (introZoomDirtyRef.current) {
        introZoomDirtyRef.current = false;
        animatingIntroPullback = false;
        animatingIntroZoom = true;
      }
      if (animatingIntroPullback) {
        const refCam = viewAngleRef.current === 'overhead' ? overheadCamPos : perspCamPos;
        const refTarget = viewAngleRef.current === 'overhead' ? overheadTarget : perspTarget;
        _recenterCamGoal.set(
          refCam.x - 10,
          refCam.y + 180 * aspectScale,
          refCam.z + 220 * aspectScale,
        );
        const alpha = 1 - Math.exp(-3.2 * dt);
        camera.position.lerp(_recenterCamGoal, alpha);
        controls.target.lerp(refTarget, alpha);
        if (camera.position.distanceTo(_recenterCamGoal) < 1.5) {
          animatingIntroPullback = false;
        }
      }
      if (animatingIntroZoom) {
        const goalCam = viewAngleRef.current === 'overhead' ? overheadCamPos : perspCamPos;
        const goalTarget = viewAngleRef.current === 'overhead' ? overheadTarget : perspTarget;
        const alpha = 1 - Math.exp(-3.6 * dt);
        camera.position.lerp(goalCam, alpha);
        controls.target.lerp(goalTarget, alpha);
        if (
          camera.position.distanceTo(goalCam) < 0.8 &&
          controls.target.distanceTo(goalTarget) < 0.5
        ) {
          camera.position.copy(goalCam);
          controls.target.copy(goalTarget);
          animatingIntroZoom = false;
        }
      }

      // 1. Recenter Directly onto User GPS Pointer (User mode) or Campus Center (Admin / Off-campus)
      if (recenterDirtyRef.current) {
        recenterDirtyRef.current = false;
        animatingViewPreset = false;
        animatingIntroZoom = false;
        animatingRecenter = true;
        const g = targetGpsRef.current;
        if (modeRef.current === 'user' && g.hasFix && g.onCampus) {
          const gx = gpsInitialized ? smoothedGpsX : g.x;
          const gz = gpsInitialized ? smoothedGpsZ : g.z;
          _recenterTargetGoal.set(gx, 1.8, gz);
          if (viewAngleRef.current === 'overhead') {
            _recenterCamGoal.set(gx, 118, gz + 6);
          } else {
            _recenterCamGoal.set(gx - 8, 66, gz + 82);
          }
        } else {
          const goalCam = viewAngleRef.current === 'overhead' ? overheadCamPos : perspCamPos;
          const goalTarget = viewAngleRef.current === 'overhead' ? overheadTarget : perspTarget;
          _recenterCamGoal.copy(goalCam);
          _recenterTargetGoal.copy(goalTarget);
        }
      }
      if (animatingRecenter) {
        const alpha = 1 - Math.exp(-7.5 * dt);
        camera.position.lerp(_recenterCamGoal, alpha);
        controls.target.lerp(_recenterTargetGoal, alpha);
        if (
          camera.position.distanceTo(_recenterCamGoal) < 0.65 &&
          controls.target.distanceTo(_recenterTargetGoal) < 0.45
        ) {
          camera.position.copy(_recenterCamGoal);
          controls.target.copy(_recenterTargetGoal);
          animatingRecenter = false;
        }
      }

      // 2. Camera overhead / perspective transition
      if (viewPresetDirtyRef.current) {
        viewPresetDirtyRef.current = false;
        animatingRecenter = false;
        animatingIntroZoom = false;
        animatingViewPreset = true;
      }
      if (animatingViewPreset) {
        const goalCam = viewAngleRef.current === 'overhead' ? overheadCamPos : perspCamPos;
        const goalTarget = viewAngleRef.current === 'overhead' ? overheadTarget : perspTarget;
        const alpha = 1 - Math.exp(-8.8 * dt);
        camera.position.lerp(goalCam, alpha);
        controls.target.lerp(goalTarget, alpha);
        if (
          camera.position.distanceTo(goalCam) < 0.65 &&
          controls.target.distanceTo(goalTarget) < 0.45
        ) {
          camera.position.copy(goalCam);
          controls.target.copy(goalTarget);
          animatingViewPreset = false;
        }
      }

      // 3. WASD / Arrow Keyboard Panning (strictly clamped to school)
      if (keysDown.size > 0) {
        camera.getWorldDirection(_forwardVec);
        _forwardVec.y = 0;
        if (_forwardVec.lengthSq() > 1e-6) _forwardVec.normalize();
        _rightVec.set(-_forwardVec.z, 0, _forwardVec.x);
        _panVec.set(0, 0, 0);
        if (keysDown.has('KeyW') || keysDown.has('ArrowUp')) _panVec.add(_forwardVec);
        if (keysDown.has('KeyS') || keysDown.has('ArrowDown')) _panVec.sub(_forwardVec);
        if (keysDown.has('KeyD') || keysDown.has('ArrowRight')) _panVec.add(_rightVec);
        if (keysDown.has('KeyA') || keysDown.has('ArrowLeft')) _panVec.sub(_rightVec);
        if (_panVec.lengthSq() > 1e-6) {
          _panVec.normalize().multiplyScalar(64 * dt);
          camera.position.add(_panVec);
          controls.target.add(_panVec);
        }
      }

      // 4. Automatic Continuous Live GPS Beacon Smoothing (User mode only — hidden in Admin mode)
      const gState = targetGpsRef.current;
      if (modeRef.current === 'user' && gState.hasFix) {
        if (!gpsInitialized) {
          smoothedGpsX = gState.x;
          smoothedGpsZ = gState.z;
          gpsInitialized = true;
        } else {
          const jumpDist = Math.hypot(gState.x - smoothedGpsX, gState.z - smoothedGpsZ);
          if (jumpDist > 12.0) {
            smoothedGpsX = gState.x;
            smoothedGpsZ = gState.z;
          } else {
            smoothedGpsX = THREE.MathUtils.damp(smoothedGpsX, gState.x, 32.0, dt);
            smoothedGpsZ = THREE.MathUtils.damp(smoothedGpsZ, gState.z, 32.0, dt);
          }
        }
        world.gpsBeacon.setPose(
          smoothedGpsX,
          smoothedGpsZ,
          gState.accuracy,
          gState.headingDeg,
          gState.onCampus,
        );

        // Center onto user's GPS position ONLY once per session so camera never moves on its own
        if (gState.onCampus && !hadOnCampusFix) {
          hadOnCampusFix = true;
          autoCenterOnFirstOnCampus = true;
        }

        if (
          autoCenterOnFirstOnCampus &&
          gState.onCampus &&
          !animatingViewPreset &&
          !animatingRecenter &&
          !animatingIntroZoom
        ) {
          const alpha = 1 - Math.exp(-4.0 * dt);
          const prevTX = controls.target.x;
          const prevTZ = controls.target.z;
          controls.target.x = THREE.MathUtils.lerp(prevTX, smoothedGpsX, alpha);
          controls.target.z = THREE.MathUtils.lerp(prevTZ, smoothedGpsZ, alpha);
          camera.position.x += controls.target.x - prevTX;
          camera.position.z += controls.target.z - prevTZ;
          if (Math.hypot(controls.target.x - smoothedGpsX, controls.target.z - smoothedGpsZ) < 1.0) {
            autoCenterOnFirstOnCampus = false;
          }
        }
      } else {
        gpsInitialized = false;
        world.gpsBeacon.setPose(0, 0, 10, null, false);
      }

      clampCameraToCampus();
      world.updateSimulation(dt, elapsed);
      controls.update();
      world.skyMesh.position.copy(camera.position);

      if (composer) {
        composer.render();
      } else {
        renderer.render(scene, camera);
      }

      projectIdentifiers();

      if (!disposed) {
        if (isSoftwareGl) afterDraw(tick);
        else frameId = requestAnimationFrame(tick);
      }
    };

    const renderFrame = () => {
      if (disposed) return;
      controls.update();
      world.skyMesh.position.copy(camera.position);
      if (composer) {
        composer.render();
      } else {
        renderer.render(scene, camera);
      }
      projectIdentifiers();
    };
    renderImmediateRef.current = renderFrame;

    setSceneReady(true);
    onSceneReadyRef.current?.();
    tick();

    return () => {
      disposed = true;
      projectIdentifiersRef.current = null;
      renderImmediateRef.current = null;
      worldHandleRef.current = null;
      sceneRef.current = null;
      rendererRef.current = null;
      bloomPassRef.current = null;
      cancelAnimationFrame(frameId);
      clearTimeout(timeoutId);
      window.removeEventListener('resize', handleResize);
      window.removeEventListener('keydown', handleKeyDown);
      window.removeEventListener('keyup', handleKeyUp);
      renderer.domElement.removeEventListener('pointerdown', handlePointerDown);
      renderer.domElement.removeEventListener('pointerup', handlePointerUp);
      renderer.domElement.removeEventListener('pointermove', handlePointerMove);
      controls.removeEventListener('start', handleControlStart);
      controls.dispose();
      composer?.dispose();
      world.dispose();
      textures.dispose();
      envTarget?.dispose();
      renderer.dispose();
      if (renderer.domElement.parentNode === container) {
        container.removeChild(renderer.domElement);
      }
    };
  }, []);

  const getBadgeStyle = (accent: IdentifierAnchor['accent'], isSelected: boolean) => {
    if (isSelected) {
      if (routeMode === 'red') {
        return 'border-red-600 bg-red-600 text-white ring-2 ring-rose-300/90 shadow-[0_6px_18px_rgba(220,38,38,0.45)] dark:border-rose-300';
      }
      if (routeMode === 'blue') {
        return 'border-blue-600 bg-blue-600 text-white ring-2 ring-sky-300/90 shadow-[0_6px_18px_rgba(37,99,235,0.45)] dark:border-sky-300';
      }
      return 'border-green-600 bg-green-600 text-white ring-2 ring-emerald-300/90 shadow-[0_6px_18px_rgba(22,163,74,0.45)] dark:border-emerald-300';
    }
    switch (accent) {
      case 'food':
        return 'border-orange-500 bg-white/95 text-orange-900 shadow-lg hover:bg-orange-50 dark:border-orange-400 dark:bg-gradient-to-r dark:from-orange-950/95 dark:to-amber-950/95 dark:text-orange-100 dark:shadow-[0_6px_22px_rgba(251,146,60,0.45)] dark:hover:from-orange-900';
      case 'art':
        return 'border-pink-500 bg-white/95 text-pink-900 shadow-lg hover:bg-pink-50 dark:border-pink-400 dark:bg-gradient-to-r dark:from-pink-950/95 dark:to-fuchsia-950/95 dark:text-pink-100 dark:shadow-[0_6px_22px_rgba(244,114,182,0.45)] dark:hover:from-pink-900';
      case 'show':
        return 'border-purple-500 bg-white/95 text-purple-900 shadow-lg hover:bg-purple-50 dark:border-purple-400 dark:bg-gradient-to-r dark:from-purple-950/95 dark:to-fuchsia-950/95 dark:text-purple-100 dark:shadow-[0_6px_22px_rgba(192,132,252,0.5)] dark:hover:from-purple-900';
      case 'thrift':
        return 'border-teal-600 bg-white/95 text-teal-900 shadow-lg hover:bg-teal-50 dark:border-teal-400 dark:bg-gradient-to-r dark:from-teal-950/95 dark:to-emerald-950/95 dark:text-teal-100 dark:shadow-[0_6px_22px_rgba(45,212,191,0.45)] dark:hover:from-teal-900';
      case 'sim':
        return 'border-indigo-500 bg-white/95 text-indigo-900 shadow-lg hover:bg-indigo-50 dark:border-indigo-400 dark:bg-gradient-to-r dark:from-indigo-950/95 dark:to-cyan-950/95 dark:text-indigo-100 dark:shadow-[0_6px_22px_rgba(129,140,248,0.48)] dark:hover:from-indigo-900';
      case 'service':
        return 'border-amber-500 bg-white/95 text-amber-950 shadow-lg hover:bg-amber-50 dark:border-amber-400 dark:bg-gradient-to-r dark:from-amber-950/95 dark:to-orange-950/95 dark:text-amber-100 dark:shadow-[0_6px_22px_rgba(245,158,11,0.48)] dark:hover:from-amber-900';
      case 'dark':
        return 'border-slate-700 bg-slate-900 text-indigo-100 shadow-lg hover:bg-slate-800 dark:border-indigo-400 dark:bg-gradient-to-r dark:from-slate-950 dark:to-indigo-950 dark:text-indigo-100 dark:shadow-[0_6px_22px_rgba(99,102,241,0.52)]';
      case 'music':
        return 'border-rose-500 bg-white/95 text-rose-900 shadow-lg hover:bg-rose-50 dark:border-rose-400 dark:bg-gradient-to-r dark:from-rose-950/95 dark:to-pink-950/95 dark:text-rose-100 dark:shadow-[0_6px_22px_rgba(244,63,94,0.5)] dark:hover:from-rose-900';
      case 'puppet':
        return 'border-red-600 bg-white/95 text-red-900 shadow-lg hover:bg-red-50 dark:border-red-400 dark:bg-gradient-to-r dark:from-red-950/95 dark:to-amber-950/95 dark:text-red-100 dark:shadow-[0_6px_22px_rgba(239,68,68,0.5)] dark:hover:from-red-900';
      case 'auditorium':
        return 'border-violet-600 bg-white/95 text-violet-950 shadow-lg hover:bg-violet-50 dark:border-violet-400 dark:bg-gradient-to-r dark:from-violet-950/95 dark:to-purple-950/95 dark:text-violet-100 dark:shadow-[0_6px_22px_rgba(168,85,247,0.55)] dark:hover:from-violet-900';
      case 'parking':
        return 'border-sky-600 bg-white/95 text-sky-900 shadow-lg hover:bg-sky-50 dark:border-sky-400 dark:bg-gradient-to-r dark:from-sky-950/95 dark:to-slate-900/95 dark:text-sky-100 dark:shadow-[0_6px_22px_rgba(56,189,248,0.45)] dark:hover:from-sky-900';
      default:
        return 'border-amber-500 bg-white/95 text-amber-950 shadow-lg hover:bg-amber-50 dark:border-amber-300/85 dark:bg-slate-950/95 dark:text-amber-100 dark:hover:bg-slate-900';
    }
  };

  const getPointerStemColor = (accent: IdentifierAnchor['accent'], isSelected: boolean) => {
    if (isSelected) {
      if (routeMode === 'red') return 'border-t-red-600 dark:border-t-rose-300';
      if (routeMode === 'blue') return 'border-t-blue-600 dark:border-t-sky-300';
      return 'border-t-green-600 dark:border-t-emerald-300';
    }
    switch (accent) {
      case 'food':
        return 'border-t-orange-500 dark:border-t-orange-400';
      case 'art':
        return 'border-t-pink-500 dark:border-t-pink-400';
      case 'show':
        return 'border-t-purple-500 dark:border-t-purple-400';
      case 'thrift':
        return 'border-t-teal-600 dark:border-t-teal-400';
      case 'sim':
        return 'border-t-indigo-500 dark:border-t-indigo-400';
      case 'service':
        return 'border-t-amber-500 dark:border-t-amber-400';
      case 'dark':
        return 'border-t-slate-900 dark:border-t-indigo-400';
      case 'music':
        return 'border-t-rose-500 dark:border-t-rose-400';
      case 'puppet':
        return 'border-t-red-600 dark:border-t-red-400';
      case 'auditorium':
        return 'border-t-violet-600 dark:border-t-violet-400';
      case 'parking':
        return 'border-t-sky-600 dark:border-t-sky-400';
      default:
        return 'border-t-amber-500 dark:border-t-amber-300';
    }
  };

  const renderAccentIcon = (accent: IdentifierAnchor['accent']) => {
    if (accent === 'food') return <Utensils className="h-2.5 w-2.5 shrink-0 sm:h-4 sm:w-4" />;
    if (accent === 'art') return <Palette className="h-2.5 w-2.5 shrink-0 sm:h-4 sm:w-4" />;
    if (accent === 'show') return <Sparkles className="h-2.5 w-2.5 shrink-0 sm:h-4 sm:w-4" />;
    if (accent === 'thrift') return <ShoppingBag className="h-2.5 w-2.5 shrink-0 sm:h-4 sm:w-4" />;
    if (accent === 'sim') return <Cpu className="h-2.5 w-2.5 shrink-0 sm:h-4 sm:w-4" />;
    if (accent === 'service') return <ClipboardCheck className="h-2.5 w-2.5 shrink-0 sm:h-4 sm:w-4" />;
    if (accent === 'dark') return <MoonStar className="h-2.5 w-2.5 shrink-0 sm:h-4 sm:w-4" />;
    if (accent === 'music') return <Music className="h-2.5 w-2.5 shrink-0 sm:h-4 sm:w-4" />;
    if (accent === 'puppet' || accent === 'auditorium')
      return <Clapperboard className="h-2.5 w-2.5 shrink-0 sm:h-4 sm:w-4" />;
    if (accent === 'parking') return <Flag className="h-2.5 w-2.5 shrink-0 sm:h-4 sm:w-4" />;
    return <Building2 className="h-2.5 w-2.5 shrink-0 sm:h-4 sm:w-4" />;
  };

  return (
    <div
      className="relative h-full w-full overflow-hidden bg-sky-100 dark:bg-slate-950 select-none"
      data-testid="campus-3d-viewport"
      data-theme={theme}
      data-rendered-theme={renderedTheme}
      data-campus-ready={sceneReady ? 'true' : 'false'}
      data-gps-status={gpsStatus}
      data-gps-x={gpsProjection ? gpsProjection.local.x.toFixed(2) : ''}
      data-gps-z={gpsProjection ? gpsProjection.local.z.toFixed(2) : ''}
      data-gps-on-campus={gpsProjection ? String(gpsProjection.onCampus) : 'false'}
    >
      {/* Dedicated WebGL Mount Container */}
      <div ref={mountRef} className="absolute inset-0 h-full w-full" />

      {renderFallbackMessage && (
        <div className="absolute inset-0 z-10 flex items-center justify-center bg-sky-50 px-6 text-center text-sm text-slate-800 dark:bg-slate-950 dark:text-slate-200">
          {renderFallbackMessage}
        </div>
      )}

      {/* High-Visibility Clickable Map-Pin Item Markers (User Mode Only) + Live GPS "YOU" Pointer */}
      <div className="pointer-events-none absolute inset-0 overflow-hidden">
        {mode !== 'admin' &&
          identifierList.map((anchor) => {
            if (!anchor.label) return null;
            if (anchor.visibleForRouteModes && !anchor.visibleForRouteModes.includes(routeMode)) {
              return null;
            }
            const targetPlaceId = anchor.placeId ?? anchor.id;
            const isSelected =
              selectedPlaceId === targetPlaceId ||
              Boolean(selectedPlaceIds?.includes(targetPlaceId));
            return (
              <button
                key={anchor.id}
                type="button"
                ref={(el) => {
                  labelRefs.current[anchor.id] = el;
                }}
                onClick={() => onSelectPlace(targetPlaceId)}
                style={{ opacity: 0, left: 0, top: 0 }}
                aria-label={`Navigate to ${anchor.label}`}
                className="group absolute flex cursor-pointer flex-col items-center"
              >
                <span
                  className={`inline-flex items-center gap-1 whitespace-nowrap rounded-lg border px-1.5 py-0.5 text-[10px] font-extrabold tracking-tight transition-colors sm:gap-2 sm:rounded-xl sm:border-2 sm:px-3.5 sm:py-1.5 sm:text-[13px] ${getBadgeStyle(
                    anchor.accent,
                    isSelected,
                  )}`}
                >
                  {renderAccentIcon(anchor.accent)}
                  <span>{anchor.label}</span>
                </span>
                <span
                  className={`h-0 w-0 border-x-[5px] border-t-[6px] border-x-transparent sm:border-x-[8px] sm:border-t-[9px] ${getPointerStemColor(
                    anchor.accent,
                    isSelected,
                  )}`}
                />
              </button>
            );
          })}

        {mode === 'user' && (
          <div
            ref={gpsLabelRef}
            data-testid="gps-you-pointer"
            style={{ opacity: 0, left: 0, top: 0 }}
            className="absolute z-20 flex flex-col items-center"
          >
            {routeMode === 'red' ? (
              <>
                <span className="relative inline-flex items-center gap-1 rounded-full border-2 border-red-950 bg-red-600 px-2.5 py-0.5 text-[10px] font-black tracking-wide text-white shadow-[0_6px_22px_rgba(239,68,68,0.95)] ring-2 ring-rose-300 sm:px-3 sm:text-[11px] dark:border-red-950 dark:bg-red-500 dark:text-white dark:shadow-[0_0_24px_rgba(248,113,113,0.95)]">
                  <span className="pointer-events-none absolute -inset-1 animate-ping rounded-full bg-red-400/55" />
                  <LocateFixed className="relative h-3 w-3 shrink-0" />
                  <span className="relative">YOU · I am here</span>
                </span>
                <span className="h-0 w-0 border-x-[6px] border-t-[7px] border-x-transparent border-t-red-950" />
              </>
            ) : routeMode === 'blue' ? (
              <>
                <span className="relative inline-flex items-center gap-1 rounded-full border-2 border-blue-950 bg-blue-600 px-2.5 py-0.5 text-[10px] font-black tracking-wide text-white shadow-[0_6px_22px_rgba(37,99,235,0.95)] ring-2 ring-sky-300 sm:px-3 sm:text-[11px] dark:border-blue-950 dark:bg-blue-500 dark:text-white dark:shadow-[0_0_24px_rgba(56,189,248,0.95)]">
                  <span className="pointer-events-none absolute -inset-1 animate-ping rounded-full bg-blue-400/55" />
                  <LocateFixed className="relative h-3 w-3 shrink-0" />
                  <span className="relative">YOU · I am here</span>
                </span>
                <span className="h-0 w-0 border-x-[6px] border-t-[7px] border-x-transparent border-t-blue-950" />
              </>
            ) : (
              <>
                <span className="relative inline-flex items-center gap-1 rounded-full border-2 border-green-950 bg-green-500 px-2.5 py-0.5 text-[10px] font-black tracking-wide text-white shadow-[0_6px_22px_rgba(34,197,94,0.85)] ring-2 ring-green-300 sm:px-3 sm:text-[11px] dark:border-green-950 dark:bg-green-400 dark:text-green-950 dark:shadow-[0_0_22px_rgba(74,222,128,0.95)]">
                  <span className="pointer-events-none absolute -inset-1 animate-ping rounded-full bg-green-400/55" />
                  <LocateFixed className="relative h-3 w-3 shrink-0" />
                  <span className="relative">YOU · I am here</span>
                </span>
                <span className="h-0 w-0 border-x-[6px] border-t-[7px] border-x-transparent border-t-green-950" />
              </>
            )}
          </div>
        )}
      </div>
    </div>
  );
};
