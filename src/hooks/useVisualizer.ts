import { useEffect, useRef, useState, useCallback } from 'react';
import {
  audioBufferToWavBlob,
  computeFrameBytes,
  mulberry32,
  normalizeVideoChunk,
  buildAvcC,
  Mp4Muxer,
  remuxMp4IfFragmented,
} from '../lib/offlineExport';
import type { FrequencyLevels } from '../components/Sidebar/FrequencySection';
import type { VisualStateSnapshot } from '../components/Sidebar/VisualSection';
import { DEFAULT_VISUAL_STATE, loadLocalSettings } from '../lib/settingsStorage';

const clamp = (v: number, a: number, b: number) => Math.max(a, Math.min(b, v));
const lerp = (a: number, b: number, t: number) => a + (b - a) * t;

const SIM_H = 1 / 60;
const PREVIEW_W = 540;
const PREVIEW_H = 960;

type DecodedAudio = { chans: Float32Array[]; sr: number; mono: Float32Array | null };
const VIDEO_EXTENSIONS = ['.mp4', '.mov', '.webm', '.m4v', '.mkv'];
const isVideoFile = (file: File): boolean =>
  file.type.startsWith('video/') || VIDEO_EXTENSIONS.some((ext) => file.name.toLowerCase().endsWith(ext));
const WAV_EXTRACT_MAX_SEC = 1200;

const PALETTES: Record<string, string[]> = {
  neon: ['#00f5d4', '#00bbf9', '#9b5de5', '#f15bb5'],
  sunset: ['#fee440', '#f77f00', '#fc3f5d', '#b5179e'],
  ocean: ['#80ffdb', '#00c2e8', '#4361ee', '#3a0ca3'],
  violet: ['#c77dff', '#9d4edd', '#f72585', '#4cc9f0'],
  fire: ['#ffea00', '#ff7700', '#ff006e', '#8338ec'],
  mono: ['#ffffff', '#ced4da', '#8d99ae', '#495057'],
};

