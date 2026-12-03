import * as THREE from 'three';

export interface CampusTexturePack {
  lawnMap: THREE.CanvasTexture;
  lawnBump: THREE.CanvasTexture;
  paverMap: THREE.CanvasTexture;
  paverBump: THREE.CanvasTexture;
  cementMap: THREE.CanvasTexture;
  cementBump: THREE.CanvasTexture;
  heritageFacadeMap: THREE.CanvasTexture;
  heritageFacadeEmissive: THREE.CanvasTexture;
  modernFacadeMap: THREE.CanvasTexture;
  modernFacadeEmissive: THREE.CanvasTexture;
  terracottaMap: THREE.CanvasTexture;
  terracottaBump: THREE.CanvasTexture;
  pitchMap: THREE.CanvasTexture;
  courtMap: THREE.CanvasTexture;
  gateSignMap: THREE.CanvasTexture;
  stageBackdropMap: THREE.CanvasTexture;
  artGalleryMaps: THREE.CanvasTexture[];
  foodSignMap: THREE.CanvasTexture;
  thriftSignMap: THREE.CanvasTexture;
  simSignMap: THREE.CanvasTexture;
  yogaSignMap: THREE.CanvasTexture;
  aharaSignMap: THREE.CanvasTexture;
  darkRoomSignMap: THREE.CanvasTexture;
  liveMusicSignMap: THREE.CanvasTexture;
  puppetSignMap: THREE.CanvasTexture;
  auditoriumSignMap: THREE.CanvasTexture;
  redRegSignMap: THREE.CanvasTexture;
  solarPanelMap: THREE.CanvasTexture;
  personFigureMaps: THREE.CanvasTexture[];
  contactShadowMap: THREE.CanvasTexture;
  dispose: () => void;
}

function makeCanvas(w: number, h: number): [HTMLCanvasElement, CanvasRenderingContext2D] {
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('2D canvas context unavailable');
  return [canvas, ctx];
}

function configureTexture(
  canvas: HTMLCanvasElement,
  {
    colorSpace,
    repeatX = 1,
    repeatY = 1,
    anisotropy,
  }: {
    colorSpace: THREE.ColorSpace;
    repeatX?: number;
    repeatY?: number;
    anisotropy: number;
  },
): THREE.CanvasTexture {
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = colorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(repeatX, repeatY);
  tex.anisotropy = anisotropy;
  tex.needsUpdate = true;
  return tex;
}

