import { useEffect, useRef } from "react";
import { IntroAudioEngine } from "../../lib/introAudio";

interface IntroSequenceProps {
  onComplete: () => void;
}

const TOTAL_SEC = 7.2;
const FOCAL_LEN = 620;

interface GalaxyStar {
  x: number;
  y: number;
  z: number;
  vz: number;
  size: number;
  kind: number; // 0 = branco/azulado, 1 = ciano, 2 = âmbar quente
  twinklePhase: number;
}

interface NebulaCloud {
  angle: number;
  radius: number;
  z: number;
  size: number;
  warm: boolean;
  alpha: number;
}

interface FireEmber {
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
  size: number;
  phase: number;
  curlFreq: number;
  curlAmp: number;
  rot: number;
  vRot: number;
  palette: number; // 0 = brasa dourada-quente, 1 = laranja fogo, 2 = rubi/brasa profunda
  alphaScale: number;
}

const clamp = (v: number, a: number, b: number) => (v < a ? a : v > b ? b : v);
const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
const easeOutExpo = (x: number) => (x >= 1 ? 1 : 1 - Math.pow(2, -10 * clamp(x, 0, 1)));
const easeInOutCubic = (x: number) => {
  const t = clamp(x, 0, 1);
  return t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2;
};

function makeRadialSprite(
  size: number,
  stops: Array<[number, string]>
): HTMLCanvasElement {
  const c = document.createElement("canvas");
  c.width = size;
  c.height = size;
  const ctx = c.getContext("2d");
  if (ctx) {
    const half = size * 0.5;
    const g = ctx.createRadialGradient(half, half, 0, half, half, half);
    for (let i = 0; i < stops.length; i++) {
      g.addColorStop(stops[i][0], stops[i][1]);
    }
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, size, size);
  }
  return c;
}

