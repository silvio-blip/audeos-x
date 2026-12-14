import { useEffect, useRef, useState, useCallback } from 'react';
import { audioBufferToWavBlob, computeFrameBytes, mulberry32, normalizeVideoChunk, buildAvcC, Mp4Muxer } from '../lib/offlineExport';

const clamp = (v: number, a: number, b: number) => Math.max(a, Math.min(b, v));
const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
// Grelha fixa de simulação partilhada por prévia e exportação: passo de 1/60s (a exportação codifica
// cada step se fps=60, ou um em cada dois se fps=30 — sequências idênticas ⇒ frames idênticos).
const SIM_H = 1 / 60;
type DecodedAudio = { chans: Float32Array[]; sr: number; mono: Float32Array | null };
const VIDEO_EXTENSIONS = ['.mp4', '.mov', '.webm', '.m4v', '.mkv'];
const isVideoFile = (file: File): boolean =>
  file.type.startsWith('video/') || VIDEO_EXTENSIONS.some((ext) => file.name.toLowerCase().endsWith(ext));
// Acima deste limite não se materializa o WAV extraído (ficheiro enorme): mantém-se a
// fonte original no elemento de áudio; a cadeia descodificada continua a alimentar tudo.
const WAV_EXTRACT_MAX_SEC = 1200;

const PALETTES: Record<string, string[]> = {
  neon:   ['#00f5d4', '#00bbf9', '#9b5de5', '#f15bb5'],
  sunset: ['#fee440', '#f77f00', '#fc3f5d', '#b5179e'],
  ocean:  ['#80ffdb', '#00c2e8', '#4361ee', '#3a0ca3'],
  violet: ['#c77dff', '#9d4edd', '#f72585', '#4cc9f0'],
  fire:   ['#ffea00', '#ff7700', '#ff006e', '#8338ec'],
  mono:   ['#ffffff', '#ced4da', '#8d99ae', '#495057'],
};