export function createCampusTextures(maxAnisotropy: number): CampusTexturePack {
  const created: THREE.CanvasTexture[] = [];
  const track = (t: THREE.CanvasTexture) => {
    created.push(t);
    return t;
  };

  // 1. Lush campus grass + organic micro-variation (no grid tiling)
  const [lawnCanvas, lawnCtx] = makeCanvas(512, 512);
  lawnCtx.fillStyle = '#589756';
  lawnCtx.fillRect(0, 0, 512, 512);
  for (let i = 0; i < 4500; i++) {
    const x = (i * 137 + ((i * 29) % 53)) % 512;
    const y = (i * 251 + ((i * 61) % 79)) % 512;
    const r = 4 + (i % 9);
    const shade =
      i % 4 === 0
        ? 'rgba(104, 170, 96, 0.22)'
        : i % 4 === 1
          ? 'rgba(72, 134, 74, 0.2)'
          : i % 4 === 2
            ? 'rgba(92, 156, 88, 0.22)'
            : 'rgba(116, 178, 102, 0.16)';
    lawnCtx.fillStyle = shade;
    lawnCtx.beginPath();
    lawnCtx.arc(x, y, r, 0, Math.PI * 2);
    lawnCtx.fill();
  }
  const lawnMap = track(
    configureTexture(lawnCanvas, {
      colorSpace: THREE.SRGBColorSpace,
      repeatX: 16,
      repeatY: 16,
      anisotropy: maxAnisotropy,
    }),
  );

  const [lawnBumpCanvas, lawnBumpCtx] = makeCanvas(256, 256);
  lawnBumpCtx.fillStyle = '#808080';
  lawnBumpCtx.fillRect(0, 0, 256, 256);
  for (let i = 0; i < 2500; i++) {
    const x = (i * 41) % 256;
    const y = (i * 89) % 256;
    const v = 110 + ((i * 29) % 45);
    lawnBumpCtx.fillStyle = `rgb(${v},${v},${v})`;
    lawnBumpCtx.fillRect(x, y, 2, 3);
  }
  const lawnBump = track(
    configureTexture(lawnBumpCanvas, {
      colorSpace: THREE.NoColorSpace,
      repeatX: 16,
      repeatY: 16,
      anisotropy: maxAnisotropy,
    }),
  );

  // 2. Sandstone walkway pavers + grout bump
  const [paverCanvas, paverCtx] = makeCanvas(512, 512);
  const [paverBumpCanvas, paverBumpCtx] = makeCanvas(512, 512);
  paverCtx.fillStyle = '#c8beae';
  paverCtx.fillRect(0, 0, 512, 512);
  paverBumpCtx.fillStyle = '#404040';
  paverBumpCtx.fillRect(0, 0, 512, 512);

  const rows = 8;
  const cols = 4;
  const tileH = 512 / rows;
  const tileW = 512 / cols;
  for (let r = 0; r < rows; r++) {
    const offset = (r % 2) * (tileW * 0.5);
    for (let c = -1; c <= cols; c++) {
      const px = c * tileW + offset + 3;
      const py = r * tileH + 3;
      const pw = tileW - 6;
      const ph = tileH - 6;
      const delta = ((r * 7 + c * 13) & 15) - 7;
      paverCtx.fillStyle = `rgb(${224 + delta}, ${214 + delta}, ${196 + delta})`;
      paverCtx.fillRect(px, py, pw, ph);
      paverBumpCtx.fillStyle = `rgb(${215 + delta}, ${215 + delta}, ${215 + delta})`;
      paverBumpCtx.fillRect(px, py, pw, ph);
    }
  }
  const paverMap = track(
    configureTexture(paverCanvas, {
      colorSpace: THREE.SRGBColorSpace,
      repeatX: 1,
      repeatY: 1,
      anisotropy: maxAnisotropy,
    }),
  );
  const paverBump = track(
    configureTexture(paverBumpCanvas, {
      colorSpace: THREE.NoColorSpace,
      repeatX: 1,
      repeatY: 1,
      anisotropy: maxAnisotropy,
    }),
  );

  // 2b. Gray Brushed Concrete / Cemented Plaza Tiles + Bump
  const [cemCanvas, cemCtx] = makeCanvas(512, 512);
  const [cemBumpCanvas, cemBumpCtx] = makeCanvas(512, 512);
  cemCtx.fillStyle = '#737d8c';
  cemCtx.fillRect(0, 0, 512, 512);
  cemBumpCtx.fillStyle = '#909090';
  cemBumpCtx.fillRect(0, 0, 512, 512);
  for (let i = 0; i < 3600; i++) {
    const x = (i * 173 + ((i * 31) % 67)) % 512;
    const y = (i * 229 + ((i * 59) % 83)) % 512;
    const v = 104 + (i % 34);
    cemCtx.fillStyle = `rgba(${v},${v + 5},${v + 12},0.22)`;
    cemCtx.fillRect(x, y, 4 + (i % 5), 4 + (i % 5));
    const bv = 128 + ((i * 19) % 35);
    cemBumpCtx.fillStyle = `rgb(${bv},${bv},${bv})`;
    cemBumpCtx.fillRect(x, y, 3, 3);
  }
  cemCtx.strokeStyle = 'rgba(30, 41, 59, 0.42)';
  cemCtx.lineWidth = 4;
  cemBumpCtx.strokeStyle = '#383838';
  cemBumpCtx.lineWidth = 4;
  for (let g = 0; g <= 512; g += 128) {
    cemCtx.beginPath();
    cemCtx.moveTo(g, 0);
    cemCtx.lineTo(g, 512);
    cemCtx.moveTo(0, g);
    cemCtx.lineTo(512, g);
    cemCtx.stroke();
    cemBumpCtx.beginPath();
    cemBumpCtx.moveTo(g, 0);
    cemBumpCtx.lineTo(g, 512);
    cemBumpCtx.moveTo(0, g);
    cemBumpCtx.lineTo(512, g);
    cemBumpCtx.stroke();
  }
  const cementMap = track(
    configureTexture(cemCanvas, {
      colorSpace: THREE.SRGBColorSpace,
      repeatX: 4,
      repeatY: 3,
      anisotropy: maxAnisotropy,
    }),
  );
  const cementBump = track(
    configureTexture(cemBumpCanvas, {
      colorSpace: THREE.NoColorSpace,
      repeatX: 4,
      repeatY: 3,
      anisotropy: maxAnisotropy,
    }),
  );

  // 3. Heritage Academic Facade (Old Building, B, C, D) + Warm Night Window Glow
  const [herCanvas, herCtx] = makeCanvas(512, 256);
  const [herEmCanvas, herEmCtx] = makeCanvas(512, 256);
  herCtx.fillStyle = '#f3ede0';
  herCtx.fillRect(0, 0, 512, 256);
  herEmCtx.fillStyle = '#000000';
  herEmCtx.fillRect(0, 0, 512, 256);

  // Subtle horizontal cornice & plinth banding
  herCtx.fillStyle = '#dfd4c0';
  herCtx.fillRect(0, 0, 512, 16);
  herCtx.fillRect(0, 236, 512, 20);

  const winCols = 6;
  const winW = 46;
  const winH = 128;
  const spacing = 512 / winCols;
  for (let i = 0; i < winCols; i++) {
    const wx = i * spacing + (spacing - winW) / 2;
    const wy = 56;
    // Outer stone frame
    herCtx.fillStyle = '#d5c7b2';
    herCtx.fillRect(wx - 5, wy - 5, winW + 10, winH + 12);
    // Sill
    herCtx.fillStyle = '#c4b399';
    herCtx.fillRect(wx - 8, wy + winH + 2, winW + 16, 8);
    // Dark glass interior (daytime)
    herCtx.fillStyle = '#2c4159';
    herCtx.fillRect(wx, wy, winW, winH);
    // Mullions
    herCtx.fillStyle = '#f1ebe0';
    herCtx.fillRect(wx + winW / 2 - 2, wy, 4, winH);
    herCtx.fillRect(wx, wy + winH / 2 - 2, winW, 4);

    // Night emissive glow (some bays softly brighter than others)
    const lit = (i * 5 + 3) % 7 !== 0;
    if (lit) {
      const grad = herEmCtx.createLinearGradient(wx, wy, wx, wy + winH);
      grad.addColorStop(0, '#ffd480');
      grad.addColorStop(1, '#f59e0b');
      herEmCtx.fillStyle = grad;
      herEmCtx.fillRect(wx + 2, wy + 2, winW - 4, winH - 4);
      herEmCtx.fillStyle = '#1f1406';
      herEmCtx.fillRect(wx + winW / 2 - 2, wy, 4, winH);
      herEmCtx.fillRect(wx, wy + winH / 2 - 2, winW, 4);
    }
  }
  const heritageFacadeMap = track(
    configureTexture(herCanvas, {
      colorSpace: THREE.SRGBColorSpace,
      repeatX: 2,
      repeatY: 1,
      anisotropy: maxAnisotropy,
    }),
  );
  const heritageFacadeEmissive = track(
    configureTexture(herEmCanvas, {
      colorSpace: THREE.SRGBColorSpace,
      repeatX: 2,
      repeatY: 1,
      anisotropy: maxAnisotropy,
    }),
  );

  // 4. Modern Academic Facade (New Building G) + Cool-Warm Night Glow
  const [modCanvas, modCtx] = makeCanvas(512, 256);
  const [modEmCanvas, modEmCtx] = makeCanvas(512, 256);
  modCtx.fillStyle = '#e7edf3';
  modCtx.fillRect(0, 0, 512, 256);
  modEmCtx.fillStyle = '#000000';
  modEmCtx.fillRect(0, 0, 512, 256);
  // Concrete slab lines
  modCtx.fillStyle = '#cbd5e1';
  modCtx.fillRect(0, 0, 512, 22);
  modCtx.fillRect(0, 230, 512, 26);

  const modCols = 5;
  const modSpacing = 512 / modCols;
  for (let i = 0; i < modCols; i++) {
    const gx = i * modSpacing + 10;
    const gy = 36;
    const gw = modSpacing - 20;
    const gh = 176;
    modCtx.fillStyle = '#334155';
    modCtx.fillRect(gx - 3, gy - 3, gw + 6, gh + 6);
    const skyGrad = modCtx.createLinearGradient(gx, gy, gx, gy + gh);
    skyGrad.addColorStop(0, '#5a82a6');
    skyGrad.addColorStop(1, '#314e6b');
    modCtx.fillStyle = skyGrad;
    modCtx.fillRect(gx, gy, gw, gh);
    modCtx.fillStyle = '#94a3b8';
    modCtx.fillRect(gx + gw / 2 - 1.5, gy, 3, gh);

    if (i !== 2) {
      const emGrad = modEmCtx.createLinearGradient(gx, gy, gx, gy + gh);
      emGrad.addColorStop(0, '#fde68a');
      emGrad.addColorStop(1, '#fbbf24');
      modEmCtx.fillStyle = emGrad;
      modEmCtx.fillRect(gx + 2, gy + 2, gw - 4, gh - 4);
      modEmCtx.fillStyle = '#18202c';
      modEmCtx.fillRect(gx + gw / 2 - 1.5, gy, 3, gh);
    }
  }
  const modernFacadeMap = track(
    configureTexture(modCanvas, {
      colorSpace: THREE.SRGBColorSpace,
      repeatX: 2,
      repeatY: 1,
      anisotropy: maxAnisotropy,
    }),
  );
  const modernFacadeEmissive = track(
    configureTexture(modEmCanvas, {
      colorSpace: THREE.SRGBColorSpace,
      repeatX: 2,
      repeatY: 1,
      anisotropy: maxAnisotropy,
    }),
  );

  // 5. Terracotta Roof Tiles + Bump
  const [roofCanvas, roofCtx] = makeCanvas(256, 256);
  const [roofBumpCanvas, roofBumpCtx] = makeCanvas(256, 256);
  roofCtx.fillStyle = '#b95541';
  roofCtx.fillRect(0, 0, 256, 256);
  roofBumpCtx.fillStyle = '#808080';
  roofBumpCtx.fillRect(0, 0, 256, 256);
  for (let y = 0; y < 256; y += 16) {
    roofCtx.fillStyle = y % 32 === 0 ? '#a64534' : '#c6614c';
    roofCtx.fillRect(0, y, 256, 13);
    roofCtx.fillStyle = '#7e2f23';
    roofCtx.fillRect(0, y + 13, 256, 3);
    roofBumpCtx.fillStyle = '#d4d4d4';
    roofBumpCtx.fillRect(0, y, 256, 12);
    roofBumpCtx.fillStyle = '#383838';
    roofBumpCtx.fillRect(0, y + 12, 256, 4);
  }
  for (let x = 0; x < 256; x += 24) {
    roofCtx.fillStyle = 'rgba(70, 22, 16, 0.25)';
    roofCtx.fillRect(x, 0, 2, 256);
    roofBumpCtx.fillStyle = '#505050';
    roofBumpCtx.fillRect(x, 0, 2, 256);
  }
  const terracottaMap = track(
    configureTexture(roofCanvas, {
      colorSpace: THREE.SRGBColorSpace,
      repeatX: 4,
      repeatY: 3,
      anisotropy: maxAnisotropy,
    }),
  );
  const terracottaBump = track(
    configureTexture(roofBumpCanvas, {
      colorSpace: THREE.NoColorSpace,
      repeatX: 4,
      repeatY: 3,
      anisotropy: maxAnisotropy,
    }),
  );

  // 6. Football Field Turf + Crisp Satellite-Matched Lines (West-East goal boxes, N-S halfway line)
  const [pitchCanvas, pitchCtx] = makeCanvas(1024, 1024);
  const stripes = 12;
  const stripeW = 1024 / stripes;
  for (let s = 0; s < stripes; s++) {
    pitchCtx.fillStyle = s % 2 === 0 ? '#2f8f46' : '#3ca153';
    pitchCtx.fillRect(s * stripeW, 0, stripeW, 1024);
  }
  pitchCtx.strokeStyle = 'rgba(255, 255, 255, 0.94)';
  pitchCtx.lineWidth = 8;
  const pad = 42;
  pitchCtx.strokeRect(pad, pad, 1024 - pad * 2, 1024 - pad * 2);
  // Halfway line (North-South)
  pitchCtx.beginPath();
  pitchCtx.moveTo(512, pad);
  pitchCtx.lineTo(512, 1024 - pad);
  pitchCtx.stroke();
  // Center circle
  pitchCtx.beginPath();
  pitchCtx.arc(512, 512, 118, 0, Math.PI * 2);
  pitchCtx.stroke();
  pitchCtx.fillStyle = '#ffffff';
  pitchCtx.beginPath();
  pitchCtx.arc(512, 512, 9, 0, Math.PI * 2);
  pitchCtx.fill();
  // West & East Penalty boxes
  pitchCtx.strokeRect(pad, 512 - 220, 145, 440);
  pitchCtx.strokeRect(pad, 512 - 110, 58, 220);
  pitchCtx.strokeRect(1024 - pad - 145, 512 - 220, 145, 440);
  pitchCtx.strokeRect(1024 - pad - 58, 512 - 110, 58, 220);
  const pitchMap = track(
    configureTexture(pitchCanvas, {
      colorSpace: THREE.SRGBColorSpace,
      anisotropy: maxAnisotropy,
    }),
  );

  // 7. Basketball Court Markings
  const [courtCanvas, courtCtx] = makeCanvas(1024, 512);
  courtCtx.fillStyle = '#bf5a3f';
  courtCtx.fillRect(0, 0, 1024, 512);
  // Outer blue border apron
  courtCtx.fillStyle = '#2d5b7b';
  courtCtx.fillRect(0, 0, 1024, 34);
  courtCtx.fillRect(0, 478, 1024, 34);
  courtCtx.fillRect(0, 0, 38, 512);
  courtCtx.fillRect(986, 0, 38, 512);
  // Key areas
  courtCtx.fillStyle = '#32678b';
  courtCtx.fillRect(38, 178, 180, 156);
  courtCtx.fillRect(806, 178, 180, 156);
  // Court lines
  courtCtx.strokeStyle = '#f8fafc';
  courtCtx.lineWidth = 6;
  courtCtx.strokeRect(38, 34, 948, 444);
  courtCtx.beginPath();
  courtCtx.moveTo(512, 34);
  courtCtx.lineTo(512, 478);
  courtCtx.stroke();
  courtCtx.beginPath();
  courtCtx.arc(512, 256, 62, 0, Math.PI * 2);
  courtCtx.stroke();
  // Left & Right 3-pt arcs & keys
  courtCtx.strokeRect(38, 178, 180, 156);
  courtCtx.beginPath();
  courtCtx.arc(105, 256, 175, -Math.PI * 0.44, Math.PI * 0.44);
  courtCtx.stroke();
  courtCtx.strokeRect(806, 178, 180, 156);
  courtCtx.beginPath();
  courtCtx.arc(919, 256, 175, Math.PI * 0.56, Math.PI * 1.44);
  courtCtx.stroke();
  const courtMap = track(
    configureTexture(courtCanvas, {
      colorSpace: THREE.SRGBColorSpace,
      anisotropy: maxAnisotropy,
    }),
  );

  // 8. Main Gate Banner Texture
  const [gateCanvas, gateCtx] = makeCanvas(1024, 256);
  gateCtx.fillStyle = '#1e293b';
  gateCtx.fillRect(0, 0, 1024, 256);
  gateCtx.strokeStyle = '#d97706';
  gateCtx.lineWidth = 10;
  gateCtx.strokeRect(14, 14, 996, 228);
  gateCtx.fillStyle = '#fbbf24';
  gateCtx.font = 'bold 54px Georgia, serif';
  gateCtx.textAlign = 'center';
  gateCtx.fillText('SANSKRITI THE GURUKUL', 512, 122);
  gateCtx.fillStyle = '#f1f5f9';
  gateCtx.font = '600 28px system-ui, sans-serif';
  gateCtx.fillText('ESTD 2003  ·  GUWAHATI', 512, 186);
  const gateSignMap = track(
    configureTexture(gateCanvas, {
      colorSpace: THREE.SRGBColorSpace,
      anisotropy: maxAnisotropy,
    }),
  );

  // 9. Zephyr 2026 Ensemble Festival Main Stage Backdrop LED Wall Texture
  const [stageCanvas, stageCtx] = makeCanvas(1024, 512);
  const stGrad = stageCtx.createLinearGradient(0, 0, 1024, 512);
  stGrad.addColorStop(0, '#0f0a2c');
  stGrad.addColorStop(0.5, '#2e1065');
  stGrad.addColorStop(1, '#581c87');
  stageCtx.fillStyle = stGrad;
  stageCtx.fillRect(0, 0, 1024, 512);

  // Diagonal concert light sweeps
  stageCtx.save();
  const beamLeft = stageCtx.createLinearGradient(140, 0, 420, 512);
  beamLeft.addColorStop(0, 'rgba(56, 189, 248, 0.34)');
  beamLeft.addColorStop(1, 'rgba(56, 189, 248, 0.0)');
  stageCtx.fillStyle = beamLeft;
  stageCtx.beginPath();
  stageCtx.moveTo(80, 0);
  stageCtx.lineTo(240, 0);
  stageCtx.lineTo(520, 512);
  stageCtx.lineTo(250, 512);
  stageCtx.closePath();
  stageCtx.fill();

  const beamRight = stageCtx.createLinearGradient(884, 0, 604, 512);
  beamRight.addColorStop(0, 'rgba(232, 121, 249, 0.34)');
  beamRight.addColorStop(1, 'rgba(232, 121, 249, 0.0)');
  stageCtx.fillStyle = beamRight;
  stageCtx.beginPath();
  stageCtx.moveTo(784, 0);
  stageCtx.lineTo(944, 0);
  stageCtx.lineTo(774, 512);
  stageCtx.lineTo(504, 512);
  stageCtx.closePath();
  stageCtx.fill();
  stageCtx.restore();

  // Subtle LED equalizer silhouette along bottom edge
  for (let b = 0; b < 32; b++) {
    const bh = 36 + Math.abs(Math.sin(b * 0.55)) * 88;
    stageCtx.fillStyle = b % 2 === 0 ? 'rgba(251, 191, 36, 0.28)' : 'rgba(56, 189, 248, 0.26)';
    stageCtx.fillRect(38 + b * 30, 478 - bh, 18, bh);
  }

  stageCtx.strokeStyle = '#f59e0b';
  stageCtx.lineWidth = 12;
  stageCtx.strokeRect(18, 18, 988, 476);
  stageCtx.fillStyle = '#fef3c7';
  stageCtx.font = 'bold 92px Georgia, serif';
  stageCtx.textAlign = 'center';
  stageCtx.fillText('ZEPHYR 2026', 512, 212);
  stageCtx.fillStyle = '#fbbf24';
  stageCtx.font = 'bold 46px system-ui, sans-serif';
  stageCtx.fillText('MIME SHOW  ·  MAIN STAGE', 512, 298);
  stageCtx.fillStyle = '#e0f2fe';
  stageCtx.font = '600 24px system-ui, sans-serif';
  stageCtx.fillText('SANSKRITI THE GURUKUL  ·  FOOTBALL GROUND', 512, 362);
  const stageBackdropMap = track(
    configureTexture(stageCanvas, {
      colorSpace: THREE.SRGBColorSpace,
      anisotropy: maxAnisotropy,
    }),
  );

  // 10. Open-Air Art Gallery Canvas Paintings (3 expressive motifs)
  const artGalleryMaps: THREE.CanvasTexture[] = [0, 1, 2].map((variant) => {
    const [artCanvas, artCtx] = makeCanvas(256, 256);
    const bg = artCtx.createLinearGradient(0, 0, 256, 256);
    if (variant === 0) {
      bg.addColorStop(0, '#f97316');
      bg.addColorStop(0.5, '#facc15');
      bg.addColorStop(1, '#1d4ed8');
    } else if (variant === 1) {
      bg.addColorStop(0, '#0f766e');
      bg.addColorStop(0.5, '#34d399');
      bg.addColorStop(1, '#1e3a8a');
    } else {
      bg.addColorStop(0, '#be185d');
      bg.addColorStop(0.5, '#fb7185');
      bg.addColorStop(1, '#4c1d95');
    }
    artCtx.fillStyle = bg;
    artCtx.fillRect(0, 0, 256, 256);
    artCtx.fillStyle = 'rgba(255,255,255,0.85)';
    artCtx.beginPath();
    artCtx.arc(128, 96, 42, 0, Math.PI * 2);
    artCtx.fill();
    artCtx.fillStyle = 'rgba(15,23,42,0.55)';
    artCtx.beginPath();
    artCtx.moveTo(0, 256);
    artCtx.lineTo(84, 152);
    artCtx.lineTo(164, 198);
    artCtx.lineTo(256, 134);
    artCtx.lineTo(256, 256);
    artCtx.closePath();
    artCtx.fill();
    artCtx.strokeStyle = '#78350f';
    artCtx.lineWidth = 14;
    artCtx.strokeRect(7, 7, 242, 242);
    return track(
      configureTexture(artCanvas, {
        colorSpace: THREE.SRGBColorSpace,
        anisotropy: maxAnisotropy,
      }),
    );
  });

  // 11. Food Stalls / Food Truck Signboard Texture
  const [foodCanvas, foodCtx] = makeCanvas(512, 192);
  foodCtx.fillStyle = '#0f172a';
  foodCtx.fillRect(0, 0, 512, 192);
  foodCtx.strokeStyle = '#f97316';
  foodCtx.lineWidth = 8;
  foodCtx.strokeRect(10, 10, 492, 172);
  foodCtx.fillStyle = '#fed7aa';
  foodCtx.font = 'bold 46px system-ui, sans-serif';
  foodCtx.textAlign = 'center';
  foodCtx.fillText('FOOD COURT · STALLS', 256, 94);
  foodCtx.fillStyle = '#fb923c';
  foodCtx.font = '600 24px system-ui, sans-serif';
  foodCtx.fillText('SNACKS · BEVERAGES · TREATS', 256, 144);
  const foodSignMap = track(
    configureTexture(foodCanvas, {
      colorSpace: THREE.SRGBColorSpace,
      anisotropy: maxAnisotropy,
    }),
  );

  // 11b. Thrift Store Signboard
  const [thriftCanvas, thriftCtx] = makeCanvas(512, 192);
  thriftCtx.fillStyle = '#0f172a';
  thriftCtx.fillRect(0, 0, 512, 192);
  thriftCtx.strokeStyle = '#14b8a6';
  thriftCtx.lineWidth = 8;
  thriftCtx.strokeRect(10, 10, 492, 172);
  thriftCtx.fillStyle = '#ccfbf1';
  thriftCtx.font = 'bold 48px system-ui, sans-serif';
  thriftCtx.textAlign = 'center';
  thriftCtx.fillText('THRIFT STORE', 256, 94);
  thriftCtx.fillStyle = '#2dd4bf';
  thriftCtx.font = '600 22px system-ui, sans-serif';
  thriftCtx.fillText('ZEPHYR 2026 · BASKETBALL COURT', 256, 144);
  const thriftSignMap = track(
    configureTexture(thriftCanvas, {
      colorSpace: THREE.SRGBColorSpace,
      anisotropy: maxAnisotropy,
    }),
  );

  // 11c. Simulation Area Signboard (Simulation Area only — zero Food Stalls)
  const [simCanvas, simCtx] = makeCanvas(512, 192);
  simCtx.fillStyle = '#0f172a';
  simCtx.fillRect(0, 0, 512, 192);
  simCtx.strokeStyle = '#818cf8';
  simCtx.lineWidth = 8;
  simCtx.strokeRect(10, 10, 492, 172);
  simCtx.fillStyle = '#e0e7ff';
  simCtx.font = 'bold 44px system-ui, sans-serif';
  simCtx.textAlign = 'center';
  simCtx.fillText('SIMULATION AREA', 256, 94);
  simCtx.fillStyle = '#a5b4fc';
  simCtx.font = '600 22px system-ui, sans-serif';
  simCtx.fillText('INTERACTIVE ZONE · GRAY PLAZA', 256, 144);
  const simSignMap = track(
    configureTexture(simCanvas, {
      colorSpace: THREE.SRGBColorSpace,
      anisotropy: maxAnisotropy,
    }),
  );

  // 11d. Registration Desk (Yoga Pavilion) Signboard
  const [yogaCanvas, yogaCtx] = makeCanvas(512, 160);
  yogaCtx.fillStyle = '#1c1917';
  yogaCtx.fillRect(0, 0, 512, 160);
  yogaCtx.strokeStyle = '#f59e0b';
  yogaCtx.lineWidth = 8;
  yogaCtx.strokeRect(10, 10, 492, 140);
  yogaCtx.fillStyle = '#fef3c7';
  yogaCtx.font = 'bold 40px Georgia, serif';
  yogaCtx.textAlign = 'center';
  yogaCtx.fillText('REGISTRATION DESK', 256, 80);
  yogaCtx.fillStyle = '#fbbf24';
  yogaCtx.font = '600 22px system-ui, sans-serif';
  yogaCtx.fillText('YOGA PAVILION · CHECK-IN', 256, 124);
  const yogaSignMap = track(
    configureTexture(yogaCanvas, {
      colorSpace: THREE.SRGBColorSpace,
      anisotropy: maxAnisotropy,
    }),
  );

  // 11e. Ahara Dining Hall Signboard
  const [aharaCanvas, aharaCtx] = makeCanvas(512, 160);
  aharaCtx.fillStyle = '#0f172a';
  aharaCtx.fillRect(0, 0, 512, 160);
  aharaCtx.strokeStyle = '#fb923c';
  aharaCtx.lineWidth = 8;
  aharaCtx.strokeRect(10, 10, 492, 140);
  aharaCtx.fillStyle = '#fff7ed';
  aharaCtx.font = 'bold 52px Georgia, serif';
  aharaCtx.textAlign = 'center';
  aharaCtx.fillText('AHARA', 256, 82);
  aharaCtx.fillStyle = '#fdba74';
  aharaCtx.font = '600 22px system-ui, sans-serif';
  aharaCtx.fillText('DINING & REFRESHMENTS', 256, 126);
  const aharaSignMap = track(
    configureTexture(aharaCanvas, {
      colorSpace: THREE.SRGBColorSpace,
      anisotropy: maxAnisotropy,
    }),
  );

  // 11e-2. Dark Room Signboard (Long Wing Next to New Academic Block)
  const [darkCanvas, darkCtx] = makeCanvas(512, 160);
  darkCtx.fillStyle = '#090d1f';
  darkCtx.fillRect(0, 0, 512, 160);
  darkCtx.strokeStyle = '#6366f1';
  darkCtx.lineWidth = 8;
  darkCtx.strokeRect(10, 10, 492, 140);
  darkCtx.fillStyle = '#e0e7ff';
  darkCtx.font = 'bold 52px system-ui, sans-serif';
  darkCtx.textAlign = 'center';
  darkCtx.fillText('DARK ROOM', 256, 82);
  darkCtx.fillStyle = '#a5b4fc';
  darkCtx.font = '600 22px system-ui, sans-serif';
  darkCtx.fillText('SENSORY EXPERIENCE · BLOCK C', 256, 126);
  const darkRoomSignMap = track(
    configureTexture(darkCanvas, {
      colorSpace: THREE.SRGBColorSpace,
      anisotropy: maxAnisotropy,
    }),
  );

  // 11e-3. Live Music Signboard (East Gray Plaza)
  const [liveCanvas, liveCtx] = makeCanvas(512, 192);
  liveCtx.fillStyle = '#180c24';
  liveCtx.fillRect(0, 0, 512, 192);
  liveCtx.strokeStyle = '#f43f5e';
  liveCtx.lineWidth = 8;
  liveCtx.strokeRect(10, 10, 492, 172);
  liveCtx.fillStyle = '#ffe4e6';
  liveCtx.font = 'bold 50px system-ui, sans-serif';
  liveCtx.textAlign = 'center';
  liveCtx.fillText('LIVE MUSIC', 256, 94);
  liveCtx.fillStyle = '#fb7185';
  liveCtx.font = '600 22px system-ui, sans-serif';
  liveCtx.fillText('ACOUSTIC STAGE · GRAY PLAZA', 256, 144);
  const liveMusicSignMap = track(
    configureTexture(liveCanvas, {
      colorSpace: THREE.SRGBColorSpace,
      anisotropy: maxAnisotropy,
    }),
  );

  // 11e-4. Puppet Show Elevated Platform Signboard (Old Block Courtyard)
  const [puppetCanvas, puppetCtx] = makeCanvas(512, 192);
  puppetCtx.fillStyle = '#2a0a12';
  puppetCtx.fillRect(0, 0, 512, 192);
  puppetCtx.strokeStyle = '#f59e0b';
  puppetCtx.lineWidth = 8;
  puppetCtx.strokeRect(10, 10, 492, 172);
  puppetCtx.fillStyle = '#fef3c7';
  puppetCtx.font = 'bold 48px Georgia, serif';
  puppetCtx.textAlign = 'center';
  puppetCtx.fillText('PUPPET SHOW', 256, 94);
  puppetCtx.fillStyle = '#fda4af';
  puppetCtx.font = '600 21px system-ui, sans-serif';
  puppetCtx.fillText('ELEVATED COURTYARD PLATFORM', 256, 144);
  const puppetSignMap = track(
    configureTexture(puppetCanvas, {
      colorSpace: THREE.SRGBColorSpace,
      anisotropy: maxAnisotropy,
    }),
  );

  // 11e-5. Auditorium Signboard (Auditorium Wing East Entrance)
  const [audCanvas, audCtx] = makeCanvas(512, 192);
  audCtx.fillStyle = '#1e1b4b';
  audCtx.fillRect(0, 0, 512, 192);
  audCtx.strokeStyle = '#a855f7';
  audCtx.lineWidth = 8;
  audCtx.strokeRect(10, 10, 492, 172);
  audCtx.fillStyle = '#f3e8ff';
  audCtx.font = 'bold 50px Georgia, serif';
  audCtx.textAlign = 'center';
  audCtx.fillText('STAGE SHOW', 256, 94);
  audCtx.fillStyle = '#d8b4fe';
  audCtx.font = '600 22px system-ui, sans-serif';
  audCtx.fillText('MAIN HALL · ZEPHYR 2026', 256, 144);
  const auditoriumSignMap = track(
    configureTexture(audCanvas, {
      colorSpace: THREE.SRGBColorSpace,
      anisotropy: maxAnisotropy,
    }),
  );

  // 11f. Group B Red Registration Desk Signboard (Old-New Pathway in front of Simulation Area)
  const [redRegCanvas, redRegCtx] = makeCanvas(512, 192);
  redRegCtx.fillStyle = '#290a0d';
  redRegCtx.fillRect(0, 0, 512, 192);
  redRegCtx.strokeStyle = '#ef4444';
  redRegCtx.lineWidth = 8;
  redRegCtx.strokeRect(10, 10, 492, 172);
  redRegCtx.fillStyle = '#fff1f2';
  redRegCtx.font = 'bold 42px Georgia, serif';
  redRegCtx.textAlign = 'center';
  redRegCtx.fillText('REGISTRATION', 256, 88);
  redRegCtx.fillStyle = '#fca5a5';
  redRegCtx.font = '600 21px system-ui, sans-serif';
  redRegCtx.fillText('GROUP B (RED) · SIMULATION FRONT', 256, 142);
  const redRegSignMap = track(
    configureTexture(redRegCanvas, {
      colorSpace: THREE.SRGBColorSpace,
      anisotropy: maxAnisotropy,
    }),
  );

  // 11f. Monocrystalline Photovoltaic Solar Panel Texture
  const [solarCanvas, solarCtx] = makeCanvas(512, 256);
  solarCtx.fillStyle = '#cbd5e1'; // brushed aluminum outer frame
  solarCtx.fillRect(0, 0, 512, 256);
  solarCtx.fillStyle = '#061332'; // deep sapphire silicon wafer base
  solarCtx.fillRect(8, 8, 496, 240);
  // Subtle diagonal glass highlight sheen
  const solGrad = solarCtx.createLinearGradient(0, 0, 512, 256);
  solGrad.addColorStop(0, 'rgba(56, 189, 248, 0.22)');
  solGrad.addColorStop(0.45, 'rgba(15, 23, 42, 0.0)');
  solGrad.addColorStop(1, 'rgba(147, 197, 253, 0.16)');
  solarCtx.fillStyle = solGrad;
  solarCtx.fillRect(8, 8, 496, 240);
  // Silicon cell grid (10 columns x 5 rows)
  const cellCols = 10;
  const cellRows = 5;
  const cellW = 496 / cellCols;
  const cellH = 240 / cellRows;
  solarCtx.strokeStyle = 'rgba(148, 163, 184, 0.72)';
  solarCtx.lineWidth = 2;
  for (let c = 0; c <= cellCols; c++) {
    const x = 8 + c * cellW;
    solarCtx.beginPath();
    solarCtx.moveTo(x, 8);
    solarCtx.lineTo(x, 248);
    solarCtx.stroke();
    // Fine silver busbars inside each cell
    if (c < cellCols) {
      solarCtx.fillStyle = 'rgba(226, 232, 240, 0.32)';
      solarCtx.fillRect(x + cellW * 0.33, 8, 1, 240);
      solarCtx.fillRect(x + cellW * 0.66, 8, 1, 240);
    }
  }
  for (let r = 0; r <= cellRows; r++) {
    const y = 8 + r * cellH;
    solarCtx.beginPath();
    solarCtx.moveTo(8, y);
    solarCtx.lineTo(504, y);
    solarCtx.stroke();
  }
  const solarPanelMap = track(
    configureTexture(solarCanvas, {
      colorSpace: THREE.SRGBColorSpace,
      anisotropy: maxAnisotropy,
    }),
  );

  // 11g. 2D Realistic Human Figure Silhouettes (Luminous White/Ice 2D Sprites on 3D Campus)
  const personFigureMaps: THREE.CanvasTexture[] = [0, 1, 2].map((pose) => {
    const [pCanvas, pCtx] = makeCanvas(128, 256);
    pCtx.clearRect(0, 0, 128, 256);

    // Subtle ground contact oval shadow
    const gGrad = pCtx.createRadialGradient(64, 244, 2, 64, 244, 30);
    gGrad.addColorStop(0, 'rgba(2, 6, 23, 0.72)');
    gGrad.addColorStop(1, 'rgba(2, 6, 23, 0)');
    pCtx.fillStyle = gGrad;
    pCtx.beginPath();
    pCtx.ellipse(64, 244, 28, 8, 0, 0, Math.PI * 2);
    pCtx.fill();

    // Clean luminous white 2D human figure silhouette with dark edge outline for crisp night readability
    pCtx.lineJoin = 'round';
    pCtx.lineCap = 'round';
    pCtx.fillStyle = '#f8fafc';
    pCtx.strokeStyle = 'rgba(15, 23, 42, 0.88)';
    pCtx.lineWidth = 4;

    // Head
    pCtx.beginPath();
    pCtx.arc(64, 36, 16, 0, Math.PI * 2);
    pCtx.fill();
    pCtx.stroke();

    // Torso (natural human silhouette taper)
    pCtx.beginPath();
    pCtx.moveTo(44, 62);
    pCtx.quadraticCurveTo(64, 54, 84, 62);
    pCtx.lineTo(79, 142);
    pCtx.lineTo(49, 142);
    pCtx.closePath();
    pCtx.fill();
    pCtx.stroke();

    // Arms (varied natural poses: standing, walking, pointing/looking)
    pCtx.lineWidth = 11;
    pCtx.strokeStyle = 'rgba(15, 23, 42, 0.88)';
    pCtx.beginPath();
    if (pose === 0) {
      pCtx.moveTo(44, 68);
      pCtx.lineTo(31, 128);
      pCtx.moveTo(84, 68);
      pCtx.lineTo(97, 128);
    } else if (pose === 1) {
      pCtx.moveTo(44, 68);
      pCtx.lineTo(28, 122);
      pCtx.moveTo(84, 68);
      pCtx.lineTo(103, 108);
    } else {
      pCtx.moveTo(44, 68);
      pCtx.lineTo(34, 130);
      pCtx.moveTo(84, 68);
      pCtx.lineTo(92, 132);
    }
    pCtx.stroke();

    pCtx.lineWidth = 7.5;
    pCtx.strokeStyle = '#f8fafc';
    pCtx.stroke();

    // Legs (natural stance / gentle stride)
    pCtx.lineWidth = 14;
    pCtx.strokeStyle = 'rgba(15, 23, 42, 0.88)';
    pCtx.beginPath();
    if (pose === 1) {
      pCtx.moveTo(55, 140);
      pCtx.lineTo(42, 236);
      pCtx.moveTo(73, 140);
      pCtx.lineTo(88, 234);
    } else {
      pCtx.moveTo(55, 140);
      pCtx.lineTo(50, 238);
      pCtx.moveTo(73, 140);
      pCtx.lineTo(78, 238);
    }
    pCtx.stroke();

    pCtx.lineWidth = 10;
    pCtx.strokeStyle = '#f8fafc';
    pCtx.stroke();

    return track(
      configureTexture(pCanvas, {
        colorSpace: THREE.SRGBColorSpace,
        anisotropy: 2,
      }),
    );
  });

  // 12. Soft Radial Contact Shadow Disc
  const [shCanvas, shCtx] = makeCanvas(128, 128);
  const shGrad = shCtx.createRadialGradient(64, 64, 8, 64, 64, 62);
  shGrad.addColorStop(0, 'rgba(15, 23, 42, 0.55)');
  shGrad.addColorStop(0.6, 'rgba(15, 23, 42, 0.2)');
  shGrad.addColorStop(1, 'rgba(15, 23, 42, 0)');
  shCtx.fillStyle = shGrad;
  shCtx.fillRect(0, 0, 128, 128);
  const contactShadowMap = track(
    configureTexture(shCanvas, {
      colorSpace: THREE.SRGBColorSpace,
      anisotropy: 1,
    }),
  );

  return {
    lawnMap,
    lawnBump,
    paverMap,
    paverBump,
    cementMap,
    cementBump,
    heritageFacadeMap,
    heritageFacadeEmissive,
    modernFacadeMap,
    modernFacadeEmissive,
    terracottaMap,
    terracottaBump,
    pitchMap,
    courtMap,
    gateSignMap,
    stageBackdropMap,
    artGalleryMaps,
    foodSignMap,
    thriftSignMap,
    simSignMap,
    yogaSignMap,
    aharaSignMap,
    darkRoomSignMap,
    liveMusicSignMap,
    puppetSignMap,
    auditoriumSignMap,
    redRegSignMap,
    solarPanelMap,
    personFigureMaps,
    contactShadowMap,
    dispose: () => {
      created.forEach((t) => t.dispose());
    },
  };
}