export function IntroSequence({ onComplete }: IntroSequenceProps) {
  const rootRef = useRef<HTMLDivElement>(null);
  const bgCanvasRef = useRef<HTMLCanvasElement>(null);
  const fgCanvasRef = useRef<HTMLCanvasElement>(null);
  const brandRef = useRef<HTMLDivElement>(null);
  const glintRef = useRef<HTMLDivElement>(null);
  const onCompleteRef = useRef(onComplete);
  onCompleteRef.current = onComplete;

  useEffect(() => {
    const rootEl = rootRef.current;
    const bgCanvas = bgCanvasRef.current;
    const fgCanvas = fgCanvasRef.current;
    if (!rootEl || !bgCanvas || !fgCanvas) return;

    const bgCtx = bgCanvas.getContext("2d", { alpha: false });
    const fgCtx = fgCanvas.getContext("2d", { alpha: true });
    if (!bgCtx || !fgCtx) {
      onCompleteRef.current();
      return;
    }

    const audio = new IntroAudioEngine();
    let unlocked = false;
    const unlockAudio = () => {
      if (unlocked) return;
      void audio.tryUnlock().then((ok) => {
        if (ok) unlocked = true;
      });
    };
    unlockAudio();
    window.addEventListener("pointerdown", unlockAudio, { passive: true });
    window.addEventListener("touchstart", unlockAudio, { passive: true });
    window.addEventListener("keydown", unlockAudio, { passive: true });

    // Sprites pré-renderizados (zero shadowBlur ou ctx.filter por frame)
    const emberHotSprite = makeRadialSprite(128, [
      [0, "rgba(255, 252, 232, 0.98)"],
      [0.16, "rgba(255, 206, 92, 0.92)"],
      [0.42, "rgba(249, 115, 22, 0.56)"],
      [0.72, "rgba(185, 28, 28, 0.18)"],
      [1, "rgba(127, 29, 29, 0)"],
    ]);
    const emberOrangeSprite = makeRadialSprite(128, [
      [0, "rgba(255, 236, 178, 0.94)"],
      [0.24, "rgba(251, 146, 60, 0.82)"],
      [0.54, "rgba(234, 88, 12, 0.42)"],
      [0.82, "rgba(154, 52, 18, 0.12)"],
      [1, "rgba(124, 45, 18, 0)"],
    ]);
    const emberDeepSprite = makeRadialSprite(128, [
      [0, "rgba(254, 215, 170, 0.88)"],
      [0.25, "rgba(239, 68, 68, 0.68)"],
      [0.58, "rgba(185, 28, 28, 0.32)"],
      [1, "rgba(69, 10, 10, 0)"],
    ]);
    const nebulaWarmSprite = makeRadialSprite(128, [
      [0, "rgba(251, 146, 60, 0.32)"],
      [0.4, "rgba(194, 65, 12, 0.16)"],
      [0.75, "rgba(88, 28, 135, 0.08)"],
      [1, "rgba(2, 4, 10, 0)"],
    ]);
    const nebulaCoolSprite = makeRadialSprite(128, [
      [0, "rgba(56, 189, 248, 0.28)"],
      [0.42, "rgba(37, 99, 235, 0.16)"],
      [0.78, "rgba(49, 46, 129, 0.08)"],
      [1, "rgba(2, 4, 10, 0)"],
    ]);

    // 1) Estrelas da galáxia + fluxo de velocidade 3D
    const stars: GalaxyStar[] = Array.from({ length: 280 }, (_, idx) => {
      const arm = idx % 3;
      const t = (idx / 280) * Math.PI * 5.2;
      const armOffset = (arm * Math.PI * 2) / 3;
      const scatter = (((idx * 73) % 100) / 100 - 0.5) * 320;
      const radial = 85 + (idx / 280) * 1050;
      const angle = t + armOffset + (((idx * 19) % 100) / 100) * 0.48;
      return {
        x: Math.cos(angle) * radial + scatter,
        y: Math.sin(angle) * radial * 0.62 + scatter * 0.6,
        z: ((idx * 47) % 1750) - 150,
        vz: 340 + (idx % 9) * 75,
        size: 1.1 + (idx % 4) * 0.65,
        kind: idx % 7 === 0 ? 2 : idx % 3 === 0 ? 1 : 0,
        twinklePhase: idx * 0.71,
      };
    });

    // 2) Nuvens volumétricas de nebulosa espiral
    const nebulas: NebulaCloud[] = Array.from({ length: 22 }, (_, idx) => {
      const arm = idx % 2;
      return {
        angle: arm * Math.PI + (idx / 22) * Math.PI * 2.6,
        radius: 120 + (idx / 22) * 580,
        z: 240 + (idx % 6) * 190,
        size: 320 + (idx % 5) * 110,
        warm: idx % 3 === 0,
        alpha: 0.36 + (idx % 4) * 0.08,
      };
    });

    // 3) Brasas de fogo em profundidade média (atrás do logótipo)
    const bgEmbers: FireEmber[] = Array.from({ length: 125 }, (_, idx) => ({
      x: (((idx * 197) % 1800) - 900) * 1.15,
      y: (((idx * 131) % 1200) - 600) * 1.15,
      z: 70 + ((idx * 61) % 1180),
      vx: (((idx * 29) % 60) - 30) * 1.4,
      vy: -(95 + (idx % 8) * 32), // sobem como faúlhas de fogueira
      vz: 145 + (idx % 6) * 42,
      size: 16 + (idx % 7) * 9,
      phase: idx * 0.93,
      curlFreq: 1.1 + (idx % 5) * 0.42,
      curlAmp: 42 + (idx % 6) * 16,
      rot: (idx * 0.5) % (Math.PI * 2),
      vRot: ((idx % 2 === 0 ? 1 : -1) * (0.4 + (idx % 4) * 0.2)),
      palette: idx % 3,
      alphaScale: 0.65 + (idx % 4) * 0.09,
    }));

    // 4) Partículas GIGANTES de fogo em primeiro plano (passam bem perto da lente em slow-motion)
    const fgEmbers: FireEmber[] = Array.from({ length: 28 }, (_, idx) => ({
      x: (((idx * 263) % 1400) - 700) * 1.05,
      y: (((idx * 179) % 980) - 440) * 1.15,
      z: -320 + ((idx * 43) % 520), // muito próximas da câmara
      vx: (((idx * 37) % 80) - 40) * 1.6,
      vy: -(110 + (idx % 6) * 36),
      vz: 185 + (idx % 5) * 44,
      size: 92 + (idx % 6) * 44, // partículas gigantes na tela
      phase: idx * 1.37,
      curlFreq: 0.85 + (idx % 4) * 0.35,
      curlAmp: 58 + (idx % 5) * 20,
      rot: (idx * 0.8) % (Math.PI * 2),
      vRot: ((idx % 2 === 0 ? 1 : -1) * (0.35 + (idx % 3) * 0.2)),
      palette: idx % 3,
      alphaScale: 0.52 + (idx % 4) * 0.11,
    }));

    let targetPtrX = 0;
    let targetPtrY = 0;
    let ptrX = 0;
    let ptrY = 0;

    const onPointerMove = (e: PointerEvent) => {
      const w = Math.max(window.innerWidth, 1);
      const h = Math.max(window.innerHeight, 1);
      targetPtrX = clamp((e.clientX / w - 0.5) * 2, -1, 1);
      targetPtrY = clamp((e.clientY / h - 0.5) * 2, -1, 1);
    };
    window.addEventListener("pointermove", onPointerMove, { passive: true });

    let viewW = 1;
    let viewH = 1;
    const resize = () => {
      const dpr = Math.min(window.devicePixelRatio || 1, 1.5);
      viewW = Math.max(window.innerWidth, 1);
      viewH = Math.max(window.innerHeight, 1);
      bgCanvas.width = Math.round(viewW * dpr);
      bgCanvas.height = Math.round(viewH * dpr);
      fgCanvas.width = Math.round(viewW * dpr);
      fgCanvas.height = Math.round(viewH * dpr);
      bgCtx.setTransform(dpr, 0, 0, dpr, 0, 0);
      fgCtx.setTransform(dpr, 0, 0, dpr, 0, 0);
    };
    resize();
    window.addEventListener("resize", resize);

    let rafId = 0;
    let finished = false;
    const t0 = performance.now();
    let prevNow = t0;

    let cueWarpStart = false;
    let cueSlowDrop = false;
    let cueBrandReveal = false;
    let cueGlint = false;
    let cueExitWarp = false;

    const drawEmberLayer = (
      ctx: CanvasRenderingContext2D,
      list: FireEmber[],
      simDt: number,
      elapsed: number,
      camX: number,
      camY: number,
      camZTravel: number,
      cx: number,
      cy: number,
      warpSpeed: number,
      parallaxMult: number,
      zWrapMin: number,
      zWrapSpan: number,
      yWrapBound: number,
      isForeground: boolean,
      globalFade: number
    ) => {
      ctx.save();
      ctx.globalCompositeOperation = "lighter";
      for (let i = 0; i < list.length; i++) {
        const e = list[i];
        const curlX = Math.sin(elapsed * e.curlFreq + e.phase) * e.curlAmp;
        const curlY = Math.cos(elapsed * (e.curlFreq * 0.8) + e.phase) * (e.curlAmp * 0.35);

        e.x += (e.vx + curlX) * simDt;
        e.y += (e.vy + curlY) * simDt;
        e.z -= e.vz * (0.65 + warpSpeed * 2.2) * simDt;
        e.rot += e.vRot * simDt;

        if (e.x > 1050) e.x -= 2100;
        else if (e.x < -1050) e.x += 2100;

        if (e.y < -yWrapBound) e.y += yWrapBound * 2;
        else if (e.y > yWrapBound) e.y -= yWrapBound * 2;

        if (e.z < zWrapMin) {
          e.z += zWrapSpan;
        }

        const zRel = e.z - camZTravel * (isForeground ? 0.52 : 0.36);
        if (zRel <= -FOCAL_LEN + 32) continue;

        const sc = FOCAL_LEN / (FOCAL_LEN + zRel);
        const par = clamp(sc * parallaxMult, 0.25, 3.6);
        const sx = cx + (e.x - camX * par) * sc;
        const sy = cy + (e.y - camY * par) * sc;

        const drawSize = e.size * sc;
        if (
          sx < -drawSize ||
          sx > viewW + drawSize ||
          sy < -drawSize ||
          sy > viewH + drawSize
        ) {
          continue;
        }

        const depthVisibility =
          clamp((zWrapMin + zWrapSpan - zRel) / 260, 0, 1) *
          clamp((zRel + FOCAL_LEN * 0.72) / 140, 0, 1);
        const flicker = 0.84 + 0.16 * Math.sin(elapsed * 7.5 + e.phase);
        const alpha = clamp(depthVisibility * e.alphaScale * flicker * globalFade, 0, 0.92);
        if (alpha <= 0.01) continue;

        const sprite =
          e.palette === 0
            ? emberHotSprite
            : e.palette === 1
            ? emberOrangeSprite
            : emberDeepSprite;

        ctx.globalAlpha = alpha;

        // Durante hipervelocidade alonga a brasa na direção radial; em slow-motion mantém forma orgânica de fogo
        if (warpSpeed > 0.45 && !isForeground) {
          const prevSc = FOCAL_LEN / (FOCAL_LEN + zRel + e.vz * warpSpeed * 0.05);
          const px = cx + (e.x - camX * par) * prevSc;
          const py = cy + (e.y - camY * par) * prevSc;
          const angle = Math.atan2(sy - py, sx - px);
          const stretch = 1 + warpSpeed * 2.2;
          ctx.save();
          ctx.translate(sx, sy);
          ctx.rotate(angle);
          ctx.scale(stretch, 0.78);
          ctx.drawImage(sprite, -drawSize * 0.5, -drawSize * 0.5, drawSize, drawSize);
          ctx.restore();
        } else {
          // Leve alongamento orgânico de brasa/chama subindo em slow-motion
          ctx.save();
          ctx.translate(sx, sy);
          ctx.rotate(e.rot * 0.25 + Math.sin(elapsed * 1.4 + e.phase) * 0.12);
          ctx.scale(1.0, isForeground ? 1.18 : 1.08);
          ctx.drawImage(sprite, -drawSize * 0.5, -drawSize * 0.5, drawSize, drawSize);
          ctx.restore();
        }
      }
      ctx.restore();
    };

    const tick = (now: number) => {
      if (finished) return;
      const elapsed = (now - t0) / 1000;
      const rawDt = Math.min(Math.max((now - prevNow) / 1000, 0.001), 0.05);
      prevNow = now;

      // Gatilhos sonoros sincronizados às fases
      if (!cueWarpStart && elapsed >= 0.04) {
        cueWarpStart = true;
        audio.triggerCue("warpStart");
      }
      if (!cueSlowDrop && elapsed >= 1.75) {
        cueSlowDrop = true;
        audio.triggerCue("slowDrop");
      }
      if (!cueBrandReveal && elapsed >= 2.95) {
        cueBrandReveal = true;
        audio.triggerCue("brandReveal");
      }
      if (!cueGlint && elapsed >= 4.25) {
        cueGlint = true;
        audio.triggerCue("glint");
      }
      if (!cueExitWarp && elapsed >= 5.75) {
        cueExitWarp = true;
        audio.triggerCue("exitWarp");
      }

      // Curva cinematográfica de velocidade x slow-motion:
      // 0..1.75s: hipervelocidade crescente | 1.75..5.65s: SLOW-MOTION profundo | 5.65..7.2s: hipervelocidade de saída
      let warpSpeed = 0.18;
      let timeScale = 1.0;

      if (elapsed < 1.75) {
        const p = easeInOutCubic(elapsed / 1.4);
        warpSpeed = lerp(0.45, 2.35, p);
        timeScale = lerp(0.95, 1.55, p);
      } else if (elapsed < 5.65) {
        const enterSlow = easeOutExpo((elapsed - 1.75) / 0.55);
        warpSpeed = lerp(2.35, 0.11, enterSlow);
        timeScale = lerp(1.55, 0.2, enterSlow);
      } else {
        const exitP = easeInOutCubic((elapsed - 5.65) / 1.35);
        warpSpeed = lerp(0.11, 3.2, exitP);
        timeScale = lerp(0.2, 1.85, exitP);
      }

      const simDt = rawDt * timeScale;
      const slowGlow = clamp(1 - Math.abs(warpSpeed - 0.11) * 0.45, 0, 1);

      // Interpolação suave do parallax do cursor + deriva orbital 3D da câmara
      ptrX = lerp(ptrX, targetPtrX, 1 - Math.exp(-rawDt * 5.2));
      ptrY = lerp(ptrY, targetPtrY, 1 - Math.exp(-rawDt * 5.2));

      const exitP = clamp((elapsed - 5.65) / (TOTAL_SEC - 5.65), 0, 1);
      const exitEase = easeInOutCubic(exitP);

      const camZTravel = exitEase * 860;
      const camX = Math.sin(elapsed * 0.58) * 34 + ptrX * 92;
      const camY = Math.cos(elapsed * 0.46) * 24 + ptrY * 62;

      const W = viewW;
      const H = viewH;
      const cx = W * 0.5;
      const cy = H * 0.5;
      const minDim = Math.min(W, H);

      const sceneOpacity = clamp(1 - Math.pow(exitP, 1.65), 0, 1);
      rootEl.style.opacity = sceneOpacity.toFixed(4);

      // ================================================================
      // CANVAS DE FUNDO: Céu cósmico profundo + Galáxia espiral + Estrelas Warp + Brasas médias
      // ================================================================
      bgCtx.fillStyle = "#020308";
      bgCtx.fillRect(0, 0, W, H);

      const bgGrad = bgCtx.createRadialGradient(
        cx - camX * 0.24,
        cy - camY * 0.24,
        minDim * 0.03,
        cx,
        cy,
        Math.max(W, H) * 0.92
      );
      bgGrad.addColorStop(0, `rgba(28, 16, 46, ${(0.55 + slowGlow * 0.2).toFixed(3)})`);
      bgGrad.addColorStop(0.35, "rgba(10, 16, 36, 0.88)");
      bgGrad.addColorStop(0.75, "rgba(4, 7, 18, 0.96)");
      bgGrad.addColorStop(1, "rgba(2, 3, 8, 1)");
      bgCtx.fillStyle = bgGrad;
      bgCtx.fillRect(0, 0, W, H);

      // Nebulosa espiral da galáxia rodando lentamente em 3D
      const galaxySpin = elapsed * 0.14;
      bgCtx.save();
      bgCtx.globalCompositeOperation = "lighter";
      for (let i = 0; i < nebulas.length; i++) {
        const nb = nebulas[i];
        const a = nb.angle + galaxySpin;
        const gx = Math.cos(a) * nb.radius;
        const gy = Math.sin(a) * nb.radius * 0.56;
        const gz = nb.z + Math.sin(a) * 140 - camZTravel * 0.25;
        if (gz <= -FOCAL_LEN + 60) continue;

        const sc = FOCAL_LEN / (FOCAL_LEN + gz);
        const sx = cx + (gx - camX * 0.35) * sc;
        const sy = cy + (gy - camY * 0.35) * sc;
        const sz = nb.size * sc * (1 + exitEase * 0.7);
        bgCtx.globalAlpha = nb.alpha * clamp(1 - exitEase * 0.7, 0.15, 1);
        bgCtx.drawImage(
          nb.warm ? nebulaWarmSprite : nebulaCoolSprite,
          sx - sz * 0.5,
          sy - sz * 0.5,
          sz,
          sz
        );
      }
      bgCtx.restore();

      // Estrelas 3D da galáxia com rasto de hipervelocidade
      bgCtx.save();
      bgCtx.globalCompositeOperation = "lighter";
      const starTwist = elapsed * 0.08;
      const cosTw = Math.cos(starTwist);
      const sinTw = Math.sin(starTwist);

      for (let i = 0; i < stars.length; i++) {
        const st = stars[i];
        st.z -= st.vz * (0.28 + warpSpeed * 2.5) * simDt;
        if (st.z < -FOCAL_LEN + 35) {
          st.z += 1750;
        }
        const zRel = st.z - camZTravel * 0.32;
        if (zRel <= -FOCAL_LEN + 25) continue;

        // Rotação suave do plano galáctico
        const rx = st.x * cosTw - st.y * sinTw;
        const ry = st.x * sinTw + st.y * cosTw;

        const sc = FOCAL_LEN / (FOCAL_LEN + zRel);
        const par = clamp(sc * 0.75, 0.15, 1.8);
        const sx = cx + (rx - camX * par) * sc;
        const sy = cy + (ry - camY * par) * sc;
        if (sx < -90 || sx > W + 90 || sy < -90 || sy > H + 90) continue;

        const twinkle = 0.68 + 0.32 * Math.sin(elapsed * 3.2 + st.twinklePhase);
        const zAlpha =
          clamp((1700 - zRel) / 480, 0, 1) *
          clamp((zRel + FOCAL_LEN * 0.68) / 140, 0, 1);
        const alpha = clamp(zAlpha * twinkle * (0.55 + Math.min(warpSpeed, 1.5) * 0.3), 0, 0.95);

        const color =
          st.kind === 0 ? "#e2e8f0" : st.kind === 1 ? "#38bdf8" : "#fdba74";

        if (warpSpeed > 0.38) {
          const streakStep = st.vz * warpSpeed * 0.048;
          const prevSc = FOCAL_LEN / (FOCAL_LEN + zRel + streakStep);
          const px = cx + (rx - camX * par) * prevSc;
          const py = cy + (ry - camY * par) * prevSc;
          bgCtx.strokeStyle = color;
          bgCtx.globalAlpha = alpha;
          bgCtx.lineWidth = Math.max(0.8, st.size * sc * 0.85);
          bgCtx.beginPath();
          bgCtx.moveTo(px, py);
          bgCtx.lineTo(sx, sy);
          bgCtx.stroke();
        } else {
          bgCtx.fillStyle = color;
          bgCtx.globalAlpha = alpha;
          bgCtx.beginPath();
          bgCtx.arc(sx, sy, Math.max(0.7, st.size * sc * 0.82), 0, Math.PI * 2);
          bgCtx.fill();
        }
      }
      bgCtx.restore();

      // Brasas médias atrás da marca ÀUDEO X
      drawEmberLayer(
        bgCtx,
        bgEmbers,
        simDt,
        elapsed,
        camX,
        camY,
        camZTravel,
        cx,
        cy,
        warpSpeed,
        1.05,
        -120,
        1250,
        680,
        false,
        0.92
      );

      // ================================================================
      // PALCO 3D HTML: Marca ÀUDEO X + Reflexo Ótico
      // ================================================================
      const brandEl = brandRef.current;
      if (brandEl) {
        const enterP = easeOutExpo((elapsed - 2.65) / 1.15);
        const exitBrand = easeInOutCubic((elapsed - 5.55) / 0.95);
        const rotY = (-ptrX * 10 + Math.sin(elapsed * 0.85) * 2.6).toFixed(2);
        const rotX = (ptrY * 7.5 + (1 - enterP) * 18).toFixed(2);
        const tx = (-camX * 0.22).toFixed(1);
        const ty = (-camY * 0.22).toFixed(1);
        const zDepth = (-260 * (1 - enterP) + exitBrand * 460).toFixed(1);
        const brandOpacity = clamp(enterP * (1 - exitBrand), 0, 1);

        brandEl.style.opacity = brandOpacity.toFixed(4);
        brandEl.style.transform = `perspective(1100px) translate3d(${tx}px, ${ty}px, ${zDepth}px) rotateX(${rotX}deg) rotateY(${rotY}deg)`;
      }

      const glintEl = glintRef.current;
      if (glintEl) {
        const glintP = clamp((elapsed - 4.15) / 0.95, 0, 1);
        if (glintP > 0 && glintP < 1) {
          glintEl.style.opacity = Math.sin(glintP * Math.PI).toFixed(3);
          glintEl.style.transform = `translateX(${(-120 + glintP * 240).toFixed(1)}%) skewX(-18deg)`;
        } else {
          glintEl.style.opacity = "0";
        }
      }

      // ================================================================
      // CANVAS DE PRIMEIRO PLANO: Partículas GIGANTES de fogo em slow-motion passando à frente da câmara
      // ================================================================
      fgCtx.clearRect(0, 0, W, H);
      drawEmberLayer(
        fgCtx,
        fgEmbers,
        simDt,
        elapsed,
        camX,
        camY,
        camZTravel,
        cx,
        cy,
        warpSpeed,
        2.35, // forte paralaxe 3D de primeiro plano
        -380,
        620,
        520,
        true,
        1.0 - exitEase * 0.45
      );

      if (elapsed >= TOTAL_SEC) {
        finished = true;
        audio.fadeOutAndClose();
        onCompleteRef.current();
        return;
      }

      rafId = window.requestAnimationFrame(tick);
    };

    rafId = window.requestAnimationFrame(tick);

    return () => {
      finished = true;
      window.cancelAnimationFrame(rafId);
      window.removeEventListener("resize", resize);
      window.removeEventListener("pointermove", onPointerMove);
      window.removeEventListener("pointerdown", unlockAudio);
      window.removeEventListener("touchstart", unlockAudio);
      window.removeEventListener("keydown", unlockAudio);
      audio.fadeOutAndClose();
    };
  }, []);

  return (
    <div
      ref={rootRef}
      className="lp-intro"
      role="region"
      aria-label="Animação de apresentação do Àudeo X"
    >
      <canvas ref={bgCanvasRef} className="lp-intro__canvas" aria-hidden="true" />

      <div className="lp-intro__stage">
        <div ref={brandRef} className="lp-intro__brand-lockup">
          <div className="lp-intro__brand-wrap">
            <span className="lp-intro__wordmark">
              ÀUDEO<span>X</span>
            </span>
            <div ref={glintRef} className="lp-intro__glint" aria-hidden="true" />
          </div>
          <p className="lp-intro__tagline">Som em movimento visual</p>
        </div>
      </div>

      <canvas ref={fgCanvasRef} className="lp-intro__fg-canvas" aria-hidden="true" />
    </div>
  );
}