function hexToRgb(hex: string): [number, number, number] {
  const n = parseInt(hex.slice(1), 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

// Cache de paletas: 256 amostras RGB pré-interpoladas por (cores + brilho quantizado).
// Evita parseInt/lerp/alocações de arrays a cada chamada de samplePalette (centenas/frame).
const paletteCache = new Map<string, Uint8ClampedArray>();
function getPaletteRGB(cols: string[], brightness: number): Uint8ClampedArray {
  const brq = Math.round(brightness * 100);
  const key = cols.join(',') + '|' + brq;
  let hit = paletteCache.get(key);
  if (hit) return hit;
  const rgbCols = cols.map(hexToRgb);
  const out = new Uint8ClampedArray(256 * 3);
  const segs = Math.max(1, rgbCols.length - 1);
  for (let i = 0; i < 256; i++) {
    const t = (i / 255) * segs;
    const si = Math.min(segs - 1, Math.floor(t));
    const f = t - si;
    const a = rgbCols[si], b = rgbCols[si + 1] || a;
    out[i * 3] = clamp(lerp(a[0], b[0], f) * brightness, 0, 255);
    out[i * 3 + 1] = clamp(lerp(a[1], b[1], f) * brightness, 0, 255);
    out[i * 3 + 2] = clamp(lerp(a[2], b[2], f) * brightness, 0, 255);
  }
  if (paletteCache.size > 32) paletteCache.clear();
  paletteCache.set(key, out);
  return out;
}

interface VisualizerState {
  mode: 'circular' | 'triangular' | 'vertical';
  palette: string;
  sensitivity: number;
  bars: number;
  brightness: number;
  pulse: number;
  centerSize: number;
  rotationSpeed: number;
  bgDim: number;
  particles: boolean;
  particleCount: number;
  particleReactivity: number;
  particleStyle: 'sparks' | 'leaves' | 'geometric';
  ring: boolean;
  glow: boolean;
  mirror: boolean;
  customColorA: string;
  customColorB: string;
  showTimer: boolean;
  timerPosition: 'top' | 'bottom';
}

interface FrequencyLevels {
  bass: number;
  mid: number;
  treble: number;
  level: number;
  beat: number;
  ringDrive: number;
}

interface VisualizerControls {
  play: () => Promise<void>;
  pause: () => void;
  stop: () => void;
  loadAudio: (file: File) => Promise<void>;
  loadImage: (file: File) => Promise<void>;
  clearImage: () => void;
  setMode: (mode: VisualizerState['mode']) => void;
  setPalette: (palette: string) => void;
  setCustomColors: (a: string, b: string) => void;
  setSensitivity: (v: number) => void;
  setBars: (v: number) => void;
  setBrightness: (v: number) => void;
  setPulse: (v: number) => void;
  setCenterSize: (v: number) => void;
  setRotationSpeed: (v: number) => void;
  setBgDim: (v: number) => void;
  setParticles: (v: boolean) => void;
  setParticleCount: (v: number) => void;
  setParticleReactivity: (v: number) => void;
  setParticleStyle: (v: 'sparks' | 'leaves' | 'geometric') => void;
  setRing: (v: boolean) => void;
  setGlow: (v: boolean) => void;
  setMirror: (v: boolean) => void;
  setShowTimer: (v: boolean) => void;
  setTimerPosition: (v: 'top' | 'bottom') => void;
  startRecording: (resolution: string, fps: number) => Promise<void>;
  stopRecording: () => void;
  exportState: { active: boolean; phase: string; progress: number; etaSec: number; error: string | null };
  startExport: (resolution: string, fps: number, trimStartSec: number, trimEndSec: number) => Promise<Blob | null>;
  cancelExport: () => void;
  recordingState: { recording: boolean; time: string; size: string };
  audioState: { playing: boolean; duration: number; currentTime: number; loop: boolean };
  setLoop: (v: boolean) => void;
  seek: (t: number) => void;
  setVolume: (v: number) => void;
  frequencyLevels: FrequencyLevels;
  canvasRef: React.RefObject<HTMLCanvasElement>;
  visualState: VisualizerState;
}

interface Particle {
  x: number; y: number; vx: number; vy: number;
  life: number; max: number; size: number; t: number;
  z: number; rot: number; vr: number; kind: number; seed: number; active: boolean;
}

const MAX_PARTICLES = 420;
const MAX_POINTS = 256;

export function useVisualizer(): VisualizerControls {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const audioRef = useRef<HTMLAudioElement>(null);

  const [state, setState] = useState<VisualizerState>({
    mode: 'circular',
    palette: 'neon',
    sensitivity: 1.2,
    bars: 96,
    brightness: 1,
    pulse: 1,
    centerSize: 1,
    rotationSpeed: 1,
    bgDim: 0.55,
    particles: true,
    particleCount: 160,
    particleReactivity: 1,
    particleStyle: 'sparks',
    ring: true,
    glow: true,
    mirror: true,
    customColorA: '#00f5d4',
    customColorB: '#7b2ff7',
    showTimer: true,
    timerPosition: 'bottom',
  });

  // Espelho do estado para o loop de animação ler sem reiniciar o rAF a cada slider.
  const stateRef = useRef(state);
  stateRef.current = state;

  const [frequencyLevels, setFrequencyLevels] = useState<FrequencyLevels>({
    bass: 0, mid: 0, treble: 0, level: 0, beat: 0, ringDrive: 0,
  });

  const [recordingState, setRecordingState] = useState({ recording: false, time: '00:00', size: '0 MB' });
  const [exportState, setExportState] = useState<{ active: boolean; phase: string; progress: number; etaSec: number; error: string | null }>({
    active: false, phase: '', progress: 0, etaSec: 0, error: null,
  });
  const [audioState, setAudioState] = useState({ playing: false, duration: 0, currentTime: 0, loop: false });

  // Internal refs
  const actxRef = useRef<AudioContext | null>(null);
  const analyserRef = useRef<AnalyserNode | null>(null);
  const streamDestRef = useRef<MediaStreamAudioDestinationNode | null>(null);
  const freqDataRef = useRef<Uint8Array | null>(null);
  const timeDataRef = useRef<Uint8Array | null>(null);
  const barSmoothRef = useRef<Float32Array>(new Float32Array(512));
  // Buffers reutilizáveis (ping-pong de smoothing + valores circulares + anel de onda)
  const scratchARef = useRef<Float32Array>(new Float32Array(512));
  const scratchBRef = useRef<Float32Array>(new Float32Array(512));
  const circValsRef = useRef<Float32Array>(new Float32Array(512));
  const ringValsRef = useRef<Float32Array>(new Float32Array(160));
  const pointsRef = useRef<Array<{ x: number, y: number }>>(
    Array.from({ length: MAX_POINTS }, () => ({ x: 0, y: 0 }))
  );
  const vertsRef = useRef<Array<{ x: number, y: number }>>(
    Array.from({ length: 3 }, () => ({ x: 0, y: 0 }))
  );
  const particlesRef = useRef<Particle[]>(
    Array.from({ length: MAX_PARTICLES }, () => ({
      x: 0, y: 0, vx: 0, vy: 0, life: 0, max: 1, size: 1, t: 0,
      z: 0.5, rot: 0, vr: 0, kind: 0, seed: 0, active: false,
    }))
  );
  const particleCursorRef = useRef<number>(0);
  const exportActiveRef = useRef<boolean>(false);
  const cancelExportRef = useRef<boolean>(false);
  const discardRef = useRef<boolean>(false);
  const audioFileRef = useRef<File | null>(null);
  const rngRef = useRef<() => number>(Math.random);
  const encodersRef = useRef<{ v: any; a: any }>({ v: null, a: null });
  const decodedRef = useRef<DecodedAudio | null>(null);
  const simStepRef = useRef<number>(-1);
  const lastPausedKeyRef = useRef<string | null>(null);
  const smPrevRef = useRef<Float32Array>(new Float32Array(1024));
  const smInitRef = useRef<boolean>(false);
  const freqScratchRef = useRef<Uint8Array>(new Uint8Array(1024));
  const lastMediaTRef = useRef<number>(0);
  const activeSrRef = useRef<number>(0);
  const virtualTimeRef = useRef<number>(0);
  const bgImageRef = useRef<HTMLImageElement | null>(null);
  const bgCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const smokeCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const recorderRef = useRef<MediaRecorder | null>(null);
  const chunksRef = useRef<Blob[]>([]);
  const recStartRef = useRef<number>(0);
  const recTimerRef = useRef<number | null>(null);
  const animationRef = useRef<number | null>(null);
  const lastTsRef = useRef<number>(performance.now());
  const dtRef = useRef<number>(1 / 60);
  const rotationRef = useRef<number>(0);
  const levelsRef = useRef<FrequencyLevels & { sub: number }>({ bass: 0, sub: 0, mid: 0, treble: 0, level: 0, beat: 0, ringDrive: 0 });
  const ringFastRef = useRef<number>(0);
  const beatSlowRef = useRef<number | null>(null);
  const beatPulseRef = useRef<number>(0);
  const lastLevelsTRef = useRef<number>(0);
  const camZoomRef = useRef<number>(1);
  const parXRef = useRef<number>(0);
  const parYRef = useRef<number>(0);
  const lastBeatLevelRef = useRef<number>(0);
  const lastBeatGateRef = useRef<number>(-9);
  const beatCutStartRef = useRef<number>(-9);
  const shineStartRef = useRef<number>(-9);
  const audioUrlRef = useRef<string | null>(null);
  const lastAudioTimeUpdateRef = useRef<number>(0);
  const wavUrlRef = useRef<string | null>(null);
  const imageUrlRef = useRef<string | null>(null);
  // Cache de gradientes estáticos por tamanho do canvas
  const bgGradRef = useRef<{ key: string, grad: CanvasGradient } | null>(null);
  const vignetteRef = useRef<{ key: string, grad: CanvasGradient } | null>(null);
  const triPointRef = useRef<{ x: number, y: number, nx: number, ny: number, seg: number }>({ x: 0, y: 0, nx: 0, ny: 0, seg: 0 });
  const segLenRef = useRef<Float32Array>(new Float32Array(3));
  const timerStartRef = useRef<number>(0);
  const prevShowTimerRef = useRef<boolean>(true);
  const beatKickRef = useRef<number>(0);
  const lastHitRef = useRef<number>(-9);
  const prevEnergyRef = useRef<number>(0);
  const rawEnergyRef = useRef<number>(0);
  const rawValidRef = useRef<boolean>(false);
  const parCalmRef = useRef<number>(1);
  const prevSynthBeatRef = useRef<number>(0);
  const pendingHitRef = useRef<boolean>(false);
  const ringSmoothRef = useRef<Float32Array>(new Float32Array(512));
  const ringPrevRef = useRef<Float32Array>(new Float32Array(512));
  const contourSmoothRef = useRef<Float32Array>(new Float32Array(512));
  const contourPrevRef = useRef<Float32Array>(new Float32Array(512));
  const contourOutRef = useRef<{ v: number, tr: number }>({ v: 0, tr: 0 });

  const samplePalette = (t: number, alpha = 1): string => {
    const st = stateRef.current;
    const cols = st.palette === 'custom'
      ? [st.customColorA, st.customColorB]
      : PALETTES[st.palette] || PALETTES.neon;
    const rgb = getPaletteRGB(cols, st.brightness);
    const idx = Math.round(clamp(t, 0, 1) * 255) * 3;
    return `rgba(${rgb[idx]},${rgb[idx + 1]},${rgb[idx + 2]},${alpha})`;
  };

  const shapeResponse = (v: number, threshold = 0.30, exponent = 1.9) =>
    Math.pow(clamp((v - threshold) / (1 - threshold), 0, 1), exponent);

  const binForFreq = (freq: number): number => {
    const sr = activeSrRef.current || actxRef.current?.sampleRate || 0;
    if (!sr) return 1;
    const binHz = sr / (analyserRef.current?.fftSize || 2048);
    return clamp(Math.round(freq / binHz), 1, (freqDataRef.current?.length || 1024) - 1);
  };

  const bandAverage = (fMin: number, fMax: number): number => {
    const data = freqDataRef.current;
    if (!data) return 0;
    const a = binForFreq(fMin), b = Math.max(a + 1, binForFreq(fMax));
    let sum = 0;
    for (let i = a; i < b; i++) sum += data[i];
    return (sum / (b - a)) / 255;
  };

  const peakBand = (fMin: number, fMax: number): number => {
    const data = freqDataRef.current;
    if (!data) return 0;
    const a = binForFreq(fMin), b = Math.max(a + 1, binForFreq(fMax));
    let m = 0;
    for (let i = a; i < b; i++) if (data[i] > m) m = data[i];
    return m / 255;
  };

  const barTarget = (idx: number, count: number, time: number, nonlinear = false): number => {
    const st = stateRef.current;
    const t = count > 1 ? idx / (count - 1) : 0;
    let target = 0;
    if (freqDataRef.current && (decodedRef.current || exportActiveRef.current || (audioRef.current?.src && !audioRef.current.paused))) {
      const minBin = 2, maxBin = Math.floor((freqDataRef.current.length || 1024) * 0.72);
      const bin = Math.floor(minBin * Math.pow(maxBin / minBin, t));
      const raw = (freqDataRef.current[bin] || 0) / 255;
      target = nonlinear
        ? shapeResponse(clamp(raw * st.sensitivity * 2.0, 0, 1), 0.10, 1.45)
        : clamp(Math.pow(raw, 1.25) * st.sensitivity * 1.65, 0, 1);
    } else {
      // Sem reprodução real (sem áudio ou pausado): demonstração animada — o visual nunca fica plano.
      const beat = Math.pow(Math.max(0, Math.sin(time * Math.PI * 2 * 0.95)), 3);
      target = clamp(0.22 + 0.5 * Math.exp(-t * 3.2) * (0.4 + beat)
        + 0.16 * Math.sin(t * 22 - time * 4) + 0.1 * Math.sin(t * 47 - time * 7.3), 0.03, 1);
      if (nonlinear) target = shapeResponse(target, 0.10, 1.45);
    }
    return target;
  };

  const barValue = (idx: number, count: number, time: number, nonlinear = false): number => {
    const target = barTarget(idx, count, time, nonlinear);
    // Smoothing independente de fps (taxas exponenciais com dt)
    const dt = dtRef.current;
    const prev = barSmoothRef.current[idx] || 0;
    const rate = target > prev
      ? (nonlinear ? 85 : 75)
      : (nonlinear ? 26 : 22);
    barSmoothRef.current[idx] = lerp(prev, target, 1 - Math.exp(-dt * rate));
    return barSmoothRef.current[idx];
  };

  // Smoothing circular ping-pong sem alocações; devolve buffer reutilizável (consumir já).
  const smoothCircularInto = (values: Float32Array, count: number, passes = 2): Float32Array => {
    const kernelA = scratchARef.current, kernelB = scratchBRef.current;
    let src = values, dest = kernelA;
    for (let p = 0; p < passes; p++) {
      for (let i = 0; i < count; i++) {
        dest[i] = (
          src[(i - 2 + count) % count] +
          4 * src[(i - 1 + count) % count] +
          6 * src[i] +
          4 * src[(i + 1) % count] +
          src[(i + 2) % count]
        ) / 16;
      }
      src = dest; dest = dest === kernelA ? kernelB : kernelA;
    }
    return src;
  };

  const symmetrizeInPlace = (values: Float32Array, count: number, blend = 0.75) => {
    const half = count >> 1;
    for (let i = 0; i < half; i++) {
      const j = i + half;
      const vi = values[i], vj = values[j];
      const avg = (vi + vj) / 2;
      values[i] = lerp(vi, avg, blend);
      values[j] = lerp(vj, avg, blend);
    }
  };

  // Contorno energético: segmentos quase retos com leve mistura (0.22) ao ponto médio
  // dos vizinhos — mantém bicos/picos definidos, sem degraus nem ondulação de gelatina.
  const traceClosedSmoothPath = (ctx: CanvasRenderingContext2D, points: Array<{ x: number, y: number }>, count: number, tension = 0.22) => {
    const T = tension;
    ctx.beginPath();
    for (let i = 0; i < count; i++) {
      const p = points[i];
      const pn = points[(i + 1) % count], pp = points[(i - 1 + count) % count];
      const x = p.x + ((pp.x + pn.x) / 2 - p.x) * T;
      const y = p.y + ((pp.y + pn.y) / 2 - p.y) * T;
      i === 0 ? ctx.moveTo(x, y) : ctx.lineTo(x, y);
    }
    ctx.closePath();
  };

  const drawGlowLine = (ctx: CanvasRenderingContext2D, x1: number, y1: number, x2: number, y2: number, width: number, style: string) => {
    ctx.strokeStyle = style;
    ctx.lineWidth = width;
    ctx.beginPath(); ctx.moveTo(x1, y1); ctx.lineTo(x2, y2); ctx.stroke();
    if (stateRef.current.glow) {
      ctx.save(); ctx.globalAlpha *= 0.18; ctx.lineWidth = width * 3.2; ctx.stroke(); ctx.restore();
    }
  };

  const ensureGraph = useCallback(() => {
    if (!audioRef.current) return false;
    if (!actxRef.current) {
      const AC = window.AudioContext || (window as any).webkitAudioContext;
      if (!AC) return false;
      actxRef.current = new AC();
      const src = actxRef.current.createMediaElementSource(audioRef.current);
      const analyser = actxRef.current.createAnalyser();
      analyser.fftSize = 2048;
      analyser.smoothingTimeConstant = 0.3;
      const streamDest = actxRef.current.createMediaStreamDestination();
      src.connect(analyser);
      analyser.connect(actxRef.current.destination);
      analyser.connect(streamDest);
      analyserRef.current = analyser;
      streamDestRef.current = streamDest;
      freqDataRef.current = new Uint8Array(analyser.frequencyBinCount);
      timeDataRef.current = new Uint8Array(analyser.fftSize);
    }
    if (actxRef.current.state === 'suspended') actxRef.current.resume().catch(() => {});
    return true;
  }, []);

  const renderBackgroundCanvas = useCallback(() => {
    const canvas = canvasRef.current;
    const img = bgImageRef.current;
    if (!canvas || !img) { bgCanvasRef.current = null; return; }
    bgCanvasRef.current = document.createElement('canvas');
    bgCanvasRef.current.width = canvas.width;
    bgCanvasRef.current.height = canvas.height;
    const b = bgCanvasRef.current.getContext('2d')!;
    const scale = Math.max(canvas.width / img.width, canvas.height / img.height) * 1.15;
    const w = img.width * scale, h = img.height * scale;
    b.filter = 'blur(28px) brightness(0.85)';
    b.drawImage(img, (canvas.width - w) / 2, (canvas.height - h) / 2, w, h);
    b.filter = 'none';
  }, []);

  const drawCover = (ctx: CanvasRenderingContext2D, img: HTMLImageElement, x: number, y: number, w: number, h: number) => {
    const s = Math.max(w / img.width, h / img.height);
    const dw = img.width * s, dh = img.height * s;
    ctx.drawImage(img, x + (w - dw) / 2, y + (h - dh) / 2, dw, dh);
  };

  // Smoke em meia resolução (drawImage faz upscale) — metade da largura de banda de memória.
  const ensureSmokeCanvas = (): HTMLCanvasElement => {
    const canvas = canvasRef.current!;
    const W = Math.ceil(canvas.width / 2) + 120, H = Math.ceil(canvas.height / 2) + 120;
    if (smokeCanvasRef.current && smokeCanvasRef.current.width === W && smokeCanvasRef.current.height === H)
      return smokeCanvasRef.current;
    smokeCanvasRef.current = document.createElement('canvas');
    smokeCanvasRef.current.width = W; smokeCanvasRef.current.height = H;
    const s = smokeCanvasRef.current.getContext('2d')!;
    let seed = 987654321;
    const rand = () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 4294967296; };
    const tones = ['72,84,128', '38,92,116', '96,62,138', '52,54,78', '30,40,66'];
    for (let i = 0; i < 120; i++) {
      const x = rand() * W, y = rand() * H, r = 30 + rand() * 165;
      const tone = tones[Math.floor(rand() * tones.length)];
      const g = s.createRadialGradient(x, y, 0, x, y, r);
      g.addColorStop(0, `rgba(${tone},${0.05 + rand() * 0.08})`);
      g.addColorStop(1, `rgba(${tone},0)`);
      s.fillStyle = g;
      s.beginPath(); s.arc(x, y, r, 0, Math.PI * 2); s.fill();
    }
    for (let i = 0; i < 1100; i++) {
      s.fillStyle = `rgba(255,255,255,${0.02 + rand() * 0.05})`;
      s.fillRect(rand() * W, rand() * H, 1.3, 1.3);
    }
    return smokeCanvasRef.current;
  };

  const drawBackground = (ctx: CanvasRenderingContext2D, time: number) => {
    const st = stateRef.current;
    const canvas = canvasRef.current!;
    const W = canvas.width, H = canvas.height, M = 110;
    if (bgCanvasRef.current && bgCanvasRef.current.width === W && bgCanvasRef.current.height === H) {
      ctx.drawImage(bgCanvasRef.current, -M, -M, W + M * 2, H + M * 2);
      ctx.fillStyle = `rgba(4,4,9,${st.bgDim})`;
      ctx.fillRect(-M, -M, W + M * 2, H + M * 2);
    } else {
      const key = W + 'x' + H;
      if (!bgGradRef.current || bgGradRef.current.key !== key) {
        const g = ctx.createRadialGradient(W / 2, H * 0.42, 60, W / 2, H / 2, Math.max(W, H) * 0.75);
        g.addColorStop(0, '#171728'); g.addColorStop(0.55, '#0b0b14'); g.addColorStop(1, '#050508');
        bgGradRef.current = { key, grad: g };
      }
      ctx.fillStyle = bgGradRef.current.grad; ctx.fillRect(-M, -M, W + M * 2, H + M * 2);
    }
    const smoke = ensureSmokeCanvas();
    const driftX = Math.sin(time * 0.05) * 18, driftY = Math.cos(time * 0.037) * 14;
    ctx.save();
    ctx.globalAlpha = clamp((bgImageRef.current ? 0.32 : 0.5) + (levelsRef.current.ringDrive || 0) * 0.05, 0, 0.65);
    ctx.drawImage(smoke, -60 + driftX, -60 + driftY, smoke.width * 2, smoke.height * 2);
    ctx.restore();
  };

  const drawAmbientGeometry = (ctx: CanvasRenderingContext2D, cx: number, cy: number, time: number) => {
    const canvas = canvasRef.current!;
    const minDim = Math.min(canvas.width, canvas.height);
    const drive = clamp(levelsRef.current.ringDrive || 0, 0, 1);
    ctx.save();
    ctx.lineWidth = 1.6;
    const rings = [
      { r: 0.40, speed: 14, col: 0.25 },
      { r: 0.46, speed: -9, col: 0.55 },
    ];
    const cs = clamp(stateRef.current.centerSize, 0.35, 1.7);
    for (const ring of rings) {
      ctx.strokeStyle = samplePalette(ring.col, 0.045 + drive * 0.04);
      ctx.setLineDash([minDim * 0.035, minDim * 0.05]);
      ctx.lineDashOffset = -time * ring.speed;
      ctx.beginPath(); ctx.arc(cx, cy, minDim * ring.r * cs, 0, Math.PI * 2); ctx.stroke();
    }
    ctx.setLineDash([]);
    const orbR = minDim * 0.43 * cs, orbA = time * 0.12;
    ctx.fillStyle = samplePalette(0.6, 0.1 + drive * 0.06);
    for (let k = 0; k < 4; k++) {
      const a = orbA + k * Math.PI / 2;
      const x = cx + Math.cos(a) * orbR, y = cy + Math.sin(a) * orbR;
      const s = minDim * 0.012;
      ctx.beginPath();
      ctx.moveTo(x, y - s); ctx.lineTo(x + s, y); ctx.lineTo(x, y + s); ctx.lineTo(x - s, y);
      ctx.closePath(); ctx.fill();
    }
    ctx.restore();
  };

  const drawLogoShine = (ctx: CanvasRenderingContext2D, cx: number, cy: number, R: number, time: number) => {
    const p = (time - shineStartRef.current) / 0.55;
    if (p < 0 || p > 1) return;
    const env = Math.sin(Math.PI * p);
    const startX = cx - R * 1.45 + p * R * 2.9;
    const g = ctx.createLinearGradient(startX - R * 0.5, cy + R * 0.75, startX + R * 0.5, cy - R * 0.75);
    g.addColorStop(0, 'rgba(255,255,255,0)');
    g.addColorStop(0.5, `rgba(255,255,255,${0.3 * env})`);
    g.addColorStop(1, 'rgba(255,255,255,0)');
    ctx.fillStyle = g;
    ctx.fillRect(cx - R, cy - R, R * 2, R * 2);
  };

  const drawCenter = (ctx: CanvasRenderingContext2D, cx: number, cy: number, R: number, time: number, lightweight = false): number => {
    const st = stateRef.current;
    const ringDrive = clamp(levelsRef.current.ringDrive || 0, 0, 1);
    // Centro dinâmico: diminui em partes calmas (0.86×) e expande na batida (até ~1.2×).
    const kickC = beatKickRef.current;
    const pulseR = R * clamp(
      0.86 + ringDrive * 0.24 * clamp(st.pulse, 0.3, 1.8) + kickC * 0.1 * clamp(st.pulse, 0, 1.6),
      0.62, 1.45
    );

    if (lightweight) {
      // Modo Vertical: halo simples + disco sólido, sem 3 gradientes nem onda temporal.
      const halo = ctx.createRadialGradient(cx, cy, pulseR * 0.4, cx, cy, pulseR * 2.4);
      halo.addColorStop(0, samplePalette(0.15 + levelsRef.current.mid * 0.3, 0.1 + ringDrive * 0.12));
      halo.addColorStop(1, 'rgba(0,0,0,0)');
      ctx.fillStyle = halo;
      ctx.beginPath(); ctx.arc(cx, cy, pulseR * 2.4, 0, Math.PI * 2); ctx.fill();
      ctx.fillStyle = samplePalette(0.3 + levelsRef.current.mid * 0.3, 0.9);
      ctx.beginPath(); ctx.arc(cx, cy, pulseR, 0, Math.PI * 2); ctx.fill();
      ctx.strokeStyle = samplePalette(0.35 + ringDrive * 0.3, 0.75);
      ctx.lineWidth = Math.max(2, pulseR * 0.035);
      ctx.beginPath(); ctx.arc(cx, cy, pulseR + 3, 0, Math.PI * 2); ctx.stroke();
      return pulseR;
    }

    const halo = ctx.createRadialGradient(cx, cy, pulseR * 0.4, cx, cy, pulseR * 2.15);
    halo.addColorStop(0, samplePalette(0.15 + levelsRef.current.mid * 0.3, 0.09 + ringDrive * 0.11));
    halo.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = halo;
    ctx.beginPath(); ctx.arc(cx, cy, pulseR * 2.15, 0, Math.PI * 2); ctx.fill();

    ctx.save();
    ctx.shadowColor = samplePalette(0.4, 0.9);
    ctx.shadowBlur = st.glow ? 14 * st.brightness : 0;
    if (bgImageRef.current) {
      ctx.beginPath(); ctx.arc(cx, cy, pulseR, 0, Math.PI * 2); ctx.clip();
      drawCover(ctx, bgImageRef.current, cx - pulseR, cy - pulseR, pulseR * 2, pulseR * 2);
      drawLogoShine(ctx, cx, cy, pulseR, time);
      ctx.restore();
      ctx.save();
    } else {
      const g = ctx.createRadialGradient(cx - pulseR * 0.35, cy - pulseR * 0.4, pulseR * 0.1, cx, cy, pulseR);
      g.addColorStop(0, samplePalette(0.55 + levelsRef.current.treble * 0.25, 1));
      g.addColorStop(0.6, samplePalette(0.25 + levelsRef.current.mid * 0.35, 1));
      g.addColorStop(1, samplePalette(0.05, 1));
      ctx.fillStyle = g;
      ctx.beginPath(); ctx.arc(cx, cy, pulseR, 0, Math.PI * 2); ctx.fill();
      const core = ctx.createRadialGradient(cx, cy, 0, cx, cy, pulseR * 0.55);
      core.addColorStop(0, 'rgba(255,255,255,0.5)');
      core.addColorStop(1, 'rgba(255,255,255,0)');
      ctx.fillStyle = core;
      ctx.beginPath(); ctx.arc(cx, cy, pulseR * 0.55, 0, Math.PI * 2); ctx.fill();
      ctx.save();
      ctx.beginPath(); ctx.arc(cx, cy, pulseR, 0, Math.PI * 2); ctx.clip();
      drawLogoShine(ctx, cx, cy, pulseR, time);
      ctx.restore();
    }
    ctx.restore();

    ctx.save();
    ctx.strokeStyle = samplePalette(0.35 + ringDrive * 0.3, 0.9);
    ctx.lineWidth = Math.max(2, pulseR * 0.035);
    if (st.glow) { ctx.shadowColor = samplePalette(0.5, 0.75); ctx.shadowBlur = 12 * st.brightness; }
    ctx.beginPath(); ctx.arc(cx, cy, pulseR + 3, 0, Math.PI * 2); ctx.stroke();
    ctx.restore();

    if (st.ring && timeDataRef.current && audioRef.current?.src) {
      const N = 160, rr = pulseR * 1.1;
      const vals = ringValsRef.current;
      const td = timeDataRef.current;
      for (let i = 0; i < N; i++) {
        let v = (td[Math.floor((i / N) * (td.length - 1))] - 128) / 128;
        v = Math.sign(v) * Math.max(0, Math.abs(v) - 0.06);
        vals[i] = v;
      }
      const smooth = smoothCircularInto(vals, N, 2);
      const amp = rr * 0.16 * (0.25 + ringDrive * 1.1) * clamp(st.sensitivity, 0.4, 1.8) / 1.2;
      ctx.save();
      ctx.strokeStyle = `rgba(255,255,255,${0.3 + ringDrive * 0.3})`;
      ctx.lineWidth = 1.4;
      ctx.beginPath();
      for (let i = 0; i <= N; i++) {
        const a = (i / N) * Math.PI * 2;
        const rad = rr + smooth[i % N] * amp;
        const x = cx + Math.cos(a) * rad, y = cy + Math.sin(a) * rad;
        i === 0 ? ctx.moveTo(x, y) : ctx.lineTo(x, y);
      }
      ctx.closePath(); ctx.stroke();
      ctx.restore();
    }
    return pulseR;
  };

  // Anéis permanentes sempre na tela (como o principal): torcem em sentidos alternados
  // e ganham bicos conforme o ritmo — espectro afiado por pow + dentes extra no kick da batida.
  const drawPermanentRings = (ctx: CanvasRenderingContext2D, cx: number, cy: number, R: number, time: number) => {
    const st = stateRef.current;
    const canvas = canvasRef.current!;
    const W = canvas.width, H = canvas.height;
    const minDim = Math.min(W, H);
    const limitR = Math.min(cx, cy, W - cx, H - cy) * 0.97;
    const ringDrive = clamp(levelsRef.current.ringDrive || 0, 0, 1);
    const kick = beatKickRef.current;
    const impact = st.pulse;
    const N = 96;
    const radii = [0.34, 0.42, 0.50, 0.58];
    const speeds = [1, -0.7, 0.55, -1.25];
    const teethCounts = [14, 18, 22, 27];
    const dt = dtRef.current;
    const kAtt = 1 - Math.exp(-dt * 85);
    const kRel = 1 - Math.exp(-dt * 48);
    const points = pointsRef.current;

    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    ctx.lineJoin = 'miter';
    ctx.miterLimit = 16;
    ctx.lineCap = 'round';

    for (let r = 0; r < radii.length; r++) {
      // Raios proporcionais ao tamanho central: diminuir o centro diminui os anéis também.
      const cs = clamp(st.centerSize, 0.35, 1.7);
      const baseR = Math.min(minDim * radii[r] * cs, limitR * 0.7);
      if (baseR < R * 1.45) continue;
      const rot = rotationRef.current * speeds[r] + time * 0.05 * (r % 2 ? -1 : 1);
      const teethPhase = time * (0.9 + r * 0.35) * (r % 2 ? -1 : 1);
      const amp = minDim * 0.105 * (0.55 + impact * 0.45) * (0.7 + ringDrive * 0.55) * (0.45 + 0.55 * cs);
      const pulseR = 1 + kick * 0.025 * clamp(impact, 0, 1.6) + ringDrive * 0.012;

      for (let i = 0; i < N; i++) {
        const srcIdx = (i + r * 17) % N;
        const target = barTarget(srcIdx, N, time, true);
        const si = r * N + i;
        const prev = ringSmoothRef.current[si] || 0;
        const v = lerp(prev, target, target > prev ? kAtt : kRel);
        ringSmoothRef.current[si] = v;

        const spike = Math.pow(v, 1.35);
        const trR = clamp((target - (ringPrevRef.current[si] || 0)) * 2.2, 0, 1);
        ringPrevRef.current[si] = target;
        const a = rot + (i / N) * Math.PI * 2
          + Math.sin(i * 0.22 + time * 1.8 + r * 2.1) * 0.012 * (1 + ringDrive * 2);
        // Dentes de estrela: harmónico angular afiado, modulado pela banda local —
        // cresce com o ritmo (kick/drive) em vez de só respirar maior/menor por igual.
        const teeth = Math.pow(Math.abs(Math.sin(a * teethCounts[r] / 2 + teethPhase)), 3.5);
        const env = 0.3 + 0.7 * v;
        const dispN = spike * 0.95 * (0.8 + trR * 0.5)
          + teeth * env * (0.5 + kick * 1.05 + ringDrive * 0.65)
          - (1 - v) * 0.16;
        const rad = Math.max(baseR * pulseR + dispN * amp, 4);
        points[i].x = cx + Math.cos(a) * rad;
        points[i].y = cy + Math.sin(a) * rad;
      }

      const hue = (0.12 + r * 0.19 + ringDrive * 0.15) % 1;
      traceClosedSmoothPath(ctx, points, N, 0);
      ctx.strokeStyle = samplePalette(hue, 0.55);
      ctx.lineWidth = clamp(minDim * 0.0028, 1.4, 3);
      ctx.stroke();

      // Streaks direcionais nos picos com transiente deste anel
      for (let i = 0; i < N; i++) {
        const si = r * N + i;
        const v = ringSmoothRef.current[si];
        if (v < 0.55) continue;
        const dx = points[i].x - cx, dy = points[i].y - cy;
        const len = Math.hypot(dx, dy) || 1;
        const sl = minDim * 0.012 * v * (0.5 + kick);
        ctx.strokeStyle = samplePalette(hue, 0.35 * v);
        ctx.lineWidth = 1 + 1.5 * v;
        ctx.beginPath();
        ctx.moveTo(points[i].x, points[i].y);
        ctx.lineTo(points[i].x + (dx / len) * sl, points[i].y + (dy / len) * sl);
        ctx.stroke();
      }
    }

    ctx.restore();
  };

  // Valor do contorno principal: resposta rápida + transiente (salto do alvo entre frames).
  // Cada ponto reage à sua banda de forma assimétrica; o transiente dispara os bicos direcionais.
  const contourValue = (idx: number, count: number, time: number): { v: number, tr: number } => {
    const target = barTarget(idx, count, time, true);
    const dt = dtRef.current;
    const prevS = contourSmoothRef.current[idx] || 0;
    const prevT = contourPrevRef.current[idx] || 0;
    const v = lerp(prevS, target, 1 - Math.exp(-dt * (target > prevS ? 95 : 30)));
    contourSmoothRef.current[idx] = v;
    const tr = clamp((target - prevT) * 2.2, 0, 1);
    contourPrevRef.current[idx] = target;
    const o = contourOutRef.current;
    o.v = v; o.tr = tr;
    return o;
  };

  const drawCircular = (ctx: CanvasRenderingContext2D, cx: number, cy: number, R: number, time: number) => {
    const st = stateRef.current;
    const canvas = canvasRef.current!;
    const W = canvas.width, H = canvas.height;
    const count = clamp(Math.round(st.bars), 64, 180);

    const ringDrive = clamp(levelsRef.current.ringDrive || 0, 0, 1);
    const bassKick = clamp(ringDrive * st.pulse, 0, 1.4);

    const vals = circValsRef.current;
    const trans = scratchBRef.current;
    for (let i = 0; i < count; i++) {
      const o = contourValue(i, count, time);
      vals[i] = o.v;
      trans[i] = o.tr;
    }

    const guideR = R * 1.22;
    const limitR = Math.min(cx, cy, W - cx, H - cy) * 0.92;
    // Inflação uniforme mínima: quem manda são as bandas (assimétrico), não um bloco único.
    const baseR = guideR + bassKick * R * 0.18;
    const maxDisp = R * 1.05;
    const ampScale = 0.6 + ringDrive * 1.15;

    const points = pointsRef.current;
    for (let i = 0; i < count; i++) {
      // Blend espacial leve (0.72/0.14/0.14): limpa degraus sem apagar os picos.
      const disp = 0.85 * vals[i]
        + 0.075 * vals[(i - 1 + count) % count]
        + 0.075 * vals[(i + 1) % count];
      const a = rotationRef.current + (i / count) * Math.PI * 2
        + Math.sin(i * 0.18 - time * 3.1) * 0.008 * (1 + ringDrive);
      // Dentes de estrela no contorno principal: harmónico angular modulado pela banda
      // e pelo ritmo — bicos reais na batida, não só inflar/desinflar.
      const kickMain = beatKickRef.current;
      const teeth = Math.pow(Math.abs(Math.sin(a * 8 + time * 0.6)), 3);
      const env = 0.3 + 0.7 * disp;
      const starDisp = disp * 1.05 * (0.75 + trans[i] * 0.65)
        + teeth * env * (0.35 + kickMain * 0.85 + ringDrive * 0.5)
        - (1 - disp) * 0.08;
      const rad = Math.max(baseR + starDisp * maxDisp * ampScale * 0.62, 4);
      points[i].x = cx + Math.cos(a) * rad;
      points[i].y = cy + Math.sin(a) * rad;
    }

    ctx.save();
    ctx.lineJoin = 'miter';
    ctx.miterLimit = 16;
    ctx.lineCap = 'round';

    ctx.strokeStyle = samplePalette(0.3, 0.14); ctx.lineWidth = 1.5;
    ctx.beginPath(); ctx.arc(cx, cy, guideR, 0, Math.PI * 2); ctx.stroke();

    ctx.globalCompositeOperation = 'lighter';

    // Eco interior fino (mesmo contorno escalado 0.93) — energia sem lavar.
    ctx.save();
    ctx.translate(cx, cy); ctx.scale(0.93, 0.93); ctx.translate(-cx, -cy);
    traceClosedSmoothPath(ctx, points, count, 0);
    ctx.strokeStyle = samplePalette(0.5, 0.22);
    ctx.lineWidth = 1.4;
    ctx.stroke();
    ctx.restore();

    const grad = ctx.createLinearGradient(cx - limitR, cy - limitR, cx + limitR, cy + limitR);
    [0.08, 0.42, 0.72, 0.96].forEach((t, i) => grad.addColorStop(i / 3, samplePalette(t, 0.85 + levelsRef.current.level * 0.15)));
    traceClosedSmoothPath(ctx, points, count, 0);
    ctx.strokeStyle = grad;
    ctx.lineWidth = Math.max(2.5, R * 0.038);
    if (st.glow) { ctx.shadowColor = samplePalette(0.5, 0.8); ctx.shadowBlur = 0; }
    ctx.stroke();
    ctx.shadowBlur = 0;

    traceClosedSmoothPath(ctx, points, count, 0);
    ctx.strokeStyle = `rgba(255,255,255,${0.15 + clamp(bassKick, 0, 1) * 0.18})`;
    ctx.lineWidth = 1.2;
    ctx.stroke();

    // Streaks direcionais: só nos picos com transiente forte, a sair do contorno para fora.
    const minDim = Math.min(W, H);
    ctx.lineCap = 'round';
    for (let i = 0; i < count; i++) {
      if (trans[i] < 0.3 || vals[i] < 0.38) continue;
      const dx = points[i].x - cx, dy = points[i].y - cy;
      const len = Math.hypot(dx, dy) || 1;
      const ux = dx / len, uy = dy / len;
      const sl = minDim * 0.02 * (0.5 + trans[i]) * (0.5 + vals[i]);
      ctx.strokeStyle = samplePalette((i / count * 0.8 + 0.1) % 1, 0.5 * trans[i]);
      ctx.lineWidth = 1 + 2 * trans[i];
      ctx.beginPath();
      ctx.moveTo(points[i].x, points[i].y);
      ctx.lineTo(points[i].x + ux * sl, points[i].y + uy * sl);
      ctx.stroke();
    }

    ctx.restore();
  };

  // Ponto sobre o perímetro do triângulo sem alocações (escreve em triPointRef).
  const trianglePoint = (s: number, verts: Array<{ x: number, y: number }>, segLen: Float32Array, total: number) => {
    const out = triPointRef.current;
    const P = verts.length;
    let d = s * total;
    for (let i = 0; i < P; i++) {
      if (d <= segLen[i] || i === P - 1) {
        const a = verts[i], b = verts[(i + 1) % P];
        const L = segLen[i] || 1;
        const f = d / L;
        out.x = a.x + (b.x - a.x) * f;
        out.y = a.y + (b.y - a.y) * f;
        out.nx = (b.y - a.y) / L;
        out.ny = -(b.x - a.x) / L;
        out.seg = i;
        return out;
      }
      d -= segLen[i];
    }
    out.x = 0; out.y = 0; out.nx = 0; out.ny = 0; out.seg = 0;
    return out;
  };

  const drawTriangular = (ctx: CanvasRenderingContext2D, cx: number, cy: number, R: number, time: number) => {
    const st = stateRef.current;
    const canvas = canvasRef.current!;
    const count = st.bars;
    const maxLen = Math.min(canvas.width, canvas.height) * 0.16;
    const availR = Math.min(cx, cy, canvas.width - cx, canvas.height - cy) * 0.92;
    const Rt = clamp(R * 1.85 + levelsRef.current.bass * 16 * st.pulse, R, Math.max(R, availR - maxLen));
    const rot = -Math.PI / 2 + rotationRef.current * 0.7;
    const verts = vertsRef.current;
    for (let k = 0; k < 3; k++) {
      verts[k].x = cx + Math.cos(rot + k * Math.PI * 2 / 3) * Rt;
      verts[k].y = cy + Math.sin(rot + k * Math.PI * 2 / 3) * Rt;
    }
    const segLen = segLenRef.current;
    let total = 0;
    for (let i = 0; i < 3; i++) {
      const a = verts[i], b = verts[(i + 1) % 3];
      segLen[i] = Math.hypot(b.x - a.x, b.y - a.y);
      total += segLen[i];
    }
    ctx.lineCap = 'round';
    ctx.save();
    ctx.strokeStyle = samplePalette(0.45, 0.55); ctx.lineWidth = 2;
    if (st.glow) { ctx.shadowColor = samplePalette(0.5, 0.8); ctx.shadowBlur = 14 * st.brightness; }
    ctx.beginPath();
    verts.forEach((v, i) => i === 0 ? ctx.moveTo(v.x, v.y) : ctx.lineTo(v.x, v.y));
    ctx.closePath(); ctx.stroke();
    ctx.shadowBlur = 0;
    ctx.globalCompositeOperation = 'lighter';
    for (let i = 0; i < count; i++) {
      const t = i / count;
      const p = trianglePoint(t, verts, segLen, total);
      let nx = p.nx, ny = p.ny;
      if ((p.x + nx - cx) * (p.x - cx) + (p.y + ny - cy) * (p.y - cy) < 0) { nx = -nx; ny = -ny; }
      const v = barValue(i, count, time);
      const len = 4 + v * maxLen;
      drawGlowLine(ctx, p.x, p.y, p.x + nx * len, p.y + ny * len,
        Math.max(2, 5 - v * 2), samplePalette((t * 0.8 + p.seg * 0.08) % 1, 0.5 + v * 0.5));
    }
    ctx.restore();
  };

  const roundRectPath = (ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number) => {
    ctx.beginPath();
    if (ctx.roundRect) ctx.roundRect(x, y, w, h, r);
    else ctx.rect(x, y, w, h);
  };

  const drawVertical = (ctx: CanvasRenderingContext2D, time: number) => {
    const st = stateRef.current;
    const canvas = canvasRef.current!;
    const W = canvas.width, H = canvas.height;
    const count = st.bars;
    const baseY = H * 0.93;
    const maxH = H * 0.6;
    const slot = W / count;
    const bw = Math.max(2, slot * 0.64);
    const beat = clamp(levelsRef.current.beat || 0, 0, 1);
    const ringDrive = clamp(levelsRef.current.ringDrive || 0, 0, 1);
    const impact = st.pulse;

    // Um único gradiente por frame (rampa vertical ancorada na base) + globalAlpha por barra.
    // O pump da batida é proporcional à força do grave (esquerda) via taper exponencial.
    const grad = ctx.createLinearGradient(0, baseY - maxH * 1.35, 0, baseY);
    grad.addColorStop(0, samplePalette(0.95, 1));
    grad.addColorStop(0.35, samplePalette(0.65, 1));
    grad.addColorStop(0.7, samplePalette(0.35, 1));
    grad.addColorStop(1, samplePalette(0.08, 1));

    const vals = circValsRef.current;
    for (let i = 0; i < count; i++) vals[i] = barValue(i, count, time);

    ctx.save();
    ctx.globalCompositeOperation = 'lighter';

    if (st.glow) {
      // Glow barato: passe largo e translúcido (fillRect) em vez de shadowBlur por barra.
      ctx.fillStyle = grad;
      const gw = bw * 2.4;
      for (let i = 0; i < count; i++) {
        const t = count > 1 ? i / (count - 1) : 0;
        const taper = Math.exp(-t * 2.0);
        const boost = 1 + beat * impact * 0.85 * taper + ringDrive * impact * 0.3 * taper;
        const h = Math.min(4 + vals[i] * maxH * boost, baseY - 10);
        ctx.globalAlpha = 0.07 + vals[i] * 0.05;
        ctx.fillRect(i * slot + (slot - gw) / 2, baseY - h, gw, h);
      }
    }

    ctx.fillStyle = grad;
    const capR = Math.min(bw / 2, 6);
    for (let i = 0; i < count; i++) {
      const t = count > 1 ? i / (count - 1) : 0;
      const taper = Math.exp(-t * 2.0);
      const boost = 1 + beat * impact * 0.85 * taper + ringDrive * impact * 0.3 * taper;
      const h = Math.min(4 + vals[i] * maxH * boost, baseY - 10);
      const x = i * slot + (slot - bw) / 2;
      ctx.globalAlpha = 0.45 + vals[i] * 0.55;
      roundRectPath(ctx, x, baseY - h, bw, h, capR);
      ctx.fill();
      ctx.fillStyle = samplePalette((t * 0.7 + vals[i] * 0.3) % 1, 0.9);
      ctx.beginPath(); ctx.arc(x + bw / 2, baseY - h, Math.max(1.4, bw * 0.22), 0, Math.PI * 2); ctx.fill();
      ctx.fillStyle = grad;
    }

    if (st.mirror) {
      ctx.fillStyle = grad;
      for (let i = 0; i < count; i++) {
        const t = count > 1 ? i / (count - 1) : 0;
        const taper = Math.exp(-t * 2.0);
        const boost = 1 + beat * impact * 0.85 * taper + ringDrive * impact * 0.3 * taper;
        const h = Math.min(4 + vals[i] * maxH * boost, baseY - 10);
        const mh = Math.min(h * 0.3, H - baseY - 6);
        if (mh > 0) {
          ctx.globalAlpha = 0.22 * (1 - vals[i] * 0.3);
          ctx.fillRect(i * slot + (slot - bw) / 2, baseY + 3, bw, mh);
        }
      }
    }
    ctx.globalAlpha = 1;
    ctx.restore();

    ctx.save();
    ctx.strokeStyle = samplePalette(0.2, 0.5); ctx.lineWidth = 1.5;
    ctx.beginPath(); ctx.moveTo(0, baseY); ctx.lineTo(W, baseY); ctx.stroke();
    ctx.restore();
  };

  // ---- Partículas full-screen: pool fixo, ambiente contínuo + rajada por batida ----
  const allocParticle = (): Particle | null => {
    const pool = particlesRef.current;
    for (let n = 0; n < pool.length; n++) {
      const i = (particleCursorRef.current + n) % pool.length;
      if (!pool[i].active) {
        particleCursorRef.current = i + 1;
        return pool[i];
      }
    }
    return null;
  };

  const initParticle = (p: Particle, x: number, y: number, vx: number, vy: number, max: number, size: number) => {
    p.active = true;
    p.x = x; p.y = y; p.vx = vx; p.vy = vy;
    p.life = 0; p.max = max; p.size = size;
    p.z = 0.3 + rngRef.current() * 0.7;
    p.rot = rngRef.current() * Math.PI * 2;
    p.vr = (rngRef.current() - 0.5) * 2.4;
    p.kind = Math.floor(rngRef.current() * 3);
    p.seed = rngRef.current();
    p.t = rngRef.current();
  };

  const spawnAmbientParticle = (W: number, H: number, st: VisualizerState) => {
    const p = allocParticle();
    if (!p) return;
    const sizeBase = st.particleStyle === 'sparks' ? 0.9 + rngRef.current() * 1.6
      : st.particleStyle === 'leaves' ? 2.6 + rngRef.current() * 3.8
      : 2.2 + rngRef.current() * 3.6;
    initParticle(
      p,
      rngRef.current() * W, rngRef.current() * H,
      (rngRef.current() - 0.5) * 22, (rngRef.current() - 0.5) * 18,
      6 + rngRef.current() * 9,
      sizeBase
    );
  };

  const spawnBurst = (time: number) => {
    const st = stateRef.current;
    if (!st.particles) return;
    const canvas = canvasRef.current;
    if (!canvas) return;
    const W = canvas.width, H = canvas.height;
    const cx = W / 2;
    const cy = st.mode === 'vertical' ? H * 0.36 : H / 2;
    const react = st.particleReactivity;
    const n = Math.round(4 + 16 * react);
    for (let i = 0; i < n; i++) {
      const p = allocParticle();
      if (!p) return;
      const a = rngRef.current() * Math.PI * 2;
      const sp = (60 + rngRef.current() * 260) * (0.35 + react * 0.75);
      const sizeBase = st.particleStyle === 'sparks' ? 1 + rngRef.current() * 2.2
        : st.particleStyle === 'leaves' ? 2.6 + rngRef.current() * 4
        : 2.4 + rngRef.current() * 4;
      initParticle(
        p, cx, cy,
        Math.cos(a) * sp, Math.sin(a) * sp,
        0.8 + rngRef.current() * 1.4,
        sizeBase
      );
    }
    void time;
  };

  const drawParticleField = (ctx: CanvasRenderingContext2D, cx: number, cy: number, time: number) => {
    const st = stateRef.current;
    if (!st.particles || st.particleCount <= 0) return;
    const canvas = canvasRef.current!;
    const W = canvas.width, H = canvas.height;
    const dt = dtRef.current;
    const kick = beatKickRef.current;
    const react = st.particleReactivity;
    const gust = kick * react;
    const pool = particlesRef.current;
    const parX = parXRef.current, parY = parYRef.current;

    // Manter população ambiente (voa mesmo sem som)
    let activeCount = 0;
    for (let i = 0; i < pool.length; i++) if (pool[i].active) activeCount++;
    const ambientTarget = Math.round(st.particleCount * 0.55);
    let toSpawn = ambientTarget - activeCount;
    while (toSpawn-- > 0) spawnAmbientParticle(W, H, st);

    ctx.save();
    ctx.globalCompositeOperation = 'lighter';

    for (let i = 0; i < pool.length; i++) {
      const p = pool[i];
      if (!p.active) continue;
      p.life += dt;
      if (p.life >= p.max) { p.active = false; continue; }

      // Vento orgânico + rajada radial do centro + turbulência no kick
      const dx = p.x - cx, dy = p.y - cy;
      const dist = Math.hypot(dx, dy) || 1;
      const ux = dx / dist, uy = dy / dist;
      let ax = Math.sin(time * 0.4 + p.seed * 6.28) * 7
        + Math.sin(time * 1.7 + p.y * 0.004 + p.seed * 9) * 12 * (0.35 + gust * 1.6);
      let ay = Math.cos(time * 0.33 + p.seed * 4.2) * 6;
      ax += ux * gust * 700 * p.z + Math.sin(time * 9 + p.seed * 21) * gust * 260;
      ay += uy * gust * 700 * p.z + Math.cos(time * 7.7 + p.seed * 17) * gust * 260;
      if (st.particleStyle === 'leaves') ay += 30 * p.z;
      else if (st.particleStyle === 'sparks') ay -= 7;
      else ay += 7;

      p.vx += ax * dt;
      p.vy += ay * dt;
      const drag = Math.exp(-dt * (0.75 - p.z * 0.35));
      p.vx *= drag; p.vy *= drag;
      const maxSp = 70 + gust * 650;
      const sp2 = p.vx * p.vx + p.vy * p.vy;
      if (sp2 > maxSp * maxSp) {
        const s = maxSp / Math.sqrt(sp2);
        p.vx *= s; p.vy *= s;
      }
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      p.rot += p.vr * dt * (1 + gust * 3);

      // Wrap pelas bordas (todo o ecrã)
      const m = 24;
      if (p.x < -m) p.x = W + m; else if (p.x > W + m) p.x = -m;
      if (p.y < -m) p.y = H + m; else if (p.y > H + m) p.y = -m;

      // Desenho com paralaxe por profundidade
      const px = p.x + parX * (0.15 + p.z * 0.55);
      const py = p.y + parY * (0.15 + p.z * 0.55);
      const fade = clamp(Math.min(p.life / 0.35, (p.max - p.life) / 0.8, 1), 0, 1);
      const alpha = fade * (0.22 + 0.78 * p.z) * (0.55 + gust * 0.65);
      const size = p.size * (0.35 + p.z * 0.9);

      if (st.particleStyle === 'leaves') {
        ctx.save();
        ctx.translate(px, py);
        ctx.rotate(p.rot + Math.sin(time * 2 + p.seed * 12) * 0.35);
        ctx.fillStyle = samplePalette(p.t, alpha * 0.85);
        ctx.beginPath();
        ctx.ellipse(0, 0, size * 1.5, size * 0.72, 0, 0, Math.PI * 2);
        ctx.fill();
        ctx.restore();
      } else if (st.particleStyle === 'geometric') {
        ctx.save();
        ctx.translate(px, py);
        ctx.rotate(p.rot);
        ctx.strokeStyle = samplePalette(p.t, alpha);
        ctx.fillStyle = samplePalette(p.t, alpha * 0.45);
        ctx.lineWidth = 1.1;
        ctx.beginPath();
        if (p.kind === 0) {
          ctx.rect(-size, -size, size * 2, size * 2);
        } else if (p.kind === 1) {
          ctx.moveTo(0, -size * 1.3); ctx.lineTo(size * 1.3, 0);
          ctx.lineTo(0, size * 1.3); ctx.lineTo(-size * 1.3, 0);
          ctx.closePath();
        } else {
          ctx.moveTo(-size, size * 0.8); ctx.lineTo(0, -size * 1.2); ctx.lineTo(size, size * 0.8);
          ctx.closePath();
        }
        ctx.stroke();
        if (p.kind !== 0) ctx.fill();
        ctx.restore();
      } else {
        // Faíscas: ponto brilhante + glint em cruz nas maiores
        const r = Math.max(0.6, size * 0.55);
        ctx.fillStyle = samplePalette(p.t, alpha);
        ctx.beginPath(); ctx.arc(px, py, r, 0, Math.PI * 2); ctx.fill();
        if (p.kind === 1 && size > 1.4) {
          const gl = r * 3.2;
          ctx.strokeStyle = samplePalette(p.t, alpha * 0.65);
          ctx.lineWidth = 1;
          ctx.beginPath();
          ctx.moveTo(px - gl, py); ctx.lineTo(px + gl, py);
          ctx.moveTo(px, py - gl); ctx.lineTo(px, py + gl);
          ctx.stroke();
        }
      }
    }

    ctx.restore();
  };

  const formatTimer = (elapsed: number): string => {
    const t = Math.max(0, elapsed);
    const h = Math.floor(t / 3600);
    const s = Math.floor(t % 60);
    return `${String(h).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
  };

  // Cronômetro dentro do vídeo, sem card: só os dígitos flutuantes na base (ou topo),
  // com gradiente da paleta, brilho a atravessar o texto, glow, reação à batida e paralaxe foreground.
  const drawTimer = (ctx: CanvasRenderingContext2D, W: number, H: number, time: number, shakeX: number, shakeY: number) => {
    const st = stateRef.current;
    if (!st.showTimer) return;
    if (st.showTimer && !prevShowTimerRef.current) timerStartRef.current = time;
    prevShowTimerRef.current = st.showTimer;

    const audio = audioRef.current;
    const hasAudio = !!audio?.src;
    const elapsed = (decodedRef.current || exportActiveRef.current)
      ? Math.max(0, virtualTimeRef.current)
      : hasAudio ? Math.max(0, audio!.currentTime || 0) : Math.max(0, time - timerStartRef.current);
    const text = formatTimer(elapsed);

    const beat = clamp(levelsRef.current.beat || 0, 0, 1);
    const ringDrive = clamp(levelsRef.current.ringDrive || 0, 0, 1);
    const impact = st.pulse;
    const minDim = Math.min(W, H);

    const fontSize = clamp(minDim * 0.088, 32, 98);
    const font = `800 ${fontSize}px Orbitron, "Jua", sans-serif`;
    ctx.font = font;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';

    const margin = minDim * 0.055;
    const bottomMargin = minDim * 0.15;
    const baseCx = W / 2;
    const baseCy = st.timerPosition === 'bottom' ? H - bottomMargin - fontSize * 0.5 : margin + fontSize * 0.5;

    // Vibração 100% no ritmo: kick instantâneo no impacto + tremor rápido a decair com ele
    const kick = beatKickRef.current;
    const kickGain = clamp(impact, 0, 1.8);
    const parX = parXRef.current * 1.3 + shakeX * 0.4;
    const parY = parYRef.current * 1.3 + shakeY * 0.4 - kick * kickGain * minDim * 0.01;
    const vibX = Math.cos(time * 131) * kick * minDim * 0.0032 * (0.4 + impact * 0.6);
    const vibY = Math.sin(time * 149) * kick * minDim * 0.0042 * (0.4 + impact * 0.6);
    const tilt = Math.sin(time * 0.8) * 0.014 + Math.sin(time * 173) * kick * 0.012 * (0.3 + impact * 0.7);
    const scaleP = 1 + kick * 0.09 * kickGain + ringDrive * 0.012;

    ctx.save();
    ctx.translate(baseCx + parX + vibX, baseCy + parY + vibY);
    ctx.rotate(tilt);
    ctx.scale(scaleP, scaleP);

    const textW = ctx.measureText(text).width;

    // Brilho a atravessar os dígitos: banda branca que varre o gradiente (ciclo + disparo na batida)
    const sweepP = ((time % 3.2) / 0.85);
    const beatP = (time - beatCutStartRef.current) / 0.45;
    const shineAt = sweepP >= 0 && sweepP <= 1 ? sweepP : beatP >= 0 && beatP <= 1 ? beatP : -1;
    const shineEnv = shineAt >= 0 ? Math.sin(Math.PI * clamp(shineAt, 0, 1)) : 0;

    const phase = (time * 0.04 + beat * 0.25) % 1;
    const stops: Array<[number, string]> = [
      [0, samplePalette((phase + 0.05) % 1, 1)],
      [0.5, samplePalette((phase + 0.5) % 1, 1)],
      [1, samplePalette((phase + 0.92) % 1, 1)],
    ];
    if (shineAt >= 0 && shineEnv > 0.01) {
      const p0 = clamp(shineAt - 0.16, 0, 1);
      const p1 = clamp(shineAt, 0, 1);
      const p2 = clamp(shineAt + 0.16, 0, 1);
      stops.push([p0, samplePalette((phase + 0.05 + p0 * 0.87) % 1, 1)]);
      stops.push([p1, `rgba(255,255,255,${0.25 + shineEnv * 0.75})`]);
      stops.push([p2, samplePalette((phase + 0.05 + p2 * 0.87) % 1, 1)]);
    }
    stops.sort((a, b) => a[0] - b[0]);
    const tg = ctx.createLinearGradient(-textW / 2, 0, textW / 2, 0);
    for (const [off, col] of stops) tg.addColorStop(off, col);

    // Glow da paleta + texto em gradiente com brilho interior
    ctx.shadowColor = samplePalette(0.5, 0.9);
    ctx.shadowBlur = st.glow ? 20 * st.brightness * (0.45 + beat * 0.85) : 0;
    ctx.fillStyle = tg;
    ctx.fillText(text, 0, 0);
    ctx.shadowBlur = 0;

    ctx.restore();
  };

  const registerBeatHit = (time: number) => {
    beatKickRef.current = 1;
    lastHitRef.current = time;
    beatCutStartRef.current = time;
    shineStartRef.current = time;
    spawnBurst(time);
  };

  const updateBeatEvents = (time: number, allowSynth: boolean) => {
    if (pendingHitRef.current) {
      pendingHitRef.current = false;
      registerBeatHit(time);
    }
    const b = levelsRef.current.beat || 0;
    if (allowSynth && b > 0.6 && prevSynthBeatRef.current <= 0.6 && time - lastHitRef.current > 0.15) {
      registerBeatHit(time);
    }
    prevSynthBeatRef.current = b;
    lastBeatLevelRef.current = b;
  };

  // Núcleo do loop: uma única simulação partilhada pela prévia e pela exportação (WYSIWYG).
  // fillDecoded alimenta espectro/onda do ficheiro; stepReal/stepDemo avançam a simulação; drawFrame desenha.
  const resetTrackersLite = () => {
    smInitRef.current = false;
    beatSlowRef.current = null;
    beatKickRef.current = 0;
    pendingHitRef.current = false;
    prevEnergyRef.current = 0;
    rawEnergyRef.current = 0;
    rawValidRef.current = false;
  };

  const resetSim = () => {
    resetTrackersLite();
    rotationRef.current = 0;
    camZoomRef.current = 1;
    parXRef.current = 0; parYRef.current = 0;
    parCalmRef.current = 1;
    beatPulseRef.current = 0;
    ringFastRef.current = 0;
    lastHitRef.current = -9;
    beatCutStartRef.current = -9;
    shineStartRef.current = -9;
    levelsRef.current = { bass: 0, sub: 0, mid: 0, treble: 0, level: 0, beat: 0, ringDrive: 0 };
    barSmoothRef.current.fill(0);
    contourSmoothRef.current.fill(0);
    contourPrevRef.current.fill(0);
    ringSmoothRef.current.fill(0);
    ringPrevRef.current.fill(0);
    for (const pt of particlesRef.current) pt.active = false;
    particleCursorRef.current = 0;
    lastMediaTRef.current = 0;
    simStepRef.current = -1;
    lastPausedKeyRef.current = null;
    rngRef.current = mulberry32(1337);
  };

  // Espectro/onda calculados do ficheiro descodificado no instante t (mesma cadeia nos dois caminhos).
  const fillDecoded = (mono: Float32Array, sr: number, t: number, dtSmooth: number) => {
    if (!freqDataRef.current) freqDataRef.current = new Uint8Array(1024);
    if (!timeDataRef.current) timeDataRef.current = new Uint8Array(2048);
    computeFrameBytes(mono, Math.floor(t * sr), freqScratchRef.current);
    // Energia de graves SEM smoothing (bytes crus): o detetor de impactos lê daqui para
    // disparar no passo em que a batida está centrada na janela, sem o atraso do sm abaixo.
    {
      const raw = freqScratchRef.current;
      const binHz = sr / 2048;
      const pk = (fMin: number, fMax: number) => {
        const a = clamp(Math.round(fMin / binHz), 1, raw.length - 1);
        const b = Math.max(a + 1, clamp(Math.round(fMax / binHz), 1, raw.length - 1));
        let m = 0;
        for (let i = a; i < b; i++) if (raw[i] > m) m = raw[i];
        return m / 255;
      };
      rawEnergyRef.current = clamp(
        Math.pow(pk(20, 90), 1.15) * 1.55 * 0.72 +
        Math.pow(pk(60, 170), 1.15) * 1.3 * 0.38, 0, 1);
      rawValidRef.current = true;
    }
    const sm = smPrevRef.current;
    if (!smInitRef.current) { sm.set(freqScratchRef.current); smInitRef.current = true; }
    else {
      const alpha = 1 - Math.pow(0.45, Math.max(0.001, dtSmooth) * 60);
      for (let k = 0; k < 1024; k++) sm[k] += (freqScratchRef.current[k] - sm[k]) * alpha;
    }
    const fd = freqDataRef.current;
    for (let k = 0; k < 1024; k++) fd[k] = clamp(Math.round(sm[k]), 0, 255);
    const td = timeDataRef.current;
    const tdStart = Math.floor(t * sr) - 1024;
    for (let i2 = 0; i2 < td.length; i2++) {
      const idx = tdStart + i2;
      const sv = idx >= 0 && idx < mono.length ? mono[idx] : 0;
      td[i2] = clamp(128 + sv * 120, 0, 255);
    }
    activeSrRef.current = sr;
    virtualTimeRef.current = t;
  };

  // Mono derivado dos canais descodificados, calculado uma vez e guardado na mesma estrutura
  // (uma só cópia do áudio em memória, partilhada por prévia e exportação).
  const decMono = (dec: DecodedAudio): Float32Array => {
    if (!dec.mono) {
      const len = dec.chans[0]?.length || 0;
      const m = new Float32Array(len);
      for (const ch of dec.chans) for (let i = 0; i < len; i++) m[i] += ch[i];
      const n = Math.max(1, dec.chans.length);
      if (n > 1) for (let i = 0; i < len; i++) m[i] /= n;
      dec.mono = m;
    }
    return dec.mono;
  };

  // Ressincroniza a simulação para o passo targetK da grelha (seek/salto do relógio):
  // reinicia e avança os NÍVEIS até lá (grosso 0,05s sem desenhar; fino 1/60 nos últimos 0,25s
  // com desenho, para barras/partículas reconvergirem), terminando no frame do playhead.
  const resyncTo = (dec: DecodedAudio, mono: Float32Array, targetK: number) => {
    resetSim();
    const tEnd = targetK * SIM_H;
    const fineStart = Math.max(0, tEnd - 0.25);
    for (let t = 0; t < fineStart; t += 0.05) {
      fillDecoded(mono, dec.sr, t, 0.05);
      stepReal(0.05, t, 0.05);
    }
    const kStart = Math.ceil(fineStart / SIM_H);
    for (let k = kStart; k <= targetK; k++) {
      const t = k * SIM_H;
      dtRef.current = SIM_H;
      fillDecoded(mono, dec.sr, t, SIM_H);
      stepReal(SIM_H, t, SIM_H);
      drawFrame(t);
    }
    simStepRef.current = targetK;
  };

  const postStep = (dt: number, time: number, mediaDt: number, hasReal: boolean) => {
    const st = stateRef.current;
    if (!(hasReal && (levelsRef.current.ringDrive || 0) > 0.05) && !recorderRef.current) {
      const bw = Math.pow(Math.max(0, Math.sin(time * Math.PI * 2 * 0.95)), 3);
      beatPulseRef.current = bw;
      ringFastRef.current = lerp(ringFastRef.current, 0.3 + bw * 0.65, 0.45);
      beatSlowRef.current = ringFastRef.current;
    }
    beatKickRef.current *= Math.exp(-dt * 13);
    updateBeatEvents(time, !hasReal);
    rotationRef.current += mediaDt * 0.22 * st.rotationSpeed * (0.35 + levelsRef.current.level);

    const impact = st.pulse;
    const beatLvl = clamp(levelsRef.current.beat || 0, 0, 1);
    const punchAge = time - beatCutStartRef.current;
    const punch = punchAge >= 0 && punchAge < 0.18 ? 1 - punchAge / 0.18 : 0;
    const camTarget = 1 + beatLvl * 0.022 * impact
      + clamp(levelsRef.current.ringDrive || 0, 0, 1) * 0.012 * (0.5 + impact * 0.5) + punch * 0.016 * (0.4 + impact * 0.6);
    camZoomRef.current = lerp(camZoomRef.current, camTarget, 1 - Math.exp(-dt * (camTarget > camZoomRef.current ? 18 : 7)));
    // Parallax inverso ao beat: amplitude máxima nos trechos calmos/sem batida forte
    // (calm→1) e mínima quando o beat domina (calm→0), seguindo LENTAMENTE a intensidade
    // para a câmara "respirar" em vez de saltar a cada impacto.
    const intensity = clamp(beatLvl * 0.72 + clamp(levelsRef.current.ringDrive || 0, 0, 1) * 0.38, 0, 1);
    parCalmRef.current = lerp(parCalmRef.current, 1 - intensity, 1 - Math.exp(-dt * 2.2));
    const calm = parCalmRef.current;
    const ampX = (10 + 82 * calm) * (0.5 + 0.5 * impact);
    const ampY = ampX * 0.72;
    const parTargetX = clamp(ampX * (Math.sin(time * 0.55) * 0.78 + Math.sin(time * 0.21 + 1.3) * 0.5) + beatLvl * impact * 5 * Math.sin(time * 0.8), -118, 118);
    const parTargetY = clamp(ampY * (Math.cos(time * 0.47) * 0.78 + Math.cos(time * 0.17 + 0.6) * 0.5) + beatLvl * impact * 4 * Math.cos(time * 0.63), -110, 110);
    const parK = 1 - Math.exp(-dt * 5);
    parXRef.current = lerp(parXRef.current, parTargetX, parK);
    parYRef.current = lerp(parYRef.current, parTargetY, parK);
  };

  // Níveis reais a partir de freqDataRef já preenchido (analyser OU ficheiro descodificado).
  const stepReal = (dt: number, time: number, mediaDt: number) => {
    const st = stateRef.current;
    const s = st.sensitivity;
    const tb = clamp(Math.pow(bandAverage(20, 160), 1.15) * s * 1.7, 0, 1);
    const tsub = clamp(Math.pow(bandAverage(20, 90), 1.1) * s * 1.9, 0, 1);
    const tm = clamp(Math.pow(bandAverage(160, 2000), 1.15) * s * 1.55, 0, 1);
    const tt = clamp(Math.pow(bandAverage(2000, 12000), 1.15) * s * 1.5, 0, 1);
    const energy = clamp(
      Math.pow(peakBand(20, 90), 1.15) * s * 1.55 * 0.72 +
      Math.pow(peakBand(60, 170), 1.15) * s * 1.3 * 0.38, 0, 1);
    if (beatSlowRef.current === null) beatSlowRef.current = energy;
    beatSlowRef.current = lerp(beatSlowRef.current, energy, 1 - Math.exp(-dt * 1.6));
    beatPulseRef.current *= Math.exp(-dt * 7);
    // Deteção rápida: mistura a energia crua (sem smoothing) por cima da suavizada.
    // A janela FFT está centrada em t, por isso o pico cru cai no passo da batida
    // (nearest-step da grelha 1/60) e o pulso dispara nesse mesmo passo.
    const detEnergy = rawValidRef.current
      ? Math.max(energy, clamp(rawEnergyRef.current * s * 1.15, 0, 1))
      : energy;
    const flux = detEnergy - beatSlowRef.current;
    if (flux > 0.04) beatPulseRef.current = clamp(beatPulseRef.current + flux * 4.2, 0, 1);
    const frameFlux = detEnergy - prevEnergyRef.current;
    prevEnergyRef.current = detEnergy;
    if ((flux > 0.045 || frameFlux > 0.035) && time - lastHitRef.current > 0.12) pendingHitRef.current = true;
    ringFastRef.current = lerp(ringFastRef.current, detEnergy, detEnergy > ringFastRef.current ? 1 - Math.exp(-dt * 90) : 1 - Math.exp(-dt * 10));

    // Smoothing de níveis independente de fps; graves com ataque rápido (pulso sem atraso)
    const kUpLow = 1 - Math.exp(-dt * 90);
    const kUp = 1 - Math.exp(-dt * 30);
    const kDown = 1 - Math.exp(-dt * 10);
    levelsRef.current.bass = lerp(levelsRef.current.bass, tb, tb > levelsRef.current.bass ? kUpLow : kDown);
    levelsRef.current.sub = lerp(levelsRef.current.sub, tsub, tsub > levelsRef.current.sub ? kUpLow : kDown);
    levelsRef.current.mid = lerp(levelsRef.current.mid, tm, tm > levelsRef.current.mid ? kUp : kDown);
    levelsRef.current.treble = lerp(levelsRef.current.treble, tt, tt > levelsRef.current.treble ? kUp : kDown);
    levelsRef.current.level = (levelsRef.current.bass * 0.55 + levelsRef.current.mid * 0.3 + levelsRef.current.treble * 0.15);
    levelsRef.current.beat = clamp(beatPulseRef.current, 0, 1);
    levelsRef.current.ringDrive = clamp(
      shapeResponse(ringFastRef.current, 0.28, 1.6) * 0.8 + Math.pow(levelsRef.current.beat, 1.4) * 0.55, 0, 1);
    postStep(dt, time, mediaDt, true);
  };

  const stepDemo = (dt: number, time: number) => {
    const beat = Math.pow(Math.max(0, Math.sin(time * Math.PI * 2 * 0.95)), 3);
    const tb = 0.25 + beat * 0.65;
    const tsub = 0.2 + beat * 0.72;
    const tm = 0.32 + 0.22 * Math.sin(time * 2.1 + 1.3) + beat * 0.15;
    const tt = 0.28 + 0.2 * Math.sin(time * 3.7) + beat * 0.1;
    beatPulseRef.current = beat;
    ringFastRef.current = lerp(ringFastRef.current, clamp(tsub * 0.65 + tb * 0.5, 0, 1), 0.5);
    beatSlowRef.current = ringFastRef.current;
    levelsRef.current.bass = tb; levelsRef.current.sub = tsub; levelsRef.current.mid = tm; levelsRef.current.treble = tt;
    levelsRef.current.level = (tb * 0.55 + tm * 0.3 + tt * 0.15);
    levelsRef.current.beat = beat;
    levelsRef.current.ringDrive = clamp(tsub * 0.65 + tb * 0.5, 0, 1);
    postStep(dt, time, dt, false);
  };

  const drawFrame = (time: number) => {
    const st = stateRef.current;
    const canvas = canvasRef.current!;
    const ctx = canvas.getContext('2d')!;
    const W = canvas.width, H = canvas.height;
    const vertical = st.mode === 'vertical';
    const cx = W / 2, cy = vertical ? H * 0.36 : H / 2;
    const baseR = Math.min(W, H) * (vertical ? 0.17 : 0.21) * st.centerSize;

    const impact = st.pulse;
    const beatLvl = clamp(levelsRef.current.beat || 0, 0, 1);
    const punchAge = time - beatCutStartRef.current;
    const punch = punchAge >= 0 && punchAge < 0.18 ? 1 - punchAge / 0.18 : 0;
    const shakeAmp = Math.min(W, H) * 0.0022 * beatLvl * (0.25 + impact * 0.75);
    const shX = shakeAmp * Math.sin(time * 39.7) + shakeAmp * 0.6 * Math.sin(time * 61.3);
    const shY = shakeAmp * Math.cos(time * 34.1) + shakeAmp * 0.6 * Math.sin(time * 53.7);
    const camRot = beatLvl * 0.004 * Math.sin(time * 27.1) * (0.3 + impact * 0.7);

    ctx.fillStyle = '#050508';
    ctx.fillRect(0, 0, W, H);
    ctx.save();
    ctx.translate(cx + shX, cy + shY);
    ctx.rotate(camRot);
    ctx.scale(camZoomRef.current, camZoomRef.current);
    ctx.translate(-cx, -cy);

    ctx.save();
    ctx.translate(parXRef.current * 0.3, parYRef.current * 0.3);
    drawBackground(ctx, time);
    ctx.restore();

    ctx.save();
    ctx.translate(parXRef.current * 0.6, parYRef.current * 0.6);
    drawAmbientGeometry(ctx, cx, cy, time);
    ctx.restore();

    drawParticleField(ctx, cx, cy, time);
    drawPermanentRings(ctx, cx, cy, baseR, time);
    if (st.mode === 'circular') drawCircular(ctx, cx, cy, baseR, time);
    else if (st.mode === 'triangular') drawTriangular(ctx, cx, cy, baseR, time);
    else drawVertical(ctx, time);

    drawCenter(ctx, cx, cy, baseR, time, vertical);

    ctx.restore();

    if (punch > 0) {
      ctx.fillStyle = `rgba(255,255,255,${0.05 * punch * (0.3 + impact * 0.7)})`;
      ctx.fillRect(0, 0, W, H);
    }

    const vkey = W + 'x' + H;
    if (!vignetteRef.current || vignetteRef.current.key !== vkey) {
      const vg = ctx.createRadialGradient(cx, cy, Math.min(W, H) * 0.42, cx, cy, Math.max(W, H) * 0.78);
      vg.addColorStop(0, 'rgba(0,0,0,0)'); vg.addColorStop(1, 'rgba(0,0,0,0.42)');
      vignetteRef.current = { key: vkey, grad: vg };
    }
    ctx.fillStyle = vignetteRef.current.grad; ctx.fillRect(0, 0, W, H);

    // Cronômetro por cima de tudo (dentro do vídeo exportado), com paralaxe própria.
    drawTimer(ctx, W, H, time, shX, shY);
  };

  const frameInner = (ts: number) => {
    animationRef.current = requestAnimationFrame((t2) => frameInner(t2));
    if (exportActiveRef.current) return;
    const wallDt = clamp((ts - lastTsRef.current) / 1000, 0, 0.05);
    lastTsRef.current = ts;
    const audio = audioRef.current;
    const dec = decodedRef.current;
    if (dec) {
      // Prévia na MESMA grelha fixa 1/60 da exportação: o estado ao chegar ao instante t é função
      // apenas do nº de passos, nunca do jitter do rAF — prévia a tocar == frame exportado.
      const mono = decMono(dec);
      const playing = !!audio && !audio.paused && !audio.ended;
      // Compensação da latência de saída só a tocar: o som da batida ouve-se L ms depois
      // de currentTime lá chegar, por isso o visual mostra o conteúdo de (mediaT - L) para
      // o pulso coincidir com o que se ouve. Em pausa (e na exportação) a grelha é exata.
      const actx = actxRef.current;
      const lat = playing && actx ? clamp((actx.outputLatency || 0) + (actx.baseLatency || 0), 0, 0.05) : 0;
      const mediaT = Math.max(0, (audio?.currentTime || 0) - lat);
      const targetK = Math.max(0, Math.floor(mediaT / SIM_H + 1e-4));
      const drift = targetK - simStepRef.current;
      if (drift < 0 || drift > 180) {
        // Seek / salto de relógio grande: ressincroniza até ao playhead (resyncTo já desenha o frame).
        resyncTo(dec, mono, targetK);
        lastPausedKeyRef.current = null;
      } else if (playing || drift > 0) {
        // Aplica fill+step em TODOS os passos da grelha (níveis exatos); desenha cada passo em
        // condições normais e, se o rAF atrasou, apenas os últimos 3 — mas com dtRef proporcional
        // aos passos desde o último desenho, para o estado de desenho integrar o tempo saltado
        // (vida/movimento das partículas e smoothing compensados) em vez de congelar.
        const startK = simStepRef.current + 1;
        let lastDrawnK = simStepRef.current;
        for (let k = startK; k <= targetK; k++) {
          const t = k * SIM_H;
          fillDecoded(mono, dec.sr, t, SIM_H);
          stepReal(SIM_H, t, SIM_H);
          if (k > targetK - 3) {
            dtRef.current = Math.max(SIM_H, (k - lastDrawnK) * SIM_H);
            drawFrame(t);
            lastDrawnK = k;
          }
        }
        simStepRef.current = targetK;
        lastPausedKeyRef.current = null;
      } else if (simStepRef.current < 0) {
        // Pausado antes do primeiro passo (ex.: logo após carregar): aplica o passo 0.
        dtRef.current = SIM_H;
        fillDecoded(mono, dec.sr, 0, SIM_H);
        stepReal(SIM_H, 0, SIM_H);
        drawFrame(0);
        simStepRef.current = 0;
      } else {
        // Pausado no mesmo passo: frame congelado e exato; só redesenha se as definições/imagem mudaram.
        const key = simStepRef.current + '|' + (canvasRef.current?.width || 0) + 'x' + (canvasRef.current?.height || 0)
          + '|' + (imageUrlRef.current || '') + '|' + JSON.stringify(stateRef.current);
        if (key !== lastPausedKeyRef.current) {
          lastPausedKeyRef.current = key;
          dtRef.current = SIM_H;
          drawFrame(simStepRef.current * SIM_H);
        }
      }
      lastMediaTRef.current = mediaT;
    } else if (analyserRef.current && audio?.src && !audio.paused && !audio.ended) {
      dtRef.current = wallDt;
      analyserRef.current.getByteFrequencyData(freqDataRef.current!);
      analyserRef.current.getByteTimeDomainData(timeDataRef.current!);
      activeSrRef.current = actxRef.current?.sampleRate || 0;
      virtualTimeRef.current = ts / 1000;
      rawValidRef.current = false;
      stepReal(wallDt, ts / 1000, wallDt);
      drawFrame(ts / 1000);
    } else {
      dtRef.current = wallDt;
      stepDemo(wallDt, ts / 1000);
      drawFrame(ts / 1000);
    }

    // Throttle ~5Hz: os medidores de frequência não precisam de re-renders frequentes.
    if (ts - lastLevelsTRef.current > 200) {
      lastLevelsTRef.current = ts;
      setFrequencyLevels({ ...levelsRef.current });
    }
  };

  const frame = useCallback((ts: number) => frameInner(ts), []);

  // Start animation loop
  useEffect(() => {
    try { document.fonts?.load('800 48px Orbitron'); document.fonts?.load('600 12px Karla'); } catch { /* noop */ }
    animationRef.current = requestAnimationFrame(frame);
    return () => { if (animationRef.current) cancelAnimationFrame(animationRef.current); };
  }, [frame]);

  // Audio element setup
  useEffect(() => {
    if (!audioRef.current) {
      audioRef.current = new Audio();
      audioRef.current.preload = 'metadata';
      audioRef.current.crossOrigin = 'anonymous';
      audioRef.current.addEventListener('play', () => setAudioState(s => ({ ...s, playing: true })));
      audioRef.current.addEventListener('pause', () => setAudioState(s => ({ ...s, playing: false })));
      audioRef.current.addEventListener('loadedmetadata', () => setAudioState(s => ({ ...s, duration: audioRef.current!.duration })));
      audioRef.current.addEventListener('timeupdate', () => {
        const now = performance.now();
        if (now - lastAudioTimeUpdateRef.current > 200) {
          lastAudioTimeUpdateRef.current = now;
          setAudioState(s => ({ ...s, currentTime: audioRef.current!.currentTime }));
        }
      });
      audioRef.current.addEventListener('ended', () => {
        if (!audioState.loop) setAudioState(s => ({ ...s, playing: false }));
      });
    }
  }, []);

  const play = useCallback(async () => {
    ensureGraph();
    if (audioRef.current) await audioRef.current.play().catch(() => {});
  }, [ensureGraph]);

  const pause = useCallback(() => {
    audioRef.current?.pause();
  }, []);

  const stop = useCallback(() => {
    audioRef.current?.pause();
    if (audioRef.current) audioRef.current.currentTime = 0;
  }, []);

  const loadAudio = useCallback(async (file: File): Promise<void> => {
    audioFileRef.current = file;
    // Simulação determinística nova: limpa trackers/partículas e re-semeia o RNG.
    resetSim();
    decodedRef.current = null;
    if (wavUrlRef.current) { URL.revokeObjectURL(wavUrlRef.current); wavUrlRef.current = null; }
    // Descodifica em background para a prévia usar a MESMA cadeia da exportação (sem depender do AnalyserNode).
    file.arrayBuffer()
      .then((ab) => new OfflineAudioContext(2, 1, 48000).decodeAudioData(ab))
      .then((buf) => {
        if (audioFileRef.current !== file) return;
        // Canais por referência (zero cópia): o mono é derivado preguiçosamente por decMono.
        const chans: Float32Array[] = [];
        const ch = Math.min(2, buf.numberOfChannels);
        for (let c = 0; c < ch; c++) chans.push(buf.getChannelData(c));
        decodedRef.current = { chans, sr: buf.sampleRate, mono: null };
        smInitRef.current = false;
        lastMediaTRef.current = 0;
        // Fonte VÍDEO: o áudio já foi extraído acima (decodeAudioData). Materializa-o como WAV
        // tocável e troca a fonte do elemento mantendo posição/estado — daqui em diante é áudio.
        if (isVideoFile(file) && buf.duration <= WAV_EXTRACT_MAX_SEC) {
          try {
            const wavUrl = URL.createObjectURL(audioBufferToWavBlob(buf));
            const el = audioRef.current;
            if (el && audioFileRef.current === file) {
              if (wavUrlRef.current) URL.revokeObjectURL(wavUrlRef.current);
              wavUrlRef.current = wavUrl;
              const ct = el.currentTime || 0;
              const wasPlaying = !el.paused && !el.ended;
              el.src = wavUrl;
              el.load();
              const ready = new Promise<void>((resolve) => {
                const to = window.setTimeout(resolve, 4000);
                el.addEventListener('loadedmetadata', () => { clearTimeout(to); resolve(); }, { once: true });
              });
              void ready.then(() => {
                if (audioFileRef.current !== file || !audioRef.current) return;
                try { audioRef.current.currentTime = ct; } catch { /* noop */ }
                if (wasPlaying) audioRef.current.play().catch(() => {});
              });
            }
          } catch { /* mantém a fonte original */ }
        }
      })
      .catch(() => {
        if (audioFileRef.current === file) decodedRef.current = null;
      });
    if (audioUrlRef.current) URL.revokeObjectURL(audioUrlRef.current);
    audioUrlRef.current = URL.createObjectURL(file);
    if (audioRef.current) {
      audioRef.current.src = audioUrlRef.current;
      audioRef.current.load();
    }
    // Garante que o grafo de áudio existe e o contexto está ativo antes de tocar.
    ensureGraph();
    await actxRef.current?.resume().catch(() => {});
    // Aguarda os metadados (duração, etc.) e só então toca — evita falha silenciosa do play()
    // em navegadores que bloqueiam autoplay antes do elemento estar pronto.
    await new Promise<void>((resolve) => {
      const el = audioRef.current;
      if (!el) { resolve(); return; }
      const done = () => resolve();
      el.addEventListener('loadedmetadata', done, { once: true });
      window.setTimeout(done, 4000);
    });
    if (audioFileRef.current === file && audioRef.current) {
      await audioRef.current.play().catch(() => {});
    }
  }, [ensureGraph]);

  const loadImage = useCallback((file: File): Promise<void> => {
    if (imageUrlRef.current) URL.revokeObjectURL(imageUrlRef.current);
    imageUrlRef.current = URL.createObjectURL(file);
    return new Promise((resolve) => {
      const img = new Image();
      img.onload = () => {
        bgImageRef.current = img;
        renderBackgroundCanvas();
        resolve();
      };
      img.onerror = () => resolve();
      img.src = imageUrlRef.current!;
    });
  }, [renderBackgroundCanvas]);

  const clearImage = useCallback(() => {
    bgImageRef.current = null;
    bgCanvasRef.current = null;
    if (imageUrlRef.current) URL.revokeObjectURL(imageUrlRef.current);
    imageUrlRef.current = null;
  }, []);

  const setMode = useCallback((mode: VisualizerState['mode']) => setState(s => ({ ...s, mode })), []);
  const setPalette = useCallback((palette: string) => setState(s => ({ ...s, palette })), []);
  const setCustomColors = useCallback((a: string, b: string) => setState(s => ({ ...s, customColorA: a, customColorB: b })), []);
  const setSensitivity = useCallback((v: number) => setState(s => ({ ...s, sensitivity: v })), []);
  const setBars = useCallback((v: number) => setState(s => ({ ...s, bars: v })), []);
  const setBrightness = useCallback((v: number) => setState(s => ({ ...s, brightness: v })), []);
  const setPulse = useCallback((v: number) => setState(s => ({ ...s, pulse: v })), []);
  const setCenterSize = useCallback((v: number) => setState(s => ({ ...s, centerSize: v })), []);
  const setRotationSpeed = useCallback((v: number) => setState(s => ({ ...s, rotationSpeed: v })), []);
  const setBgDim = useCallback((v: number) => setState(s => ({ ...s, bgDim: v })), []);
  const setParticles = useCallback((v: boolean) => setState(s => ({ ...s, particles: v })), []);
  const setParticleCount = useCallback((v: number) => setState(s => ({ ...s, particleCount: Math.round(v) })), []);
  const setParticleReactivity = useCallback((v: number) => setState(s => ({ ...s, particleReactivity: v })), []);
  const setParticleStyle = useCallback((v: 'sparks' | 'leaves' | 'geometric') => setState(s => ({ ...s, particleStyle: v })), []);
  const setRing = useCallback((v: boolean) => setState(s => ({ ...s, ring: v })), []);
  const setGlow = useCallback((v: boolean) => setState(s => ({ ...s, glow: v })), []);
  const setMirror = useCallback((v: boolean) => setState(s => ({ ...s, mirror: v })), []);
  const setShowTimer = useCallback((v: boolean) => setState(s => ({ ...s, showTimer: v })), []);
  const setTimerPosition = useCallback((v: 'top' | 'bottom') => setState(s => ({ ...s, timerPosition: v })), []);

  const setLoop = useCallback((v: boolean) => {
    if (audioRef.current) audioRef.current.loop = v;
    setAudioState(s => ({ ...s, loop: v }));
  }, []);

  const seek = useCallback((t: number) => {
    if (audioRef.current) audioRef.current.currentTime = t;
  }, []);

  const setVolume = useCallback((v: number) => {
    if (audioRef.current) audioRef.current.volume = v;
  }, []);

  const videoBitrateFor = (w: number, h: number, fps: number) => {
    const px = w * h;
    if (px >= 1920 * 1080) return fps >= 60 ? 30_000_000 : 20_000_000;
    if (px >= 1280 * 720) return fps >= 60 ? 16_000_000 : 12_000_000;
    return 8_000_000;
  };

  const pickMime = (): string => {
    if (!('MediaRecorder' in window)) return '';
    const candidates = [
      'video/mp4;codecs=avc1.42E01E,mp4a.40.2',
      'video/mp4',
      'video/webm;codecs=vp9,opus',
      'video/webm;codecs=vp8,opus',
      'video/webm',
    ];
    return candidates.find(m => MediaRecorder.isTypeSupported(m)) || '';
  };

  const startRecording = useCallback(async (resolution: string, fps: number) => {
    if (!('MediaRecorder' in window)) { alert('MediaRecorder não suportado'); return; }
    ensureGraph();
    if (audioRef.current?.src && audioRef.current.paused) await audioRef.current.play().catch(() => {});

    const canvas = canvasRef.current!;
    const [w, h] = resolution.split('x').map(Number);
    if (canvas.width !== w || canvas.height !== h) {
      canvas.width = w; canvas.height = h;
      renderBackgroundCanvas();
    }

    const canvasStream = canvas.captureStream(fps);
    const tracks = [...canvasStream.getVideoTracks()];
    if (streamDestRef.current && audioRef.current?.src) tracks.push(...streamDestRef.current.stream.getAudioTracks());
    const stream = new MediaStream(tracks);
    const mime = pickMime();

    try {
      recorderRef.current = new MediaRecorder(stream, {
        mimeType: mime || undefined,
        videoBitsPerSecond: videoBitrateFor(w, h, fps),
        audioBitsPerSecond: 256_000,
      });
    } catch { recorderRef.current = new MediaRecorder(stream); }

    chunksRef.current = [];
    recorderRef.current.ondataavailable = e => { if (e.data.size > 0) chunksRef.current.push(e.data); };
    recorderRef.current.onstop = () => {
      if (discardRef.current) {
        discardRef.current = false;
        clearInterval(recTimerRef.current!);
        setRecordingState({ recording: false, time: '00:00', size: '0 MB' });
        recorderRef.current = null;
        return;
      }
      clearInterval(recTimerRef.current!);
      setRecordingState({ recording: false, time: '00:00', size: '0 MB' });
      const type = (recorderRef.current!.mimeType || mime || 'video/webm').split(';')[0];
      const ext = type.includes('mp4') ? 'mp4' : 'webm';
      const blob = new Blob(chunksRef.current, { type });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `audeo-x-${Date.now()}.${ext}`;
      a.click();
      URL.revokeObjectURL(url);
      recorderRef.current = null;
    };
    recorderRef.current.start(250);
    recStartRef.current = Date.now();
    setRecordingState({ recording: true, time: '00:00', size: '0 MB' });
    recTimerRef.current = window.setInterval(() => {
      const s = Math.floor((Date.now() - recStartRef.current) / 1000);
      const time = `${String(Math.floor(s / 60)).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`;
      const size = chunksRef.current.reduce((a, c) => a + c.size, 0);
      setRecordingState({ recording: true, time, size: (size / 1048576).toFixed(1) + ' MB' });
    }, 250);
  }, [ensureGraph, renderBackgroundCanvas]);

  const stopRecording = useCallback(() => {
    if (recorderRef.current && recorderRef.current.state !== 'inactive') recorderRef.current.stop();
  }, []);

  const cancelExport = useCallback(() => {
    cancelExportRef.current = true;
    discardRef.current = true;
    try { encodersRef.current.v?.close(); } catch { /* noop */ }
    try { encodersRef.current.a?.close(); } catch { /* noop */ }
    encodersRef.current = { v: null, a: null };
    if (recorderRef.current && recorderRef.current.state !== 'inactive') recorderRef.current.stop();
    setExportState((s) => (s.active ? { ...s, phase: 'A cancelar…' } : s));
  }, []);

  const startExport = useCallback(async (resolution: string, fps: number, trimStartSec = 0, trimEndSec = 0) => {
    if (exportActiveRef.current) return;
    cancelExportRef.current = false;
    exportActiveRef.current = true;
    setExportState({ active: true, phase: '', progress: 0, etaSec: 0, error: null });
    // Para o loop de animação da prévia para focar 100% na exportação.
    if (animationRef.current) cancelAnimationFrame(animationRef.current);
    const file = audioFileRef.current;
    if (!file) {
      setExportState({ active: false, phase: '', progress: 0, etaSec: 0, error: 'Carrega primeiro um ficheiro de áudio.' });
      return;
    }
    const [w, h] = resolution.split('x').map(Number);
    if (!w || !h || !fps) {
      setExportState({ active: false, phase: '', progress: 0, etaSec: 0, error: 'Resolução/FPS inválidos.' });
      return;
    }
    cancelExportRef.current = false;
    discardRef.current = false;
    // Destrava o áudio JÁ no gesto de tocar em Exportar (prefixo síncrono): nos telemóveis
    // um AudioContext criado depois dos awaits de descodificação nasce SUSPENSO (sem gesto),
    // e a faixa gravada pelo fallback em tempo real sairia muda. Criar/resumir aqui garante
    // contexto a correr para a gravação realtime e para o elemento tocar.
    ensureGraph();
    actxRef.current?.resume().catch(() => {});
    const wallStart = performance.now();
    const tick = () => new Promise<void>((r) => setTimeout(r, 0));
    const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));
    let lastProgAt = 0;
    const setProgress = (phase: string, progress: number) => {
      const nowMs = performance.now();
      const p = clamp(progress, 0, 1);
      if (p < 1 && nowMs - lastProgAt < 150) return;
      lastProgAt = nowMs;
      const elapsed = (nowMs - wallStart) / 1000;
      const etaSec = p > 0.02 ? (elapsed * (1 - p)) / p : 0;
      setExportState({ active: true, phase, progress: p, etaSec, error: null });
    };
    // Backpressure real: só avança quando a fila do encoder desce até `max`.
    // O sleep(4) anterior deixava a fila crescer sem limite (RAM/CPU a 100% = freeze total).
    const waitForQueue = (enc: any, max: number) => new Promise<void>((resolve) => {
      let done = false;
      const check = () => {
        if (done) return;
        if (cancelExportRef.current || !enc || enc.state === 'closed' || enc.encodeQueueSize <= max) {
          done = true;
          clearInterval(iv);
          try { enc?.removeEventListener?.('dequeue', check); } catch { /* noop */ }
          resolve();
        }
      };
      const iv = setInterval(check, 8);
      try { enc?.addEventListener?.('dequeue', check); } catch { /* noop */ }
      check();
    });
    const flushGuard = async (enc: any, ms: number) => {
      await Promise.race([
        enc.flush(),
        sleep(ms).then(() => { throw new Error('flush-timeout'); }),
      ]);
    };
    const fail = (msg: string) => {
      exportActiveRef.current = false;
      rngRef.current = Math.random;
      setExportState({ active: false, phase: '', progress: 0, etaSec: 0, error: msg });
    };

    const canvas = canvasRef.current!;
    const prevW = canvas.width, prevH = canvas.height;
    const restoreCanvas = () => {
      if (canvas.width !== prevW || canvas.height !== prevH) {
        canvas.width = prevW; canvas.height = prevH;
        renderBackgroundCanvas();
      }
      smokeCanvasRef.current = null;
      bgGradRef.current = null;
      vignetteRef.current = null;
    };

    // 1) Áudio descodificado UMA vez e partilhado: reutiliza o decode em background da prévia
    // (sem segunda cópia em memória); só descodifica aqui se ele ainda não estiver pronto.
    let dec = decodedRef.current;
    if (!dec) {
      setExportState({ active: true, phase: 'A decodificar áudio…', progress: 0, etaSec: 0, error: null });
      let buffer: AudioBuffer;
      try {
        const Ctx = window.OfflineAudioContext;
        buffer = await new Ctx(2, 1, 48000).decodeAudioData(await file.arrayBuffer());
      } catch {
        fail('Não foi possível ler o ficheiro de áudio.');
        return;
      }
      const chans: Float32Array[] = [];
      const nch = Math.min(2, buffer.numberOfChannels);
      for (let c = 0; c < nch; c++) chans.push(buffer.getChannelData(c));
      dec = { chans, sr: buffer.sampleRate, mono: null };
      decodedRef.current = dec;
    }
    const decAudio: DecodedAudio = dec;
    const sr = dec.sr;
    const chCount = Math.min(2, dec.chans.length);
    const srcLen = dec.chans[0]?.length || 0;
    const duration = srcLen / sr;
    const startSec = clamp(Number(trimStartSec) || 0, 0, Math.max(0, duration - 0.1));
    const endSec = trimEndSec > startSec && trimEndSec <= duration ? trimEndSec : duration;
    const startSample = Math.floor(startSec * sr);
    const endSample = Math.min(srcLen, Math.floor(endSec * sr));

    const downloadBlob = (blob: Blob, name: string) => {
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = name;
      a.click();
      URL.revokeObjectURL(url);
    };

    // 3a) Caminho principal: WebCodecs (H.264 + AAC) + mux MP4
    const runCodecs = async () => {
      const Wm = Mp4Muxer;
      const mux = new Wm();
      let chosen = '';
      let chosenCfg: any = null;
      const baseCfg = (c: string) => ({
        codec: c, width: w, height: h,
        bitrate: videoBitrateFor(w, h, fps), framerate: fps,
        latencyMode: 'quality', bitrateMode: 'variable',
      });
      for (const c of ['avc1.640034', 'avc1.640028', 'avc1.4d4028', 'avc1.42001f']) {
        // 1º tenta hardware (muito mais rápido); se a sonda falhar, tenta software.
        for (const cfg of [{ ...baseCfg(c), hardwareAcceleration: 'prefer-hardware' }, baseCfg(c)]) {
          try {
            const s = await (VideoEncoder as any).isConfigSupported(cfg);
            if (s.supported) { chosen = c; chosenCfg = cfg; break; }
          } catch { /* próximo */ }
        }
        if (chosen) break;
      }
      if (!chosen || !chosenCfg) throw new Error('H.264 não suportado');

      canvas.width = w; canvas.height = h;
      renderBackgroundCanvas();
      smokeCanvasRef.current = null;
      bgGradRef.current = null;
      vignetteRef.current = null;

      let gotDesc = false;
      let encError = false;
      const vEnc: any = new (window as any).VideoEncoder({
        output: (chunk: any, meta: any) => {
          const raw = new Uint8Array(chunk.byteLength);
          chunk.copyTo(raw);
          const conv = normalizeVideoChunk(raw);
          if (!gotDesc) {
            const desc = meta?.decoderConfig?.description;
            if (desc) {
              mux.setVideoConfig(w, h, new Uint8Array(desc));
              gotDesc = true;
            } else if (conv.sps && conv.pps) {
              mux.setVideoConfig(w, h, buildAvcC(conv.sps, conv.pps));
              gotDesc = true;
            }
          }
          if (conv.data.length) mux.addVideoSample(conv.data, chunk.timestamp, chunk.duration ?? Math.round(1e6 / fps), conv.sync);
        },
        error: () => { encError = true; },
      });
      try {
        vEnc.configure(chosenCfg);
      } catch {
        vEnc.configure({
          codec: chosen, width: w, height: h,
          bitrate: videoBitrateFor(w, h, fps), framerate: fps,
        });
      }

      // Telemóveis: sem AAC, o PCM em MP4 não reproduz ("formato não suportado"/sem som).
      // Nesse caso cai já para o gravador nativo (MediaRecorder), que gera um formato
      // que o próprio aparelho reproduz, com a faixa de áudio capturada do grafo.
      const isMobile = /Android|iPhone|iPad|iPod|Mobile/i.test(navigator.userAgent || '');
      if (isMobile) {
        let aacOk = false;
        try {
          const s = await (window as any).AudioEncoder?.isConfigSupported({
            codec: 'mp4a.40.2', sampleRate: sr, numberOfChannels: chCount, bitrate: 256000,
          });
          aacOk = !!s?.supported;
        } catch { aacOk = false; }
        if (!aacOk) throw new Error('mobile-sem-aac');
      }

      let aEnc: any = null;
      const audioDone = (async () => {
        const chans = decAudio.chans.slice(0, chCount);
        // 1º caminho: AAC via AudioEncoder (compacto quando o SO o disponibiliza)
        try {
          const s = await (AudioEncoder as any).isConfigSupported({
            codec: 'mp4a.40.2', sampleRate: sr, numberOfChannels: chCount, bitrate: 256000,
          });
          if (s.supported) {
            mux.setAudioConfig(sr, chCount, 256000);
            aEnc = new (window as any).AudioEncoder({
              output: (chunk: any) => {
                const raw = new Uint8Array(chunk.byteLength);
                chunk.copyTo(raw);
                mux.addAudioSample(raw, chunk.timestamp);
              },
              error: () => { /* mantém vídeo mesmo se o áudio falhar */ },
            });
            aEnc.configure({ codec: 'mp4a.40.2', sampleRate: sr, numberOfChannels: chCount, bitrate: 256000 });
            encodersRef.current.a = aEnc;
            let aSliceAt = performance.now();
            for (let pos = startSample; pos < endSample; pos += 1024) {
              if (cancelExportRef.current) break;
              const frames = Math.min(1024, endSample - pos);
              const data = new Float32Array(frames * chCount);
              for (let c = 0; c < chCount; c++) {
                data.set(chans[c].subarray(pos, pos + frames), c * frames);
              }
              const ad = new (window as any).AudioData({
                format: 'f32-planar',
                sampleRate: sr,
                numberOfFrames: frames,
                numberOfChannels: chCount,
                timestamp: Math.round(((pos - startSample) / sr) * 1e6),
                data: data.buffer,
              });
              aEnc.encode(ad);
              ad.close();
              if (aEnc.encodeQueueSize > 6) await waitForQueue(aEnc, 4);
              const aNow = performance.now();
              if (aNow - aSliceAt > 16) { aSliceAt = aNow; await tick(); }
            }
            await flushGuard(aEnc, 30000);
            aEnc.close();
            return;
          }
          console.warn('[export] AudioEncoder AAC não suportado — a embutir áudio PCM sem perdas.');
        } catch (e) {
          console.warn('[export] AAC falhou — a embutir áudio PCM sem perdas:', e);
        }
        // 2º caminho (garantido em qualquer navegador): PCM s16 direto do buffer descodificado.
        if (cancelExportRef.current) return;
        mux.setAudioConfigPcm(sr, chCount);
        const FR = 8192;
        let pSliceAt = performance.now();
        for (let pos = startSample; pos < endSample; pos += FR) {
          if (cancelExportRef.current) return;
          const frames = Math.min(FR, endSample - pos);
          const pcm = new Int16Array(frames * chCount);
          for (let i = 0; i < frames; i++) {
            for (let c = 0; c < chCount; c++) {
              const v = chans[c][pos + i];
              pcm[i * chCount + c] = Math.max(-32768, Math.min(32767, Math.round(v * 32767)));
            }
          }
          mux.addAudioSample(new Uint8Array(pcm.buffer), Math.round(((pos - startSample) / sr) * 1e6), frames);
          const pNow = performance.now();
          if (pNow - pSliceAt > 16) { pSliceAt = pNow; await tick(); }
        }
      })();

      encodersRef.current.v = vEnc;
      exportActiveRef.current = true;
      resetSim();
      audioRef.current?.pause();

      // Renderização acelerada mas sem travar a UI:
      // desenha e codifica frame a frame, cedendo controle ao navegador frequentemente
      // para que o áudio e a interface continuem responsivos.
      const mono = decMono(decAudio);
      const stepsPerOut = Math.max(1, Math.round(60 / fps));
      const totalSteps = Math.max(1, Math.ceil((endSec - startSec) * 60));
      const progStep = Math.max(1, Math.floor(totalSteps / 100)); // atualiza progresso a cada 1%
      let outIdx = 0;
      let framesSinceYield = 0;
      for (let k = 0; k < totalSteps; k++) {
        if (cancelExportRef.current) throw new Error('cancelled');
        if (vEnc.encodeQueueSize > 5) await waitForQueue(vEnc, 3);
        const t = startSec + k * SIM_H;
        dtRef.current = SIM_H;
        fillDecoded(mono, decAudio.sr, t, SIM_H);
        stepReal(SIM_H, t, SIM_H);
        drawFrame(t);
        if (k % stepsPerOut === 0) {
          const vf = new (window as any).VideoFrame(canvas, {
            timestamp: Math.round((outIdx * 1e6) / fps),
            duration: Math.round(1e6 / fps),
          });
          vEnc.encode(vf, { keyFrame: outIdx % (fps * 2) === 0 });
          vf.close();
          outIdx++;
        }
        // Atualiza barra de progresso a cada 1% do vídeo
        if (k % progStep === 0) {
          setProgress('A exportar…', k / totalSteps);
        }
        // Cede controle ao navegador a cada 5 frames para não bloquear a thread principal
        // e travar áudio/interface durante a exportação.
        framesSinceYield++;
        if (framesSinceYield >= 5) {
          framesSinceYield = 0;
          await tick();
        }
      }
      setProgress('A finalizar…', 0.96);
      if (encError) throw new Error('codificador de vídeo falhou');
      await flushGuard(vEnc, 60000);
      vEnc.close();
      encodersRef.current.v = null;
      await audioDone;
      encodersRef.current.a = null;
      if (cancelExportRef.current) throw new Error('cancelled');
      const blob = mux.finish();
      if (blob.size < 1024) throw new Error('ficheiro vazio');
      downloadBlob(blob, `audeo-x-${Date.now()}.mp4`);
      setProgress('Concluído', 1);
      // Reinicia o loop de animação da prévia após a exportação terminar.
      exportActiveRef.current = false;
      if (!animationRef.current) {
        animationRef.current = requestAnimationFrame(frame);
      }
      return blob;
    };

    // Fallback em tempo real — SÓ quando WebCodecs/H.264 está indisponível (ex.: Safari
    // antigo, Firefox sem encoder, telemóveis): grava o canvas via captureStream +
    // MediaRecorder (MP4 quando o motor aceita, senão WebM) a tocar o áudio uma vez.
    // Mais lento (duração real do áudio) e pode travar com a aba em segundo plano, mas
    // exporta em QUALQUER aparelho com MediaRecorder. O caminho principal continua offline.
    const runRealtime = async () => {
      if (!('MediaRecorder' in window) || typeof (canvas as any).captureStream !== 'function') {
        throw new Error('WebCodecs nem MediaRecorder disponíveis neste navegador.');
      }
      ensureGraph();
      const actx = actxRef.current;
      if (actx && actx.state !== 'running') {
        try { await actx.resume(); } catch { /* segue com a fonte descodificada abaixo */ }
      }
      // Garante a fonte do relógio/timer desenhada antes de gravar (lento nos telemóveis).
      try {
        await Promise.race([
          document.fonts?.load('800 48px Orbitron') ?? Promise.resolve(),
          sleep(800),
        ]);
      } catch { /* noop */ }
      canvas.width = w; canvas.height = h;
      renderBackgroundCanvas();
      smokeCanvasRef.current = null;
      bgGradRef.current = null;
      vignetteRef.current = null;
      exportActiveRef.current = false; // o loop de prévia tem de continuar a desenhar
      resetSim();

      const audio = audioRef.current!;
      const prevLoop = audio.loop;
      audio.loop = false;
      audio.pause();
      audio.currentTime = startSec;
      await sleep(80);

      // Frame completo (disco central, barras, partículas, cronômetro) desenhado ANTES de
      // abrir a gravação: nos telemóveis o captureStream pode apanhar os primeiros frames
      // antes do loop de prévia desenhar, e o vídeo sairia sem esses elementos.
      dtRef.current = SIM_H;
      fillDecoded(decMono(decAudio), sr, startSec, SIM_H);
      stepReal(SIM_H, startSec, SIM_H);
      drawFrame(startSec);
      simStepRef.current = Math.floor(startSec / SIM_H + 1e-4);

      const canvasStream = (canvas as any).captureStream(fps);
      const tracks = [...canvasStream.getVideoTracks()];
      try { const vt = tracks[0] as any; if (vt) vt.contentHint = 'detail'; } catch { /* noop */ }
      // Faixa de áudio: preferir a saída do grafo do elemento (sincronia-sample com o relógio
      // visual); se o contexto não estiver a correr (móvel sem gesto), tocar o buffer
      // descodificado para uma faixa própria — o áudio entra sempre na gravação.
      let bufSrc: AudioBufferSourceNode | null = null;
      const graphRunning = !!actx && actx.state === 'running' && !!streamDestRef.current;
      if (graphRunning && audio.src) {
        tracks.push(...streamDestRef.current!.stream.getAudioTracks());
      } else if (actx) {
        try {
          const buf = actx.createBuffer(chCount, srcLen, sr);
          for (let c = 0; c < chCount; c++) buf.copyToChannel(decAudio.chans[c], c);
          const dest = actx.createMediaStreamDestination();
          bufSrc = actx.createBufferSource();
          bufSrc.buffer = buf;
          bufSrc.connect(dest);
          tracks.push(...dest.stream.getAudioTracks());
        } catch (e) {
          console.warn('[export] faixa de áudio descodificada falhou:', e);
        }
      }
      const stream = new MediaStream(tracks);
      const mime = pickMime();
      let rec: MediaRecorder;
      try {
        rec = new MediaRecorder(stream, {
          mimeType: mime || undefined,
          videoBitsPerSecond: videoBitrateFor(w, h, fps),
          audioBitsPerSecond: 256_000,
        });
      } catch { rec = new MediaRecorder(stream); }
      recorderRef.current = rec; // cancelExport consegue parar esta gravação

      const chunks: Blob[] = [];
      rec.ondataavailable = (e) => { if (e.data.size > 0) chunks.push(e.data); };
      const stopped = new Promise<void>((resolve) => { rec.onstop = () => resolve(); });

      setProgress('A gravar em tempo real…', 0.02);
      rec.start(250);
      try {
        // Dois frames de rAF com a gravação aberta: o captureStream apanha o quadro
        // completo (não o canvas em branco/residuo) mesmo com o loop atrasado no telemóvel.
        await new Promise<void>((r) => requestAnimationFrame(() => requestAnimationFrame(() => r())));
        if (bufSrc && actx) {
          try { bufSrc.start(actx.currentTime + 0.05, startSec, Math.max(0.1, endSec - startSec) + 0.1); } catch { /* noop */ }
        }
        await audio.play();
        await sleep(180);
        if (audio.paused && !audio.ended) await audio.play().catch(() => {});
        if (audio.paused && !audio.ended && !cancelExportRef.current) {
          throw new Error('Não foi possível tocar o áudio para gravar — toca em Exportar outra vez.');
        }
        const span = Math.max(0.1, endSec - startSec);
        await new Promise<void>((resolve) => {
          const iv = setInterval(() => {
            const ct = audio.currentTime;
            // Telemóveis podem pausar o elemento a meio: retoma para a gravação não congelar.
            if (audio.paused && !audio.ended && !cancelExportRef.current) audio.play().catch(() => {});
            setProgress('A gravar em tempo real…', 0.03 + 0.93 * clamp((ct - startSec) / span, 0, 1));
            if (cancelExportRef.current || audio.ended || ct >= endSec - 0.04) {
              clearInterval(iv);
              resolve();
            }
          }, 120);
        });
      } finally {
        try { bufSrc?.stop(); } catch { /* noop */ }
        try { audio.pause(); } catch { /* noop */ }
        audio.loop = prevLoop;
        if (rec.state !== 'inactive') { try { rec.stop(); } catch { /* noop */ } }
      }
      await stopped;
      if (cancelExportRef.current) throw new Error('cancelled');
      const type = (rec.mimeType || mime || 'video/webm').split(';')[0];
      const ext = type.includes('mp4') ? 'mp4' : 'webm';
      const blob = new Blob(chunks, { type });
      if (blob.size < 1024) throw new Error('ficheiro vazio');
      downloadBlob(blob, `audeo-x-${Date.now()}.${ext}`);
      setProgress('Concluído', 1);
      exportActiveRef.current = false;
      if (!animationRef.current) {
        animationRef.current = requestAnimationFrame(frame);
      }
      return blob;
    };

    try {
      const hasCodecs = typeof (window as any).VideoEncoder !== 'undefined'
        && typeof (window as any).AudioEncoder !== 'undefined'
        && typeof (window as any).VideoFrame !== 'undefined';
      let exportedBlob: Blob | null = null;
      if (hasCodecs) {
        try {
          exportedBlob = await runCodecs();
        } catch (e) {
          if (cancelExportRef.current || (e instanceof Error && e.message === 'cancelled')) throw e;
          console.warn('[export] caminho WebCodecs falhou — a tentar gravação em tempo real:', e);
          try { encodersRef.current.v?.close(); } catch { /* noop */ }
          try { encodersRef.current.a?.close(); } catch { /* noop */ }
          encodersRef.current = { v: null, a: null };
          exportActiveRef.current = false;
          exportedBlob = await runRealtime();
        }
      } else {
        exportedBlob = await runRealtime();
      }
      exportActiveRef.current = false;
      rngRef.current = Math.random;
      restoreCanvas();
      if (cancelExportRef.current) {
        fail('Exportação cancelada.');
        return null;
      }
      setExportState({ active: false, phase: '', progress: 1, etaSec: 0, error: null });
      window.setTimeout(() => setExportState((s) => (s.active ? s : { ...s, progress: 0 })), 1200);
      return exportedBlob;
    } catch (e) {
      const cancelled = cancelExportRef.current || (e instanceof Error && e.message === 'cancelled');
      exportActiveRef.current = false;
      rngRef.current = Math.random;
      restoreCanvas();
      try { encodersRef.current.v?.close(); } catch { /* noop */ }
      try { encodersRef.current.a?.close(); } catch { /* noop */ }
      encodersRef.current = { v: null, a: null };
      if (cancelled) {
        fail('Exportação cancelada.');
      } else {
        console.warn('[export] WebCodecs e gravação em tempo real falharam:', e);
        fail('A exportação falhou neste navegador (sem WebCodecs nem gravador).');
      }
      return null;
    }
  }, [renderBackgroundCanvas]);

  // Cleanup on unmount
  useEffect(() => {
    return () => {
      if (audioUrlRef.current) URL.revokeObjectURL(audioUrlRef.current);
      if (wavUrlRef.current) URL.revokeObjectURL(wavUrlRef.current);
      if (imageUrlRef.current) URL.revokeObjectURL(imageUrlRef.current);
      actxRef.current?.close().catch(() => {});
      if (recTimerRef.current) clearInterval(recTimerRef.current);
      if (animationRef.current) cancelAnimationFrame(animationRef.current);
    };
  }, []);

  return {
    play, pause, stop, loadAudio, loadImage, clearImage,
    setMode, setPalette, setCustomColors,
    setSensitivity, setBars, setBrightness, setPulse, setCenterSize,
    setRotationSpeed, setBgDim,     setParticles, setParticleCount, setParticleReactivity, setParticleStyle, setRing, setGlow, setMirror,
    setShowTimer, setTimerPosition,
    startRecording, stopRecording, recordingState,
    exportState, startExport, cancelExport,
    audioState, setLoop, seek, setVolume,
    frequencyLevels, canvasRef,
    visualState: state,
  };
}
