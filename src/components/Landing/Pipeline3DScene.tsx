import { useEffect, useRef, useState } from "react";
import * as THREE from "three";
import { RoomEnvironment } from "three/examples/jsm/environments/RoomEnvironment.js";

export type PipelineStep = 0 | 1 | 2 | 3;

interface Pipeline3DSceneProps {
  activeStep: PipelineStep;
  onSelectStep: (step: PipelineStep) => void;
}

interface StepMeta {
  step: 1 | 2 | 3;
  title: string;
  description: string;
}

const STEP_META: Record<1 | 2 | 3, StepMeta> = {
  1: {
    step: 1,
    title: "Carrega a música",
    description: "Seleciona um áudio ou vídeo e o visualizador reage em tempo real.",
  },
  2: {
    step: 2,
    title: "Ajusta o efeito",
    description: "Escolhe estilos, cores e intensidade para o resultado ficar à tua maneira.",
  },
  3: {
    step: 3,
    title: "Exporta e publica",
    description: "Exporta o vídeo e envia para o TikTok como rascunho ou diretamente.",
  },
};

// Reusable math helpers (zero GC allocations in animation loop)
const _vecA = new THREE.Vector3();
const _vecB = new THREE.Vector3();
const _vecC = new THREE.Vector3();
const _tangent = new THREE.Vector3();
const _quat = new THREE.Quaternion();
const _scale = new THREE.Vector3();
const _mat4 = new THREE.Matrix4();
const _up = new THREE.Vector3(0, 1, 0);
const _xAxis = new THREE.Vector3(1, 0, 0);
const _projVec = new THREE.Vector3();
const _camDir = new THREE.Vector3();
const _dragPlane = new THREE.Plane();
const _dragHit = new THREE.Vector3();
const _dragGrabOffset = new THREE.Vector3();
const _boundHitA = new THREE.Vector3();
const _boundHitB = new THREE.Vector3();
const _boundRaycaster = new THREE.Raycaster();
const _ndcCorner = new THREE.Vector2();
const _port1Out = new THREE.Vector3();
const _port2In = new THREE.Vector3();
const _port2Out = new THREE.Vector3();
const _port3In = new THREE.Vector3();
const _prevPort1Out = new THREE.Vector3(999, 999, 999);
const _prevPort2In = new THREE.Vector3(999, 999, 999);
const _prevPort2Out = new THREE.Vector3(999, 999, 999);
const _prevPort3In = new THREE.Vector3(999, 999, 999);
const _colorCyan = new THREE.Color(0x38bdf8);
const _colorBlue = new THREE.Color(0x2563eb);
const _colorActive = new THREE.Color(0x60a5fa);

function createRoundedRectShape(width: number, height: number, radius: number): THREE.Shape {
  const s = new THREE.Shape();
  const hw = width / 2;
  const hh = height / 2;
  const r = Math.min(radius, hw, hh);
  s.moveTo(-hw + r, -hh);
  s.lineTo(hw - r, -hh);
  s.quadraticCurveTo(hw, -hh, hw, -hh + r);
  s.lineTo(hw, hh - r);
  s.quadraticCurveTo(hw, hh, hw - r, hh);
  s.lineTo(-hw + r, hh);
  s.quadraticCurveTo(-hw, hh, -hw, hh - r);
  s.lineTo(-hw, -hh + r);
  s.quadraticCurveTo(-hw, -hh, -hw + r, -hh);
  return s;
}