function hexToRgb(hex: string): [number, number, number] {
  const n = parseInt(hex.slice(1), 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

// Pre-baked 256-entry RGB CSS string table ("rgb(r,g,b)") per palette + brightness.
// Eliminates hundreds of rgba() template allocations and CSS color parses per frame.
const paletteStrCache = new Map<string, string[]>();
function getPaletteStrings(cols: string[], brightness: number): string[] {
  const brq = Math.round(brightness * 100);
  const key = cols.join(',') + '|' + brq;
  const hit = paletteStrCache.get(key);
  if (hit) return hit;
  const rgbCols = cols.map(hexToRgb);
  const out = new Array<string>(256);
  const segs = Math.max(1, rgbCols.length - 1);
  for (let i = 0; i < 256; i++) {
    const t = (i / 255) * segs;
    const si = Math.min(segs - 1, Math.floor(t));
    const f = t - si;
    const a = rgbCols[si];
    const b = rgbCols[si + 1] || a;
    const r = Math.round(clamp(lerp(a[0], b[0], f) * brightness, 0, 255));
    const g = Math.round(clamp(lerp(a[1], b[1], f) * brightness, 0, 255));
    const bl = Math.round(clamp(lerp(a[2], b[2], f) * brightness, 0, 255));
    out[i] = `rgb(${r},${g},${bl})`;
  }
  if (paletteStrCache.size > 32) paletteStrCache.clear();
  paletteStrCache.set(key, out);
  return out;
}

export interface ExportState {
  active: boolean;
  phase: string;
  progress: number;
  etaSec: number;
  error: string | null;
}

export interface VisualizerControls {
  play: () => Promise<void>;
  stop: () => void;
  loadAudio: (file: File) => Promise<void>;
  loadImage: (file: File) => Promise<void>;
  clearImage: () => void;
  setMode: (mode: VisualStateSnapshot['mode']) => void;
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
  exportState: ExportState;
  setExportStatus: (patch: Partial<ExportState>) => void;
  startExport: (resolution: string, fps: number, trimStartSec?: number, trimEndSec?: number) => Promise<Blob | null>;
  cancelExport: () => void;
  audioState: { playing: boolean; duration: number; loop: boolean };
  setLoop: (v: boolean) => void;
  setVolume: (v: number) => void;
  setPreviewPaused: (paused: boolean) => void;
  subscribeLevels: (listener: (levels: FrequencyLevels) => void) => () => void;
  subscribeCurrentTime: (listener: (time: number) => void) => () => void;
  canvasRef: React.RefObject<HTMLCanvasElement>;
  visualState: VisualStateSnapshot;
}

interface Particle {
  // Normalized [0..1] canvas coordinates so preview (540x960) and export (1080x1920) stay identical
  x: number;
  y: number;
  // Velocities in 1080p-reference pixels/sec (scaled by minDim/1080 at integration)
  vx: number;
  vy: number;
  life: number;
  max: number;
  size: number;
  t: number;
  z: number;
  rot: number;
  vr: number;
  kind: number;
  seed: number;
  active: boolean;
}

const MAX_PARTICLES = 420;
const MAX_POINTS = 256;

// Fast macrotask yield using MessageChannel (avoids 4ms setTimeout clamp when keeping UI responsive)
function yieldFast(): Promise<void> {
  if (typeof MessageChannel !== 'undefined') {
    return new Promise<void>((resolve) => {
      const ch = new MessageChannel();
      ch.port1.onmessage = () => resolve();
      ch.port2.postMessage(null);
    });
  }
  return new Promise<void>((resolve) => setTimeout(resolve, 0));
}

const yieldPaint = (): Promise<void> => new Promise<void>((resolve) => setTimeout(resolve, 0));

export function useVisualizer(): VisualizerControls {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const audioRef = useRef<HTMLAudioElement | null>(null);

  const [state, setState] = useState<VisualStateSnapshot>(() => ({
    ...DEFAULT_VISUAL_STATE,
    ...loadLocalSettings(),
  }));

  const stateRef = useRef(state);
  stateRef.current = state;

  // Subscriber sets for 5Hz UI updates — never triggers parent re-renders
  const levelListenersRef = useRef<Set<(levels: FrequencyLevels) => void>>(new Set());
  const timeListenersRef = useRef<Set<(time: number) => void>>(new Set());

  const subscribeLevels = useCallback((listener: (levels: FrequencyLevels) => void) => {
    levelListenersRef.current.add(listener);
    listener({ ...levelsRef.current });
    return () => {
      levelListenersRef.current.delete(listener);
    };
  }, []);

  const subscribeCurrentTime = useCallback((listener: (time: number) => void) => {
    timeListenersRef.current.add(listener);
    listener(audioRef.current?.currentTime || 0);
    return () => {
      timeListenersRef.current.delete(listener);
    };
  }, []);

  const [exportState, setExportState] = useState<ExportState>({
    active: false,
    phase: '',
    progress: 0,
    etaSec: 0,
    error: null,
  });
  const setExportStatus = useCallback((patch: Partial<ExportState>) => {
    setExportState((s) => ({ ...s, ...patch }));
  }, []);

  const initialLocalAudio = loadLocalSettings();
  const initialLoop = Boolean(initialLocalAudio.loop);
  const initialVol =
    typeof initialLocalAudio.volume === 'number'
      ? clamp(initialLocalAudio.volume / 100, 0, 1)
      : 0.9;
  const [audioState, setAudioState] = useState({ playing: false, duration: 0, loop: initialLoop });
  const loopRef = useRef(initialLoop);
  const volumeRef = useRef(initialVol);

  // Internal refs
  const actxRef = useRef<AudioContext | null>(null);
  const analyserRef = useRef<AnalyserNode | null>(null);
  const streamDestRef = useRef<MediaStreamAudioDestinationNode | null>(null);
  const freqDataRef = useRef<Uint8Array<ArrayBuffer> | null>(null);
  const timeDataRef = useRef<Uint8Array<ArrayBuffer> | null>(null);
  const barSmoothRef = useRef<Float32Array>(new Float32Array(512));
  const scratchARef = useRef<Float32Array>(new Float32Array(512));
  const scratchBRef = useRef<Float32Array>(new Float32Array(512));
  const circValsRef = useRef<Float32Array>(new Float32Array(512));
  const ringValsRef = useRef<Float32Array>(new Float32Array(160));
  const pointsRef = useRef<Array<{ x: number; y: number }>>(
    Array.from({ length: MAX_POINTS }, () => ({ x: 0, y: 0 }))
  );
  const vertsRef = useRef<Array<{ x: number; y: number }>>(
    Array.from({ length: 3 }, () => ({ x: 0, y: 0 }))
  );
  const particlesRef = useRef<Particle[]>(
    Array.from({ length: MAX_PARTICLES }, () => ({
      x: 0.5,
      y: 0.5,
      vx: 0,
      vy: 0,
      life: 0,
      max: 1,
      size: 1,
      t: 0,
      z: 0.5,
      rot: 0,
      vr: 0,
      kind: 0,
      seed: 0,
      active: false,
    }))
  );
  const particleCursorRef = useRef<number>(0);
  const exportActiveRef = useRef<boolean>(false);
  const previewPausedRef = useRef<boolean>(false);
  const cancelExportRef = useRef<boolean>(false);
  const audioFileRef = useRef<File | null>(null);
  const rngRef = useRef<() => number>(Math.random);
  const encodersRef = useRef<{ v: any; a: any }>({ v: null, a: null });
  const decodedRef = useRef<DecodedAudio | null>(null);
  const decodePromiseRef = useRef<Promise<DecodedAudio | null> | null>(null);
  const simStepRef = useRef<number>(-1);
  const lastPausedKeyRef = useRef<string | null>(null);
  const smPrevRef = useRef<Float32Array>(new Float32Array(1024));
  const smInitRef = useRef<boolean>(false);
  const freqScratchRef = useRef<Uint8Array>(new Uint8Array(1024));
  const activeSrRef = useRef<number>(0);
  const virtualTimeRef = useRef<number>(0);

  // Pre-downscaled image caches for fast preview & export
  const bgImageRef = useRef<HTMLImageElement | null>(null);
  const bgAvatarCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const bgCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const bgCanvasKeyRef = useRef<string>('');
  const smokeCanvasRef = useRef<HTMLCanvasElement | null>(null);

  const recorderRef = useRef<MediaRecorder | null>(null);
  const animationRef = useRef<number | null>(null);
  const lastTsRef = useRef<number>(performance.now());
  const dtRef = useRef<number>(SIM_H);
  const rotationRef = useRef<number>(0);
  const levelsRef = useRef<FrequencyLevels & { sub: number; subBass: number; midHigh: number; transient: number }>({
    bass: 0,
    sub: 0,
    mid: 0,
    treble: 0,
    level: 0,
    beat: 0,
    ringDrive: 0,
    subBass: 0,
    midHigh: 0,
    transient: 0,
  });
  const ringFastRef = useRef<number>(0);
  const beatSlowRef = useRef<number | null>(null);
  const beatPulseRef = useRef<number>(0);
  const lastLevelsTRef = useRef<number>(0);
  const camZoomRef = useRef<number>(1);
  const parXRef = useRef<number>(0);
  const parYRef = useRef<number>(0);
  const lastBeatLevelRef = useRef<number>(0);
  const beatCutStartRef = useRef<number>(-9);
  const shineStartRef = useRef<number>(-9);
  const audioUrlRef = useRef<string | null>(null);
  const lastAudioTimeUpdateRef = useRef<number>(0);
  const wavUrlRef = useRef<string | null>(null);
  const imageUrlRef = useRef<string | null>(null);
  const bgGradRef = useRef<{ key: string; grad: CanvasGradient } | null>(null);
  const vignetteRef = useRef<{ key: string; canvas: HTMLCanvasElement } | null>(null);
  const lastDrawTsRef = useRef<number>(-100);
  const triPointRef = useRef<{ x: number; y: number; nx: number; ny: number; seg: number }>({
    x: 0,
    y: 0,
    nx: 0,
    ny: 0,
    seg: 0,
  });
  const segLenRef = useRef<Float32Array>(new Float32Array(3));
  const timerStartRef = useRef<number>(0);
  const prevShowTimerRef = useRef<boolean>(true);
  const beatKickRef = useRef<number>(0);
  const lastHitRef = useRef<number>(-9);
  const prevEnergyRef = useRef<number>(0);
  const rawEnergyRef = useRef<number>(0);
  const rawValidRef = useRef<boolean>(false);
  const noiseFloorRef = useRef<Float32Array>(new Float32Array(1024));
  const p95WindowRef = useRef<Float32Array>(new Float32Array(120));
  const p95IdxRef = useRef<number>(0);
  const autoGainRef = useRef<number>(1);
  const parCalmRef = useRef<number>(1);
  const prevSynthBeatRef = useRef<number>(0);
  const pendingHitRef = useRef<boolean>(false);
  const ringSmoothRef = useRef<Float32Array>(new Float32Array(512));
  const ringPrevRef = useRef<Float32Array>(new Float32Array(512));
  const contourSmoothRef = useRef<Float32Array>(new Float32Array(512));
  const contourPrevRef = useRef<Float32Array>(new Float32Array(512));
  const contourOutRef = useRef<{ v: number; tr: number }>({ v: 0, tr: 0 });

  const getPaletteColor = (t: number): string => {
    const st = stateRef.current;
    const cols =
      st.palette === 'custom'
        ? [st.customColorA, st.customColorB]
        : PALETTES[st.palette] || PALETTES.neon;
    const table = getPaletteStrings(cols, st.brightness);
    return table[Math.round(clamp(t, 0, 1) * 255)];
  };

  const samplePalette = (t: number, alpha = 1): string => {
    const st = stateRef.current;
    const cols =
      st.palette === 'custom'
        ? [st.customColorA, st.customColorB]
        : PALETTES[st.palette] || PALETTES.neon;
    const table = getPaletteStrings(cols, st.brightness);
    const rgb = table[Math.round(clamp(t, 0, 1) * 255)];
    if (alpha >= 0.995) return rgb;
    return `rgba(${rgb.slice(4, -1)},${alpha.toFixed(3)})`;
  };

  const shapeResponse = (v: number, threshold = 0.3, exponent = 1.9) =>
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
    const a = binForFreq(fMin);
    const b = Math.max(a + 1, binForFreq(fMax));
    let sum = 0;
    for (let i = a; i < b; i++) sum += data[i];
    return sum / (b - a) / 255;
  };

  const peakBand = (fMin: number, fMax: number): number => {
    const data = freqDataRef.current;
    if (!data) return 0;
    const a = binForFreq(fMin);
    const b = Math.max(a + 1, binForFreq(fMax));
    let m = 0;
    for (let i = a; i < b; i++) if (data[i] > m) m = data[i];
    return m / 255;
  };

  const barTarget = (idx: number, count: number, time: number, nonlinear = false): number => {
    const st = stateRef.current;
    const t = count > 1 ? idx / (count - 1) : 0;
    let target = 0;
    if (
      freqDataRef.current &&
      (decodedRef.current || exportActiveRef.current || (audioRef.current?.src && !audioRef.current.paused))
    ) {
      const minBin = 2;
      const maxBin = Math.floor((freqDataRef.current.length || 1024) * 0.72);
      const bin = Math.floor(minBin * Math.pow(maxBin / minBin, t));
      const raw = (freqDataRef.current[bin] || 0) / 255;
      target = nonlinear
        ? shapeResponse(clamp(raw * st.sensitivity * 2.0, 0, 1), 0.1, 1.45)
        : clamp(Math.pow(raw, 1.25) * st.sensitivity * 1.65, 0, 1);
    } else {
      const beat = Math.pow(Math.max(0, Math.sin(time * Math.PI * 2 * 0.95)), 3);
      target = clamp(
        0.22 +
          0.5 * Math.exp(-t * 3.2) * (0.4 + beat) +
          0.16 * Math.sin(t * 22 - time * 4) +
          0.1 * Math.sin(t * 47 - time * 7.3),
        0.03,
        1
      );
      if (nonlinear) target = shapeResponse(target, 0.1, 1.45);
    }
    return target;
  };

  const barValue = (idx: number, count: number, time: number, nonlinear = false): number => {
    const target = barTarget(idx, count, time, nonlinear);
    const dt = dtRef.current;
    const prev = barSmoothRef.current[idx] || 0;
    const rate = target > prev ? (nonlinear ? 85 : 75) : nonlinear ? 26 : 22;
    barSmoothRef.current[idx] = lerp(prev, target, 1 - Math.exp(-dt * rate));
    return barSmoothRef.current[idx];
  };

  const smoothCircularInto = (values: Float32Array, count: number, passes = 2): Float32Array => {
    const kernelA = scratchARef.current;
    const kernelB = scratchBRef.current;
    let src = values;
    let dest = kernelA;
    for (let p = 0; p < passes; p++) {
      for (let i = 0; i < count; i++) {
        dest[i] =
          (src[(i - 2 + count) % count] +
            4 * src[(i - 1 + count) % count] +
            6 * src[i] +
            4 * src[(i + 1) % count] +
            src[(i + 2) % count]) /
          16;
      }
      src = dest;
      dest = dest === kernelA ? kernelB : kernelA;
    }
    return src;
  };

  const traceClosedSmoothPath = (
    ctx: CanvasRenderingContext2D,
    points: Array<{ x: number; y: number }>,
    count: number,
    tension = 0.22
  ) => {
    const T = tension;
    ctx.beginPath();
    if (T === 0) {
      for (let i = 0; i < count; i++) {
        const p = points[i];
        if (i === 0) ctx.moveTo(p.x, p.y);
        else ctx.lineTo(p.x, p.y);
      }
    } else {
      for (let i = 0; i < count; i++) {
        const p = points[i];
        const pn = points[(i + 1) % count];
        const pp = points[(i - 1 + count) % count];
        const x = p.x + ((pp.x + pn.x) / 2 - p.x) * T;
        const y = p.y + ((pp.y + pn.y) / 2 - p.y) * T;
        if (i === 0) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
      }
    }
    ctx.closePath();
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
      analyser.smoothingTimeConstant = 0.5;
      const streamDest = actxRef.current.createMediaStreamDestination();
      src.connect(analyser);
      analyser.connect(actxRef.current.destination);
      analyser.connect(streamDest);
      analyserRef.current = analyser;
      streamDestRef.current = streamDest;
      freqDataRef.current = new Uint8Array(new ArrayBuffer(analyser.frequencyBinCount));
      timeDataRef.current = new Uint8Array(new ArrayBuffer(analyser.fftSize));
    }
    if (actxRef.current.state === 'suspended') actxRef.current.resume().catch(() => {});
    return true;
  }, []);

  // Pre-bake blurred + dimmed background at quarter resolution (16x fewer pixels to blur)
  const renderBackgroundCanvas = useCallback(() => {
    const canvas = canvasRef.current;
    const img = bgImageRef.current;
    if (!canvas || !img) {
      bgCanvasRef.current = null;
      bgCanvasKeyRef.current = '';
      return;
    }
    const bgDim = stateRef.current.bgDim;
    const bw = Math.max(180, Math.round(canvas.width / 4));
    const bh = Math.max(320, Math.round(canvas.height / 4));
    const key = `${bw}x${bh}|${bgDim}|${img.src}`;
    if (bgCanvasRef.current && bgCanvasKeyRef.current === key) return;

    if (!bgCanvasRef.current) {
      bgCanvasRef.current = document.createElement('canvas');
    }
    bgCanvasRef.current.width = bw;
    bgCanvasRef.current.height = bh;
    const b = bgCanvasRef.current.getContext('2d')!;
    const scale = Math.max(bw / img.width, bh / img.height) * 1.15;
    const w = img.width * scale;
    const h = img.height * scale;
    b.filter = 'blur(8px) brightness(0.85)';
    b.drawImage(img, (bw - w) / 2, (bh - h) / 2, w, h);
    b.filter = 'none';
    b.fillStyle = `rgba(4,4,9,${bgDim})`;
    b.fillRect(0, 0, bw, bh);
    bgCanvasKeyRef.current = key;
  }, []);

  // Pre-downscale center avatar once on image upload so drawCenter never samples a 24MP image per frame
  const renderAvatarCanvas = useCallback(() => {
    const img = bgImageRef.current;
    if (!img) {
      bgAvatarCanvasRef.current = null;
      return;
    }
    const size = 440;
    const c = document.createElement('canvas');
    c.width = size;
    c.height = size;
    const ctx = c.getContext('2d')!;
    const s = Math.max(size / img.width, size / img.height);
    const dw = img.width * s;
    const dh = img.height * s;
    ctx.drawImage(img, (size - dw) / 2, (size - dh) / 2, dw, dh);
    bgAvatarCanvasRef.current = c;
  }, []);

  // Quarter-res smoke texture for minimal overdraw
  const ensureSmokeCanvas = (): HTMLCanvasElement => {
    const canvas = canvasRef.current!;
    const W = Math.max(160, Math.ceil(canvas.width / 4) + 40);
    const H = Math.max(240, Math.ceil(canvas.height / 4) + 40);
    if (smokeCanvasRef.current && smokeCanvasRef.current.width === W && smokeCanvasRef.current.height === H) {
      return smokeCanvasRef.current;
    }
    smokeCanvasRef.current = document.createElement('canvas');
    smokeCanvasRef.current.width = W;
    smokeCanvasRef.current.height = H;
    const s = smokeCanvasRef.current.getContext('2d')!;
    let seed = 987654321;
    const rand = () => {
      seed = (seed * 1664525 + 1013904223) >>> 0;
      return seed / 4294967296;
    };
    const tones = ['72,84,128', '38,92,116', '96,62,138', '52,54,78', '30,40,66'];
    for (let i = 0; i < 85; i++) {
      const x = rand() * W;
      const y = rand() * H;
      const r = 15 + rand() * 82;
      const tone = tones[Math.floor(rand() * tones.length)];
      const g = s.createRadialGradient(x, y, 0, x, y, r);
      g.addColorStop(0, `rgba(${tone},${0.05 + rand() * 0.08})`);
      g.addColorStop(1, `rgba(${tone},0)`);
      s.fillStyle = g;
      s.beginPath();
      s.arc(x, y, r, 0, Math.PI * 2);
      s.fill();
    }
    for (let i = 0; i < 650; i++) {
      s.fillStyle = `rgba(255,255,255,${0.02 + rand() * 0.05})`;
      s.fillRect(rand() * W, rand() * H, 1, 1);
    }
    return smokeCanvasRef.current;
  };

  const drawBackground = (ctx: CanvasRenderingContext2D, time: number) => {
    const canvas = canvasRef.current!;
    const W = canvas.width;
    const H = canvas.height;
    const M = Math.round(Math.min(W, H) * 0.1);
    if (bgImageRef.current) {
      renderBackgroundCanvas();
    }
    if (bgCanvasRef.current) {
      ctx.drawImage(bgCanvasRef.current, -M, -M, W + M * 2, H + M * 2);
    } else {
      const key = W + 'x' + H;
      if (!bgGradRef.current || bgGradRef.current.key !== key) {
        const g = ctx.createRadialGradient(W / 2, H * 0.42, 60, W / 2, H / 2, Math.max(W, H) * 0.75);
        g.addColorStop(0, '#171728');
        g.addColorStop(0.55, '#0b0b14');
        g.addColorStop(1, '#050508');
        bgGradRef.current = { key, grad: g };
      }
      ctx.fillStyle = bgGradRef.current.grad;
      ctx.fillRect(-M, -M, W + M * 2, H + M * 2);
    }
    const smoke = ensureSmokeCanvas();
    const driftX = Math.sin(time * 0.05) * (W * 0.016);
    const driftY = Math.cos(time * 0.037) * (H * 0.008);
    ctx.save();
    ctx.globalAlpha = clamp((bgImageRef.current ? 0.32 : 0.5) + (levelsRef.current.ringDrive || 0) * 0.05, 0, 0.65);
    ctx.drawImage(smoke, -M + driftX, -M + driftY, W + M * 2, H + M * 2);
    ctx.restore();
  };

  const drawAmbientGeometry = (ctx: CanvasRenderingContext2D, cx: number, cy: number, time: number) => {
    const canvas = canvasRef.current!;
    const minDim = Math.min(canvas.width, canvas.height);
    const drive = clamp(levelsRef.current.ringDrive || 0, 0, 1);
    ctx.save();
    ctx.lineWidth = Math.max(1, minDim * 0.0015);
    const rings = [
      { r: 0.4, speed: 14, col: 0.25 },
      { r: 0.46, speed: -9, col: 0.55 },
    ];
    const cs = clamp(stateRef.current.centerSize, 0.35, 1.7);
    for (const ring of rings) {
      ctx.strokeStyle = getPaletteColor(ring.col);
      ctx.globalAlpha = 0.045 + drive * 0.04;
      ctx.setLineDash([minDim * 0.035, minDim * 0.05]);
      ctx.lineDashOffset = -time * ring.speed * (minDim / 1080);
      ctx.beginPath();
      ctx.arc(cx, cy, minDim * ring.r * cs, 0, Math.PI * 2);
      ctx.stroke();
    }
    ctx.setLineDash([]);
    const orbR = minDim * 0.43 * cs;
    const orbA = time * 0.12;
    ctx.fillStyle = getPaletteColor(0.6);
    ctx.globalAlpha = 0.1 + drive * 0.06;
    ctx.beginPath();
    for (let k = 0; k < 4; k++) {
      const a = orbA + (k * Math.PI) / 2;
      const x = cx + Math.cos(a) * orbR;
      const y = cy + Math.sin(a) * orbR;
      const s = minDim * 0.012;
      ctx.moveTo(x, y - s);
      ctx.lineTo(x + s, y);
      ctx.lineTo(x, y + s);
      ctx.lineTo(x - s, y);
      ctx.closePath();
    }
    ctx.fill();
    ctx.restore();
  };

  const drawLogoShine = (ctx: CanvasRenderingContext2D, cx: number, cy: number, R: number, time: number) => {
    const p = (time - shineStartRef.current) / 0.55;
    if (p < 0 || p > 1) return;
    const env = Math.sin(Math.PI * p);
    const startX = cx - R * 1.45 + p * R * 2.9;
    const g = ctx.createLinearGradient(startX - R * 0.5, cy + R * 0.75, startX + R * 0.5, cy - R * 0.75);
    g.addColorStop(0, 'rgba(255,255,255,0)');
    g.addColorStop(0.5, `rgba(255,255,255,${(0.3 * env).toFixed(3)})`);
    g.addColorStop(1, 'rgba(255,255,255,0)');
    ctx.fillStyle = g;
    ctx.fillRect(cx - R, cy - R, R * 2, R * 2);
  };

  const drawCenter = (
    ctx: CanvasRenderingContext2D,
    cx: number,
    cy: number,
    R: number,
    time: number,
    lightweight = false
  ): number => {
    const st = stateRef.current;
    const ringDrive = clamp(levelsRef.current.ringDrive || 0, 0, 1);
    const kickC = beatKickRef.current;
    const pulseR =
      R *
      clamp(
        0.86 + ringDrive * 0.24 * clamp(st.pulse, 0.3, 1.8) + kickC * 0.1 * clamp(st.pulse, 0, 1.6),
        0.62,
        1.45
      );

    if (lightweight) {
      const halo = ctx.createRadialGradient(cx, cy, pulseR * 0.4, cx, cy, pulseR * 2.4);
      halo.addColorStop(0, samplePalette(0.15 + levelsRef.current.mid * 0.3, 0.1 + ringDrive * 0.12));
      halo.addColorStop(1, 'rgba(0,0,0,0)');
      ctx.fillStyle = halo;
      ctx.beginPath();
      ctx.arc(cx, cy, pulseR * 2.4, 0, Math.PI * 2);
      ctx.fill();

      ctx.fillStyle = samplePalette(0.3 + levelsRef.current.mid * 0.3, 0.9);
      ctx.beginPath();
      ctx.arc(cx, cy, pulseR, 0, Math.PI * 2);
      ctx.fill();

      ctx.strokeStyle = samplePalette(0.35 + ringDrive * 0.3, 0.75);
      ctx.lineWidth = Math.max(2, pulseR * 0.035);
      ctx.beginPath();
      ctx.arc(cx, cy, pulseR + 3, 0, Math.PI * 2);
      ctx.stroke();
      return pulseR;
    }

    const halo = ctx.createRadialGradient(cx, cy, pulseR * 0.4, cx, cy, pulseR * 2.15);
    halo.addColorStop(0, samplePalette(0.15 + levelsRef.current.mid * 0.3, st.glow ? 0.14 + ringDrive * 0.14 : 0.09 + ringDrive * 0.11));
    halo.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = halo;
    ctx.beginPath();
    ctx.arc(cx, cy, pulseR * 2.15, 0, Math.PI * 2);
    ctx.fill();

    if (bgAvatarCanvasRef.current) {
      ctx.save();
      ctx.beginPath();
      ctx.arc(cx, cy, pulseR, 0, Math.PI * 2);
      ctx.clip();
      ctx.drawImage(bgAvatarCanvasRef.current, cx - pulseR, cy - pulseR, pulseR * 2, pulseR * 2);
      drawLogoShine(ctx, cx, cy, pulseR, time);
      ctx.restore();
    } else {
      const g = ctx.createRadialGradient(cx - pulseR * 0.35, cy - pulseR * 0.4, pulseR * 0.1, cx, cy, pulseR);
      g.addColorStop(0, getPaletteColor(0.55 + levelsRef.current.treble * 0.25));
      g.addColorStop(0.6, getPaletteColor(0.25 + levelsRef.current.mid * 0.35));
      g.addColorStop(1, getPaletteColor(0.05));
      ctx.fillStyle = g;
      ctx.beginPath();
      ctx.arc(cx, cy, pulseR, 0, Math.PI * 2);
      ctx.fill();

      const core = ctx.createRadialGradient(cx, cy, 0, cx, cy, pulseR * 0.55);
      core.addColorStop(0, 'rgba(255,255,255,0.5)');
      core.addColorStop(1, 'rgba(255,255,255,0)');
      ctx.fillStyle = core;
      ctx.beginPath();
      ctx.arc(cx, cy, pulseR * 0.55, 0, Math.PI * 2);
      ctx.fill();

      if (time - shineStartRef.current <= 0.55 && time - shineStartRef.current >= 0) {
        ctx.save();
        ctx.beginPath();
        ctx.arc(cx, cy, pulseR, 0, Math.PI * 2);
        ctx.clip();
        drawLogoShine(ctx, cx, cy, pulseR, time);
        ctx.restore();
      }
    }

    // Cheap layered glow instead of expensive CPU shadowBlur
    const borderW = Math.max(1.5, pulseR * 0.035);
    const borderCol = getPaletteColor(0.35 + ringDrive * 0.3);
    ctx.save();
    ctx.strokeStyle = borderCol;
    if (st.glow) {
      ctx.globalAlpha = 0.22;
      ctx.lineWidth = borderW * 3;
      ctx.beginPath();
      ctx.arc(cx, cy, pulseR + 3, 0, Math.PI * 2);
      ctx.stroke();
    }
    ctx.globalAlpha = 0.9;
    ctx.lineWidth = borderW;
    ctx.beginPath();
    ctx.arc(cx, cy, pulseR + 3, 0, Math.PI * 2);
    ctx.stroke();
    ctx.restore();

    if (st.ring && timeDataRef.current && audioRef.current?.src) {
      const N = 160;
      const rr = pulseR * 1.1;
      const vals = ringValsRef.current;
      const td = timeDataRef.current;
      for (let i = 0; i < N; i++) {
        let v = (td[Math.floor((i / N) * (td.length - 1))] - 128) / 128;
        v = Math.sign(v) * Math.max(0, Math.abs(v) - 0.06);
        vals[i] = v;
      }
      const smooth = smoothCircularInto(vals, N, 2);
      const amp = (rr * 0.16 * (0.25 + ringDrive * 1.1) * clamp(st.sensitivity, 0.4, 1.8)) / 1.2;
      ctx.save();
      ctx.strokeStyle = `rgba(255,255,255,${(0.3 + ringDrive * 0.3).toFixed(3)})`;
      ctx.lineWidth = 1.4;
      ctx.beginPath();
      for (let i = 0; i <= N; i++) {
        const a = (i / N) * Math.PI * 2;
        const rad = rr + smooth[i % N] * amp;
        const x = cx + Math.cos(a) * rad;
        const y = cy + Math.sin(a) * rad;
        if (i === 0) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
      }
      ctx.closePath();
      ctx.stroke();
      ctx.restore();
    }
    return pulseR;
  };

  const drawPermanentRings = (
    ctx: CanvasRenderingContext2D,
    cx: number,
    cy: number,
    R: number,
    time: number
  ) => {
    const st = stateRef.current;
    const canvas = canvasRef.current!;
    const W = canvas.width;
    const H = canvas.height;
    const minDim = Math.min(W, H);
    const limitR = Math.min(cx, cy, W - cx, H - cy) * 0.97;
    const ringDrive = clamp(levelsRef.current.ringDrive || 0, 0, 1);
    const kick = beatKickRef.current;
    const impact = st.pulse;
    const N = 96;
    const radii = [0.34, 0.42, 0.5, 0.58];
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
        const a =
          rot +
          (i / N) * Math.PI * 2 +
          Math.sin(i * 0.22 + time * 1.8 + r * 2.1) * 0.012 * (1 + ringDrive * 2);
        const teeth = Math.pow(Math.abs(Math.sin((a * teethCounts[r]) / 2 + teethPhase)), 3.5);
        const env = 0.3 + 0.7 * v;
        const dispN =
          spike * 0.95 * (0.8 + trR * 0.5) +
          teeth * env * (0.5 + kick * 1.05 + ringDrive * 0.65) -
          (1 - v) * 0.16;
        const rad = Math.max(baseR * pulseR + dispN * amp, 4);
        points[i].x = cx + Math.cos(a) * rad;
        points[i].y = cy + Math.sin(a) * rad;
      }

      const hue = (0.12 + r * 0.19 + ringDrive * 0.15) % 1;
      const col = getPaletteColor(hue);
      traceClosedSmoothPath(ctx, points, N, 0);
      ctx.strokeStyle = col;
      ctx.globalAlpha = 0.55;
      ctx.lineWidth = clamp(minDim * 0.0028, 1.2, 3);
      ctx.stroke();

      // Batch all radial streaks of this ring into a single draw call
      ctx.beginPath();
      let hasStreaks = false;
      for (let i = 0; i < N; i++) {
        const si = r * N + i;
        const v = ringSmoothRef.current[si];
        if (v < 0.55) continue;
        const dx = points[i].x - cx;
        const dy = points[i].y - cy;
        const len = Math.hypot(dx, dy) || 1;
        const sl = minDim * 0.012 * v * (0.5 + kick);
        ctx.moveTo(points[i].x, points[i].y);
        ctx.lineTo(points[i].x + (dx / len) * sl, points[i].y + (dy / len) * sl);
        hasStreaks = true;
      }
      if (hasStreaks) {
        ctx.globalAlpha = 0.28;
        ctx.lineWidth = Math.max(1.2, minDim * 0.002);
        ctx.stroke();
      }
    }

    ctx.restore();
  };

  const contourValue = (idx: number, count: number, time: number): { v: number; tr: number } => {
    const target = barTarget(idx, count, time, true);
    const dt = dtRef.current;
    const prevS = contourSmoothRef.current[idx] || 0;
    const prevT = contourPrevRef.current[idx] || 0;
    const v = lerp(prevS, target, 1 - Math.exp(-dt * (target > prevS ? 95 : 30)));
    contourSmoothRef.current[idx] = v;
    const tr = clamp((target - prevT) * 2.2, 0, 1);
    contourPrevRef.current[idx] = target;
    const o = contourOutRef.current;
    o.v = v;
    o.tr = tr;
    return o;
  };

  const drawCircular = (ctx: CanvasRenderingContext2D, cx: number, cy: number, R: number, time: number) => {
    const st = stateRef.current;
    const canvas = canvasRef.current!;
    const W = canvas.width;
    const H = canvas.height;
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
    const baseR = guideR + bassKick * R * 0.18;
    const maxDisp = R * 1.05;
    const ampScale = 0.6 + ringDrive * 1.15;
    const kickMain = beatKickRef.current;

    const points = pointsRef.current;
    for (let i = 0; i < count; i++) {
      const disp =
        0.85 * vals[i] +
        0.075 * vals[(i - 1 + count) % count] +
        0.075 * vals[(i + 1) % count];
      const a =
        rotationRef.current +
        (i / count) * Math.PI * 2 +
        Math.sin(i * 0.18 - time * 3.1) * 0.008 * (1 + ringDrive);
      const teeth = Math.pow(Math.abs(Math.sin(a * 8 + time * 0.6)), 3);
      const env = 0.3 + 0.7 * disp;
      const starDisp =
        disp * 1.05 * (0.75 + trans[i] * 0.65) +
        teeth * env * (0.35 + kickMain * 0.85 + ringDrive * 0.5) -
        (1 - disp) * 0.08;
      const rad = Math.max(baseR + starDisp * maxDisp * ampScale * 0.62, 4);
      points[i].x = cx + Math.cos(a) * rad;
      points[i].y = cy + Math.sin(a) * rad;
    }

    ctx.save();
    ctx.lineJoin = 'miter';
    ctx.miterLimit = 16;
    ctx.lineCap = 'round';

    ctx.strokeStyle = getPaletteColor(0.3);
    ctx.globalAlpha = 0.14;
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.arc(cx, cy, guideR, 0, Math.PI * 2);
    ctx.stroke();

    ctx.globalCompositeOperation = 'lighter';

    ctx.save();
    ctx.translate(cx, cy);
    ctx.scale(0.93, 0.93);
    ctx.translate(-cx, -cy);
    traceClosedSmoothPath(ctx, points, count, 0);
    ctx.strokeStyle = getPaletteColor(0.5);
    ctx.globalAlpha = 0.22;
    ctx.lineWidth = 1.4;
    ctx.stroke();
    ctx.restore();

    const grad = ctx.createLinearGradient(cx - limitR, cy - limitR, cx + limitR, cy + limitR);
    [0.08, 0.42, 0.72, 0.96].forEach((t, i) => grad.addColorStop(i / 3, getPaletteColor(t)));
    traceClosedSmoothPath(ctx, points, count, 0);
    ctx.strokeStyle = grad;
    ctx.globalAlpha = 0.85 + levelsRef.current.level * 0.15;
    ctx.lineWidth = Math.max(2, R * 0.038);
    ctx.stroke();

    traceClosedSmoothPath(ctx, points, count, 0);
    ctx.strokeStyle = '#ffffff';
    ctx.globalAlpha = 0.15 + clamp(bassKick, 0, 1) * 0.18;
    ctx.lineWidth = 1.2;
    ctx.stroke();

    const minDim = Math.min(W, H);
    ctx.lineCap = 'round';
    for (let i = 0; i < count; i++) {
      if (trans[i] < 0.3 || vals[i] < 0.38) continue;
      const dx = points[i].x - cx;
      const dy = points[i].y - cy;
      const len = Math.hypot(dx, dy) || 1;
      const sl = minDim * 0.02 * (0.5 + trans[i]) * (0.5 + vals[i]);
      ctx.strokeStyle = getPaletteColor(((i / count) * 0.8 + 0.1) % 1);
      ctx.globalAlpha = 0.5 * trans[i];
      ctx.lineWidth = 1 + 2 * trans[i];
      ctx.beginPath();
      ctx.moveTo(points[i].x, points[i].y);
      ctx.lineTo(points[i].x + (dx / len) * sl, points[i].y + (dy / len) * sl);
      ctx.stroke();
    }

    ctx.restore();
  };

  const trianglePoint = (s: number, verts: Array<{ x: number; y: number }>, segLen: Float32Array, total: number) => {
    const out = triPointRef.current;
    const P = verts.length;
    let d = s * total;
    for (let i = 0; i < P; i++) {
      if (d <= segLen[i] || i === P - 1) {
        const a = verts[i];
        const b = verts[(i + 1) % P];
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
    out.x = 0;
    out.y = 0;
    out.nx = 0;
    out.ny = 0;
    out.seg = 0;
    return out;
  };

  const drawTriangular = (ctx: CanvasRenderingContext2D, cx: number, cy: number, R: number, time: number) => {
    const st = stateRef.current;
    const canvas = canvasRef.current!;
    const count = st.bars;
    const minDim = Math.min(canvas.width, canvas.height);
    const maxLen = minDim * 0.16;
    const availR = Math.min(cx, cy, canvas.width - cx, canvas.height - cy) * 0.92;
    const Rt = clamp(R * 1.85 + levelsRef.current.bass * 16 * (minDim / 1080) * st.pulse, R, Math.max(R, availR - maxLen));
    const rot = -Math.PI / 2 + rotationRef.current * 0.7;
    const verts = vertsRef.current;
    for (let k = 0; k < 3; k++) {
      verts[k].x = cx + Math.cos(rot + (k * Math.PI * 2) / 3) * Rt;
      verts[k].y = cy + Math.sin(rot + (k * Math.PI * 2) / 3) * Rt;
    }
    const segLen = segLenRef.current;
    let total = 0;
    for (let i = 0; i < 3; i++) {
      const a = verts[i];
      const b = verts[(i + 1) % 3];
      segLen[i] = Math.hypot(b.x - a.x, b.y - a.y);
      total += segLen[i];
    }
    ctx.save();
    ctx.lineCap = 'round';
    ctx.strokeStyle = getPaletteColor(0.45);
    ctx.beginPath();
    verts.forEach((v, i) => (i === 0 ? ctx.moveTo(v.x, v.y) : ctx.lineTo(v.x, v.y)));
    ctx.closePath();
    if (st.glow) {
      ctx.globalAlpha = 0.22;
      ctx.lineWidth = 6;
      ctx.stroke();
    }
    ctx.globalAlpha = 0.55;
    ctx.lineWidth = 2;
    ctx.stroke();

    ctx.globalCompositeOperation = 'lighter';
    for (let i = 0; i < count; i++) {
      const t = i / count;
      const p = trianglePoint(t, verts, segLen, total);
      let nx = p.nx;
      let ny = p.ny;
      if ((p.x + nx - cx) * (p.x - cx) + (p.y + ny - cy) * (p.y - cy) < 0) {
        nx = -nx;
        ny = -ny;
      }
      const v = barValue(i, count, time);
      const len = 4 + v * maxLen;
      const x2 = p.x + nx * len;
      const y2 = p.y + ny * len;
      const w = Math.max(1.5, (5 - v * 2) * (minDim / 1080));
      ctx.strokeStyle = getPaletteColor((t * 0.8 + p.seg * 0.08) % 1);
      ctx.globalAlpha = 0.5 + v * 0.5;
      ctx.lineWidth = w;
      ctx.beginPath();
      ctx.moveTo(p.x, p.y);
      ctx.lineTo(x2, y2);
      ctx.stroke();
      if (st.glow) {
        ctx.globalAlpha = (0.5 + v * 0.5) * 0.18;
        ctx.lineWidth = w * 3.2;
        ctx.stroke();
      }
    }
    ctx.restore();
  };

  const drawVertical = (ctx: CanvasRenderingContext2D, time: number) => {
    const st = stateRef.current;
    const canvas = canvasRef.current!;
    const W = canvas.width;
    const H = canvas.height;
    const count = st.bars;
    const baseY = H * 0.93;
    const maxH = H * 0.6;
    const slot = W / count;
    const bw = Math.max(2, slot * 0.64);
    const beat = clamp(levelsRef.current.beat || 0, 0, 1);
    const ringDrive = clamp(levelsRef.current.ringDrive || 0, 0, 1);
    const impact = st.pulse;

    const grad = ctx.createLinearGradient(0, baseY - maxH * 1.35, 0, baseY);
    grad.addColorStop(0, getPaletteColor(0.95));
    grad.addColorStop(0.35, getPaletteColor(0.65));
    grad.addColorStop(0.7, getPaletteColor(0.35));
    grad.addColorStop(1, getPaletteColor(0.08));

    const vals = circValsRef.current;
    for (let i = 0; i < count; i++) vals[i] = barValue(i, count, time);

    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    ctx.fillStyle = grad;

    if (st.glow) {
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

    const capR = Math.min(bw / 2, 6);
    for (let i = 0; i < count; i++) {
      const t = count > 1 ? i / (count - 1) : 0;
      const taper = Math.exp(-t * 2.0);
      const boost = 1 + beat * impact * 0.85 * taper + ringDrive * impact * 0.3 * taper;
      const h = Math.min(4 + vals[i] * maxH * boost, baseY - 10);
      const x = i * slot + (slot - bw) / 2;
      ctx.globalAlpha = 0.45 + vals[i] * 0.55;
      ctx.beginPath();
      if (ctx.roundRect) ctx.roundRect(x, baseY - h, bw, h, capR);
      else ctx.rect(x, baseY - h, bw, h);
      ctx.fill();
    }

    if (st.mirror) {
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
    ctx.restore();

    ctx.save();
    ctx.strokeStyle = getPaletteColor(0.2);
    ctx.globalAlpha = 0.5;
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.moveTo(0, baseY);
    ctx.lineTo(W, baseY);
    ctx.stroke();
    ctx.restore();
  };

  // ---- Particles (normalized 0..1 coordinates; physics separated from drawing!) ----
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

  const initParticle = (
    p: Particle,
    x: number,
    y: number,
    vx: number,
    vy: number,
    max: number,
    size: number
  ) => {
    p.active = true;
    p.x = x;
    p.y = y;
    p.vx = vx;
    p.vy = vy;
    p.life = 0;
    p.max = max;
    p.size = size;
    p.z = 0.3 + rngRef.current() * 0.7;
    p.rot = rngRef.current() * Math.PI * 2;
    p.vr = (rngRef.current() - 0.5) * 2.4;
    p.kind = Math.floor(rngRef.current() * 3);
    p.seed = rngRef.current();
    p.t = rngRef.current();
  };

  const spawnAmbientParticle = (st: VisualStateSnapshot) => {
    const p = allocParticle();
    if (!p) return;
    const sizeBase =
      st.particleStyle === 'sparks'
        ? 0.9 + rngRef.current() * 1.6
        : st.particleStyle === 'leaves'
          ? 2.6 + rngRef.current() * 3.8
          : 2.2 + rngRef.current() * 3.6;
    initParticle(
      p,
      rngRef.current(),
      rngRef.current(),
      (rngRef.current() - 0.5) * 22,
      (rngRef.current() - 0.5) * 18,
      6 + rngRef.current() * 9,
      sizeBase
    );
  };

  const spawnBurst = (time: number) => {
    const st = stateRef.current;
    if (!st.particles) return;
    const cyNorm = st.mode === 'vertical' ? 0.36 : 0.5;
    const react = st.particleReactivity;
    const n = Math.round(4 + 16 * react);
    for (let i = 0; i < n; i++) {
      const p = allocParticle();
      if (!p) return;
      const a = rngRef.current() * Math.PI * 2;
      const sp = (60 + rngRef.current() * 260) * (0.35 + react * 0.75);
      const sizeBase =
        st.particleStyle === 'sparks'
          ? 1 + rngRef.current() * 2.2
          : st.particleStyle === 'leaves'
            ? 2.6 + rngRef.current() * 4
            : 2.4 + rngRef.current() * 4;
      initParticle(p, 0.5, cyNorm, Math.cos(a) * sp, Math.sin(a) * sp, 0.8 + rngRef.current() * 1.4, sizeBase);
    }
    void time;
  };

  // Physics-only step: runs on every simulation tick without touching Canvas2D
  const updateParticles = (dt: number, time: number) => {
    const st = stateRef.current;
    if (!st.particles || st.particleCount <= 0) return;
    const kick = beatKickRef.current;
    const react = st.particleReactivity;
    const gust = kick * react;
    const pool = particlesRef.current;
    const cyNorm = st.mode === 'vertical' ? 0.36 : 0.5;

    let activeCount = 0;
    for (let i = 0; i < pool.length; i++) if (pool[i].active) activeCount++;
    const ambientTarget = Math.round(st.particleCount * 0.55);
    let toSpawn = ambientTarget - activeCount;
    while (toSpawn-- > 0) spawnAmbientParticle(st);

    const drag0 = Math.exp(-dt * 0.75);
    const maxSp = 70 + gust * 650;
    const maxSp2 = maxSp * maxSp;

    for (let i = 0; i < pool.length; i++) {
      const p = pool[i];
      if (!p.active) continue;
      p.life += dt;
      if (p.life >= p.max) {
        p.active = false;
        continue;
      }

      const dx = (p.x - 0.5) * 1080;
      const dy = (p.y - cyNorm) * 1920;
      const dist = Math.hypot(dx, dy) || 1;
      const ux = dx / dist;
      const uy = dy / dist;
      let ax =
        Math.sin(time * 0.4 + p.seed * 6.28) * 7 +
        Math.sin(time * 1.7 + p.y * 7.68 + p.seed * 9) * 12 * (0.35 + gust * 1.6);
      let ay = Math.cos(time * 0.33 + p.seed * 4.2) * 6;
      ax += ux * gust * 700 * p.z + Math.sin(time * 9 + p.seed * 21) * gust * 260;
      ay += uy * gust * 700 * p.z + Math.cos(time * 7.7 + p.seed * 17) * gust * 260;
      if (st.particleStyle === 'leaves') ay += 30 * p.z;
      else if (st.particleStyle === 'sparks') ay -= 7;
      else ay += 7;

      p.vx += ax * dt;
      p.vy += ay * dt;
      const drag = drag0 + p.z * 0.004;
      p.vx *= drag;
      p.vy *= drag;
      const sp2 = p.vx * p.vx + p.vy * p.vy;
      if (sp2 > maxSp2) {
        const s = maxSp / Math.sqrt(sp2);
        p.vx *= s;
        p.vy *= s;
      }
      p.x += (p.vx * dt) / 1080;
      p.y += (p.vy * dt) / 1920;
      p.rot += p.vr * dt * (1 + gust * 3);

      const m = 0.025;
      if (p.x < -m) p.x = 1 + m;
      else if (p.x > 1 + m) p.x = -m;
      if (p.y < -m) p.y = 1 + m;
      else if (p.y > 1 + m) p.y = -m;
    }
  };

  const drawParticleField = (ctx: CanvasRenderingContext2D, time: number) => {
    const st = stateRef.current;
    if (!st.particles || st.particleCount <= 0) return;
    const canvas = canvasRef.current!;
    const W = canvas.width;
    const H = canvas.height;
    const scale = Math.min(W, H) / 1080;
    const kick = beatKickRef.current;
    const gust = kick * st.particleReactivity;
    const pool = particlesRef.current;
    const parX = parXRef.current;
    const parY = parYRef.current;

    ctx.save();
    ctx.globalCompositeOperation = 'lighter';

    for (let i = 0; i < pool.length; i++) {
      const p = pool[i];
      if (!p.active) continue;

      const px = p.x * W + parX * (0.15 + p.z * 0.55);
      const py = p.y * H + parY * (0.15 + p.z * 0.55);
      const fade = clamp(Math.min(p.life / 0.35, (p.max - p.life) / 0.8, 1), 0, 1);
      const alpha = clamp(fade * (0.22 + 0.78 * p.z) * (0.55 + gust * 0.65), 0, 1);
      const size = p.size * (0.35 + p.z * 0.9) * scale;
      const col = getPaletteColor(p.t);

      if (st.particleStyle === 'leaves') {
        ctx.save();
        ctx.translate(px, py);
        ctx.rotate(p.rot + Math.sin(time * 2 + p.seed * 12) * 0.35);
        ctx.fillStyle = col;
        ctx.globalAlpha = alpha * 0.85;
        ctx.beginPath();
        ctx.ellipse(0, 0, size * 1.5, size * 0.72, 0, 0, Math.PI * 2);
        ctx.fill();
        ctx.restore();
      } else if (st.particleStyle === 'geometric') {
        ctx.save();
        ctx.translate(px, py);
        ctx.rotate(p.rot);
        ctx.strokeStyle = col;
        ctx.fillStyle = col;
        ctx.lineWidth = Math.max(0.8, 1.1 * scale);
        ctx.beginPath();
        if (p.kind === 0) {
          ctx.rect(-size, -size, size * 2, size * 2);
        } else if (p.kind === 1) {
          ctx.moveTo(0, -size * 1.3);
          ctx.lineTo(size * 1.3, 0);
          ctx.lineTo(0, size * 1.3);
          ctx.lineTo(-size * 1.3, 0);
          ctx.closePath();
        } else {
          ctx.moveTo(-size, size * 0.8);
          ctx.lineTo(0, -size * 1.2);
          ctx.lineTo(size, size * 0.8);
          ctx.closePath();
        }
        ctx.globalAlpha = alpha;
        ctx.stroke();
        if (p.kind !== 0) {
          ctx.globalAlpha = alpha * 0.45;
          ctx.fill();
        }
        ctx.restore();
      } else {
        const r = Math.max(0.6, size * 0.55);
        ctx.fillStyle = col;
        ctx.globalAlpha = alpha;
        ctx.beginPath();
        ctx.arc(px, py, r, 0, Math.PI * 2);
        ctx.fill();
        if (p.kind === 1 && size > 1.2) {
          const gl = r * 3.2;
          ctx.strokeStyle = col;
          ctx.globalAlpha = alpha * 0.65;
          ctx.lineWidth = Math.max(0.8, scale);
          ctx.beginPath();
          ctx.moveTo(px - gl, py);
          ctx.lineTo(px + gl, py);
          ctx.moveTo(px, py - gl);
          ctx.lineTo(px, py + gl);
          ctx.stroke();
        }
      }
    }

    ctx.restore();
  };

  const formatTimer = (elapsed: number): string => {
    const t = Math.max(0, elapsed);
    const m = Math.floor(t / 60);
    const s = Math.floor(t % 60);
    return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
  };

  const drawTimer = (
    ctx: CanvasRenderingContext2D,
    W: number,
    H: number,
    time: number,
    shakeX: number,
    shakeY: number
  ) => {
    const st = stateRef.current;
    if (!st.showTimer) return;
    if (st.showTimer && !prevShowTimerRef.current) timerStartRef.current = time;
    prevShowTimerRef.current = st.showTimer;

    const audio = audioRef.current;
    const hasAudio = !!audio?.src;
    const elapsed =
      decodedRef.current || exportActiveRef.current
        ? Math.max(0, virtualTimeRef.current)
        : hasAudio
          ? Math.max(0, audio!.currentTime || 0)
          : Math.max(0, time - timerStartRef.current);
    const text = formatTimer(elapsed);

    const beat = clamp(levelsRef.current.beat || 0, 0, 1);
    const ringDrive = clamp(levelsRef.current.ringDrive || 0, 0, 1);
    const impact = st.pulse;
    const minDim = Math.min(W, H);

    const fontSize = clamp(minDim * 0.088, 28, 98);
    ctx.font = `800 ${fontSize}px Orbitron, "Jua", sans-serif`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';

    const margin = minDim * 0.055;
    const bottomMargin = minDim * 0.15;
    const baseCx = W / 2;
    const baseCy = st.timerPosition === 'bottom' ? H - bottomMargin - fontSize * 0.5 : margin + fontSize * 0.5;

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
    const sweepP = (time % 3.2) / 0.85;
    const beatP = (time - beatCutStartRef.current) / 0.45;
    const shineAt = sweepP >= 0 && sweepP <= 1 ? sweepP : beatP >= 0 && beatP <= 1 ? beatP : -1;
    const shineEnv = shineAt >= 0 ? Math.sin(Math.PI * clamp(shineAt, 0, 1)) : 0;

    const phase = (time * 0.04 + beat * 0.25) % 1;
    const stops: Array<[number, string]> = [
      [0, getPaletteColor((phase + 0.05) % 1)],
      [0.5, getPaletteColor((phase + 0.5) % 1)],
      [1, getPaletteColor((phase + 0.92) % 1)],
    ];
    if (shineAt >= 0 && shineEnv > 0.01) {
      const p0 = clamp(shineAt - 0.16, 0, 1);
      const p1 = clamp(shineAt, 0, 1);
      const p2 = clamp(shineAt + 0.16, 0, 1);
      stops.push([p0, getPaletteColor((phase + 0.05 + p0 * 0.87) % 1)]);
      stops.push([p1, `rgba(255,255,255,${(0.25 + shineEnv * 0.75).toFixed(3)})`]);
      stops.push([p2, getPaletteColor((phase + 0.05 + p2 * 0.87) % 1)]);
    }
    stops.sort((a, b) => a[0] - b[0]);
    const tg = ctx.createLinearGradient(-textW / 2, 0, textW / 2, 0);
    for (const [off, col] of stops) tg.addColorStop(off, col);

    if (st.glow) {
      ctx.save();
      ctx.globalAlpha = 0.22 + beat * 0.16;
      ctx.strokeStyle = getPaletteColor(0.5);
      ctx.lineWidth = Math.max(4, fontSize * 0.11);
      ctx.lineJoin = 'round';
      ctx.strokeText(text, 0, 0);
      ctx.restore();
    }
    ctx.fillStyle = tg;
    ctx.fillText(text, 0, 0);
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
    parXRef.current = 0;
    parYRef.current = 0;
    parCalmRef.current = 1;
    beatPulseRef.current = 0;
    ringFastRef.current = 0;
    lastHitRef.current = -9;
    beatCutStartRef.current = -9;
    shineStartRef.current = -9;
    levelsRef.current = { bass: 0, sub: 0, mid: 0, treble: 0, level: 0, beat: 0, ringDrive: 0, subBass: 0, midHigh: 0, transient: 0 };
    barSmoothRef.current.fill(0);
    contourSmoothRef.current.fill(0);
    contourPrevRef.current.fill(0);
    ringSmoothRef.current.fill(0);
    ringPrevRef.current.fill(0);
    noiseFloorRef.current.fill(255);
    p95WindowRef.current.fill(0);
    p95IdxRef.current = 0;
    autoGainRef.current = 1;
    for (const pt of particlesRef.current) pt.active = false;
    particleCursorRef.current = 0;
    simStepRef.current = -1;
    lastPausedKeyRef.current = null;
    rngRef.current = mulberry32(1337);
  };

  const fillDecoded = (mono: Float32Array, sr: number, t: number, dtSmooth: number) => {
    if (!freqDataRef.current) freqDataRef.current = new Uint8Array(new ArrayBuffer(1024));
    if (!timeDataRef.current) timeDataRef.current = new Uint8Array(new ArrayBuffer(2048));
    computeFrameBytes(mono, Math.floor(t * sr), freqScratchRef.current);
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
        Math.pow(pk(20, 90), 1.15) * 1.55 * 0.72 + Math.pow(pk(60, 170), 1.15) * 1.3 * 0.38,
        0,
        1
      );
      rawValidRef.current = true;
      // Dynamic noise floor: running minimum per band, slowly decays back up to adapt
      const nf = noiseFloorRef.current;
      for (let k = 0; k < raw.length; k++) {
        const rk = raw[k];
        if (rk < nf[k]) nf[k] = rk;
        nf[k] += (255 - nf[k]) * 0.002;
        raw[k] = clamp(rk - nf[k], 0, 255);
      }
    }
    const sm = smPrevRef.current;
    if (!smInitRef.current) {
      sm.set(freqScratchRef.current);
      smInitRef.current = true;
    } else {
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

  const postStep = (dt: number, time: number, mediaDt: number, hasReal: boolean) => {
    const st = stateRef.current;
    const canvas = canvasRef.current;
    const minDim = canvas ? Math.min(canvas.width, canvas.height) : 540;
    const parScale = minDim / 1080;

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
    const camTarget =
      1 +
      beatLvl * 0.022 * impact +
      clamp(levelsRef.current.ringDrive || 0, 0, 1) * 0.012 * (0.5 + impact * 0.5) +
      punch * 0.016 * (0.4 + impact * 0.6);
    camZoomRef.current = lerp(
      camZoomRef.current,
      camTarget,
      1 - Math.exp(-dt * (camTarget > camZoomRef.current ? 18 : 7))
    );

    const intensity = clamp(beatLvl * 0.72 + clamp(levelsRef.current.ringDrive || 0, 0, 1) * 0.38, 0, 1);
    parCalmRef.current = lerp(parCalmRef.current, 1 - intensity, 1 - Math.exp(-dt * 2.2));
    const calm = parCalmRef.current;
    const ampX = (10 + 82 * calm) * (0.5 + 0.5 * impact) * parScale;
    const ampY = ampX * 0.72;
    const parTargetX = clamp(
      ampX * (Math.sin(time * 0.55) * 0.78 + Math.sin(time * 0.21 + 1.3) * 0.5) +
        beatLvl * impact * 5 * parScale * Math.sin(time * 0.8),
      -118 * parScale,
      118 * parScale
    );
    const parTargetY = clamp(
      ampY * (Math.cos(time * 0.47) * 0.78 + Math.cos(time * 0.17 + 0.6) * 0.5) +
        beatLvl * impact * 4 * parScale * Math.cos(time * 0.63),
      -110 * parScale,
      110 * parScale
    );
    const parK = 1 - Math.exp(-dt * 5);
    parXRef.current = lerp(parXRef.current, parTargetX, parK);
    parYRef.current = lerp(parYRef.current, parTargetY, parK);

    // Advance particle physics here so drawFrame never mutates simulation state
    updateParticles(dt, time);
  };

  const stepReal = (dt: number, time: number, mediaDt: number) => {
    const st = stateRef.current;
    const s = st.sensitivity;
    const tb = clamp(Math.pow(bandAverage(20, 160), 1.15) * s * 1.7, 0, 1);
    const tsub = clamp(Math.pow(bandAverage(20, 90), 1.1) * s * 1.9, 0, 1);
    const tsubBass = clamp(Math.pow(bandAverage(20, 140), 1.1) * s * 1.9, 0, 1);
    const tm = clamp(Math.pow(bandAverage(160, 2000), 1.15) * s * 1.55, 0, 1);
    const tmidHigh = clamp(Math.pow(bandAverage(1000, 8000), 1.15) * s * 1.5, 0, 1);
    const tt = clamp(Math.pow(bandAverage(2000, 12000), 1.15) * s * 1.5, 0, 1);
    const energy = clamp(
      Math.pow(peakBand(20, 90), 1.15) * s * 1.55 * 0.72 +
        Math.pow(peakBand(60, 170), 1.15) * s * 1.3 * 0.38,
      0,
      1
    );
    beatPulseRef.current *= Math.exp(-dt * 7);
    const detEnergy = rawValidRef.current
      ? Math.max(energy, clamp(rawEnergyRef.current * s * 1.15, 0, 1))
      : energy;

    // Auto-gain: 95th percentile energy over ~2s window -> quiet beats reach ~0.4
    const p95Win = p95WindowRef.current;
    p95Win[p95IdxRef.current] = detEnergy;
    p95IdxRef.current = (p95IdxRef.current + 1) % p95Win.length;
    const srt = p95Win.slice().sort((a, b) => a - b);
    const p95 = srt[Math.floor(0.95 * srt.length)] || 0.01;
    autoGainRef.current = lerp(autoGainRef.current, 0.4 / Math.max(p95, 0.01), 1 - Math.exp(-dt * 1.0));
    const gain = clamp(autoGainRef.current, 0.5, 6);

    if (beatSlowRef.current === null) beatSlowRef.current = detEnergy;
    beatSlowRef.current = lerp(beatSlowRef.current, detEnergy, 1 - Math.exp(-dt * 1.6));
    const nrg = clamp(detEnergy * gain, 0, 1);
    const flux = nrg - beatSlowRef.current;
    if (flux > 0.04) beatPulseRef.current = clamp(beatPulseRef.current + flux * 4.2, 0, 1);
    const frameFlux = nrg - prevEnergyRef.current;
    prevEnergyRef.current = nrg;
    if ((flux > 0.045 || frameFlux > 0.035) && time - lastHitRef.current > 0.12) pendingHitRef.current = true;
    ringFastRef.current = lerp(
      ringFastRef.current,
      nrg,
      nrg > ringFastRef.current ? 1 - Math.exp(-dt * 90) : 1 - Math.exp(-dt * 10)
    );

    const kUpLow = 1 - Math.exp(-dt * 90);
    const kUp = 1 - Math.exp(-dt * 30);
    const kDown = 1 - Math.exp(-dt * 10);
    const g = clamp(gain, 0.5, 6);
    levelsRef.current.bass = lerp(levelsRef.current.bass, clamp(tb * g, 0, 1), tb > levelsRef.current.bass ? kUpLow : kDown);
    levelsRef.current.sub = lerp(levelsRef.current.sub, clamp(tsub * g, 0, 1), tsub > levelsRef.current.sub ? kUpLow : kDown);
    levelsRef.current.subBass = lerp(levelsRef.current.subBass, clamp(tsubBass * g, 0, 1), tsubBass > levelsRef.current.subBass ? kUpLow : kDown);
    levelsRef.current.mid = lerp(levelsRef.current.mid, clamp(tm * g, 0, 1), tm > levelsRef.current.mid ? kUp : kDown);
    levelsRef.current.midHigh = lerp(levelsRef.current.midHigh, clamp(tmidHigh * g, 0, 1), tmidHigh > levelsRef.current.midHigh ? kUp : kDown);
    levelsRef.current.treble = lerp(levelsRef.current.treble, clamp(tt * g, 0, 1), tt > levelsRef.current.treble ? kUp : kDown);
    levelsRef.current.level =
      levelsRef.current.bass * 0.55 + levelsRef.current.mid * 0.3 + levelsRef.current.treble * 0.15;
    levelsRef.current.beat = clamp(beatPulseRef.current, 0, 1);
    levelsRef.current.ringDrive = clamp(
      shapeResponse(ringFastRef.current, 0.28, 1.6) * 0.8 + Math.pow(levelsRef.current.beat, 1.4) * 0.55,
      0,
      1
    );
    // Transient: peakBand 20-160Hz with fast attack / slow release
    const trg = clamp(peakBand(20, 160) * g, 0, 1);
    const kAttT = 1 - Math.exp(-dt * 120);
    const kRelT = 1 - Math.exp(-dt * 6);
    levelsRef.current.transient = lerp(levelsRef.current.transient, trg, trg > levelsRef.current.transient ? kAttT : kRelT);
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
    levelsRef.current.bass = tb;
    levelsRef.current.sub = tsub;
    levelsRef.current.subBass = clamp(tsub * 1.1, 0, 1);
    levelsRef.current.mid = tm;
    levelsRef.current.midHigh = clamp(tm * 0.9 + tt * 0.3, 0, 1);
    levelsRef.current.treble = tt;
    levelsRef.current.level = tb * 0.55 + tm * 0.3 + tt * 0.15;
    levelsRef.current.beat = beat;
    levelsRef.current.ringDrive = clamp(tsub * 0.65 + tb * 0.5, 0, 1);
    levelsRef.current.transient = clamp(tsub * 0.8 + tb * 0.5, 0, 1);
    postStep(dt, time, dt, false);
  };

  const drawFrame = (time: number) => {
    const st = stateRef.current;
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d', { alpha: false });
    if (!ctx) return;

    const W = canvas.width;
    const H = canvas.height;
    const vertical = st.mode === 'vertical';
    const cx = W / 2;
    const cy = vertical ? H * 0.36 : H / 2;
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

    drawParticleField(ctx, time);
    drawPermanentRings(ctx, cx, cy, baseR, time);
    if (st.mode === 'circular') drawCircular(ctx, cx, cy, baseR, time);
    else if (st.mode === 'triangular') drawTriangular(ctx, cx, cy, baseR, time);
    else drawVertical(ctx, time);

    drawCenter(ctx, cx, cy, baseR, time, vertical);

    drawTimer(ctx, W, H, time, shX, shY);

    ctx.restore();

    if (punch > 0) {
      ctx.fillStyle = `rgba(255,255,255,${(0.05 * punch * (0.3 + impact * 0.7)).toFixed(3)})`;
      ctx.fillRect(0, 0, W, H);
    }

    const vkey = W + 'x' + H;
    if (!vignetteRef.current || vignetteRef.current.key !== vkey) {
      const vw = Math.max(135, Math.round(W / 4));
      const vh = Math.max(240, Math.round(H / 4));
      const vc = document.createElement('canvas');
      vc.width = vw;
      vc.height = vh;
      const vctx = vc.getContext('2d');
      if (vctx) {
        const vg = vctx.createRadialGradient(vw / 2, vh / 2, Math.min(vw, vh) * 0.42, vw / 2, vh / 2, Math.max(vw, vh) * 0.78);
        vg.addColorStop(0, 'rgba(0,0,0,0)');
        vg.addColorStop(1, 'rgba(0,0,0,0.42)');
        vctx.fillStyle = vg;
        vctx.fillRect(0, 0, vw, vh);
      }
      vignetteRef.current = { key: vkey, canvas: vc };
    }
    ctx.drawImage(vignetteRef.current.canvas, 0, 0, W, H);
  };

  // Resync simulation fast without drawing intermediate frames and capping lookback at 5s
  const resyncTo = (dec: DecodedAudio, mono: Float32Array, targetK: number) => {
    resetSim();
    const tEnd = targetK * SIM_H;
    const fineStart = Math.max(0, tEnd - 0.25);
    const coarseStart = Math.max(0, fineStart - 5.0);
    for (let t = coarseStart; t < fineStart; t += 0.05) {
      fillDecoded(mono, dec.sr, t, 0.05);
      stepReal(0.05, t, 0.05);
    }
    const kStart = Math.ceil(fineStart / SIM_H);
    for (let k = kStart; k <= targetK; k++) {
      const t = k * SIM_H;
      dtRef.current = SIM_H;
      fillDecoded(mono, dec.sr, t, SIM_H);
      stepReal(SIM_H, t, SIM_H);
    }
    drawFrame(tEnd);
    simStepRef.current = targetK;
  };

  const frameInner = (ts: number) => {
    animationRef.current = requestAnimationFrame((t2) => frameInner(t2));
    if (exportActiveRef.current || previewPausedRef.current) return;
    if (ts - lastDrawTsRef.current < 15.5) return;
    lastDrawTsRef.current = ts;
    const wallDt = clamp((ts - lastTsRef.current) / 1000, 0, 0.05);
    lastTsRef.current = ts;
    const audio = audioRef.current;
    const dec = decodedRef.current;

    if (dec) {
      const mono = decMono(dec);
      const playing = !!audio && !audio.paused && !audio.ended;
      const actx = actxRef.current;
      const lat = playing && actx ? clamp((actx.outputLatency || 0) + (actx.baseLatency || 0), 0, 0.05) : 0;
      const mediaT = Math.max(0, (audio?.currentTime || 0) - lat);
      const targetK = Math.max(0, Math.floor(mediaT / SIM_H + 1e-4));
      const drift = targetK - simStepRef.current;

      if (drift < 0 || drift > 120) {
        resyncTo(dec, mono, targetK);
        lastPausedKeyRef.current = null;
      } else if (playing || drift > 0) {
        // Advance simulation steps cleanly (capped) and draw ONLY ONCE per rAF to prevent lag spirals
        const startK = Math.max(simStepRef.current + 1, targetK - 8);
        for (let k = startK; k <= targetK; k++) {
          const t = k * SIM_H;
          dtRef.current = SIM_H;
          fillDecoded(mono, dec.sr, t, SIM_H);
          stepReal(SIM_H, t, SIM_H);
        }
        drawFrame(targetK * SIM_H);
        simStepRef.current = targetK;
        lastPausedKeyRef.current = null;
      } else if (simStepRef.current < 0) {
        dtRef.current = SIM_H;
        fillDecoded(mono, dec.sr, 0, SIM_H);
        stepReal(SIM_H, 0, SIM_H);
        drawFrame(0);
        simStepRef.current = 0;
      } else {
        const key =
          simStepRef.current +
          '|' +
          (canvasRef.current?.width || 0) +
          'x' +
          (canvasRef.current?.height || 0) +
          '|' +
          (imageUrlRef.current || '') +
          '|' +
          JSON.stringify(stateRef.current);
        if (key !== lastPausedKeyRef.current) {
          lastPausedKeyRef.current = key;
          dtRef.current = SIM_H;
          drawFrame(simStepRef.current * SIM_H);
        }
      }
    } else if (analyserRef.current && audio?.src && !audio.paused && !audio.ended) {
      dtRef.current = wallDt;
      analyserRef.current.getByteFrequencyData(freqDataRef.current!);
      analyserRef.current.getByteTimeDomainData(timeDataRef.current!);
      activeSrRef.current = actxRef.current?.sampleRate || 0;
      virtualTimeRef.current = audio.currentTime || 0;
      rawValidRef.current = false;
      stepReal(wallDt, ts / 1000, wallDt);
      drawFrame(ts / 1000);
    } else {
      dtRef.current = wallDt;
      stepDemo(wallDt, ts / 1000);
      drawFrame(ts / 1000);
    }

    // Notify FrequencySection directly at 5Hz without triggering parent React re-renders
    if (ts - lastLevelsTRef.current > 200) {
      lastLevelsTRef.current = ts;
      if (levelListenersRef.current.size > 0) {
        const snap = { ...levelsRef.current };
        levelListenersRef.current.forEach((cb) => cb(snap));
      }
    }
  };

  const frame = useCallback((ts: number) => frameInner(ts), []);

  // Ensure preview canvas runs at lightweight 540x960 and start animation loop
  useEffect(() => {
    if (canvasRef.current) {
      canvasRef.current.width = PREVIEW_W;
      canvasRef.current.height = PREVIEW_H;
    }
    try {
      document.fonts?.load('800 48px Orbitron');
      document.fonts?.load('600 12px Karla');
    } catch {
      /* noop */
    }
    animationRef.current = requestAnimationFrame(frame);
    return () => {
      if (animationRef.current) cancelAnimationFrame(animationRef.current);
    };
  }, [frame]);

  // Audio element setup
  useEffect(() => {
    if (!audioRef.current) {
      const el = new Audio();
      el.preload = 'metadata';
      el.crossOrigin = 'anonymous';
      el.loop = loopRef.current;
      el.volume = volumeRef.current;
      el.addEventListener('play', () => setAudioState((s) => ({ ...s, playing: true })));
      el.addEventListener('pause', () => setAudioState((s) => ({ ...s, playing: false })));
      el.addEventListener('loadedmetadata', () =>
        setAudioState((s) => ({ ...s, duration: isFinite(el.duration) ? el.duration : 0 }))
      );
      el.addEventListener('timeupdate', () => {
        const now = performance.now();
        if (now - lastAudioTimeUpdateRef.current > 200) {
          lastAudioTimeUpdateRef.current = now;
          const ct = el.currentTime || 0;
          timeListenersRef.current.forEach((cb) => cb(ct));
        }
      });
      el.addEventListener('ended', () => {
        if (!loopRef.current) {
          setAudioState((s) => ({ ...s, playing: false }));
        }
      });
      audioRef.current = el;
    }
  }, []);

  const play = useCallback(async () => {
    ensureGraph();
    const el = audioRef.current;
    if (!el) return;
    if (!el.paused && !el.ended) {
      el.pause();
    } else {
      await el.play().catch(() => {});
    }
  }, [ensureGraph]);

  const stop = useCallback(() => {
    const el = audioRef.current;
    if (!el) return;
    el.pause();
    el.currentTime = 0;
    timeListenersRef.current.forEach((cb) => cb(0));
  }, []);

  const loadAudio = useCallback(async (file: File): Promise<void> => {
    audioFileRef.current = file;
    resetSim();
    decodedRef.current = null;
    if (wavUrlRef.current) {
      URL.revokeObjectURL(wavUrlRef.current);
      wavUrlRef.current = null;
    }

    if (audioUrlRef.current) URL.revokeObjectURL(audioUrlRef.current);
    audioUrlRef.current = URL.createObjectURL(file);

    const el = audioRef.current;
    if (el) {
      el.src = audioUrlRef.current;
      el.load();
    }

    // Decode audio in background without blocking UI or generating huge WAV blobs unless needed
    const decodeTask = (async (): Promise<DecodedAudio | null> => {
      try {
        const ab = await file.arrayBuffer();
        if (audioFileRef.current !== file) return null;
        const buf = await new OfflineAudioContext(2, 1, 48000).decodeAudioData(ab);
        if (audioFileRef.current !== file) return null;
        const chans: Float32Array[] = [];
        const ch = Math.min(2, buf.numberOfChannels);
        for (let c = 0; c < ch; c++) chans.push(buf.getChannelData(c));
        const dec: DecodedAudio = { chans, sr: buf.sampleRate, mono: null };
        decodedRef.current = dec;
        smInitRef.current = false;

        // Only extract WAV fallback for video containers that the browser <audio> element failed to play
        if (
          isVideoFile(file) &&
          el &&
          el.error &&
          buf.duration <= WAV_EXTRACT_MAX_SEC
        ) {
          const wavUrl = URL.createObjectURL(audioBufferToWavBlob(buf));
          if (audioFileRef.current === file) {
            wavUrlRef.current = wavUrl;
            el.src = wavUrl;
            el.load();
          } else {
            URL.revokeObjectURL(wavUrl);
          }
        }
        return dec;
      } catch {
        if (audioFileRef.current === file) decodedRef.current = null;
        return null;
      }
    })();
    decodePromiseRef.current = decodeTask;

    ensureGraph();
    await actxRef.current?.resume().catch(() => {});

    // Wait briefly for metadata so duration updates cleanly without blocking upload
    await new Promise<void>((resolve) => {
      if (!el) {
        resolve();
        return;
      }
      let settled = false;
      const done = () => {
        if (settled) return;
        settled = true;
        resolve();
      };
      el.addEventListener('loadedmetadata', done, { once: true });
      el.addEventListener('error', done, { once: true });
      window.setTimeout(done, 1500);
    });

    if (audioFileRef.current === file && el && !el.error) {
      await el.play().catch(() => {});
    }
  }, [ensureGraph]);

  const loadImage = useCallback((file: File): Promise<void> => {
    if (imageUrlRef.current) URL.revokeObjectURL(imageUrlRef.current);
    imageUrlRef.current = URL.createObjectURL(file);
    return new Promise((resolve) => {
      const img = new Image();
      img.onload = () => {
        bgImageRef.current = img;
        bgCanvasKeyRef.current = '';
        renderAvatarCanvas();
        renderBackgroundCanvas();
        resolve();
      };
      img.onerror = () => resolve();
      img.src = imageUrlRef.current!;
    });
  }, [renderAvatarCanvas, renderBackgroundCanvas]);

  const clearImage = useCallback(() => {
    bgImageRef.current = null;
    bgAvatarCanvasRef.current = null;
    bgCanvasRef.current = null;
    bgCanvasKeyRef.current = '';
    if (imageUrlRef.current) URL.revokeObjectURL(imageUrlRef.current);
    imageUrlRef.current = null;
  }, []);

  const setMode = useCallback((mode: VisualStateSnapshot['mode']) => setState((s) => ({ ...s, mode })), []);
  const setPalette = useCallback((palette: string) => setState((s) => ({ ...s, palette })), []);
  const setCustomColors = useCallback(
    (a: string, b: string) => setState((s) => ({ ...s, customColorA: a, customColorB: b })),
    []
  );
  const setSensitivity = useCallback((v: number) => setState((s) => ({ ...s, sensitivity: v })), []);
  const setBars = useCallback((v: number) => setState((s) => ({ ...s, bars: v })), []);
  const setBrightness = useCallback((v: number) => setState((s) => ({ ...s, brightness: v })), []);
  const setPulse = useCallback((v: number) => setState((s) => ({ ...s, pulse: v })), []);
  const setCenterSize = useCallback((v: number) => setState((s) => ({ ...s, centerSize: v })), []);
  const setRotationSpeed = useCallback((v: number) => setState((s) => ({ ...s, rotationSpeed: v })), []);
  const setBgDim = useCallback((v: number) => setState((s) => ({ ...s, bgDim: v })), []);
  const setParticles = useCallback((v: boolean) => setState((s) => ({ ...s, particles: v })), []);
  const setParticleCount = useCallback((v: number) => setState((s) => ({ ...s, particleCount: Math.round(v) })), []);
  const setParticleReactivity = useCallback((v: number) => setState((s) => ({ ...s, particleReactivity: v })), []);
  const setParticleStyle = useCallback(
    (v: 'sparks' | 'leaves' | 'geometric') => setState((s) => ({ ...s, particleStyle: v })),
    []
  );
  const setRing = useCallback((v: boolean) => setState((s) => ({ ...s, ring: v })), []);
  const setGlow = useCallback((v: boolean) => setState((s) => ({ ...s, glow: v })), []);
  const setMirror = useCallback((v: boolean) => setState((s) => ({ ...s, mirror: v })), []);
  const setShowTimer = useCallback((v: boolean) => setState((s) => ({ ...s, showTimer: v })), []);
  const setTimerPosition = useCallback((v: 'top' | 'bottom') => setState((s) => ({ ...s, timerPosition: v })), []);

  const setLoop = useCallback((v: boolean) => {
    loopRef.current = v;
    if (audioRef.current) audioRef.current.loop = v;
    setAudioState((s) => ({ ...s, loop: v }));
  }, []);

  const setVolume = useCallback((v: number) => {
    const clamped = clamp(v, 0, 1);
    volumeRef.current = clamped;
    if (audioRef.current) audioRef.current.volume = clamped;
  }, []);

  const setPreviewPaused = useCallback((paused: boolean) => {
    previewPausedRef.current = paused;
    if (!paused) lastPausedKeyRef.current = null;
  }, []);

  const videoBitrateFor = (w: number, h: number, fps: number) => {
    const px = w * h;
    if (px >= 1920 * 1080) return fps >= 60 ? 22_000_000 : 14_000_000;
    if (px >= 1280 * 720) return fps >= 60 ? 12_000_000 : 8_000_000;
    return 6_000_000;
  };

  const pickMime = (): string => {
    if (!('MediaRecorder' in window)) return '';
    const candidates = [
      'video/mp4;codecs=avc1.42E01E,mp4a.40.2',
      'video/mp4;codecs=avc1.42001E,mp4a.40.2',
      'video/mp4;codecs=avc1,mp4a',
      'video/mp4',
      'video/webm;codecs=vp8,opus',
      'video/webm;codecs=vp9,opus',
      'video/webm',
    ];
    return candidates.find((m) => MediaRecorder.isTypeSupported(m)) || '';
  };

  const cancelExport = useCallback(() => {
    cancelExportRef.current = true;
    try {
      encodersRef.current.v?.close();
    } catch {
      /* noop */
    }
    try {
      encodersRef.current.a?.close();
    } catch {
      /* noop */
    }
    encodersRef.current = { v: null, a: null };
    if (recorderRef.current && recorderRef.current.state !== 'inactive') {
      recorderRef.current.stop();
    }
    setExportState((s) => (s.active ? { ...s, phase: 'A cancelar…' } : s));
  }, []);

  const startExport = useCallback(
    async (resolution: string, fps: number, trimStartSec = 0, trimEndSec = 0): Promise<Blob | null> => {
      if (exportActiveRef.current) return null;
      cancelExportRef.current = false;
      exportActiveRef.current = true;
      setExportState({ active: true, phase: '', progress: 0, etaSec: 0, error: null });

      if (animationRef.current) {
        cancelAnimationFrame(animationRef.current);
        animationRef.current = null;
      }

      const fail = (msg: string): null => {
        exportActiveRef.current = false;
        rngRef.current = Math.random;
        setExportState({ active: false, phase: '', progress: 0, etaSec: 0, error: msg });
        if (!animationRef.current) animationRef.current = requestAnimationFrame(frame);
        return null;
      };

      const file = audioFileRef.current;
      if (!file) return fail('Carrega primeiro um ficheiro de áudio.');

      const [w, h] = resolution.split('x').map(Number);
      if (!w || !h || !fps) return fail('Resolução/FPS inválidos.');

      ensureGraph();
      actxRef.current?.resume().catch(() => {});

      const wallStart = performance.now();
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

      const flushGuard = async (enc: any, ms: number) => {
        await Promise.race([
          enc.flush(),
          sleep(ms).then(() => {
            throw new Error('flush-timeout');
          }),
        ]);
      };

      const canvas = canvasRef.current!;
      const restoreCanvas = () => {
        if (canvas.width !== PREVIEW_W || canvas.height !== PREVIEW_H) {
          canvas.width = PREVIEW_W;
          canvas.height = PREVIEW_H;
          bgCanvasKeyRef.current = '';
          renderBackgroundCanvas();
        }
        smokeCanvasRef.current = null;
        bgGradRef.current = null;
        vignetteRef.current = null;
      };

      // Reuse already-decoded buffer (or await in-flight background decode)
      let dec = decodedRef.current;
      if (!dec && decodePromiseRef.current) {
        setExportState({ active: true, phase: 'A decodificar áudio…', progress: 0, etaSec: 0, error: null });
        dec = await decodePromiseRef.current;
      }
      if (!dec) {
        setExportState({ active: true, phase: 'A decodificar áudio…', progress: 0, etaSec: 0, error: null });
        try {
          const buffer = await new window.OfflineAudioContext(2, 1, 48000).decodeAudioData(await file.arrayBuffer());
          const chans: Float32Array[] = [];
          const nch = Math.min(2, buffer.numberOfChannels);
          for (let c = 0; c < nch; c++) chans.push(buffer.getChannelData(c));
          dec = { chans, sr: buffer.sampleRate, mono: null };
          decodedRef.current = dec;
        } catch {
          return fail('Não foi possível ler o ficheiro de áudio.');
        }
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
        window.setTimeout(() => URL.revokeObjectURL(url), 60_000);
      };

      const runCodecs = async (): Promise<Blob> => {
        const mux = new Mp4Muxer();
        let chosen = '';
        let chosenCfg: any = null;
        const is720OrSmaller = w * h <= 1280 * 720;
        const codecCandidates = is720OrSmaller
          ? ['avc1.42E01F', 'avc1.4D401F', 'avc1.42001F', 'avc1.42E028', 'avc1.4D4028', 'avc1.640028']
          : ['avc1.42E028', 'avc1.4D4028', 'avc1.42E02A', 'avc1.4D402A', 'avc1.420028', 'avc1.640028'];
        const baseCfg = (c: string, withAvc = true) => ({
          codec: c,
          width: w,
          height: h,
          bitrate: videoBitrateFor(w, h, fps),
          framerate: fps,
          latencyMode: 'realtime',
          bitrateMode: 'variable',
          ...(withAvc ? { avc: { format: 'avc' } } : {}),
        });
        for (const c of codecCandidates) {
          for (const cfg of [
            { ...baseCfg(c, true), hardwareAcceleration: 'prefer-hardware' },
            baseCfg(c, true),
            baseCfg(c, false),
          ]) {
            try {
              const s = await (window as any).VideoEncoder.isConfigSupported(cfg);
              if (s.supported) {
                chosen = c;
                chosenCfg = cfg;
                break;
              }
            } catch {
              /* next */
            }
          }
          if (chosen) break;
        }
        if (!chosen || !chosenCfg) throw new Error('H.264 não suportado');

        let chosenAudioSr = sr;
        let chosenAudioBitrate = 192000;
        let aacSupported = false;
        if (chCount > 0 && endSample > startSample) {
          const srCandidates = Array.from(
            new Set([sr === 44100 || sr === 48000 ? sr : 48000, 48000, 44100])
          );
          const brCandidates = [192000, 128000, 256000];
          for (const candidateSr of srCandidates) {
            for (const candidateBr of brCandidates) {
              try {
                const s = await (window as any).AudioEncoder?.isConfigSupported({
                  codec: 'mp4a.40.2',
                  sampleRate: candidateSr,
                  numberOfChannels: chCount,
                  bitrate: candidateBr,
                });
                if (s?.supported) {
                  chosenAudioSr = candidateSr;
                  chosenAudioBitrate = candidateBr;
                  aacSupported = true;
                  break;
                }
              } catch {
                /* next */
              }
            }
            if (aacSupported) break;
          }
          if (!aacSupported) {
            throw new Error('AAC não suportado neste dispositivo');
          }
        }

        // 1) Encode audio cleanly BEFORE video rendering so encoders don't fight on the main thread
        setProgress('A codificar áudio…', 0.02);
        await yieldPaint();

        const encodeAudio = async () => {
          if (chCount === 0 || endSample <= startSample) return;

          let encChans: Float32Array[];
          let encLen = 0;
          if (chosenAudioSr === sr) {
            encChans = decAudio.chans.slice(0, chCount).map((ch) => ch.subarray(startSample, endSample));
            encLen = encChans[0]?.length || 0;
          } else {
            const spanSec = Math.max(0.05, (endSample - startSample) / sr);
            const sliceLen = Math.max(1, endSample - startSample);
            const targetFrames = Math.max(1, Math.ceil(spanSec * chosenAudioSr));
            const offCtx = new window.OfflineAudioContext(chCount, targetFrames, chosenAudioSr);
            const srcBuf = offCtx.createBuffer(chCount, sliceLen, sr);
            for (let c = 0; c < chCount; c++) {
              srcBuf.copyToChannel(decAudio.chans[c].slice(startSample, endSample), c);
            }
            const node = offCtx.createBufferSource();
            node.buffer = srcBuf;
            node.connect(offCtx.destination);
            node.start(0);
            const rendered = await offCtx.startRendering();
            encChans = [];
            for (let c = 0; c < chCount; c++) encChans.push(rendered.getChannelData(c));
            encLen = rendered.length;
          }

          if (encLen === 0) return;

          mux.setAudioConfig(chosenAudioSr, chCount, chosenAudioBitrate);
          let gotAudioDesc = false;
          let audioSamplesCount = 0;
          let aEncError = false;
          const aEnc = new (window as any).AudioEncoder({
            output: (chunk: any, meta: any) => {
              if (!gotAudioDesc) {
                const desc = meta?.decoderConfig?.description;
                if (desc) {
                  const descBytes =
                    desc instanceof ArrayBuffer
                      ? new Uint8Array(desc)
                      : new Uint8Array(desc.buffer, desc.byteOffset, desc.byteLength);
                  if (descBytes.length >= 2) {
                    mux.setAudioDescription(descBytes);
                    gotAudioDesc = true;
                  }
                }
              }
              const raw = new Uint8Array(chunk.byteLength);
              chunk.copyTo(raw);
              if (raw.length > 0) {
                const durFrames = chunk.duration
                  ? Math.max(1, Math.round((chunk.duration * chosenAudioSr) / 1e6))
                  : 1024;
                mux.addAudioSample(raw, chunk.timestamp, durFrames);
                audioSamplesCount++;
              }
            },
            error: () => {
              aEncError = true;
            },
          });
          aEnc.configure({
            codec: 'mp4a.40.2',
            sampleRate: chosenAudioSr,
            numberOfChannels: chCount,
            bitrate: chosenAudioBitrate,
          });
          encodersRef.current.a = aEnc;
          let sliceAt = performance.now();
          for (let pos = 0; pos < encLen; pos += 1024) {
            if (cancelExportRef.current || aEncError) break;
            const frames = Math.min(1024, encLen - pos);
            const data = new Float32Array(frames * chCount);
            for (let c = 0; c < chCount; c++) {
              data.set(encChans[c].subarray(pos, pos + frames), c * frames);
            }
            const ad = new (window as any).AudioData({
              format: 'f32-planar',
              sampleRate: chosenAudioSr,
              numberOfFrames: frames,
              numberOfChannels: chCount,
              timestamp: Math.round((pos / chosenAudioSr) * 1e6),
              data: data.buffer,
            });
            aEnc.encode(ad);
            ad.close();
            if (performance.now() - sliceAt > 12) {
              sliceAt = performance.now();
              await yieldFast();
            }
          }
          await flushGuard(aEnc, 30000);
          aEnc.close();
          encodersRef.current.a = null;
          if (!cancelExportRef.current && (aEncError || audioSamplesCount === 0)) {
            throw new Error('Falha ao codificar áudio AAC');
          }
        };

        await encodeAudio();
        if (cancelExportRef.current) throw new Error('cancelled');

        // 2) Configure VideoEncoder and resize canvas to target resolution
        canvas.width = w;
        canvas.height = h;
        bgCanvasKeyRef.current = '';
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
                const descBytes =
                  desc instanceof ArrayBuffer
                    ? new Uint8Array(desc)
                    : new Uint8Array(desc.buffer, desc.byteOffset, desc.byteLength);
                mux.setVideoConfig(w, h, descBytes);
                gotDesc = true;
              } else if (conv.sps && conv.pps) {
                mux.setVideoConfig(w, h, buildAvcC(conv.sps, conv.pps));
                gotDesc = true;
              }
            }
            if (conv.data.length) {
              mux.addVideoSample(conv.data, chunk.timestamp, chunk.duration ?? Math.round(1e6 / fps), conv.sync);
            }
          },
          error: () => {
            encError = true;
          },
        });
        try {
          vEnc.configure(chosenCfg);
        } catch {
          vEnc.configure({
            codec: chosen,
            width: w,
            height: h,
            bitrate: videoBitrateFor(w, h, fps),
            framerate: fps,
          });
        }

        encodersRef.current.v = vEnc;
        resetSim();
        audioRef.current?.pause();

        const mono = decMono(decAudio);
        const stepsPerOut = Math.max(1, Math.round(60 / fps));
        const totalSteps = Math.max(1, Math.ceil((endSec - startSec) * 60));
        const progStep = Math.max(1, Math.floor(totalSteps / 100));
        let outIdx = 0;

        for (let k = 0; k < totalSteps; k++) {
          if (cancelExportRef.current) throw new Error('cancelled');

          const t = startSec + k * SIM_H;
          dtRef.current = SIM_H;
          fillDecoded(mono, decAudio.sr, t, SIM_H);
          stepReal(SIM_H, t, SIM_H);

          // CRITICAL: Only render Canvas2D on actual output frames (2x faster at 30fps!)
          if (k % stepsPerOut === 0) {
            drawFrame(t);
            const vf = new (window as any).VideoFrame(canvas, {
              timestamp: Math.round((outIdx * 1e6) / fps),
              duration: Math.round(1e6 / fps),
            });
            vEnc.encode(vf, { keyFrame: outIdx % (fps * 2) === 0 });
            vf.close();
            outIdx++;
          }

          if (k % progStep === 0) {
            setProgress('A exportar…', 0.05 + 0.9 * (k / totalSteps));
          }
        }

        setProgress('A finalizar…', 0.96);
        await yieldPaint();
        if (encError) throw new Error('codificador de vídeo falhou');
        await flushGuard(vEnc, 60000);
        vEnc.close();
        encodersRef.current.v = null;
        if (cancelExportRef.current) throw new Error('cancelled');

        const blob = mux.finish();
        if (blob.size < 1024) throw new Error('ficheiro vazio');
        downloadBlob(blob, `audeo-x-${Date.now()}.mp4`);
        setProgress('Concluído', 1);
        return blob;
      };

      const runRealtime = async (): Promise<Blob> => {
        if (!('MediaRecorder' in window) || typeof (canvas as any).captureStream !== 'function') {
          throw new Error('WebCodecs nem MediaRecorder disponíveis neste navegador.');
        }
        ensureGraph();
        const actx = actxRef.current;
        if (actx && actx.state !== 'running') {
          try {
            await actx.resume();
          } catch {
            /* noop */
          }
        }
        canvas.width = w;
        canvas.height = h;
        bgCanvasKeyRef.current = '';
        renderBackgroundCanvas();
        smokeCanvasRef.current = null;
        bgGradRef.current = null;
        vignetteRef.current = null;
        exportActiveRef.current = false;
        if (!animationRef.current) animationRef.current = requestAnimationFrame(frame);
        resetSim();

        const audio = audioRef.current!;
        const prevLoop = audio.loop;
        audio.loop = false;
        audio.pause();
        audio.currentTime = startSec;
        await sleep(80);

        dtRef.current = SIM_H;
        fillDecoded(decMono(decAudio), sr, startSec, SIM_H);
        stepReal(SIM_H, startSec, SIM_H);
        drawFrame(startSec);
        simStepRef.current = Math.floor(startSec / SIM_H + 1e-4);

        const canvasStream = (canvas as any).captureStream(fps);
        const tracks = [...canvasStream.getVideoTracks()];
        let bufSrc: AudioBufferSourceNode | null = null;
        const spanSec = Math.max(0.1, endSec - startSec);
        const sliceFrames = Math.max(0, endSample - startSample);
        if (actx && chCount > 0 && sliceFrames > 0) {
          try {
            const buf = actx.createBuffer(chCount, sliceFrames, sr);
            for (let c = 0; c < chCount; c++) {
              buf.copyToChannel(decAudio.chans[c].slice(startSample, endSample), c);
            }
            const dest = actx.createMediaStreamDestination();
            bufSrc = actx.createBufferSource();
            bufSrc.buffer = buf;
            bufSrc.connect(dest);
            const aTracks = dest.stream.getAudioTracks();
            if (aTracks.length > 0) {
              tracks.push(...aTracks);
            } else if (actx.state === 'running' && streamDestRef.current && audio.src) {
              tracks.push(...streamDestRef.current.stream.getAudioTracks());
            }
          } catch (e) {
            console.warn('[export] faixa de áudio descodificada falhou:', e);
            if (actx.state === 'running' && streamDestRef.current && audio.src) {
              tracks.push(...streamDestRef.current.stream.getAudioTracks());
            }
          }
        } else if (actx && actx.state === 'running' && streamDestRef.current && audio.src) {
          tracks.push(...streamDestRef.current.stream.getAudioTracks());
        }

        const stream = new MediaStream(tracks);
        const mime = pickMime();
        let rec: MediaRecorder;
        try {
          rec = new MediaRecorder(stream, {
            mimeType: mime || undefined,
            videoBitsPerSecond: videoBitrateFor(w, h, fps),
            audioBitsPerSecond: 128_000,
          });
        } catch {
          try {
            rec = mime ? new MediaRecorder(stream, { mimeType: mime }) : new MediaRecorder(stream);
          } catch {
            rec = new MediaRecorder(stream);
          }
        }
        recorderRef.current = rec;

        const chunks: Blob[] = [];
        rec.ondataavailable = (e) => {
          if (e.data.size > 0) chunks.push(e.data);
        };
        const stopped = new Promise<void>((resolve) => {
          rec.onstop = () => resolve();
        });

        setProgress('A gravar em tempo real…', 0.02);
        rec.start(250);
        try {
          await new Promise<void>((r) => requestAnimationFrame(() => requestAnimationFrame(() => r())));
          if (bufSrc && actx) {
            try {
              bufSrc.start(actx.currentTime + 0.05, 0, spanSec + 0.15);
            } catch {
              /* noop */
            }
          }
          await audio.play();
          await sleep(180);
          if (audio.paused && !audio.ended) await audio.play().catch(() => {});
          if (audio.paused && !audio.ended && !cancelExportRef.current) {
            throw new Error('Não foi possível tocar o áudio para gravar — toca em Exportar outra vez.');
          }
          await new Promise<void>((resolve) => {
            const iv = setInterval(() => {
              const ct = audio.currentTime;
              if (audio.paused && !audio.ended && !cancelExportRef.current) audio.play().catch(() => {});
              setProgress('A gravar em tempo real…', 0.03 + 0.93 * clamp((ct - startSec) / spanSec, 0, 1));
              if (cancelExportRef.current || audio.ended || ct >= endSec - 0.04) {
                clearInterval(iv);
                resolve();
              }
            }, 120);
          });
        } finally {
          try {
            bufSrc?.stop();
          } catch {
            /* noop */
          }
          try {
            audio.pause();
          } catch {
            /* noop */
          }
          audio.loop = prevLoop;
          if (rec.state !== 'inactive') {
            try {
              rec.stop();
            } catch {
              /* noop */
            }
          }
        }
        await stopped;
        if (cancelExportRef.current) throw new Error('cancelled');
        const type = (rec.mimeType || mime || 'video/webm').split(';')[0];
        const ext = type.includes('mp4') ? 'mp4' : 'webm';
        let blob: Blob = new Blob(chunks, { type });
        if (blob.size < 1024) throw new Error('ficheiro vazio');
        if (ext === 'mp4') {
          setProgress('A otimizar MP4 para galeria…', 0.98);
          await yieldPaint();
          blob = await remuxMp4IfFragmented(blob);
        }
        downloadBlob(blob, `audeo-x-${Date.now()}.${ext}`);
        setProgress('Concluído', 1);
        return blob;
      };

      try {
        const hasCodecs =
          typeof (window as any).VideoEncoder !== 'undefined' &&
          typeof (window as any).AudioEncoder !== 'undefined' &&
          typeof (window as any).VideoFrame !== 'undefined';

        let exportedBlob: Blob | null = null;
        if (hasCodecs) {
          try {
            exportedBlob = await runCodecs();
          } catch (e) {
            if (cancelExportRef.current || (e instanceof Error && e.message === 'cancelled')) throw e;
            console.warn('[export] WebCodecs falhou — fallback tempo real:', e);
            try {
              encodersRef.current.v?.close();
            } catch {
              /* noop */
            }
            try {
              encodersRef.current.a?.close();
            } catch {
              /* noop */
            }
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
        if (!animationRef.current) animationRef.current = requestAnimationFrame(frame);

        if (cancelExportRef.current) {
          return fail('Exportação cancelada.');
        }
        setExportState({ active: false, phase: '', progress: 1, etaSec: 0, error: null });
        window.setTimeout(() => setExportState((s) => (s.active ? s : { ...s, progress: 0 })), 1200);
        return exportedBlob;
      } catch (e) {
        const cancelled = cancelExportRef.current || (e instanceof Error && e.message === 'cancelled');
        exportActiveRef.current = false;
        rngRef.current = Math.random;
        restoreCanvas();
        try {
          encodersRef.current.v?.close();
        } catch {
          /* noop */
        }
        try {
          encodersRef.current.a?.close();
        } catch {
          /* noop */
        }
        encodersRef.current = { v: null, a: null };
        if (!animationRef.current) animationRef.current = requestAnimationFrame(frame);
        if (cancelled) {
          return fail('Exportação cancelada.');
        }
        console.warn('[export] erro:', e);
        return fail('A exportação falhou neste navegador (sem WebCodecs nem gravador).');
      }
    },
    [ensureGraph, frame, renderBackgroundCanvas]
  );

  // Cleanup on unmount
  useEffect(() => {
    return () => {
      if (audioUrlRef.current) URL.revokeObjectURL(audioUrlRef.current);
      if (wavUrlRef.current) URL.revokeObjectURL(wavUrlRef.current);
      if (imageUrlRef.current) URL.revokeObjectURL(imageUrlRef.current);
      actxRef.current?.close().catch(() => {});
      if (animationRef.current) cancelAnimationFrame(animationRef.current);
    };
  }, []);

  return {
    play,
    stop,
    loadAudio,
    loadImage,
    clearImage,
    setMode,
    setPalette,
    setCustomColors,
    setSensitivity,
    setBars,
    setBrightness,
    setPulse,
    setCenterSize,
    setRotationSpeed,
    setBgDim,
    setParticles,
    setParticleCount,
    setParticleReactivity,
    setParticleStyle,
    setRing,
    setGlow,
    setMirror,
    setShowTimer,
    setTimerPosition,
    exportState,
    setExportStatus,
    startExport,
    cancelExport,
    audioState,
    setLoop,
    setVolume,
    setPreviewPaused,
    subscribeLevels,
    subscribeCurrentTime,
    canvasRef,
    visualState: state,
  };
}