function createContactShadowTexture(): THREE.CanvasTexture {
  const canvas = document.createElement("canvas");
  canvas.width = 128;
  canvas.height = 128;
  const ctx = canvas.getContext("2d");
  if (ctx) {
    const grad = ctx.createRadialGradient(64, 64, 6, 64, 64, 62);
    grad.addColorStop(0, "rgba(15, 23, 42, 0.24)");
    grad.addColorStop(0.55, "rgba(15, 23, 42, 0.08)");
    grad.addColorStop(1, "rgba(15, 23, 42, 0)");
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, 128, 128);
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function createVinylDiscTexture(maxAniso: number): THREE.CanvasTexture {
  const canvas = document.createElement("canvas");
  canvas.width = 512;
  canvas.height = 512;
  const ctx = canvas.getContext("2d");
  if (ctx) {
    ctx.fillStyle = "#141d2e";
    ctx.fillRect(0, 0, 512, 512);

    const cx = 256;
    const cy = 256;
    for (let r = 72; r < 246; r += 5) {
      ctx.beginPath();
      ctx.arc(cx, cy, r, 0, Math.PI * 2);
      ctx.strokeStyle = r % 20 === 0 ? "rgba(56, 189, 248, 0.3)" : "rgba(148, 163, 184, 0.14)";
      ctx.lineWidth = r % 20 === 0 ? 1.8 : 1;
      ctx.stroke();
    }

    const labelGrad = ctx.createRadialGradient(cx, cy, 8, cx, cy, 66);
    labelGrad.addColorStop(0, "#38bdf8");
    labelGrad.addColorStop(1, "#2563eb");
    ctx.beginPath();
    ctx.arc(cx, cy, 66, 0, Math.PI * 2);
    ctx.fillStyle = labelGrad;
    ctx.fill();

    ctx.fillStyle = "#ffffff";
    ctx.fillRect(cx - 2, cy - 54, 4, 18);
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = maxAniso;
  return tex;
}

function drawPhoneScreen(ctx: CanvasRenderingContext2D, time: number, energy: number) {
  const w = 256;
  const h = 448;

  const bg = ctx.createLinearGradient(0, 0, 0, h);
  bg.addColorStop(0, "#0b1220");
  bg.addColorStop(0.55, "#111c32");
  bg.addColorStop(1, "#090f1b");
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, w, h);

  ctx.fillStyle = "rgba(255, 255, 255, 0.1)";
  ctx.fillRect(18, 22, 92, 22);
  ctx.fillStyle = "#e2e8f0";
  ctx.font = "bold 12px Karla, sans-serif";
  ctx.fillText("@audeo.x", 28, 37);

  const cx = w / 2;
  const cy = 192;
  const baseRadius = 46 + energy * 12;

  const halo = ctx.createRadialGradient(cx, cy, 10, cx, cy, baseRadius + 46);
  halo.addColorStop(0, "#38bdf8");
  halo.addColorStop(0.55, "#2563eb");
  halo.addColorStop(1, "rgba(15, 23, 42, 0)");
  ctx.globalAlpha = 0.38;
  ctx.fillStyle = halo;
  ctx.beginPath();
  ctx.arc(cx, cy, baseRadius + 46, 0, Math.PI * 2);
  ctx.fill();
  ctx.globalAlpha = 1;

  const barCount = 28;
  for (let i = 0; i < barCount; i++) {
    const angle = (i / barCount) * Math.PI * 2 - Math.PI / 2;
    const wave =
      0.45 + 0.55 * Math.abs(Math.sin(time * 4.2 + i * 0.45)) * (0.65 + energy * 0.65);
    const len = 10 + wave * 28;
    const x1 = cx + Math.cos(angle) * baseRadius;
    const y1 = cy + Math.sin(angle) * baseRadius;
    const x2 = cx + Math.cos(angle) * (baseRadius + len);
    const y2 = cy + Math.sin(angle) * (baseRadius + len);

    ctx.strokeStyle = i % 2 === 0 ? "#38bdf8" : "#2563eb";
    ctx.lineWidth = 4;
    ctx.lineCap = "round";
    ctx.beginPath();
    ctx.moveTo(x1, y1);
    ctx.lineTo(x2, y2);
    ctx.stroke();
  }

  const cols = 18;
  for (let i = 0; i < cols; i++) {
    const bw = 7;
    const gap = 5;
    const x = 22 + i * (bw + gap);
    const bh = 10 + Math.abs(Math.sin(time * 5.4 + i * 0.52)) * (32 + energy * 24);
    ctx.fillStyle = i % 2 === 0 ? "#2563eb" : "#38bdf8";
    ctx.fillRect(x, 360 - bh, bw, bh);
  }

  const progress = (time * 0.22) % 1;
  ctx.fillStyle = "rgba(255, 255, 255, 0.14)";
  ctx.fillRect(24, 392, w - 48, 8);
  ctx.fillStyle = "#38bdf8";
  ctx.fillRect(24, 392, (w - 48) * progress, 8);

  ctx.fillStyle = "#cbd5e1";
  ctx.font = "600 11px Karla, sans-serif";
  ctx.fillText("MP4 · Pronto para TikTok", 24, 420);
}

export function Pipeline3DScene({ activeStep, onSelectStep }: Pipeline3DSceneProps) {
  const mountRef = useRef<HTMLDivElement>(null);
  const tooltipRef = useRef<HTMLDivElement>(null);
  const [hovered3DStep, setHovered3DStep] = useState<PipelineStep>(0);
  const [isDragging, setIsDragging] = useState(false);
  const [fallbackMode, setFallbackMode] = useState(false);

  const activeStepRef = useRef<PipelineStep>(activeStep);
  const onSelectStepRef = useRef(onSelectStep);
  const syncTooltipNowRef = useRef<((step: PipelineStep) => void) | null>(null);
  activeStepRef.current = activeStep;
  onSelectStepRef.current = onSelectStep;

  const effectiveStep: PipelineStep = hovered3DStep !== 0 ? hovered3DStep : activeStep;
  const activeMeta = effectiveStep !== 0 ? STEP_META[effectiveStep] : null;

  useEffect(() => {
    syncTooltipNowRef.current?.(effectiveStep);
  }, [effectiveStep]);

  useEffect(() => {
    const mountEl = mountRef.current;
    if (!mountEl) return;

    const isSoftwareGl = (() => {
      try {
        const probe = document.createElement("canvas");
        const gl = probe.getContext("webgl2") || probe.getContext("webgl");
        if (!gl) return true;
        const ext = gl.getExtension("WEBGL_debug_renderer_info");
        const param = ext ? ext.UNMASKED_RENDERER_WEBGL : gl.RENDERER;
        const gpu = String(gl.getParameter(param) || "");
        gl.getExtension("WEBGL_lose_context")?.loseContext();
        return /SwiftShader|llvmpipe|softpipe|Software|Basic Render/i.test(gpu);
      } catch {
        return true;
      }
    })();

    let renderer: THREE.WebGLRenderer;
    try {
      renderer = new THREE.WebGLRenderer({
        alpha: true,
        antialias: !isSoftwareGl,
        powerPreference: "high-performance",
      });
    } catch {
      setFallbackMode(true);
      return;
    }

    renderer.setClearColor(0x000000, 0);
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.08;
    renderer.setPixelRatio(isSoftwareGl ? 1 : Math.min(window.devicePixelRatio, 2));
    renderer.shadowMap.enabled = false;

    const canvas = renderer.domElement;
    canvas.className = "lp-pipeline-3d__canvas";
    mountEl.appendChild(canvas);

    const scene = new THREE.Scene();
    const pmrem = new THREE.PMREMGenerator(renderer);
    const envTex = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
    scene.environment = envTex;
    pmrem.dispose();

    const rectInit = mountEl.getBoundingClientRect();
    const camera = new THREE.PerspectiveCamera(
      34,
      Math.max(rectInit.width, 1) / Math.max(rectInit.height, 1),
      0.1,
      60,
    );
    camera.position.set(0, 2.75, 7.8);
    camera.lookAt(0, 0.86, 0);

    // 3-point warm/cool studio lighting rig
    const hemiLight = new THREE.HemisphereLight(0xe0f2fe, 0xcbd5e1, 0.95);
    scene.add(hemiLight);

    const keyLight = new THREE.DirectionalLight(0xfff7ed, 1.55);
    keyLight.position.set(5.5, 8.5, 6.2);
    scene.add(keyLight);

    const rimLight = new THREE.DirectionalLight(0x38bdf8, 1.15);
    rimLight.position.set(-5, 4.5, -5.5);
    scene.add(rimLight);

    const accentPoint = new THREE.PointLight(0x38bdf8, 1.75, 11, 2);
    accentPoint.position.set(0, 1.8, 1.0);
    scene.add(accentPoint);

    const disposables: Array<{ dispose: () => void }> = [envTex];
    const track = <T extends { dispose: () => void }>(item: T): T => {
      disposables.push(item);
      return item;
    };

    const maxAniso = renderer.capabilities.getMaxAnisotropy();

    // Shared calibrated PBR materials (roughness delta >= 0.25 between adjacent parts)
    const matAluminum = track(
      new THREE.MeshStandardMaterial({
        color: 0xdce4ef,
        roughness: 0.26,
        metalness: 0.86,
      }),
    );
    const matSlateDark = track(
      new THREE.MeshStandardMaterial({
        color: 0x16233b,
        roughness: 0.62,
        metalness: 0.22,
      }),
    );
    const matChrome = track(
      new THREE.MeshStandardMaterial({
        color: 0xf8fafc,
        roughness: 0.14,
        metalness: 0.96,
      }),
    );
    const matGoldBrass = track(
      new THREE.MeshStandardMaterial({
        color: 0xf59e0b,
        roughness: 0.22,
        metalness: 0.92,
      }),
    );
    const matCableJacket = track(
      new THREE.MeshStandardMaterial({
        color: 0x1e293b,
        roughness: 0.76,
        metalness: 0.08,
      }),
    );
    const matOrbGlass = track(
      new THREE.MeshPhysicalMaterial({
        color: 0xe0f2fe,
        roughness: 0.08,
        metalness: 0.05,
        transmission: isSoftwareGl ? 0 : 0.82,
        transparent: true,
        opacity: isSoftwareGl ? 0.48 : 1,
        ior: 1.5,
        thickness: 0.8,
        clearcoat: 1,
      }),
    );
    const matCoreGlow = track(
      new THREE.MeshStandardMaterial({
        color: 0x38bdf8,
        emissive: 0x2563eb,
        emissiveIntensity: 1.4,
        roughness: 0.25,
        metalness: 0.1,
      }),
    );
    const matRingMetal = track(
      new THREE.MeshStandardMaterial({
        color: 0x38bdf8,
        emissive: 0x0284c7,
        emissiveIntensity: 0.6,
        roughness: 0.22,
        metalness: 0.85,
      }),
    );

    const shadowTex = track(createContactShadowTexture());
    const matContact1 = track(
      new THREE.MeshBasicMaterial({
        map: shadowTex,
        transparent: true,
        depthWrite: false,
        opacity: 0.52,
      }),
    );
    const matContact2 = track(matContact1.clone());
    const matContact3 = track(matContact1.clone());
    const shadowGeo = track(new THREE.PlaneGeometry(2.75, 2.05));
    shadowGeo.rotateX(-Math.PI / 2);

    const matHitProxy = track(
      new THREE.MeshBasicMaterial({
        transparent: true,
        opacity: 0,
        depthWrite: false,
      }),
    );
    const hitTargets: THREE.Mesh[] = [];

    // =========================================================================
    // STATION 01: AUDIO INPUT DECK
    // =========================================================================
    const station1 = new THREE.Group();
    scene.add(station1);

    const shadow1 = new THREE.Mesh(shadowGeo, matContact1);
    shadow1.position.y = -0.01;
    station1.add(shadow1);

    const deckShape = createRoundedRectShape(2.15, 1.58, 0.16);
    const deckChassisGeo = track(
      new THREE.ExtrudeGeometry(deckShape, {
        depth: 0.22,
        bevelEnabled: true,
        bevelThickness: 0.035,
        bevelSize: 0.035,
        bevelSegments: 3,
      }),
    );
    deckChassisGeo.rotateX(-Math.PI / 2);
    const deckChassis = new THREE.Mesh(deckChassisGeo, matAluminum);
    deckChassis.position.y = 0.035;
    station1.add(deckChassis);

    const wellGeo = track(new THREE.CylinderGeometry(0.64, 0.66, 0.05, 40));
    const wellMesh = new THREE.Mesh(wellGeo, matSlateDark);
    wellMesh.position.set(-0.18, 0.28, 0);
    station1.add(wellMesh);

    const platterPoints = [
      new THREE.Vector2(0, 0),
      new THREE.Vector2(0.58, 0),
      new THREE.Vector2(0.6, 0.04),
      new THREE.Vector2(0.56, 0.075),
      new THREE.Vector2(0.08, 0.075),
      new THREE.Vector2(0.04, 0.12),
      new THREE.Vector2(0, 0.12),
    ];
    const platterGeo = track(new THREE.LatheGeometry(platterPoints, 48));
    const vinylTex = track(createVinylDiscTexture(maxAniso));
    const matVinyl = track(
      new THREE.MeshStandardMaterial({
        map: vinylTex,
        roughness: 0.36,
        metalness: 0.25,
        polygonOffset: true,
        polygonOffsetFactor: -1,
        polygonOffsetUnits: -1,
      }),
    );
    const platterTopGeo = track(new THREE.CircleGeometry(0.56, 48));
    platterTopGeo.rotateX(-Math.PI / 2);

    const vinylGroup = new THREE.Group();
    vinylGroup.position.set(-0.18, 0.295, 0);
    const platterRim = new THREE.Mesh(platterGeo, matSlateDark);
    const platterDisc = new THREE.Mesh(platterTopGeo, matVinyl);
    platterDisc.position.y = 0.077;
    const spindle = new THREE.Mesh(
      track(new THREE.CylinderGeometry(0.025, 0.025, 0.14, 16)),
      matChrome,
    );
    spindle.position.y = 0.08;
    vinylGroup.add(platterRim, platterDisc, spindle);
    station1.add(vinylGroup);

    const armPivot = new THREE.Group();
    armPivot.position.set(0.68, 0.31, -0.45);
    const turret = new THREE.Mesh(
      track(new THREE.CylinderGeometry(0.11, 0.13, 0.14, 24)),
      matChrome,
    );
    const armCurve = new THREE.CatmullRomCurve3([
      new THREE.Vector3(0, 0.08, 0),
      new THREE.Vector3(-0.08, 0.11, 0.38),
      new THREE.Vector3(-0.34, 0.09, 0.72),
    ]);
    const armTube = new THREE.Mesh(
      track(new THREE.TubeGeometry(armCurve, 18, 0.02, 10, false)),
      matChrome,
    );
    const headShell = new THREE.Mesh(track(new THREE.BoxGeometry(0.08, 0.045, 0.14)), matSlateDark);
    headShell.position.set(-0.37, 0.08, 0.76);
    headShell.rotation.y = 0.4;
    armPivot.add(turret, armTube, headShell);
    station1.add(armPivot);

    const vuCount = 8;
    const vuBarGeo = track(new THREE.BoxGeometry(0.055, 1, 0.11));
    const matVuBar = track(
      new THREE.MeshStandardMaterial({
        color: 0xffffff,
        emissive: 0x1d4ed8,
        emissiveIntensity: 0.55,
        roughness: 0.25,
        metalness: 0.2,
      }),
    );
    const vuBars = new THREE.InstancedMesh(vuBarGeo, matVuBar, vuCount);
    vuBars.frustumCulled = false;
    station1.add(vuBars);

    const hit1 = new THREE.Mesh(track(new THREE.BoxGeometry(2.45, 1.35, 1.95)), matHitProxy);
    hit1.position.set(0, 0.55, 0);
    hit1.layers.set(1);
    hit1.userData.step = 1;
    station1.add(hit1);
    hitTargets.push(hit1);

    // =========================================================================
    // STATION 02: REACTIVE FX CORE
    // =========================================================================
    const station2 = new THREE.Group();
    scene.add(station2);

    const shadow2 = new THREE.Mesh(shadowGeo, matContact2);
    shadow2.position.y = -0.01;
    station2.add(shadow2);

    const coreShape = createRoundedRectShape(2.2, 1.68, 0.2);
    const coreChassisGeo = track(
      new THREE.ExtrudeGeometry(coreShape, {
        depth: 0.26,
        bevelEnabled: true,
        bevelThickness: 0.04,
        bevelSize: 0.04,
        bevelSegments: 3,
      }),
    );
    coreChassisGeo.rotateX(-Math.PI / 2);
    const coreChassis = new THREE.Mesh(coreChassisGeo, matSlateDark);
    coreChassis.position.y = 0.04;
    station2.add(coreChassis);

    const pedestalRing = new THREE.Mesh(
      track(new THREE.TorusGeometry(0.64, 0.045, 16, 48)),
      matAluminum,
    );
    pedestalRing.rotation.x = Math.PI / 2;
    pedestalRing.position.set(0, 0.36, -0.08);
    station2.add(pedestalRing);

    const knobPts = [
      new THREE.Vector2(0, 0),
      new THREE.Vector2(0.11, 0),
      new THREE.Vector2(0.1, 0.11),
      new THREE.Vector2(0.085, 0.125),
      new THREE.Vector2(0, 0.125),
    ];
    const knobGeo = track(new THREE.LatheGeometry(knobPts, 24));
    const knobGroups: THREE.Group[] = [];
    [-0.56, 0, 0.56].forEach((kx) => {
      const kg = new THREE.Group();
      kg.position.set(kx, 0.33, 0.58);
      const body = new THREE.Mesh(knobGeo, matAluminum);
      const tick = new THREE.Mesh(track(new THREE.BoxGeometry(0.018, 0.02, 0.065)), matRingMetal);
      tick.position.set(0, 0.126, -0.035);
      kg.add(body, tick);
      station2.add(kg);
      knobGroups.push(kg);
    });

    const fxCoreGroup = new THREE.Group();
    fxCoreGroup.position.set(0, 1.02, -0.08);
    station2.add(fxCoreGroup);

    const innerCrystal = new THREE.Mesh(track(new THREE.IcosahedronGeometry(0.26, 1)), matCoreGlow);
    const outerGlass = new THREE.Mesh(track(new THREE.SphereGeometry(0.38, 32, 32)), matOrbGlass);
    const gyroRing1 = new THREE.Mesh(track(new THREE.TorusGeometry(0.5, 0.024, 14, 56)), matRingMetal);
    const gyroRing2 = new THREE.Mesh(track(new THREE.TorusGeometry(0.62, 0.018, 12, 64)), matChrome);
    fxCoreGroup.add(innerCrystal, outerGlass, gyroRing1, gyroRing2);

    const radialBarCount = 18;
    const radialBarGeo = track(new THREE.BoxGeometry(0.055, 1, 0.055));
    const matRadialBar = track(
      new THREE.MeshStandardMaterial({
        color: 0xffffff,
        emissive: 0x0284c7,
        emissiveIntensity: 0.65,
        roughness: 0.2,
        metalness: 0.45,
      }),
    );
    const radialBars = new THREE.InstancedMesh(radialBarGeo, matRadialBar, radialBarCount);
    radialBars.frustumCulled = false;
    station2.add(radialBars);

    const hit2 = new THREE.Mesh(track(new THREE.BoxGeometry(2.5, 2.05, 1.95)), matHitProxy);
    hit2.position.set(0, 0.88, 0);
    hit2.layers.set(1);
    hit2.userData.step = 2;
    station2.add(hit2);
    hitTargets.push(hit2);

    // =========================================================================
    // STATION 03: EXPORT & TIKTOK 9:16 DOCK
    // =========================================================================
    const station3 = new THREE.Group();
    scene.add(station3);

    const shadow3 = new THREE.Mesh(shadowGeo, matContact3);
    shadow3.position.y = -0.01;
    station3.add(shadow3);

    const dockShape = createRoundedRectShape(1.58, 1.32, 0.18);
    const dockGeo = track(
      new THREE.ExtrudeGeometry(dockShape, {
        depth: 0.2,
        bevelEnabled: true,
        bevelThickness: 0.035,
        bevelSize: 0.035,
        bevelSegments: 3,
      }),
    );
    dockGeo.rotateX(-Math.PI / 2);
    const dockBase = new THREE.Mesh(dockGeo, matAluminum);
    dockBase.position.y = 0.035;
    station3.add(dockBase);

    const phoneGroup = new THREE.Group();
    phoneGroup.position.set(0, 1.18, 0);
    phoneGroup.rotation.set(-0.08, -0.18, 0);
    station3.add(phoneGroup);

    const phoneShape = createRoundedRectShape(1.04, 1.82, 0.14);
    const phoneBodyGeo = track(
      new THREE.ExtrudeGeometry(phoneShape, {
        depth: 0.075,
        bevelEnabled: true,
        bevelThickness: 0.02,
        bevelSize: 0.02,
        bevelSegments: 3,
      }),
    );
    phoneBodyGeo.translate(0, 0, -0.0375);
    const phoneBody = new THREE.Mesh(phoneBodyGeo, matSlateDark);

    const phoneTrimGeo = track(
      new THREE.ExtrudeGeometry(createRoundedRectShape(1.08, 1.86, 0.15), {
        depth: 0.04,
        bevelEnabled: false,
      }),
    );
    phoneTrimGeo.translate(0, 0, -0.02);
    const phoneTrim = new THREE.Mesh(phoneTrimGeo, matChrome);

    const phoneCanvas = document.createElement("canvas");
    phoneCanvas.width = 256;
    phoneCanvas.height = 448;
    const phoneCtx = phoneCanvas.getContext("2d");
    const phoneTexture = track(new THREE.CanvasTexture(phoneCanvas));
    phoneTexture.colorSpace = THREE.SRGBColorSpace;
    phoneTexture.anisotropy = maxAniso;

    const screenGeo = track(new THREE.PlaneGeometry(0.94, 1.68));
    const matScreen = track(new THREE.MeshBasicMaterial({ map: phoneTexture }));
    const screenMesh = new THREE.Mesh(screenGeo, matScreen);
    screenMesh.position.z = 0.06;

    const cradleLip = new THREE.Mesh(track(new THREE.BoxGeometry(0.86, 0.12, 0.24)), matSlateDark);
    cradleLip.position.set(0, 0.28, 0.02);
    station3.add(cradleLip);

    phoneGroup.add(phoneBody, phoneTrim, screenMesh);

    const hit3 = new THREE.Mesh(track(new THREE.BoxGeometry(2.05, 2.4, 1.65)), matHitProxy);
    hit3.position.set(0, 1.08, 0);
    hit3.layers.set(1);
    hit3.userData.step = 3;
    station3.add(hit3);
    hitTargets.push(hit3);

    // =========================================================================
    // LIVE DYNAMIC CABLES + PLUG CONNECTORS + TRAVELING PULSES
    // =========================================================================
    let cable1Curve = new THREE.CatmullRomCurve3([new THREE.Vector3(), new THREE.Vector3()]);
    let cable2Curve = new THREE.CatmullRomCurve3([new THREE.Vector3(), new THREE.Vector3()]);
    const cable1Mesh = new THREE.Mesh(new THREE.BufferGeometry(), matCableJacket);
    const cable2Mesh = new THREE.Mesh(new THREE.BufferGeometry(), matCableJacket);
    scene.add(cable1Mesh, cable2Mesh);

    const plugBodyGeo = track(new THREE.CylinderGeometry(0.066, 0.066, 0.16, 16));
    plugBodyGeo.rotateZ(Math.PI / 2);
    const collarGeo = track(new THREE.CylinderGeometry(0.054, 0.054, 0.06, 16));
    collarGeo.rotateZ(Math.PI / 2);

    const plugs = Array.from({ length: 4 }, () => {
      const g = new THREE.Group();
      const barrel = new THREE.Mesh(plugBodyGeo, matChrome);
      const collar = new THREE.Mesh(collarGeo, matGoldBrass);
      collar.position.x = 0.055;
      g.add(barrel, collar);
      scene.add(g);
      return g;
    });

    const pulsePerCable = 11;
    const totalPulses = pulsePerCable * 2;
    const pulseGeo = track(new THREE.SphereGeometry(0.072, 14, 14));
    const matPulse = track(
      new THREE.MeshStandardMaterial({
        color: 0xffffff,
        emissive: 0x38bdf8,
        emissiveIntensity: 1.9,
        roughness: 0.15,
        metalness: 0.1,
      }),
    );
    const pulseInstances = new THREE.InstancedMesh(pulseGeo, matPulse, totalPulses);
    pulseInstances.frustumCulled = false;
    scene.add(pulseInstances);

    // Local port coordinates inside each station (automatically track scale & drag)
    const localPort1Out = new THREE.Vector3(1.07, 0.18, 0.14);
    const localPort2In = new THREE.Vector3(-1.1, 0.18, 0.12);
    const localPort2Out = new THREE.Vector3(1.1, 0.18, 0.12);
    const localPort3In = new THREE.Vector3(-0.79, 0.18, 0.12);

    // Side-adjacent local tooltip anchors
    const anchorLocal1 = new THREE.Vector3(1.12, 0.9, 0);
    const anchorLocal2 = new THREE.Vector3(1.15, 1.35, 0);
    const anchorLocal3 = new THREE.Vector3(-0.92, 1.4, 0);

    const basePositions: [THREE.Vector3, THREE.Vector3, THREE.Vector3] = [
      new THREE.Vector3(-4, 0, 0),
      new THREE.Vector3(0, 0, 0),
      new THREE.Vector3(4, 0, 0),
    ];
    const dragOffsets: [THREE.Vector2, THREE.Vector2, THREE.Vector2] = [
      new THREE.Vector2(0, 0),
      new THREE.Vector2(0, 0),
      new THREE.Vector2(0, 0),
    ];

    // Half extents in local unscaled space for strict screen boundary clamping
    const stationExtents = [
      { left: 1.15, right: 1.15, bottom: 0.1, top: 0.85 },
      { left: 1.18, right: 1.18, bottom: 0.1, top: 1.72 },
      { left: 0.88, right: 0.88, bottom: 0.1, top: 2.2 },
    ];

    let isCompactLayout = false;
    let layoutSpread = 4.2;
    let layoutStationScale = 1.35;

    const orientPlug = (
      plug: THREE.Group,
      curve: THREE.CatmullRomCurve3,
      atEnd: boolean,
      s: number,
    ) => {
      const t = atEnd ? 1 : 0;
      curve.getPointAt(t, _vecA);
      curve.getTangentAt(t, _tangent);
      if (atEnd) _tangent.negate();
      plug.position.copy(_vecA);
      plug.quaternion.setFromUnitVectors(_xAxis, _tangent.normalize());
      plug.scale.setScalar(s);
    };

    const rebuildCablesFromWorldPorts = (force: boolean) => {
      station1.updateMatrixWorld();
      station2.updateMatrixWorld();
      station3.updateMatrixWorld();

      _port1Out.copy(localPort1Out).applyMatrix4(station1.matrixWorld);
      _port2In.copy(localPort2In).applyMatrix4(station2.matrixWorld);
      _port2Out.copy(localPort2Out).applyMatrix4(station2.matrixWorld);
      _port3In.copy(localPort3In).applyMatrix4(station3.matrixWorld);

      const moved1 =
        _port1Out.distanceToSquared(_prevPort1Out) > 0.00008 ||
        _port2In.distanceToSquared(_prevPort2In) > 0.00008;
      const moved2 =
        _port2Out.distanceToSquared(_prevPort2Out) > 0.00008 ||
        _port3In.distanceToSquared(_prevPort3In) > 0.00008;

      if (force || moved1) {
        _prevPort1Out.copy(_port1Out);
        _prevPort2In.copy(_port2In);

        const dist1 = _port1Out.distanceTo(_port2In);
        if (isCompactLayout) {
          const swingX = Math.max(0.45 * layoutStationScale, dist1 * 0.16);
          const midY = (_port1Out.y + _port2In.y) * 0.5;
          const midZ = Math.max(_port1Out.z, _port2In.z) + 0.35 * layoutStationScale;
          cable1Curve = new THREE.CatmullRomCurve3([
            _port1Out.clone(),
            new THREE.Vector3(Math.max(_port1Out.x, _port2In.x) + swingX, (_port1Out.y + midY) * 0.5, midZ),
            new THREE.Vector3(Math.max(_port1Out.x, _port2In.x) + swingX * 0.85, (midY + _port2In.y) * 0.5, midZ * 0.9),
            _port2In.clone(),
          ]);
        } else {
          const sag1 = Math.min(0.42 * layoutStationScale, Math.max(0.1, dist1 * 0.12));
          const midZ1 = Math.max(_port1Out.z, _port2In.z) + 0.4 * layoutStationScale;
          cable1Curve = new THREE.CatmullRomCurve3([
            _port1Out.clone(),
            new THREE.Vector3(
              THREE.MathUtils.lerp(_port1Out.x, _port2In.x, 0.32),
              THREE.MathUtils.lerp(_port1Out.y, _port2In.y, 0.32) - sag1,
              midZ1,
            ),
            new THREE.Vector3(
              THREE.MathUtils.lerp(_port1Out.x, _port2In.x, 0.68),
              THREE.MathUtils.lerp(_port1Out.y, _port2In.y, 0.68) - sag1,
              midZ1 * 0.92,
            ),
            _port2In.clone(),
          ]);
        }

        cable1Mesh.geometry.dispose();
        cable1Mesh.geometry = new THREE.TubeGeometry(
          cable1Curve,
          40,
          0.042 * layoutStationScale,
          10,
          false,
        );
        orientPlug(plugs[0], cable1Curve, false, layoutStationScale);
        orientPlug(plugs[1], cable1Curve, true, layoutStationScale);
      }

      if (force || moved2) {
        _prevPort2Out.copy(_port2Out);
        _prevPort3In.copy(_port3In);

        const dist2 = _port2Out.distanceTo(_port3In);
        if (isCompactLayout) {
          const swingX = Math.max(0.45 * layoutStationScale, dist2 * 0.16);
          const midY = (_port2Out.y + _port3In.y) * 0.5;
          const midZ = Math.max(_port2Out.z, _port3In.z) + 0.35 * layoutStationScale;
          cable2Curve = new THREE.CatmullRomCurve3([
            _port2Out.clone(),
            new THREE.Vector3(Math.min(_port2Out.x, _port3In.x) - swingX, (_port2Out.y + midY) * 0.5, midZ),
            new THREE.Vector3(Math.min(_port2Out.x, _port3In.x) - swingX * 0.85, (midY + _port3In.y) * 0.5, midZ * 0.9),
            _port3In.clone(),
          ]);
        } else {
          const sag2 = Math.min(0.42 * layoutStationScale, Math.max(0.1, dist2 * 0.12));
          const midZ2 = Math.max(_port2Out.z, _port3In.z) + 0.38 * layoutStationScale;
          cable2Curve = new THREE.CatmullRomCurve3([
            _port2Out.clone(),
            new THREE.Vector3(
              THREE.MathUtils.lerp(_port2Out.x, _port3In.x, 0.32),
              THREE.MathUtils.lerp(_port2Out.y, _port3In.y, 0.32) - sag2,
              midZ2,
            ),
            new THREE.Vector3(
              THREE.MathUtils.lerp(_port2Out.x, _port3In.x, 0.68),
              THREE.MathUtils.lerp(_port2Out.y, _port3In.y, 0.68) - sag2,
              midZ2 * 0.92,
            ),
            _port3In.clone(),
          ]);
        }

        cable2Mesh.geometry.dispose();
        cable2Mesh.geometry = new THREE.TubeGeometry(
          cable2Curve,
          40,
          0.042 * layoutStationScale,
          10,
          false,
        );
        orientPlug(plugs[2], cable2Curve, false, layoutStationScale);
        orientPlug(plugs[3], cable2Curve, true, layoutStationScale);
      }
    };

    const getVisibleWorldBoundsAtZ = (planeZ: number) => {
      // Intersect camera frustum corners with vertical Z = planeZ to compute exact screen limits
      const plane = _dragPlane.set(new THREE.Vector3(0, 0, 1), -planeZ);
      _ndcCorner.set(-0.96, -0.94);
      _boundRaycaster.setFromCamera(_ndcCorner, camera);
      const okA = _boundRaycaster.ray.intersectPlane(plane, _boundHitA);

      _ndcCorner.set(0.96, 0.94);
      _boundRaycaster.setFromCamera(_ndcCorner, camera);
      const okB = _boundRaycaster.ray.intersectPlane(plane, _boundHitB);

      if (!okA || !okB) {
        return { minX: -5, maxX: 5, minY: -3, maxY: 3 };
      }
      return {
        minX: Math.min(_boundHitA.x, _boundHitB.x),
        maxX: Math.max(_boundHitA.x, _boundHitB.x),
        minY: Math.min(_boundHitA.y, _boundHitB.y),
        maxY: Math.max(_boundHitA.y, _boundHitB.y),
      };
    };

    const clampStationXY = (idx: 0 | 1 | 2, worldX: number, worldY: number) => {
      const zPlane = basePositions[idx].z;
      const bounds = getVisibleWorldBoundsAtZ(zPlane);
      const ext = stationExtents[idx];
      const s = layoutStationScale;

      const minX = bounds.minX + ext.left * s;
      const maxX = bounds.maxX - ext.right * s;
      const minY = bounds.minY + ext.bottom * s;
      const maxY = bounds.maxY - ext.top * s;

      const clampedX = minX <= maxX ? THREE.MathUtils.clamp(worldX, minX, maxX) : (minX + maxX) * 0.5;
      const clampedY = minY <= maxY ? THREE.MathUtils.clamp(worldY, minY, maxY) : (minY + maxY) * 0.5;
      return { x: clampedX, y: clampedY };
    };

    const rebuildLayout = (width: number, height: number) => {
      const aspect = Math.max(width, 1) / Math.max(height, 1);
      const nextCompact = width < 768;
      const layoutChanged = nextCompact !== isCompactLayout;
      isCompactLayout = nextCompact;

      if (layoutChanged) {
        dragOffsets[0].set(0, 0);
        dragOffsets[1].set(0, 0);
        dragOffsets[2].set(0, 0);
      }

      if (nextCompact) {
        const s = THREE.MathUtils.clamp(1.52 + (width - 360) * 0.0007, 1.48, 1.68);
        layoutStationScale = s;
        basePositions[0].set(0, 3.45, -0.15);
        basePositions[1].set(0, 0.25, 0);
        basePositions[2].set(0, -3.2, 0.15);

        station1.scale.setScalar(s);
        station2.scale.setScalar(s);
        station3.scale.setScalar(s);

        phoneGroup.rotation.set(-0.08, 0, 0);

        localPort1Out.set(1.06, 0.18, 0.25);
        localPort2In.set(1.08, 0.18, 0.18);
        localPort2Out.set(-1.08, 0.18, 0.18);
        localPort3In.set(-0.79, 0.18, 0.2);

        anchorLocal1.set(0, 0.85, 0);
        anchorLocal2.set(0, 1.55, 0);
        anchorLocal3.set(0, 2.05, 0);

        const tanHalfFov = Math.tan(THREE.MathUtils.degToRad(camera.fov * 0.5));
        const halfWorldWidth = (1.25 + 0.55) * s;
        const totalWorldHeight = (3.45 + 0.65 * s) - (-3.2 - 0.2 * s);
        const halfWorldHeight = totalWorldHeight * 0.5 * 1.08;
        const zFitWidth = halfWorldWidth / Math.max(tanHalfFov * aspect * 0.94, 0.1);
        const zFitHeight = halfWorldHeight / Math.max(tanHalfFov * 0.94, 0.1);
        const mobileZ = Math.max(zFitWidth, zFitHeight, 10.5);
        const centerY = (3.45 + 0.3 * s + (-3.2 + 0.5 * s)) * 0.5;

        camera.position.set(0, centerY, mobileZ);
        camera.lookAt(0, centerY, 0);
      } else {
        const s = THREE.MathUtils.clamp(1.22 + (width - 768) * 0.00038, 1.22, 1.45);
        const spread = THREE.MathUtils.clamp(3.35 + (aspect - 1.5) * 1.12, 3.35, 5.1);
        layoutStationScale = s;
        layoutSpread = spread;

        basePositions[0].set(-spread, 0, 0);
        basePositions[1].set(0, 0, 0);
        basePositions[2].set(spread, 0, 0);

        station1.scale.setScalar(s);
        station2.scale.setScalar(s);
        station3.scale.setScalar(s);

        phoneGroup.rotation.set(-0.08, -0.18, 0);

        localPort1Out.set(1.07, 0.18, 0.14);
        localPort2In.set(-1.1, 0.18, 0.12);
        localPort2Out.set(1.1, 0.18, 0.12);
        localPort3In.set(-0.79, 0.18, 0.12);

        anchorLocal1.set(1.12, 0.9, 0);
        anchorLocal2.set(1.15, 1.35, 0);
        anchorLocal3.set(-0.92, 1.4, 0);

        const tanHalfFov = Math.tan(THREE.MathUtils.degToRad(camera.fov * 0.5));
        const halfWorldWidth = spread + 1.38 * s;
        const zFitWidth = halfWorldWidth / Math.max(tanHalfFov * aspect * 0.9, 0.25);
        const zFitHeight = (1.65 * s) / Math.max(tanHalfFov * 0.85, 0.2);
        const desktopZ = Math.max(zFitWidth, zFitHeight, 6.2);
        camera.position.set(0, 2.75, desktopZ);
        camera.lookAt(0, 0.86, 0);
      }

      camera.aspect = aspect;
      camera.updateProjectionMatrix();
      camera.updateMatrixWorld();
      renderer.setSize(Math.max(Math.round(width), 1), Math.max(Math.round(height), 1), false);

      // Re-clamp any existing drag offsets inside updated screen bounds
      ([0, 1, 2] as const).forEach((idx) => {
        const st = idx === 0 ? station1 : idx === 1 ? station2 : station3;
        const clamped = clampStationXY(
          idx,
          basePositions[idx].x + dragOffsets[idx].x,
          basePositions[idx].y + dragOffsets[idx].y,
        );
        dragOffsets[idx].set(clamped.x - basePositions[idx].x, clamped.y - basePositions[idx].y);
        st.position.set(clamped.x, clamped.y, basePositions[idx].z);
      });

      rebuildCablesFromWorldPorts(true);
    };

    const updateSize = () => {
      const rect = mountEl.getBoundingClientRect();
      rebuildLayout(rect.width, rect.height);
    };
    updateSize();

    if (!isSoftwareGl) {
      renderer.compile(scene, camera);
    }

    const resizeObserver = new ResizeObserver(updateSize);
    resizeObserver.observe(mountEl);

    let inViewport = true;
    const intersectionObserver = new IntersectionObserver(
      (entries) => {
        inViewport = entries[0]?.isIntersecting ?? true;
      },
      { threshold: 0.01 },
    );
    intersectionObserver.observe(mountEl);

    // Raycasting + Drag State
    const raycaster = new THREE.Raycaster();
    raycaster.layers.set(1);
    const pointerNdc = new THREE.Vector2();
    let pointerX = 0;
    let pointerY = 0;
    let smoothPX = 0;
    let smoothPY = 0;
    let lastRaycastTime = 0;
    let localHovered: PipelineStep = 0;
    let draggingStep: PipelineStep = 0;
    let dragStartClientX = 0;
    let dragStartClientY = 0;
    let dragMoved = false;
    let dragPointerType = "mouse";
    let wasActiveBeforeDown = false;

    const getStationByStep = (step: 1 | 2 | 3) =>
      step === 1 ? station1 : step === 2 ? station2 : station3;

    const updateNdc = (clientX: number, clientY: number): boolean => {
      const rect = mountEl.getBoundingClientRect();
      if (rect.width <= 0 || rect.height <= 0) return false;
      pointerNdc.x = ((clientX - rect.left) / rect.width) * 2 - 1;
      pointerNdc.y = -((clientY - rect.top) / rect.height) * 2 + 1;
      return true;
    };

    const performRaycast = (clientX: number, clientY: number): PipelineStep => {
      if (!updateNdc(clientX, clientY)) return 0;
      raycaster.setFromCamera(pointerNdc, camera);
      const hits = raycaster.intersectObjects(hitTargets, false);
      if (hits.length > 0) {
        return (hits[0].object.userData.step as PipelineStep) || 0;
      }
      return 0;
    };

    const applyDragAtPointer = (clientX: number, clientY: number) => {
      if (draggingStep === 0 || !updateNdc(clientX, clientY)) return;
      const idx = (draggingStep - 1) as 0 | 1 | 2;
      const st = getStationByStep(draggingStep);

      raycaster.setFromCamera(pointerNdc, camera);
      if (!raycaster.ray.intersectPlane(_dragPlane, _dragHit)) return;

      const desiredX = _dragHit.x + _dragGrabOffset.x;
      const desiredY = _dragHit.y + _dragGrabOffset.y;
      const clamped = clampStationXY(idx, desiredX, desiredY);

      dragOffsets[idx].set(clamped.x - basePositions[idx].x, clamped.y - basePositions[idx].y);
      st.position.set(clamped.x, clamped.y, basePositions[idx].z);
    };

    const endDrag = () => {
      if (draggingStep === 0) return;
      const wasDrag = dragMoved;
      const isTouchTap = !wasDrag && dragPointerType !== "mouse";
      draggingStep = 0;
      mountEl.style.touchAction = "";
      setIsDragging(false);

      if (isTouchTap && wasActiveBeforeDown) {
        localHovered = 0;
        setHovered3DStep(0);
        onSelectStepRef.current(0);
      }
    };

    const onWindowPointerMove = (event: PointerEvent) => {
      if (draggingStep === 0) return;
      if (
        !dragMoved &&
        Math.hypot(event.clientX - dragStartClientX, event.clientY - dragStartClientY) > 4
      ) {
        dragMoved = true;
      }
      applyDragAtPointer(event.clientX, event.clientY);
    };

    const onWindowPointerUp = () => {
      endDrag();
    };

    const onMountPointerMove = (event: PointerEvent) => {
      const rect = mountEl.getBoundingClientRect();
      if (rect.width <= 0 || rect.height <= 0) return;
      pointerX = ((event.clientX - rect.left) / rect.width - 0.5) * 2;
      pointerY = ((event.clientY - rect.top) / rect.height - 0.5) * 2;

      if (draggingStep !== 0) return;

      const now = performance.now();
      if (now - lastRaycastTime < 28) return;
      lastRaycastTime = now;

      const hitStep = performRaycast(event.clientX, event.clientY);
      if (hitStep !== localHovered) {
        localHovered = hitStep;
        setHovered3DStep(hitStep);
        onSelectStepRef.current(hitStep);
      }
    };

    const onMountPointerLeave = () => {
      pointerX = 0;
      pointerY = 0;
      if (draggingStep !== 0) return;
      if (localHovered !== 0) {
        localHovered = 0;
        setHovered3DStep(0);
        onSelectStepRef.current(0);
      }
    };

    const onMountPointerDown = (event: PointerEvent) => {
      if (event.button !== 0 && event.pointerType === "mouse") return;
      const hitStep = performRaycast(event.clientX, event.clientY);
      if (hitStep === 0) {
        localHovered = 0;
        setHovered3DStep(0);
        onSelectStepRef.current(0);
        return;
      }

      const st = getStationByStep(hitStep);
      wasActiveBeforeDown = activeStepRef.current === hitStep;
      dragPointerType = event.pointerType;
      draggingStep = hitStep;
      dragMoved = false;
      dragStartClientX = event.clientX;
      dragStartClientY = event.clientY;
      mountEl.style.touchAction = "none";
      setIsDragging(true);

      localHovered = hitStep;
      setHovered3DStep(hitStep);
      onSelectStepRef.current(hitStep);

      // Build camera-facing drag plane passing through station's current position
      camera.getWorldDirection(_camDir).negate();
      _dragPlane.setFromNormalAndCoplanarPoint(_camDir, st.position);

      if (updateNdc(event.clientX, event.clientY)) {
        raycaster.setFromCamera(pointerNdc, camera);
        if (raycaster.ray.intersectPlane(_dragPlane, _dragHit)) {
          _dragGrabOffset.copy(st.position).sub(_dragHit);
        } else {
          _dragGrabOffset.set(0, 0, 0);
        }
      }
    };

    mountEl.addEventListener("pointermove", onMountPointerMove, { passive: true });
    mountEl.addEventListener("pointerleave", onMountPointerLeave, { passive: true });
    mountEl.addEventListener("pointerdown", onMountPointerDown, { passive: true });
    window.addEventListener("pointermove", onWindowPointerMove, { passive: true });
    window.addEventListener("pointerup", onWindowPointerUp, { passive: true });
    window.addEventListener("pointercancel", onWindowPointerUp, { passive: true });

    let contextLost = false;
    const onContextLost = (e: Event) => {
      e.preventDefault();
      contextLost = true;
    };
    const onContextRestored = () => {
      contextLost = false;
    };
    canvas.addEventListener("webglcontextlost", onContextLost);
    canvas.addEventListener("webglcontextrestored", onContextRestored);

    const currentLook = new THREE.Vector3(0, 0.86, 0);
    const clock = new THREE.Clock();
    let simTime = 0;
    let lastScreenDraw = -1;
    let frameId = 0;

    const afterDraw = (cb: () => void) => {
      const gl = renderer.getContext() as WebGL2RenderingContext;
      const sync = typeof gl.fenceSync === "function" ? gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0) : null;
      if (!sync) {
        frameId = window.setTimeout(cb, 80);
        return;
      }
      gl.flush();
      const poll = () => {
        const state = gl.getSyncParameter(sync, gl.SYNC_STATUS);
        if (state === gl.UNSIGNALED) {
          frameId = window.setTimeout(poll, 5);
        } else {
          gl.deleteSync(sync);
          frameId = window.setTimeout(cb, 80);
        }
      };
      frameId = window.setTimeout(poll, 5);
    };

    const updateFloatingTooltipPosition = (step: PipelineStep, w: number, h: number) => {
      const el = tooltipRef.current;
      if (!el || step === 0 || w <= 0 || h <= 0) return;

      const station = getStationByStep(step);
      const localAnchor = step === 1 ? anchorLocal1 : step === 2 ? anchorLocal2 : anchorLocal3;

      _projVec.copy(localAnchor).applyMatrix4(station.matrixWorld).project(camera);
      const rawX = ((_projVec.x + 1) / 2) * w;
      const rawY = (-(_projVec.y - 1) / 2) * h;

      if (isCompactLayout) {
        const halfCardW = Math.min(138, w * 0.44);
        const clampedX = Math.min(Math.max(rawX, halfCardW + 12), w - halfCardW - 12);
        if (rawY < 140) {
          const clampedY = Math.max(rawY + 16, 12);
          el.style.transform = `translate3d(${clampedX.toFixed(1)}px, ${clampedY.toFixed(1)}px, 0) translate(-50%, 0)`;
        } else {
          const clampedY = Math.min(rawY - 14, h - 20);
          el.style.transform = `translate3d(${clampedX.toFixed(1)}px, ${clampedY.toFixed(1)}px, 0) translate(-50%, -100%)`;
        }
      } else if (step === 3 || rawX > w * 0.68) {
        const clampedX = Math.min(Math.max(rawX, 280), w - 20);
        const clampedY = Math.min(Math.max(rawY, 96), h - 24);
        el.style.transform = `translate3d(${clampedX.toFixed(1)}px, ${clampedY.toFixed(1)}px, 0) translate(-100%, -50%)`;
      } else {
        const clampedX = Math.min(Math.max(rawX, 20), w - 280);
        const clampedY = Math.min(Math.max(rawY, 96), h - 24);
        el.style.transform = `translate3d(${clampedX.toFixed(1)}px, ${clampedY.toFixed(1)}px, 0) translate(0, -50%)`;
      }
    };

    syncTooltipNowRef.current = (step: PipelineStep) => {
      updateFloatingTooltipPosition(step, mountEl.clientWidth, mountEl.clientHeight);
    };

    const tick = () => {
      const dt = Math.min(clock.getDelta(), 0.05);
      simTime += dt;

      const focusStep = draggingStep !== 0 ? draggingStep : localHovered !== 0 ? localHovered : activeStepRef.current;

      const beat = 0.5 + 0.5 * Math.sin(simTime * 3.8);
      const subPulse = Math.pow(0.5 + 0.5 * Math.sin(simTime * 7.6), 3);
      const energy = 0.45 + 0.35 * beat + 0.2 * subPulse;

      // Smoothly maintain each station's base + drag position (+ subtle hover lift when not dragging)
      if (draggingStep !== 1) {
        const targetX1 = basePositions[0].x + dragOffsets[0].x;
        const targetY1 = basePositions[0].y + dragOffsets[0].y + (focusStep === 1 ? 0.1 : 0);
        station1.position.x = THREE.MathUtils.damp(station1.position.x, targetX1, 10, dt);
        station1.position.y = THREE.MathUtils.damp(station1.position.y, targetY1, 10, dt);
      }
      if (draggingStep !== 2) {
        const targetX2 = basePositions[1].x + dragOffsets[1].x;
        const targetY2 = basePositions[1].y + dragOffsets[1].y + (focusStep === 2 ? 0.1 : 0);
        station2.position.x = THREE.MathUtils.damp(station2.position.x, targetX2, 10, dt);
        station2.position.y = THREE.MathUtils.damp(station2.position.y, targetY2, 10, dt);
      }
      if (draggingStep !== 3) {
        const targetX3 = basePositions[2].x + dragOffsets[2].x;
        const targetY3 = basePositions[2].y + dragOffsets[2].y + (focusStep === 3 ? 0.1 : 0);
        station3.position.x = THREE.MathUtils.damp(station3.position.x, targetX3, 10, dt);
        station3.position.y = THREE.MathUtils.damp(station3.position.y, targetY3, 10, dt);
      }

      // Soften contact shadow subtly if lifted above resting plane
      matContact1.opacity = THREE.MathUtils.clamp(0.52 - Math.max(0, dragOffsets[0].y) * 0.15, 0.15, 0.52);
      matContact2.opacity = THREE.MathUtils.clamp(0.52 - Math.max(0, dragOffsets[1].y) * 0.15, 0.15, 0.52);
      matContact3.opacity = THREE.MathUtils.clamp(0.52 - Math.max(0, dragOffsets[2].y) * 0.15, 0.15, 0.52);

      // Update cables and jacks smoothly whenever any station moves
      rebuildCablesFromWorldPorts(false);

      vinylGroup.rotation.y = -simTime * (focusStep === 1 ? 2.15 : 1.45);
      armPivot.rotation.y = Math.sin(simTime * 0.9) * 0.035;

      for (let i = 0; i < vuCount; i++) {
        const amp =
          0.08 +
          Math.abs(Math.sin(simTime * 5.2 + i * 0.65)) *
            (0.28 + energy * 0.18 + (focusStep === 1 ? 0.12 : 0));
        _vecA.set(0.56 + (i % 2) * 0.11, 0.29 + amp * 0.5, 0.28 - Math.floor(i / 2) * 0.18);
        _scale.set(1, amp, 1);
        _quat.identity();
        _mat4.compose(_vecA, _quat, _scale);
        vuBars.setMatrixAt(i, _mat4);
        vuBars.setColorAt(i, i > 5 ? _colorCyan : _colorBlue);
      }
      vuBars.instanceMatrix.needsUpdate = true;
      if (vuBars.instanceColor) vuBars.instanceColor.needsUpdate = true;

      fxCoreGroup.position.y = 1.0 + Math.sin(simTime * 2.2) * 0.045;
      const orbScale = 1 + subPulse * 0.14 + (focusStep === 2 ? 0.08 : 0);
      innerCrystal.scale.setScalar(orbScale);
      innerCrystal.rotation.y = simTime * 0.95;
      innerCrystal.rotation.x = simTime * 0.5;
      gyroRing1.rotation.x = Math.PI / 3 + Math.sin(simTime * 1.1) * 0.35;
      gyroRing1.rotation.y = simTime * 1.1;
      gyroRing2.rotation.y = -simTime * 0.8;
      gyroRing2.rotation.z = Math.cos(simTime * 0.9) * 0.4;
      matCoreGlow.emissiveIntensity = focusStep === 2 ? 2.15 : 1.4;

      knobGroups.forEach((kg, idx) => {
        kg.rotation.y = Math.sin(simTime * (0.9 + idx * 0.35) + idx) * 0.65;
      });

      for (let i = 0; i < radialBarCount; i++) {
        const theta = (i / radialBarCount) * Math.PI * 2 + simTime * 0.45;
        const barHeight =
          0.12 +
          Math.abs(Math.sin(simTime * 5.8 + i * 0.55)) *
            (0.34 + energy * 0.2 + (focusStep === 2 ? 0.14 : 0));
        const radius = 0.78;
        _vecA.set(Math.cos(theta) * radius, 0.36 + barHeight * 0.5, -0.08 + Math.sin(theta) * radius);
        _quat.setFromAxisAngle(_up, -theta);
        _scale.set(1, barHeight, 1);
        _mat4.compose(_vecA, _quat, _scale);
        radialBars.setMatrixAt(i, _mat4);
        radialBars.setColorAt(i, i % 2 === 0 ? _colorCyan : _colorBlue);
      }
      radialBars.instanceMatrix.needsUpdate = true;
      if (radialBars.instanceColor) radialBars.instanceColor.needsUpdate = true;

      for (let i = 0; i < pulsePerCable; i++) {
        const t1 = ((simTime * 0.55 + i / pulsePerCable) % 1 + 1) % 1;
        cable1Curve.getPointAt(t1, _vecA);
        const s1 = (0.78 + Math.sin(t1 * Math.PI) * 0.48) * layoutStationScale;
        _scale.setScalar(s1);
        _quat.identity();
        _mat4.compose(_vecA, _quat, _scale);
        pulseInstances.setMatrixAt(i, _mat4);
        pulseInstances.setColorAt(i, focusStep === 1 ? _colorActive : _colorCyan);

        const t2 = ((simTime * 0.65 + i / pulsePerCable) % 1 + 1) % 1;
        cable2Curve.getPointAt(t2, _vecB);
        const s2 = (0.82 + Math.sin(t2 * Math.PI) * 0.5) * layoutStationScale;
        _scale.setScalar(s2);
        _mat4.compose(_vecB, _quat, _scale);
        pulseInstances.setMatrixAt(pulsePerCable + i, _mat4);
        pulseInstances.setColorAt(pulsePerCable + i, focusStep === 3 ? _colorActive : _colorBlue);
      }
      pulseInstances.instanceMatrix.needsUpdate = true;
      if (pulseInstances.instanceColor) pulseInstances.instanceColor.needsUpdate = true;

      if (phoneCtx && Math.abs(simTime - lastScreenDraw) >= 0.032) {
        lastScreenDraw = simTime;
        drawPhoneScreen(phoneCtx, simTime, energy + (focusStep === 3 ? 0.22 : 0));
        phoneTexture.needsUpdate = true;
      }

      smoothPX = THREE.MathUtils.damp(smoothPX, pointerX, 5, dt);
      smoothPY = THREE.MathUtils.damp(smoothPY, pointerY, 5, dt);

      const parallaxFactor = draggingStep !== 0 ? 0.12 : 1;
      const tanHalfFov = Math.tan(THREE.MathUtils.degToRad(camera.fov * 0.5));

      if (isCompactLayout) {
        const s = layoutStationScale;
        const halfWorldWidth = (1.25 + 0.55) * s;
        const totalWorldHeight = (3.45 + 0.65 * s) - (-3.2 - 0.2 * s);
        const halfWorldHeight = totalWorldHeight * 0.5 * 1.08;
        const zFitWidth = halfWorldWidth / Math.max(tanHalfFov * camera.aspect * 0.94, 0.1);
        const zFitHeight = halfWorldHeight / Math.max(tanHalfFov * 0.94, 0.1);
        const mobileZ = Math.max(zFitWidth, zFitHeight, 10.5);
        const centerY = (3.45 + 0.3 * s + (-3.2 + 0.5 * s)) * 0.5;

        _vecC.set(smoothPX * 0.22 * parallaxFactor, centerY - smoothPY * 0.12 * parallaxFactor, mobileZ);
        camera.position.x = THREE.MathUtils.damp(camera.position.x, _vecC.x, 5, dt);
        camera.position.y = THREE.MathUtils.damp(camera.position.y, _vecC.y, 5, dt);
        camera.position.z = THREE.MathUtils.damp(camera.position.z, _vecC.z, 5, dt);
        currentLook.x = THREE.MathUtils.damp(currentLook.x, 0, 5, dt);
        currentLook.y = THREE.MathUtils.damp(currentLook.y, centerY, 5, dt);
        currentLook.z = THREE.MathUtils.damp(currentLook.z, 0, 5, dt);
      } else {
        const halfWorldWidth = layoutSpread + 1.38 * layoutStationScale;
        const zFitWidth = halfWorldWidth / Math.max(tanHalfFov * camera.aspect * 0.9, 0.25);
        const zFitHeight = (1.65 * layoutStationScale) / Math.max(tanHalfFov * 0.85, 0.2);
        const desktopZ = Math.max(zFitWidth, zFitHeight, 6.2);

        _vecC.set(smoothPX * 0.34 * parallaxFactor, 2.75 - smoothPY * 0.16 * parallaxFactor, desktopZ);
        camera.position.x = THREE.MathUtils.damp(camera.position.x, _vecC.x, 5, dt);
        camera.position.y = THREE.MathUtils.damp(camera.position.y, _vecC.y, 5, dt);
        camera.position.z = THREE.MathUtils.damp(camera.position.z, _vecC.z, 5, dt);
        currentLook.x = THREE.MathUtils.damp(currentLook.x, 0, 5, dt);
        currentLook.y = THREE.MathUtils.damp(currentLook.y, 0.86, 5, dt);
        currentLook.z = THREE.MathUtils.damp(currentLook.z, 0, 5, dt);
      }
      camera.lookAt(currentLook);
      scene.updateMatrixWorld();

      updateFloatingTooltipPosition(focusStep, mountEl.clientWidth, mountEl.clientHeight);

      if (!contextLost && inViewport) {
        renderer.render(scene, camera);
      }

      if (isSoftwareGl) {
        afterDraw(tick);
      } else {
        frameId = window.requestAnimationFrame(tick);
      }
    };

    if (isSoftwareGl) {
      afterDraw(tick);
    } else {
      frameId = window.requestAnimationFrame(tick);
    }

    return () => {
      window.cancelAnimationFrame(frameId);
      window.clearTimeout(frameId);
      resizeObserver.disconnect();
      intersectionObserver.disconnect();
      mountEl.removeEventListener("pointermove", onMountPointerMove);
      mountEl.removeEventListener("pointerleave", onMountPointerLeave);
      mountEl.removeEventListener("pointerdown", onMountPointerDown);
      window.removeEventListener("pointermove", onWindowPointerMove);
      window.removeEventListener("pointerup", onWindowPointerUp);
      window.removeEventListener("pointercancel", onWindowPointerUp);
      canvas.removeEventListener("webglcontextlost", onContextLost);
      canvas.removeEventListener("webglcontextrestored", onContextRestored);

      syncTooltipNowRef.current = null;
      cable1Mesh.geometry.dispose();
      cable2Mesh.geometry.dispose();
      disposables.forEach((d) => d.dispose());
      renderer.dispose();
      if (canvas.parentNode === mountEl) {
        mountEl.removeChild(canvas);
      }
    };
  }, []);

  return (
    <div className="lp-pipeline-3d">
      <div
        className={`lp-pipeline-3d__viewport${hovered3DStep !== 0 ? " is-hovering" : ""}${isDragging ? " is-dragging" : ""}`}
        ref={mountRef}
      >
        {fallbackMode ? (
          <div className="lp-pipeline-3d__fallback">
            <span>Fluxo interativo 3D do áudio ao TikTok.</span>
          </div>
        ) : null}

        <div
          className={`lp-pipeline-3d__tooltip${activeMeta ? " is-visible" : ""}`}
          ref={tooltipRef}
          role="status"
          aria-live="polite"
          aria-hidden={!activeMeta}
        >
          {activeMeta ? (
            <div key={activeMeta.step} className="lp-pipeline-3d__tooltip-card">
              <strong className="lp-pipeline-3d__tooltip-title">{activeMeta.title}</strong>
              <span className="lp-pipeline-3d__tooltip-desc">{activeMeta.description}</span>
            </div>
          ) : null}
        </div>
      </div>
    </div>
  );
}
