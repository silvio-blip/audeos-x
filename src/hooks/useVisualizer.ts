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
import {
  AUDIO_BIN_COUNT,
  AUDIO_FFT_SIZE,
  AUDIO_MAX_DB,
  AUDIO_MIN_DB,
  AUDIO_SMOOTHING_TIME_CONSTANT,
  computeAudioFrame,
  createAudioEngineState,
  createAudioFrameOutput,
  resetAudioEngineState,
  type AnalyserDataInput,
  type AudioEngineState,
  type AudioFrameOutput,
} from '../lib/audioEngine';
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

const AMBIENT_RINGS = [
  { r: 0.4, speed: 14, col: 0.25 },
  { r: 0.46, speed: -9, col: 0.55 },
] as const;

const PERMANENT_RING_RADII = [0.34, 0.42, 0.5, 0.58] as const;
const PERMANENT_RING_SPEEDS = [1, -0.7, 0.55, -1.25] as const;
const PERMANENT_RING_TEETH = [12, 16, 20, 24] as const;
const CIRCULAR_GRAD_STOPS = [0.08, 0.42, 0.72, 0.96] as const;

function hexToRgb(hex: string): [number, number, number] {
  const n = parseInt(hex.slice(1), 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

// Tabela pré-calculada de 256 cores CSS por paleta + brilho (zero alocações por frame)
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
  x: number;
  y: number;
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
  layer: number;
  seed: number;
  active: boolean;
}

const MAX_PARTICLES = 420;
const MAX_POINTS = 256;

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

const yieldRaf = (): Promise<void> =>
  new Promise<void>((resolve) => {
    if (typeof document !== 'undefined' && document.hidden) {
      void yieldFast().then(resolve);
      return;
    }
    requestAnimationFrame(() => resolve());
  });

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

  // Motor único de áudio + buffers pré-alocados (zero alocações no loop de frame)
  const audioEngineStateRef = useRef<AudioEngineState>(createAudioEngineState());
  const audioOutRef = useRef<AudioFrameOutput>(createAudioFrameOutput());
  const analyserInputRef = useRef<AnalyserDataInput>({
    freqData: new Uint8Array(AUDIO_BIN_COUNT),
    timeData: new Uint8Array(AUDIO_FFT_SIZE),
    sampleRate: 48000,
    fftSize: AUDIO_FFT_SIZE,
  });

  const actxRef = useRef<AudioContext | null>(null);
  const sourceNodeRef = useRef<MediaElementAudioSourceNode | null>(null);
  const analyserRef = useRef<AnalyserNode | null>(null);
  const gainNodeRef = useRef<GainNode | null>(null);
  const streamDestRef = useRef<MediaStreamAudioDestinationNode | null>(null);
  const freqDataRef = useRef<Uint8Array<ArrayBuffer>>(new Uint8Array(new ArrayBuffer(AUDIO_BIN_COUNT)));
  const timeDataRef = useRef<Uint8Array<ArrayBuffer>>(new Uint8Array(new ArrayBuffer(AUDIO_FFT_SIZE)));

  const exportRawBytesRef = useRef<Uint8Array>(new Uint8Array(AUDIO_BIN_COUNT));
  const exportSmoothBytesRef = useRef<Uint8Array>(new Uint8Array(AUDIO_BIN_COUNT));
  const exportSmoothFloatRef = useRef<Float32Array>(new Float32Array(AUDIO_BIN_COUNT));
  const exportTimeBytesRef = useRef<Uint8Array>(new Uint8Array(AUDIO_FFT_SIZE));

  const barSmoothRef = useRef<Float32Array>(new Float32Array(512));
  const scratchARef = useRef<Float32Array>(new Float32Array(512));
  const scratchBRef = useRef<Float32Array>(new Float32Array(512));
  const circValsRef = useRef<Float32Array>(new Float32Array(512));
  const ringValsRef = useRef<Float32Array>(new Float32Array(160));
  const ringSmoothRef = useRef<Float32Array>(new Float32Array(512));
  const ringPrevRef = useRef<Float32Array>(new Float32Array(512));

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
      layer: 0,
      seed: 0,
      active: false,
    }))
  );
  const timerStopsRef = useRef<Array<{ off: number; col: string }>>(
    Array.from({ length: 6 }, () => ({ off: 0, col: '' }))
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
  const lastPausedKeyRef = useRef<string | null>(null);
  const activeSrRef = useRef<number>(48000);
  const virtualTimeRef = useRef<number>(0);

  // Caches offscreen por dimensão / paleta (zero custo de filter() por frame)
  const bgImageRef = useRef<HTMLImageElement | null>(null);
  const bgAvatarCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const bgCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const bgCanvasKeyRef = useRef<string>('');
  const smokeCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const smokeKeyRef = useRef<string>('');
  const bgGradRef = useRef<{ key: string; grad: CanvasGradient } | null>(null);
  const vignetteRef = useRef<{ key: string; canvas: HTMLCanvasElement } | null>(null);
  const centerShadowRef = useRef<HTMLCanvasElement | null>(null);
  const bokehSpriteRef = useRef<HTMLCanvasElement | null>(null);
  const leafSpriteRef = useRef<HTMLCanvasElement | null>(null);
  const spriteKeyRef = useRef<string>('');

  const recorderRef = useRef<MediaRecorder | null>(null);
  const animationRef = useRef<number | null>(null);
  const lastTsRef = useRef<number>(performance.now());
  const dtRef = useRef<number>(SIM_H);
  const rotationRef = useRef<number>(0);
  const levelsRef = useRef<
    FrequencyLevels & { sub: number; subBass: number; midHigh: number; high: number; transient: number; dropEnergy: number }
  >({
    bass: 0,
    sub: 0,
    subBass: 0,
    mid: 0,
    midHigh: 0,
    high: 0,
    treble: 0,
    level: 0,
    beat: 0,
    ringDrive: 0,
    transient: 0,
    dropEnergy: 0,
  });
  const levelsSnapRef = useRef<FrequencyLevels>({
    bass: 0,
    mid: 0,
    treble: 0,
    level: 0,
    beat: 0,
    ringDrive: 0,
  });
  const lastLevelsTRef = useRef<number>(0);
  const camZoomRef = useRef<number>(1);
  const camTiltRef = useRef<number>(0);
  const parXRef = useRef<number>(0);
  const parYRef = useRef<number>(0);
  const beatCutStartRef = useRef<number>(-9);
  const shineStartRef = useRef<number>(-9);
  const audioUrlRef = useRef<string | null>(null);
  const lastAudioTimeUpdateRef = useRef<number>(0);
  const wavUrlRef = useRef<string | null>(null);
  const imageUrlRef = useRef<string | null>(null);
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
  const bgExposureRef = useRef<number>(0);
  const lastHitRef = useRef<number>(-9);
  const prevTransientHitRef = useRef<number>(0);
  const prevDemoBeatHitRef = useRef<number>(0);
  const parCalmRef = useRef<number>(1);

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

  const barTarget = (idx: number, count: number, time: number, nonlinear = false): number => {
    const st = stateRef.current;
    const t = count > 1 ? idx / (count - 1) : 0;
    const clean = audioEngineStateRef.current.cleanBins;
    const out = audioOutRef.current;
    const hasAudio = Boolean(audioRef.current?.src || decodedRef.current || exportActiveRef.current);

    let target = 0;
    if (hasAudio) {
      const binHz = (activeSrRef.current || 48000) / AUDIO_FFT_SIZE;
      const minBin = clamp(Math.round(28 / binHz), 1, AUDIO_BIN_COUNT - 2);
      const maxBin = clamp(Math.round(7500 / binHz), minBin + 4, AUDIO_BIN_COUNT - 2);
      const bin = clamp(Math.round(minBin * Math.pow(maxBin / minBin, t)), 1, AUDIO_BIN_COUNT - 2);
      const freqHz = bin * binHz;
      const bandWeight = freqHz > 280 && freqHz < 2200 ? 0.24 : freqHz <= 280 ? 1.12 : 0.84;
      const raw = (clean[bin - 1] * 0.25 + clean[bin] * 0.5 + clean[bin + 1] * 0.25) * bandWeight;
      const g = audioEngineStateRef.current.agcGain * st.sensitivity;
      const beatGate = clamp(out.beat * 0.65 + out.subBass * 0.5 + out.transient * 0.4, 0, 1.15);
      const boosted = clamp(raw * g * 1.12 * (0.22 + 0.78 * beatGate), 0, 1);
      target = nonlinear
        ? Math.pow(clamp((boosted - 0.05) / 0.95, 0, 1), 1.3)
        : boosted;
    } else {
      const beat = out.beat;
      target = clamp(
        0.04 +
          (0.58 * Math.exp(-t * 2.8) + 0.14 * Math.sin(t * 22 - time * 4)) * (0.15 + beat * 1.1),
        0.01,
        1
      );
      if (nonlinear) target = Math.pow(clamp((target - 0.08) / 0.92, 0, 1), 1.4);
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
            src[(i + 2) % count]) *
          0.0625;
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
      const actx = new AC();
      actxRef.current = actx;
      const src = actx.createMediaElementSource(audioRef.current);
      sourceNodeRef.current = src;
      const analyser = actx.createAnalyser();
      analyser.fftSize = AUDIO_FFT_SIZE;
      analyser.minDecibels = AUDIO_MIN_DB;
      analyser.maxDecibels = AUDIO_MAX_DB;
      analyser.smoothingTimeConstant = AUDIO_SMOOTHING_TIME_CONSTANT;
      const gainNode = actx.createGain();
      gainNode.gain.value = volumeRef.current;
      // Mantém o elemento de áudio em volume 1.0 para que o AnalyserNode receba sempre sinal 1:1 (igual à exportação PCM)
      audioRef.current.volume = 1;
      const streamDest = actx.createMediaStreamDestination();
      src.connect(analyser);
      analyser.connect(gainNode);
      gainNode.connect(actx.destination);
      analyser.connect(streamDest);
      analyserRef.current = analyser;
      gainNodeRef.current = gainNode;
      streamDestRef.current = streamDest;
      freqDataRef.current = new Uint8Array(new ArrayBuffer(analyser.frequencyBinCount));
      timeDataRef.current = new Uint8Array(new ArrayBuffer(analyser.fftSize));
      activeSrRef.current = actx.sampleRate || 48000;
    }
    if (actxRef.current.state === 'suspended') actxRef.current.resume().catch(() => {});
    return true;
  }, []);

  const renderBackgroundCanvas = useCallback((targetW?: number, targetH?: number) => {
    const canvas = canvasRef.current;
    const img = bgImageRef.current;
    const W = targetW ?? canvas?.width ?? PREVIEW_W;
    const H = targetH ?? canvas?.height ?? PREVIEW_H;
    if (!img) {
      bgCanvasRef.current = null;
      bgCanvasKeyRef.current = '';
      return;
    }
    // Desfoque suave cinematográfico + luminosidade contida para o fundo permanecer escuro (all-black) e legível
    const bw = Math.max(270, Math.round(W * 0.45));
    const bh = Math.max(480, Math.round(H * 0.45));
    const key = `${bw}x${bh}|${img.src}`;
    if (bgCanvasRef.current && bgCanvasKeyRef.current === key) return;

    if (!bgCanvasRef.current) {
      bgCanvasRef.current = document.createElement('canvas');
    }
    bgCanvasRef.current.width = bw;
    bgCanvasRef.current.height = bh;
    const b = bgCanvasRef.current.getContext('2d')!;
    const scale = Math.max(bw / img.width, bh / img.height) * 1.18;
    const w = img.width * scale;
    const h = img.height * scale;
    const blurPx = clamp(Math.round(Math.min(bw, bh) * 0.022), 4, 14);
    b.fillStyle = '#020307';
    b.fillRect(0, 0, bw, bh);
    b.filter = `blur(${blurPx}px) brightness(0.68) contrast(1.12)`;
    b.drawImage(img, (bw - w) / 2, (bh - h) / 2, w, h);
    b.filter = 'none';
    bgCanvasKeyRef.current = key;
  }, []);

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

  const ensureSmokeCanvas = (W: number, H: number): HTMLCanvasElement => {
    const sw = Math.max(220, Math.ceil(W * 0.32) + 40);
    const sh = Math.max(360, Math.ceil(H * 0.32) + 40);
    const st = stateRef.current;
    const key = `${sw}x${sh}|${st.palette}|${st.customColorA}|${st.customColorB}`;
    if (smokeCanvasRef.current && smokeKeyRef.current === key) {
      return smokeCanvasRef.current;
    }
    smokeKeyRef.current = key;
    if (!smokeCanvasRef.current) {
      smokeCanvasRef.current = document.createElement('canvas');
    }
    smokeCanvasRef.current.width = sw;
    smokeCanvasRef.current.height = sh;
    const s = smokeCanvasRef.current.getContext('2d')!;
    s.clearRect(0, 0, sw, sh);

    const col0 = getPaletteColor(0.15).slice(4, -1);
    const col1 = getPaletteColor(0.45).slice(4, -1);
    const col2 = getPaletteColor(0.75).slice(4, -1);
    const tones = [col0, col1, col2, '24,68,98', '16,32,58'];

    let seed = 987654321;
    const rand = () => {
      seed = (seed * 1664525 + 1013904223) >>> 0;
      return seed / 4294967296;
    };
    for (let i = 0; i < 110; i++) {
      const x = rand() * sw;
      const y = rand() * sh;
      const r = 18 + rand() * 88;
      const tone = tones[Math.floor(rand() * tones.length)];
      const g = s.createRadialGradient(x, y, 0, x, y, r);
      g.addColorStop(0, `rgba(${tone},${(0.08 + rand() * 0.14).toFixed(3)})`);
      g.addColorStop(0.55, `rgba(${tone},${(0.03 + rand() * 0.05).toFixed(3)})`);
      g.addColorStop(1, `rgba(${tone},0)`);
      s.fillStyle = g;
      s.beginPath();
      s.arc(x, y, r, 0, Math.PI * 2);
      s.fill();
    }
    for (let i = 0; i < 550; i++) {
      s.fillStyle = `rgba(255,255,255,${(0.02 + rand() * 0.06).toFixed(3)})`;
      s.fillRect(rand() * sw, rand() * sh, 1, 1);
    }
    return smokeCanvasRef.current;
  };

  const ensureCenterShadow = (): HTMLCanvasElement => {
    if (centerShadowRef.current) return centerShadowRef.current;
    const c = document.createElement('canvas');
    c.width = 128;
    c.height = 128;
    const s = c.getContext('2d')!;
    const g = s.createRadialGradient(64, 64, 14, 64, 64, 64);
    g.addColorStop(0, 'rgba(2,4,10,0.88)');
    g.addColorStop(0.55, 'rgba(2,4,10,0.58)');
    g.addColorStop(1, 'rgba(2,4,10,0)');
    s.fillStyle = g;
    s.fillRect(0, 0, 128, 128);
    centerShadowRef.current = c;
    return c;
  };

  const ensureParticleSprites = () => {
    const st = stateRef.current;
    const key = `${st.palette}|${st.customColorA}|${st.customColorB}|${Math.round(st.brightness * 100)}`;
    if (bokehSpriteRef.current && leafSpriteRef.current && spriteKeyRef.current === key) return;
    spriteKeyRef.current = key;

    const cRgb = getPaletteColor(0.22).slice(4, -1);
    const cRgb2 = getPaletteColor(0.52).slice(4, -1);

    // 1) Sprite suave de bokeh / flash de luz (sem custo de filter('blur'))
    const bs = bokehSpriteRef.current ?? document.createElement('canvas');
    bs.width = 96;
    bs.height = 96;
    const bctx = bs.getContext('2d')!;
    bctx.clearRect(0, 0, 96, 96);
    const bg = bctx.createRadialGradient(48, 48, 2, 48, 48, 46);
    bg.addColorStop(0, 'rgba(255,255,255,0.95)');
    bg.addColorStop(0.22, `rgba(${cRgb},0.78)`);
    bg.addColorStop(0.58, `rgba(${cRgb2},0.28)`);
    bg.addColorStop(1, `rgba(${cRgb},0)`);
    bctx.fillStyle = bg;
    bctx.fillRect(0, 0, 96, 96);
    bokehSpriteRef.current = bs;

    // 2) Sprite suave de folha / rasto de luz curvo passando frente à câmara
    const ls = leafSpriteRef.current ?? document.createElement('canvas');
    ls.width = 128;
    ls.height = 96;
    const lctx = ls.getContext('2d')!;
    lctx.clearRect(0, 0, 128, 96);
    lctx.save();
    lctx.translate(64, 48);
    // Camadas suaves concêntricas para simular desfoque óptico na frente da lente
    const layers = [
      { scale: 1.0, alpha: 0.14, col: `rgba(${cRgb2},1)` },
      { scale: 0.82, alpha: 0.28, col: `rgba(${cRgb},1)` },
      { scale: 0.62, alpha: 0.52, col: `rgba(${cRgb},1)` },
      { scale: 0.36, alpha: 0.72, col: 'rgba(255,255,255,1)' },
    ];
    for (let i = 0; i < layers.length; i++) {
      const ly = layers[i];
      lctx.save();
      lctx.scale(ly.scale, ly.scale);
      lctx.fillStyle = ly.col;
      lctx.globalAlpha = ly.alpha;
      lctx.beginPath();
      lctx.moveTo(-54, 14);
      lctx.bezierCurveTo(-18, -32, 22, -28, 56, -4);
      lctx.bezierCurveTo(22, 24, -18, 28, -54, 14);
      lctx.closePath();
      lctx.fill();
      lctx.restore();
    }
    lctx.restore();
    leafSpriteRef.current = ls;
  };

  const drawBackground = (
    ctx: CanvasRenderingContext2D,
    W: number,
    H: number,
    time: number,
    cx: number,
    cy: number,
    baseR: number
  ) => {
    const st = stateRef.current;
    const M = Math.round(Math.min(W, H) * 0.12);
    const out = audioOutRef.current;
    const impact = clamp(st.pulse, 0, 2.5);
    const subBass = clamp(out.subBass || 0, 0, 1);
    const bgExp = clamp(bgExposureRef.current, 0, 1);
    const bgScale = 1.02 + bgExp * 0.055 * (0.35 + impact * 0.65);

    if (bgImageRef.current) {
      renderBackgroundCanvas(W, H);
    }

    const smoke = ensureSmokeCanvas(W, H);
    const driftX = Math.sin(time * 0.16) * (W * 0.018);
    const driftY = Math.cos(time * 0.12) * (H * 0.011);

    // Base All-Black absoluta
    ctx.fillStyle = '#020307';
    ctx.fillRect(-M, -M, W + M * 2, H + M * 2);

    ctx.save();
    ctx.translate(cx, cy);
    ctx.scale(bgScale, bgScale);
    ctx.translate(-cx, -cy);

    // O slider bgDim (0 = mais visível, 0.95 = quase todo preto) controla estritamente a presença da imagem de fundo
    const userVis = clamp(1 - st.bgDim, 0.03, 1);

    if (bgCanvasRef.current) {
      // Anima suavemente a visibilidade entre repouso escuro e clareamento orgânico nos drops (sem estourar nem piscar)
      const restVis = userVis * (st.bgDim < 0.35 ? 0.36 : 0.18);
      const peakVis = userVis * 0.54 * bgExp;
      const imgAlpha = clamp(restVis + peakVis, 0.02, 0.78);

      ctx.save();
      ctx.globalAlpha = imgAlpha;
      ctx.drawImage(bgCanvasRef.current, -M, -M, W + M * 2, H + M * 2);
      ctx.restore();

      // Tinge a imagem escura no tom da paleta sem adicionar clarão branco
      ctx.save();
      ctx.globalCompositeOperation = 'multiply';
      ctx.globalAlpha = 0.62;
      ctx.fillStyle = getPaletteColor(0.32 + subBass * 0.18);
      ctx.fillRect(-M, -M, W + M * 2, H + M * 2);
      ctx.restore();

      // Eco radial sutil apenas nos drops pesados (nunca acumula camadas brancas)
      if (bgExp > 0.25 && userVis > 0.06 && (st.glow || impact > 0.25)) {
        ctx.save();
        ctx.translate(cx, cy);
        ctx.scale(1.045 + bgExp * 0.03, 1.045 + bgExp * 0.03);
        ctx.translate(-cx, -cy);
        ctx.globalCompositeOperation = 'lighter';
        ctx.globalAlpha = clamp(bgExp * userVis * 0.15, 0, 0.14);
        ctx.drawImage(bgCanvasRef.current, -M + driftX * 0.35, -M + driftY * 0.35, W + M * 2, H + M * 2);
        ctx.restore();
      }
    } else {
      const key = W + 'x' + H;
      if (!bgGradRef.current || bgGradRef.current.key !== key) {
        const g = ctx.createRadialGradient(W / 2, H * 0.44, 40, W / 2, H / 2, Math.max(W, H) * 0.78);
        g.addColorStop(0, '#09121e');
        g.addColorStop(0.52, '#04060b');
        g.addColorStop(1, '#020306');
        bgGradRef.current = { key, grad: g };
      }
      ctx.fillStyle = bgGradRef.current.grad;
      ctx.fillRect(-M, -M, W + M * 2, H + M * 2);
    }

    // Nebulosa atmosférica escura all-black animada suavemente por bgExp
    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    ctx.globalAlpha = clamp((bgImageRef.current ? 0.05 : 0.22) + bgExp * 0.24, 0.04, 0.32);
    ctx.drawImage(smoke, -M + driftX, -M + driftY, W + M * 2, H + M * 2);
    ctx.restore();

    // Véu de escurecimento all-black com transição animada (escurece suavemente entre batidas, nunca apaga/acende seco)
    const darkness = clamp(0.32 + st.bgDim * 0.58 - bgExp * 0.24 * userVis, 0.14, 0.96);
    ctx.fillStyle = `rgba(2,3,8,${darkness.toFixed(3)})`;
    ctx.fillRect(-M, -M, W + M * 2, H + M * 2);

    // Máscara suave escura atrás do centro para manter a logo e o anel recortados em destaque
    const cShadow = ensureCenterShadow();
    const shadowR = baseR * 2.55;
    ctx.save();
    ctx.globalAlpha = clamp(0.62 + bgExp * 0.22, 0.45, 0.9);
    ctx.drawImage(cShadow, cx - shadowR, cy - shadowR, shadowR * 2, shadowR * 2);
    ctx.restore();

    ctx.restore();
  };

  const drawAmbientGeometry = (
    ctx: CanvasRenderingContext2D,
    cx: number,
    cy: number,
    W: number,
    H: number,
    time: number
  ) => {
    const minDim = Math.min(W, H);
    const drive = clamp(levelsRef.current.ringDrive || 0, 0, 1);
    ctx.save();
    ctx.lineWidth = Math.max(1, minDim * 0.0015);
    const cs = clamp(stateRef.current.centerSize, 0.35, 1.7);
    for (let i = 0; i < AMBIENT_RINGS.length; i++) {
      const ring = AMBIENT_RINGS[i];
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

  const drawExpandingRings = (
    ctx: CanvasRenderingContext2D,
    cx: number,
    cy: number,
    R: number,
    W: number,
    H: number
  ) => {
    const out = audioOutRef.current;
    const rings = out.pulseRings;
    const limitR = Math.min(cx, cy, W - cx, H - cy) * 0.96;
    const minDim = Math.min(W, H);
    const subBoost = out.subBass * 0.18 + out.transient * 0.12;

    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    for (let i = 0; i < rings.length; i++) {
      const ring = rings[i];
      if (!ring.active) continue;
      const p = clamp(ring.age / ring.maxLife, 0, 1);
      const eased = 1 - Math.pow(1 - p, 2.2);
      const radius = R * 1.06 + eased * (limitR - R * 1.06) * (0.72 + ring.strength * 0.28 + subBoost);
      const alpha = (1 - p) * (0.28 + ring.strength * 0.32);
      if (alpha <= 0.01) continue;
      ctx.strokeStyle = getPaletteColor((ring.hueSeed + p * 0.35) % 1);
      ctx.globalAlpha = alpha;
      ctx.lineWidth = Math.max(1.2, minDim * 0.0032 * (1 - p * 0.6) * (0.7 + ring.strength * 0.6));
      ctx.beginPath();
      ctx.arc(cx, cy, radius, 0, Math.PI * 2);
      ctx.stroke();
    }
    ctx.restore();
  };

  const drawLogoShine = (ctx: CanvasRenderingContext2D, cx: number, cy: number, R: number, time: number) => {
    const p = (time - shineStartRef.current) / 0.48;
    if (p < 0 || p > 1) return;
    const env = Math.sin(Math.PI * p);
    const startX = cx - R * 1.55 + p * R * 3.1;
    const g = ctx.createLinearGradient(startX - R * 0.55, cy + R * 0.85, startX + R * 0.55, cy - R * 0.85);
    g.addColorStop(0, 'rgba(255,255,255,0)');
    g.addColorStop(0.42, `rgba(255,255,255,${(0.18 * env).toFixed(3)})`);
    g.addColorStop(0.5, `rgba(255,255,255,${(0.52 * env).toFixed(3)})`);
    g.addColorStop(0.58, `rgba(255,255,255,${(0.18 * env).toFixed(3)})`);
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
    const out = audioOutRef.current;
    const ringDrive = clamp(out.ringDrive || 0, 0, 1);
    const kickC = beatKickRef.current;
    const impact = clamp(st.pulse, 0, 2.5);
    const pulseR =
      R *
      clamp(
        0.85 + ringDrive * 0.21 * clamp(impact, 0.25, 1.8) + kickC * 0.13 * clamp(impact, 0, 1.7),
        0.65,
        1.45
      );
    const logoTilt =
      camTiltRef.current * 0.45 +
      kickC * Math.sin(time * 29.3) * 0.042 * clamp(impact, 0.2, 1.8);
    const chromaAmt = clamp((kickC * 0.72 + out.transient * 0.48 - 0.14) * (0.35 + impact * 0.65), 0, 1);

    if (lightweight) {
      const halo = ctx.createRadialGradient(cx, cy, pulseR * 0.4, cx, cy, pulseR * 2.4);
      halo.addColorStop(0, samplePalette(0.15 + out.mid * 0.3, 0.14 + ringDrive * 0.18));
      halo.addColorStop(1, 'rgba(0,0,0,0)');
      ctx.fillStyle = halo;
      ctx.beginPath();
      ctx.arc(cx, cy, pulseR * 2.4, 0, Math.PI * 2);
      ctx.fill();

      ctx.fillStyle = samplePalette(0.3 + out.mid * 0.3, 0.92);
      ctx.beginPath();
      ctx.arc(cx, cy, pulseR, 0, Math.PI * 2);
      ctx.fill();

      ctx.strokeStyle = samplePalette(0.35 + ringDrive * 0.3, 0.85);
      ctx.lineWidth = Math.max(2, pulseR * 0.038);
      ctx.beginPath();
      ctx.arc(cx, cy, pulseR + 2, 0, Math.PI * 2);
      ctx.stroke();
      return pulseR;
    }

    const halo = ctx.createRadialGradient(cx, cy, pulseR * 0.38, cx, cy, pulseR * 2.45);
    halo.addColorStop(
      0,
      samplePalette(0.18 + out.mid * 0.28, st.glow ? 0.18 + ringDrive * 0.22 + kickC * 0.12 : 0.1 + ringDrive * 0.12)
    );
    halo.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = halo;
    ctx.beginPath();
    ctx.arc(cx, cy, pulseR * 2.45, 0, Math.PI * 2);
    ctx.fill();

    if (bgAvatarCanvasRef.current) {
      ctx.save();
      ctx.beginPath();
      ctx.arc(cx, cy, pulseR, 0, Math.PI * 2);
      ctx.clip();
      ctx.translate(cx, cy);
      ctx.rotate(logoTilt);
      ctx.drawImage(bgAvatarCanvasRef.current, -pulseR, -pulseR, pulseR * 2, pulseR * 2);
      ctx.rotate(-logoTilt);
      ctx.translate(-cx, -cy);
      drawLogoShine(ctx, cx, cy, pulseR, time);
      if (kickC > 0.2) {
        ctx.fillStyle = samplePalette(0.25, kickC * 0.14);
        ctx.fillRect(cx - pulseR, cy - pulseR, pulseR * 2, pulseR * 2);
      }
      ctx.restore();
    } else {
      ctx.save();
      ctx.translate(cx, cy);
      ctx.rotate(logoTilt);
      const g = ctx.createRadialGradient(-pulseR * 0.3, -pulseR * 0.36, pulseR * 0.08, 0, 0, pulseR);
      g.addColorStop(0, getPaletteColor(0.5 + out.treble * 0.25));
      g.addColorStop(0.52, getPaletteColor(0.2 + out.mid * 0.35));
      g.addColorStop(1, 'rgba(4,8,18,0.96)');
      ctx.fillStyle = g;
      ctx.beginPath();
      ctx.arc(0, 0, pulseR, 0, Math.PI * 2);
      ctx.fill();

      // Emblema geométrico central para acompanhar a rotação e o brilho nos drops
      const er = pulseR * 0.44;
      ctx.strokeStyle = `rgba(255,255,255,${(0.45 + kickC * 0.45).toFixed(3)})`;
      ctx.lineWidth = Math.max(1.8, pulseR * 0.045);
      ctx.beginPath();
      ctx.moveTo(0, -er);
      ctx.lineTo(er * 0.86, er * 0.55);
      ctx.lineTo(-er * 0.86, er * 0.55);
      ctx.closePath();
      ctx.stroke();

      const core = ctx.createRadialGradient(0, 0, 0, 0, 0, pulseR * 0.58);
      core.addColorStop(0, `rgba(255,255,255,${(0.28 + kickC * 0.32).toFixed(3)})`);
      core.addColorStop(1, 'rgba(255,255,255,0)');
      ctx.fillStyle = core;
      ctx.beginPath();
      ctx.arc(0, 0, pulseR * 0.58, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();

      if (time - shineStartRef.current <= 0.48 && time - shineStartRef.current >= 0) {
        ctx.save();
        ctx.beginPath();
        ctx.arc(cx, cy, pulseR, 0, Math.PI * 2);
        ctx.clip();
        drawLogoShine(ctx, cx, cy, pulseR, time);
        ctx.restore();
      }
    }

    const borderW = Math.max(1.8, pulseR * 0.042);
    const borderCol = getPaletteColor(0.32 + ringDrive * 0.3);
    ctx.save();
    if (chromaAmt > 0.1) {
      const sp = pulseR * 0.032 * chromaAmt;
      ctx.globalCompositeOperation = 'lighter';
      ctx.lineWidth = borderW * 1.1;
      ctx.globalAlpha = 0.55 * chromaAmt;
      ctx.strokeStyle = '#00f5ff';
      ctx.beginPath();
      ctx.arc(cx - sp, cy - sp * 0.35, pulseR + 2, 0, Math.PI * 2);
      ctx.stroke();
      ctx.strokeStyle = '#ff1e6e';
      ctx.beginPath();
      ctx.arc(cx + sp, cy + sp * 0.35, pulseR + 2, 0, Math.PI * 2);
      ctx.stroke();
    }
    ctx.strokeStyle = borderCol;
    if (st.glow) {
      ctx.globalAlpha = 0.28 + kickC * 0.22;
      ctx.lineWidth = borderW * 3.2;
      ctx.beginPath();
      ctx.arc(cx, cy, pulseR + 2, 0, Math.PI * 2);
      ctx.stroke();
    }
    ctx.globalAlpha = 0.92;
    ctx.lineWidth = borderW;
    ctx.beginPath();
    ctx.arc(cx, cy, pulseR + 2, 0, Math.PI * 2);
    ctx.stroke();

    ctx.strokeStyle = '#ffffff';
    ctx.globalAlpha = 0.32 + kickC * 0.55;
    ctx.lineWidth = Math.max(1.1, borderW * 0.45);
    ctx.beginPath();
    ctx.arc(cx, cy, pulseR + 2, 0, Math.PI * 2);
    ctx.stroke();
    ctx.restore();

    const td = analyserInputRef.current.timeData;
    if (st.ring && td && (audioRef.current?.src || decodedRef.current || exportActiveRef.current)) {
      const N = 160;
      const rr = pulseR * 1.09;
      const vals = ringValsRef.current;
      for (let i = 0; i < N; i++) {
        let v = (td[Math.floor((i / N) * (td.length - 1))] - 128) / 128;
        v = Math.sign(v) * Math.max(0, Math.abs(v) - 0.05);
        vals[i] = v;
      }
      const smooth = smoothCircularInto(vals, N, 2);
      const amp = (rr * 0.16 * (0.25 + ringDrive * 1.1) * clamp(st.sensitivity, 0.4, 1.8)) / 1.2;
      ctx.save();
      ctx.strokeStyle = `rgba(255,255,255,${(0.32 + ringDrive * 0.35).toFixed(3)})`;
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      for (let i = 0; i <= N; i++) {
        const a = -Math.PI / 2 + (i / N) * Math.PI * 2;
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
    W: number,
    H: number,
    time: number
  ) => {
    const st = stateRef.current;
    const minDim = Math.min(W, H);
    const limitR = Math.min(cx, cy, W - cx, H - cy) * 0.96;
    const out = audioOutRef.current;
    const ringDrive = clamp(out.ringDrive || 0, 0, 1);
    const subBass = clamp(out.subBass || 0, 0, 1);
    const transient = clamp(out.transient || 0, 0, 1);
    const kick = beatKickRef.current;
    const impact = st.pulse;
    const N = 96;
    const radSrc = out.radialValues;
    const radCount = out.radialCount || 128;
    const dt = dtRef.current;
    const kAtt = 1 - Math.exp(-dt * 85);
    const kRel = 1 - Math.exp(-dt * 42);
    const points = pointsRef.current;

    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    ctx.lineJoin = 'miter';
    ctx.miterLimit = 14;
    ctx.lineCap = 'round';

    for (let r = 0; r < PERMANENT_RING_RADII.length; r++) {
      const cs = clamp(st.centerSize, 0.35, 1.7);
      const baseR = Math.min(minDim * PERMANENT_RING_RADII[r] * cs, limitR * 0.7);
      if (baseR < R * 1.45) continue;
      const rot = rotationRef.current * PERMANENT_RING_SPEEDS[r] + time * 0.045 * (r % 2 ? -1 : 1);
      const teethPhase = time * (0.9 + r * 0.35) * (r % 2 ? -1 : 1);
      const amp = minDim * 0.088 * (0.5 + impact * 0.45) * (0.65 + ringDrive * 0.55) * (0.45 + 0.55 * cs);
      const pulseR = 1 + (subBass * 0.02 + transient * 0.022 + kick * 0.022) * clamp(impact, 0, 1.6);
      const teethCount = PERMANENT_RING_TEETH[r];

      for (let i = 0; i < N; i++) {
        const fIdx = ((i / N) * radCount + r * (radCount / 4)) % radCount;
        const i0 = Math.floor(fIdx);
        const i1 = (i0 + 1) % radCount;
        const frac = fIdx - i0;
        const target = radSrc[i0] * (1 - frac) + radSrc[i1] * frac;

        const si = r * N + i;
        const prev = ringSmoothRef.current[si] || 0;
        const v = lerp(prev, target, target > prev ? kAtt : kRel);
        ringSmoothRef.current[si] = v;

        const spike = Math.pow(v, 1.25);
        const trR = clamp((target - (ringPrevRef.current[si] || 0)) * 2.2, 0, 1);
        ringPrevRef.current[si] = target;

        const theta = -Math.PI / 2 + (i / N) * Math.PI * 2;
        const a =
          rot +
          theta +
          Math.sin(theta * 3 + time * 1.8 + r * 2.1) * 0.008 * (1 + ringDrive * 1.4);
        const teeth = Math.pow(Math.abs(Math.sin((theta * teethCount) / 2 + teethPhase)), 3.2);
        const env = 0.25 + 0.75 * v;
        const dispN =
          spike * 0.85 * (0.8 + trR * 0.45) +
          teeth * env * (0.4 + transient * 0.75 + subBass * 0.45) -
          (1 - v) * 0.1;
        const rad = Math.max(baseR * pulseR + dispN * amp, 4);
        points[i].x = cx + Math.cos(a) * rad;
        points[i].y = cy + Math.sin(a) * rad;
      }

      const hue = (0.12 + r * 0.19 + ringDrive * 0.15) % 1;
      const col = getPaletteColor(hue);
      traceClosedSmoothPath(ctx, points, N, 0.18);
      ctx.strokeStyle = col;
      ctx.globalAlpha = 0.34 + kick * 0.14;
      ctx.lineWidth = clamp(minDim * 0.0022, 1, 2.5);
      ctx.stroke();

      ctx.beginPath();
      let hasStreaks = false;
      for (let i = 0; i < N; i++) {
        const si = r * N + i;
        const v = ringSmoothRef.current[si];
        if (v < 0.56) continue;
        const dx = points[i].x - cx;
        const dy = points[i].y - cy;
        const len = Math.hypot(dx, dy) || 1;
        const sl = minDim * 0.011 * v * (0.5 + kick);
        ctx.moveTo(points[i].x, points[i].y);
        ctx.lineTo(points[i].x + (dx / len) * sl, points[i].y + (dy / len) * sl);
        hasStreaks = true;
      }
      if (hasStreaks) {
        ctx.globalAlpha = 0.22;
        ctx.lineWidth = Math.max(1.1, minDim * 0.0018);
        ctx.stroke();
      }
    }

    ctx.restore();
  };

  const drawCircular = (
    ctx: CanvasRenderingContext2D,
    cx: number,
    cy: number,
    R: number,
    W: number,
    H: number,
    time: number
  ) => {
    const st = stateRef.current;
    const out = audioOutRef.current;
    const count = clamp(out.radialCount || Math.round(st.bars), 64, 180);

    const ringDrive = clamp(out.ringDrive || 0, 0, 1);
    const subBass = clamp(out.subBass || 0, 0, 1);
    const transient = clamp(out.transient || 0, 0, 1);
    const beat = clamp(out.beat || 0, 0, 1);
    const dropEnergy = clamp(out.dropEnergy || 0, 0, 1);
    const kick = beatKickRef.current;
    const impact = clamp(st.pulse, 0, 2.5);
    const bassKick = clamp((subBass * 0.55 + beat * 0.42 + kick * 0.3) * impact, 0, 1.45);

    const vals = out.radialValues;
    const trans = out.radialTransients;

    const guideR = R * 1.13;
    const limitR = Math.min(cx, cy, W - cx, H - cy) * 0.94;
    const baseR = guideR + bassKick * R * 0.15;
    // Sem batida -> anel bem fechado; em batidas fracas/médias/fortes -> picos proporcionais que recuam rápido
    const maxDisp = Math.max(R * 0.85, (limitR - baseR) * 0.96);
    const ampScale =
      clamp(0.14 + beat * 0.5 + subBass * 0.38 + dropEnergy * 0.25, 0.14, 1.25) *
      clamp(0.42 + impact * 0.58, 0.25, 1.85);
    const kickMain = clamp(Math.max(kick, transient, beat * 0.85), 0, 1);

    const points = pointsRef.current;
    for (let i = 0; i < count; i++) {
      const disp =
        0.74 * vals[i] +
        0.13 * vals[(i - 1 + count) % count] +
        0.13 * vals[(i + 1) % count];
      // Alinhado ao topo (-PI/2) em correspondência exata com computeAudioFrame
      const alpha = (i / count) * Math.PI * 2;
      const theta = -Math.PI / 2 + alpha;
      const a =
        rotationRef.current * 0.45 +
        theta +
        Math.sin(alpha * 3) * 0.008 * (0.4 + ringDrive);
      const teeth = Math.pow(Math.abs(Math.sin(alpha * 6 + time * 0.35)), 3.0);
      const env = Math.max(0, disp - 0.01) * 1.02;
      const starDisp =
        disp * 1.18 * (0.76 + trans[i] * 0.54) +
        teeth * env * (0.28 + kickMain * 0.72 + subBass * 0.35);
      const rawRad = baseR + starDisp * maxDisp * ampScale;
      // Compressão suave perto da borda para evitar cortes abruptos nos picos extremos
      const rad = rawRad > limitR ? limitR + (rawRad - limitR) * 0.18 : Math.max(rawRad, 4);
      points[i].x = cx + Math.cos(a) * rad;
      points[i].y = cy + Math.sin(a) * rad;
    }

    ctx.save();
    ctx.lineJoin = 'round';
    ctx.lineCap = 'round';

    // Preenchimento escuro sutil dentro do contorno para manter o centro destacado sobre explosões de luz
    traceClosedSmoothPath(ctx, points, count, 0.22);
    ctx.fillStyle = `rgba(2,4,10,${(0.28 + dropEnergy * 0.28).toFixed(3)})`;
    ctx.fill();

    // Anel guia sutil
    ctx.strokeStyle = getPaletteColor(0.28);
    ctx.globalAlpha = 0.16 + kick * 0.1;
    ctx.lineWidth = 1.4;
    ctx.beginPath();
    ctx.arc(cx, cy, guideR, 0, Math.PI * 2);
    ctx.stroke();

    ctx.globalCompositeOperation = 'lighter';

    // Split cromático RGB (Cyan / Magenta) durante batidas e drops pesados
    const chroma = clamp((kick * 0.74 + transient * 0.48 - 0.14) * (0.35 + impact * 0.65), 0, 1);
    if (chroma > 0.08) {
      const splitPx = Math.min(W, H) * 0.011 * chroma;
      const coreW = Math.max(2.2, R * 0.042 * (1 + kick * 0.35));

      ctx.save();
      ctx.translate(-splitPx, -splitPx * 0.35);
      traceClosedSmoothPath(ctx, points, count, 0.22);
      ctx.strokeStyle = '#00f5ff';
      ctx.globalAlpha = 0.58 * chroma;
      ctx.lineWidth = coreW * 1.15;
      ctx.stroke();
      ctx.restore();

      ctx.save();
      ctx.translate(splitPx, splitPx * 0.35);
      traceClosedSmoothPath(ctx, points, count, 0.22);
      ctx.strokeStyle = '#ff1e6e';
      ctx.globalAlpha = 0.52 * chroma;
      ctx.lineWidth = coreW * 1.15;
      ctx.stroke();
      ctx.restore();
    }

    // Eco interior sutil
    ctx.save();
    ctx.translate(cx, cy);
    ctx.scale(0.92, 0.92);
    ctx.translate(-cx, -cy);
    traceClosedSmoothPath(ctx, points, count, 0.22);
    ctx.strokeStyle = getPaletteColor(0.45);
    ctx.globalAlpha = 0.2 + dropEnergy * 0.12;
    ctx.lineWidth = 1.5;
    ctx.stroke();
    ctx.restore();

    const grad = ctx.createLinearGradient(cx - limitR, cy - limitR, cx + limitR, cy + limitR);
    for (let i = 0; i < CIRCULAR_GRAD_STOPS.length; i++) {
      grad.addColorStop(i / 3, getPaletteColor(CIRCULAR_GRAD_STOPS[i]));
    }

    // Aura neon em camadas (sem shadowBlur para máxima velocidade de exportação)
    if (st.glow) {
      traceClosedSmoothPath(ctx, points, count, 0.22);
      ctx.strokeStyle = grad;
      ctx.globalAlpha = 0.18 + kick * 0.14;
      ctx.lineWidth = Math.max(8, R * 0.15);
      ctx.stroke();

      ctx.globalAlpha = 0.38 + kick * 0.2;
      ctx.lineWidth = Math.max(4, R * 0.08);
      ctx.stroke();
    }

    // Traço principal da paleta
    traceClosedSmoothPath(ctx, points, count, 0.22);
    ctx.strokeStyle = grad;
    ctx.globalAlpha = 0.88 + out.level * 0.12;
    ctx.lineWidth = Math.max(2.4, R * 0.044 * (1 + kick * 0.25));
    ctx.stroke();

    // Núcleo branco intenso (assinatura neon de alto impacto)
    traceClosedSmoothPath(ctx, points, count, 0.22);
    ctx.strokeStyle = '#ffffff';
    ctx.globalAlpha = 0.45 + clamp(bassKick, 0, 1) * 0.45;
    ctx.lineWidth = Math.max(1.4, R * 0.022 * (1 + kick * 0.35));
    ctx.stroke();

    // Raios radiais rápidos nos picos mais intensos
    const minDim = Math.min(W, H);
    for (let i = 0; i < count; i++) {
      if (trans[i] < 0.26 || vals[i] < 0.34) continue;
      const dx = points[i].x - cx;
      const dy = points[i].y - cy;
      const len = Math.hypot(dx, dy) || 1;
      const sl = minDim * 0.024 * (0.5 + trans[i]) * (0.5 + vals[i]);
      ctx.strokeStyle = getPaletteColor(((i / count) * 0.8 + 0.1) % 1);
      ctx.globalAlpha = 0.55 * trans[i];
      ctx.lineWidth = 1.2 + 2.1 * trans[i];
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

  const drawTriangular = (
    ctx: CanvasRenderingContext2D,
    cx: number,
    cy: number,
    R: number,
    W: number,
    H: number,
    time: number
  ) => {
    const st = stateRef.current;
    const count = st.bars;
    const minDim = Math.min(W, H);
    const maxLen = minDim * 0.16;
    const availR = Math.min(cx, cy, W - cx, H - cy) * 0.92;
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
    for (let i = 0; i < verts.length; i++) {
      if (i === 0) ctx.moveTo(verts[i].x, verts[i].y);
      else ctx.lineTo(verts[i].x, verts[i].y);
    }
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

  const drawVertical = (ctx: CanvasRenderingContext2D, W: number, H: number, time: number) => {
    const st = stateRef.current;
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

  // ---- Partículas (coordenadas normalizadas 0..1; física separada do desenho) ----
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
    size: number,
    layer = 0
  ) => {
    p.active = true;
    p.x = x;
    p.y = y;
    p.vx = vx;
    p.vy = vy;
    p.life = 0;
    p.max = max;
    p.size = size;
    p.layer = layer;
    p.z = layer === 1 ? 1.25 + rngRef.current() * 1.15 : 0.28 + rngRef.current() * 0.72;
    p.rot = rngRef.current() * Math.PI * 2;
    p.vr = (rngRef.current() - 0.5) * (layer === 1 ? 1.6 : 2.6);
    p.kind = Math.floor(rngRef.current() * 3);
    p.seed = rngRef.current();
    p.t = rngRef.current();
  };

  const spawnAmbientParticle = (st: VisualStateSnapshot, forceForeground = false) => {
    const p = allocParticle();
    if (!p) return;
    if (forceForeground) {
      const fromLeft = rngRef.current() < 0.5;
      const startX = fromLeft ? -0.14 : 1.14;
      const startY = 0.08 + rngRef.current() * 0.84;
      const speedX = (fromLeft ? 1 : -1) * (140 + rngRef.current() * 260);
      const speedY = (rngRef.current() - 0.5) * 90;
      const fgSize =
        st.particleStyle === 'leaves'
          ? 24 + rngRef.current() * 36
          : st.particleStyle === 'geometric'
            ? 16 + rngRef.current() * 24
            : 18 + rngRef.current() * 32;
      initParticle(p, startX, startY, speedX, speedY, 3.2 + rngRef.current() * 3.8, fgSize, 1);
      return;
    }
    const sizeBase =
      st.particleStyle === 'sparks'
        ? 1.1 + rngRef.current() * 1.9
        : st.particleStyle === 'leaves'
          ? 2.8 + rngRef.current() * 4.2
          : 2.3 + rngRef.current() * 3.8;
    initParticle(
      p,
      rngRef.current(),
      rngRef.current(),
      (rngRef.current() - 0.5) * 32,
      (rngRef.current() - 0.5) * 24,
      5.5 + rngRef.current() * 8.5,
      sizeBase,
      0
    );
  };

  const spawnBurst = (time: number) => {
    const st = stateRef.current;
    if (!st.particles) return;
    const cyNorm = st.mode === 'vertical' ? 0.36 : 0.5;
    const react = st.particleReactivity;
    const n = Math.round(5 + 16 * react);
    for (let i = 0; i < n; i++) {
      const p = allocParticle();
      if (!p) return;
      const a = rngRef.current() * Math.PI * 2;
      const sp = (80 + rngRef.current() * 280) * (0.4 + react * 0.8);
      const sizeBase =
        st.particleStyle === 'sparks'
          ? 1.1 + rngRef.current() * 2.4
          : st.particleStyle === 'leaves'
            ? 2.8 + rngRef.current() * 4.2
            : 2.4 + rngRef.current() * 4;
      initParticle(p, 0.5, cyNorm, Math.cos(a) * sp, Math.sin(a) * sp, 0.8 + rngRef.current() * 1.4, sizeBase, 0);
    }
    // Dispara ocasionalmente um flash/folha luminosa em primeiro plano na batida
    if (react > 0.2 && rngRef.current() < 0.55) {
      spawnAmbientParticle(st, true);
    }
    void time;
  };

  const updateParticles = (dt: number, time: number) => {
    const st = stateRef.current;
    if (!st.particles || st.particleCount <= 0) return;
    const kick = beatKickRef.current;
    const react = st.particleReactivity;
    const gust = kick * react;
    const pool = particlesRef.current;
    const cyNorm = st.mode === 'vertical' ? 0.36 : 0.5;

    let bgActive = 0;
    let fgActive = 0;
    for (let i = 0; i < pool.length; i++) {
      if (!pool[i].active) continue;
      if (pool[i].layer === 1) fgActive++;
      else bgActive++;
    }
    const totalBudget = Math.max(8, Math.round(st.particleCount * 0.65));
    const fgTarget = clamp(Math.round(totalBudget * 0.14), 4, 22);
    const bgTarget = Math.max(0, totalBudget - fgTarget);
    let needBg = bgTarget - bgActive;
    while (needBg-- > 0) spawnAmbientParticle(st, false);
    let needFg = fgTarget - fgActive;
    while (needFg-- > 0) spawnAmbientParticle(st, true);

    const drag0 = Math.exp(-dt * 0.72);
    const maxSp = 90 + gust * 720;
    const maxSp2 = maxSp * maxSp;

    for (let i = 0; i < pool.length; i++) {
      const p = pool[i];
      if (!p.active) continue;
      p.life += dt;
      if (p.life >= p.max) {
        p.active = false;
        continue;
      }

      if (p.layer === 1) {
        // Partículas de primeiro plano (bokeh / flashes / folhas à frente da câmara)
        const boost = 1 + gust * 1.85;
        const waveY = Math.sin(time * 2.2 + p.seed * 14) * 55;
        p.x += (p.vx * boost * dt) / 1080;
        p.y += ((p.vy + waveY) * boost * dt) / 1920;
        p.rot += p.vr * dt * (1 + gust * 1.4);
        if (p.x < -0.25 || p.x > 1.25 || p.y < -0.25 || p.y > 1.25) {
          p.active = false;
        }
        continue;
      }

      const dx = (p.x - 0.5) * 1080;
      const dy = (p.y - cyNorm) * 1920;
      const dist = Math.hypot(dx, dy) || 1;
      const ux = dx / dist;
      const uy = dy / dist;
      let ax =
        Math.sin(time * 0.45 + p.seed * 6.28) * 12 +
        Math.sin(time * 1.7 + p.y * 7.68 + p.seed * 9) * 16 * (0.4 + gust * 1.7);
      let ay = Math.cos(time * 0.36 + p.seed * 4.2) * 10;
      ax += ux * gust * 760 * p.z + Math.sin(time * 9 + p.seed * 21) * gust * 260;
      ay += uy * gust * 760 * p.z + Math.cos(time * 7.7 + p.seed * 17) * gust * 260;
      if (st.particleStyle === 'leaves') ay += 34 * p.z;
      else if (st.particleStyle === 'sparks') ay -= 14 * (0.6 + p.z * 0.5);
      else ay += 8;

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

      const m = 0.03;
      if (p.x < -m) p.x = 1 + m;
      else if (p.x > 1 + m) p.x = -m;
      if (p.y < -m) p.y = 1 + m;
      else if (p.y > 1 + m) p.y = -m;
    }
  };

  const drawParticleField = (ctx: CanvasRenderingContext2D, W: number, H: number, time: number) => {
    const st = stateRef.current;
    if (!st.particles || st.particleCount <= 0) return;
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
      if (!p.active || p.layer !== 0) continue;

      const px = p.x * W + parX * (0.2 + p.z * 0.65);
      const py = p.y * H + parY * (0.2 + p.z * 0.65);
      const fade = clamp(Math.min(p.life / 0.35, (p.max - p.life) / 0.8, 1), 0, 1);
      const alpha = clamp(fade * (0.26 + 0.74 * p.z) * (0.6 + gust * 0.7), 0, 1);
      const size = p.size * (0.38 + p.z * 0.92) * scale;
      const col = getPaletteColor(p.t);

      if (st.particleStyle === 'leaves') {
        ctx.save();
        ctx.translate(px, py);
        ctx.rotate(p.rot + Math.sin(time * 2 + p.seed * 12) * 0.35);
        ctx.fillStyle = col;
        ctx.globalAlpha = alpha * 0.85;
        ctx.beginPath();
        ctx.ellipse(0, 0, size * 1.55, size * 0.7, 0, 0, Math.PI * 2);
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
        // Faíscas alongadas no sentido do movimento (como faúlhas cinematográficas em alta velocidade)
        const speed = Math.hypot(p.vx, p.vy);
        const ang = speed > 4 ? Math.atan2(p.vy, p.vx) : p.rot;
        const streak = clamp(size * (1.8 + (speed / 90) * (1.2 + gust * 1.5)), size * 1.4, size * 6.5);
        const thickness = Math.max(0.8, size * 0.65);

        ctx.save();
        ctx.translate(px, py);
        ctx.rotate(ang);
        ctx.fillStyle = p.kind === 0 ? '#ffffff' : col;
        ctx.globalAlpha = alpha;
        ctx.beginPath();
        ctx.ellipse(0, 0, streak, thickness, 0, 0, Math.PI * 2);
        ctx.fill();
        ctx.restore();
      }
    }

    ctx.restore();
  };

  // Camada frontal: flashes de luz, bokeh desfocado e folhas luminosas passando à frente da câmara
  const drawForegroundParticles = (ctx: CanvasRenderingContext2D, W: number, H: number, time: number) => {
    const st = stateRef.current;
    if (!st.particles || st.particleCount <= 0) return;
    ensureParticleSprites();
    const bokehSprite = bokehSpriteRef.current;
    const leafSprite = leafSpriteRef.current;
    if (!bokehSprite || !leafSprite) return;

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
      if (!p.active || p.layer !== 1) continue;

      const px = p.x * W + parX * (0.95 + p.z * 0.72);
      const py = p.y * H + parY * (0.95 + p.z * 0.72);
      const fade = clamp(Math.min(p.life / 0.28, (p.max - p.life) / 0.45, 1), 0, 1);
      const alpha = clamp(fade * (0.24 + gust * 0.42), 0, 0.75);
      if (alpha <= 0.015) continue;

      const dirAngle = Math.atan2(p.vy, p.vx);
      const s = p.size * p.z * scale;
      ctx.save();
      ctx.translate(px, py);
      if (st.particleStyle === 'leaves' || p.kind === 1) {
        ctx.rotate(dirAngle + Math.sin(time * 2.1 + p.seed * 8) * 0.25);
        ctx.globalAlpha = alpha * 0.85;
        const lw = s * 4.2;
        const lh = s * 2.1;
        ctx.drawImage(leafSprite, -lw * 0.5, -lh * 0.5, lw, lh);
      } else {
        ctx.rotate(dirAngle);
        ctx.globalAlpha = alpha * 0.78;
        const stretch = 2.6 + gust * 1.9;
        const bw = s * stretch * 1.6;
        const bh = s * 1.5;
        ctx.drawImage(bokehSprite, -bw * 0.5, -bh * 0.5, bw, bh);
      }
      ctx.restore();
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
    const hasAudio = Boolean(audio?.src || decodedRef.current || exportActiveRef.current);
    const elapsed = exportActiveRef.current
      ? Math.max(0, virtualTimeRef.current)
      : hasAudio
        ? Math.max(0, audio?.currentTime || virtualTimeRef.current || 0)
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
    const stops = timerStopsRef.current;
    stops[0].off = 0;
    stops[0].col = getPaletteColor((phase + 0.05) % 1);
    stops[1].off = 0.5;
    stops[1].col = getPaletteColor((phase + 0.5) % 1);
    stops[2].off = 1;
    stops[2].col = getPaletteColor((phase + 0.92) % 1);
    let stopCount = 3;
    if (shineAt >= 0 && shineEnv > 0.01) {
      const p0 = clamp(shineAt - 0.16, 0, 1);
      const p1 = clamp(shineAt, 0, 1);
      const p2 = clamp(shineAt + 0.16, 0, 1);
      stops[3].off = p0;
      stops[3].col = getPaletteColor((phase + 0.05 + p0 * 0.87) % 1);
      stops[4].off = p1;
      stops[4].col = `rgba(255,255,255,${(0.25 + shineEnv * 0.75).toFixed(3)})`;
      stops[5].off = p2;
      stops[5].col = getPaletteColor((phase + 0.05 + p2 * 0.87) % 1);
      stopCount = 6;
    }
    // Insertion sort in-place em no máximo 6 elementos (zero alocações)
    for (let i = 1; i < stopCount; i++) {
      const keyOff = stops[i].off;
      const keyCol = stops[i].col;
      let j = i - 1;
      while (j >= 0 && stops[j].off > keyOff) {
        stops[j + 1].off = stops[j].off;
        stops[j + 1].col = stops[j].col;
        j--;
      }
      stops[j + 1].off = keyOff;
      stops[j + 1].col = keyCol;
    }

    const tg = ctx.createLinearGradient(-textW / 2, 0, textW / 2, 0);
    for (let i = 0; i < stopCount; i++) tg.addColorStop(stops[i].off, stops[i].col);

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

  const registerBeatHit = (time: number, strength = 1) => {
    const str = clamp(strength, 0.18, 1);
    beatKickRef.current = Math.max(beatKickRef.current, str);
    lastHitRef.current = time;
    beatCutStartRef.current = time;
    shineStartRef.current = time;
    spawnBurst(time);
  };

  const updateBeatEvents = (time: number, allowSynth: boolean) => {
    const out = audioOutRef.current;
    if (time < lastHitRef.current) lastHitRef.current = time - 0.15;

    if (allowSynth) {
      const b = out.beat || 0;
      if (b > 0.55 && prevDemoBeatHitRef.current <= 0.55 && time - lastHitRef.current > 0.15) {
        registerBeatHit(time, b);
      }
      prevDemoBeatHitRef.current = b;
    } else {
      const tr = out.transient || 0;
      const strength = clamp(tr * 0.72 + (out.subBass || 0) * 0.42, 0, 1);
      if (
        tr > 0.15 &&
        (tr - prevTransientHitRef.current > 0.022 || (out.subBass || 0) > 0.42) &&
        time - lastHitRef.current > 0.13
      ) {
        registerBeatHit(time, strength);
      }
      prevTransientHitRef.current = tr;
    }
  };

  const resetSim = () => {
    resetAudioEngineState(audioEngineStateRef.current, audioOutRef.current);
    rotationRef.current = 0;
    camZoomRef.current = 1;
    camTiltRef.current = 0;
    parXRef.current = 0;
    parYRef.current = 0;
    parCalmRef.current = 1;
    beatKickRef.current = 0;
    bgExposureRef.current = 0;
    lastHitRef.current = -9;
    beatCutStartRef.current = -9;
    shineStartRef.current = -9;
    prevTransientHitRef.current = 0;
    prevDemoBeatHitRef.current = 0;
    levelsRef.current.bass = 0;
    levelsRef.current.sub = 0;
    levelsRef.current.subBass = 0;
    levelsRef.current.mid = 0;
    levelsRef.current.midHigh = 0;
    levelsRef.current.high = 0;
    levelsRef.current.treble = 0;
    levelsRef.current.level = 0;
    levelsRef.current.beat = 0;
    levelsRef.current.ringDrive = 0;
    levelsRef.current.transient = 0;
    levelsRef.current.dropEnergy = 0;
    barSmoothRef.current.fill(0);
    ringSmoothRef.current.fill(0);
    ringPrevRef.current.fill(0);
    exportSmoothFloatRef.current.fill(0);
    exportSmoothBytesRef.current.fill(0);
    for (const pt of particlesRef.current) pt.active = false;
    particleCursorRef.current = 0;
    lastPausedKeyRef.current = null;
    rngRef.current = mulberry32(1337);
  };

  const syncLevelsFromOutput = (out: AudioFrameOutput) => {
    const lv = levelsRef.current;
    lv.bass = out.bass;
    lv.sub = out.sub;
    lv.subBass = out.subBass;
    lv.mid = out.mid;
    lv.midHigh = out.midHigh;
    lv.high = out.high;
    lv.treble = out.treble;
    lv.level = out.level;
    lv.beat = out.beat;
    lv.ringDrive = out.ringDrive;
    lv.transient = out.transient;
    lv.dropEnergy = out.dropEnergy;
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

  const fillPcmAnalyserBuffers = (
    mono: Float32Array,
    sr: number,
    timeSec: number,
    dtSmooth: number,
    initSmooth: boolean,
    rawBuf: Uint8Array,
    smoothFloatBuf: Float32Array,
    smoothBytesOut: Uint8Array,
    timeBytesOut: Uint8Array
  ) => {
    const centerSample = Math.floor(timeSec * sr);
    computeFrameBytes(mono, centerSample, rawBuf);
    if (initSmooth) {
      smoothFloatBuf.set(rawBuf);
    } else {
      const alpha = 1 - Math.pow(AUDIO_SMOOTHING_TIME_CONSTANT, Math.max(0.001, dtSmooth) * 60);
      for (let k = 0; k < AUDIO_BIN_COUNT; k++) {
        smoothFloatBuf[k] += (rawBuf[k] - smoothFloatBuf[k]) * alpha;
      }
    }
    for (let k = 0; k < AUDIO_BIN_COUNT; k++) {
      smoothBytesOut[k] = clamp(Math.round(smoothFloatBuf[k]), 0, 255);
    }
    const tdStart = centerSample - (AUDIO_FFT_SIZE >> 1);
    for (let i = 0; i < timeBytesOut.length; i++) {
      const idx = tdStart + i;
      const sv = idx >= 0 && idx < mono.length ? mono[idx] : 0;
      timeBytesOut[i] = clamp(128 + sv * 120, 0, 255);
    }
  };

  const postStep = (
    dt: number,
    time: number,
    mediaDt: number,
    hasReal: boolean,
    targetCanvas?: HTMLCanvasElement | null
  ) => {
    const st = stateRef.current;
    const canvas = targetCanvas ?? canvasRef.current;
    const minDim = canvas ? Math.min(canvas.width, canvas.height) : 540;
    const parScale = minDim / 1080;

    beatKickRef.current *= Math.exp(-dt * 14.5);
    updateBeatEvents(time, !hasReal);
    rotationRef.current += mediaDt * 0.22 * st.rotationSpeed * (0.35 + levelsRef.current.level);

    const impact = clamp(st.pulse, 0, 2.5);
    const out = audioOutRef.current;
    const beatLvl = clamp(out.beat || 0, 0, 1);
    const subBass = clamp(out.subBass || 0, 0, 1);
    const kick = beatKickRef.current;
    const punchAge = time - beatCutStartRef.current;
    const punch = punchAge >= 0 && punchAge < 0.18 ? (1 - punchAge / 0.18) * kick : 0;

    // Envelope suave da exposição do fundo: sobe orgânico nas batidas e escurece com animação contínua no recuo
    const bgTarget = clamp(
      (subBass * 0.52 + (out.dropEnergy || 0) * 0.34 + kick * 0.38) * clamp(0.35 + impact * 0.65, 0.25, 1.35),
      0,
      1
    );
    const bgRate = bgTarget > bgExposureRef.current ? 12.0 : 2.8;
    bgExposureRef.current = lerp(bgExposureRef.current, bgTarget, 1 - Math.exp(-dt * bgRate));

    // Zoom cinematográfico da câmara: respiro leve nas pausas e soco visível nos drops
    const camTarget =
      1.012 +
      beatLvl * 0.048 * impact +
      subBass * 0.032 * impact +
      kick * 0.04 * impact +
      punch * 0.022 * (0.4 + impact * 0.6);
    camZoomRef.current = lerp(
      camZoomRef.current,
      camTarget,
      1 - Math.exp(-dt * (camTarget > camZoomRef.current ? 24 : 9.5))
    );

    // Inclinação flutuante + solavanco angular nas batidas
    const tiltTarget =
      (Math.sin(time * 0.58) * 0.018 + Math.cos(time * 0.27 + 0.8) * 0.012) * (0.45 + 0.55 * clamp(impact, 0.3, 1.5)) +
      kick * Math.sin(time * 23.7) * 0.024 * impact;
    camTiltRef.current = lerp(camTiltRef.current, tiltTarget, 1 - Math.exp(-dt * 7.5));

    // Movimento orgânico de paralaxe de câmara contínua por toda a cena
    const intensity = clamp(beatLvl * 0.68 + clamp(out.ringDrive || 0, 0, 1) * 0.32, 0, 1);
    parCalmRef.current = lerp(parCalmRef.current, 1 - intensity * 0.35, 1 - Math.exp(-dt * 2.5));
    const swayGain = (0.4 + 0.6 * parCalmRef.current) * (0.45 + 0.55 * clamp(impact, 0.2, 1.8));
    const ampX = 56 * swayGain * parScale;
    const ampY = 44 * swayGain * parScale;
    const parTargetX = clamp(
      ampX * (Math.sin(time * 0.62) * 0.72 + Math.sin(time * 0.24 + 1.3) * 0.48) +
        kick * impact * 14 * parScale * Math.sin(time * 13.7),
      -96 * parScale,
      96 * parScale
    );
    const parTargetY = clamp(
      ampY * (Math.cos(time * 0.51) * 0.72 + Math.cos(time * 0.19 + 0.6) * 0.48) +
        kick * impact * 12 * parScale * Math.cos(time * 11.3),
      -88 * parScale,
      88 * parScale
    );
    const parK = 1 - Math.exp(-dt * 5.2);
    parXRef.current = lerp(parXRef.current, parTargetX, parK);
    parYRef.current = lerp(parYRef.current, parTargetY, parK);

    updateParticles(dt, time);
  };

  const stepAudioAndSim = (
    dt: number,
    timeSec: number,
    analyserData: AnalyserDataInput | null,
    targetCanvas?: HTMLCanvasElement | null
  ) => {
    const st = stateRef.current;
    const out = computeAudioFrame(timeSec, analyserData, {
      state: audioEngineStateRef.current,
      dt,
      sensitivity: st.sensitivity,
      radialCount: st.bars,
      out: audioOutRef.current,
    });
    syncLevelsFromOutput(out);
    postStep(dt, timeSec, dt, analyserData !== null, targetCanvas);
  };

  const drawFrameTo = (canvas: HTMLCanvasElement, ctx: CanvasRenderingContext2D, time: number) => {
    const st = stateRef.current;
    const W = canvas.width;
    const H = canvas.height;
    const vertical = st.mode === 'vertical';
    const cx = W / 2;
    const cy = vertical ? H * 0.36 : H / 2;
    const baseR = Math.min(W, H) * (vertical ? 0.17 : 0.21) * st.centerSize;

    const impact = clamp(st.pulse, 0, 2.5);
    const out = audioOutRef.current;
    const beatLvl = clamp(out.beat || 0, 0, 1);
    const kick = beatKickRef.current;

    // Vibração de câmara brutal sincronizada aos kicks/transients
    const shakeAmp = Math.min(W, H) * 0.0085 * clamp(kick * 0.72 + beatLvl * 0.38, 0, 1.2) * (0.25 + impact * 0.75);
    const shX = shakeAmp * Math.sin(time * 43.7) + shakeAmp * 0.55 * Math.sin(time * 67.3);
    const shY = shakeAmp * Math.cos(time * 38.1) + shakeAmp * 0.55 * Math.sin(time * 59.7);
    const camRot = camTiltRef.current;
    const px = parXRef.current;
    const py = parYRef.current;

    ctx.fillStyle = '#020308';
    ctx.fillRect(0, 0, W, H);
    ctx.save();
    ctx.translate(cx + shX, cy + shY);
    ctx.rotate(camRot);
    ctx.scale(camZoomRef.current, camZoomRef.current);
    ctx.translate(-cx, -cy);

    // 1) Fundo distante (paralaxe suave) + iluminação dinâmica + radial zoom-blur
    ctx.save();
    ctx.translate(px * 0.26, py * 0.26);
    drawBackground(ctx, W, H, time, cx, cy, baseR);
    ctx.restore();

    // 2) Geometria ambiente e anéis expansivos em profundidade intermediária
    ctx.save();
    ctx.translate(px * 0.52, py * 0.52);
    drawAmbientGeometry(ctx, cx, cy, W, H, time);
    ctx.restore();

    // 3) Campo de partículas atmosféricas atrás do anel principal
    drawParticleField(ctx, W, H, time);

    ctx.save();
    ctx.translate(px * 0.85, py * 0.85);
    drawExpandingRings(ctx, cx, cy, baseR, W, H);
    ctx.restore();

    // 4) Espectro e logo central ancorados com paralaxe principal
    ctx.save();
    ctx.translate(px * 0.96, py * 0.96);
    drawPermanentRings(ctx, cx, cy, baseR, W, H, time);
    if (st.mode === 'circular') drawCircular(ctx, cx, cy, baseR, W, H, time);
    else if (st.mode === 'triangular') drawTriangular(ctx, cx, cy, baseR, W, H, time);
    else drawVertical(ctx, W, H, time);

    drawCenter(ctx, cx, cy, baseR, time, vertical);
    ctx.restore();

    // 5) Flashes de luz, bokeh desfocado e folhas luminosas em primeiro plano frente à câmara
    drawForegroundParticles(ctx, W, H, time);

    // 6) Cronómetro preservado em posição e formato
    drawTimer(ctx, W, H, time, shX, shY);

    ctx.restore();

    const vkey = W + 'x' + H;
    if (!vignetteRef.current || vignetteRef.current.key !== vkey) {
      const vw = Math.max(135, Math.round(W / 4));
      const vh = Math.max(240, Math.round(H / 4));
      const vc = document.createElement('canvas');
      vc.width = vw;
      vc.height = vh;
      const vctx = vc.getContext('2d');
      if (vctx) {
        const vg = vctx.createRadialGradient(vw / 2, vh / 2, Math.min(vw, vh) * 0.4, vw / 2, vh / 2, Math.max(vw, vh) * 0.78);
        vg.addColorStop(0, 'rgba(0,0,0,0)');
        vg.addColorStop(1, 'rgba(0,0,0,0.48)');
        vctx.fillStyle = vg;
        vctx.fillRect(0, 0, vw, vh);
      }
      vignetteRef.current = { key: vkey, canvas: vc };
    }
    ctx.drawImage(vignetteRef.current.canvas, 0, 0, W, H);
  };

  const drawFrame = (time: number) => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d', { alpha: false });
    if (!ctx) return;
    drawFrameTo(canvas, ctx, time);
  };

  const frameInner = (ts: number) => {
    animationRef.current = requestAnimationFrame((t2) => frameInner(t2));
    if (exportActiveRef.current || previewPausedRef.current) return;
    if (ts - lastDrawTsRef.current < 15.5) return;
    lastDrawTsRef.current = ts;

    const rawDt = (ts - lastTsRef.current) / 1000;
    const dt = Math.min(Math.max(rawDt, 0), 0.05);
    lastTsRef.current = ts;
    dtRef.current = dt || SIM_H;

    const audio = audioRef.current;
    const dec = decodedRef.current;
    const analyser = analyserRef.current;
    const hasAudio = Boolean(audio?.src);
    const playing = Boolean(audio && hasAudio && !audio.paused && !audio.ended);

    if (playing && analyser) {
      // Modo ao vivo: lê do AnalyserNode (fftSize = 2048, smoothingTimeConstant = 0.55)
      analyser.getByteFrequencyData(freqDataRef.current);
      analyser.getByteTimeDomainData(timeDataRef.current);
      const actx = actxRef.current;
      const sr = actx?.sampleRate || 48000;
      const lat = actx ? clamp((actx.outputLatency || 0) + (actx.baseLatency || 0), 0, 0.05) : 0;
      const mediaT = Math.max(0, (audio!.currentTime || 0) - lat);
      activeSrRef.current = sr;
      virtualTimeRef.current = mediaT;

      const ai = analyserInputRef.current;
      ai.freqData = freqDataRef.current;
      ai.timeData = timeDataRef.current;
      ai.sampleRate = sr;
      ai.fftSize = analyser.fftSize;

      stepAudioAndSim(dt || SIM_H, mediaT, ai);
      drawFrame(mediaT);
      lastPausedKeyRef.current = null;
    } else if (hasAudio && dec) {
      // Áudio pausado / seek: avalia exatamente no instante audio.currentTime via PCM
      const mediaT = Math.max(0, audio?.currentTime || 0);
      const st = stateRef.current;
      const key =
        mediaT.toFixed(3) +
        '|' +
        (canvasRef.current?.width || 0) +
        'x' +
        (canvasRef.current?.height || 0) +
        '|' +
        (imageUrlRef.current || '') +
        '|' +
        JSON.stringify(st);
      if (key !== lastPausedKeyRef.current) {
        lastPausedKeyRef.current = key;
        const mono = decMono(dec);
        fillPcmAnalyserBuffers(
          mono,
          dec.sr,
          mediaT,
          SIM_H,
          true,
          exportRawBytesRef.current,
          exportSmoothFloatRef.current,
          freqDataRef.current,
          timeDataRef.current
        );
        activeSrRef.current = dec.sr;
        virtualTimeRef.current = mediaT;
        const ai = analyserInputRef.current;
        ai.freqData = freqDataRef.current;
        ai.timeData = timeDataRef.current;
        ai.sampleRate = dec.sr;
        ai.fftSize = AUDIO_FFT_SIZE;
        dtRef.current = SIM_H;
        stepAudioAndSim(SIM_H, mediaT, ai);
        drawFrame(mediaT);
      }
    } else {
      // Modo demonstração sem áudio carregado
      const tDemo = ts / 1000;
      stepAudioAndSim(dt || SIM_H, tDemo, null);
      drawFrame(tDemo);
      lastPausedKeyRef.current = null;
    }

    if (ts - lastLevelsTRef.current > 200) {
      lastLevelsTRef.current = ts;
      if (levelListenersRef.current.size > 0) {
        const snap = levelsSnapRef.current;
        snap.bass = levelsRef.current.bass;
        snap.mid = levelsRef.current.mid;
        snap.treble = levelsRef.current.treble;
        snap.level = levelsRef.current.level;
        snap.beat = levelsRef.current.beat;
        snap.ringDrive = levelsRef.current.ringDrive;
        levelListenersRef.current.forEach((cb) => cb({ ...snap }));
      }
    }
  };

  const frame = useCallback((ts: number) => frameInner(ts), []);

  useEffect(() => {
    if (canvasRef.current) {
      // DPR contido na prévia para evitar sobrecarga de GPU
      const dpr = Math.min(window.devicePixelRatio || 1, 1);
      canvasRef.current.width = Math.round(PREVIEW_W * dpr);
      canvasRef.current.height = Math.round(PREVIEW_H * dpr);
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
    lastPausedKeyRef.current = null;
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

    const decodeTask = (async (): Promise<DecodedAudio | null> => {
      try {
        const ab = await file.arrayBuffer();
        if (audioFileRef.current !== file) return null;
        const offCtx = new OfflineAudioContext(2, 1, 48000);
        const buf = await offCtx.decodeAudioData(ab);
        if (audioFileRef.current !== file) return null;
        const chans: Float32Array[] = [];
        const ch = Math.min(2, buf.numberOfChannels);
        for (let c = 0; c < ch; c++) chans.push(buf.getChannelData(c));
        const dec: DecodedAudio = { chans, sr: buf.sampleRate, mono: null };
        decodedRef.current = dec;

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
    if (gainNodeRef.current) {
      gainNodeRef.current.gain.value = clamped;
    } else if (audioRef.current) {
      audioRef.current.volume = clamped;
    }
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
      try {
        recorderRef.current.stop();
      } catch {
        /* noop */
      }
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
        if (p < 1 && nowMs - lastProgAt < 120) return;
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

      const previewCanvas = canvasRef.current!;
      const restoreCanvas = () => {
        if (previewCanvas.width !== PREVIEW_W || previewCanvas.height !== PREVIEW_H) {
          previewCanvas.width = PREVIEW_W;
          previewCanvas.height = PREVIEW_H;
        }
        bgCanvasKeyRef.current = '';
        renderBackgroundCanvas(PREVIEW_W, PREVIEW_H);
        smokeCanvasRef.current = null;
        bgGradRef.current = null;
        vignetteRef.current = null;
        lastPausedKeyRef.current = null;
      };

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

        // 1) Codificar áudio AAC antes do vídeo com buffer pré-alocado (zero alocações no loop)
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
            node.disconnect();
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
          encodersRef.current.a = aEnc;

          try {
            aEnc.configure({
              codec: 'mp4a.40.2',
              sampleRate: chosenAudioSr,
              numberOfChannels: chCount,
              bitrate: chosenAudioBitrate,
            });
            const audioChunkBuf = new Float32Array(1024 * chCount);
            let sliceAt = performance.now();
            for (let pos = 0; pos < encLen; pos += 1024) {
              if (cancelExportRef.current || aEncError) break;
              const frames = Math.min(1024, encLen - pos);
              const view = frames === 1024 ? audioChunkBuf : audioChunkBuf.subarray(0, frames * chCount);
              for (let c = 0; c < chCount; c++) {
                view.set(encChans[c].subarray(pos, pos + frames), c * frames);
              }
              const ad = new (window as any).AudioData({
                format: 'f32-planar',
                sampleRate: chosenAudioSr,
                numberOfFrames: frames,
                numberOfChannels: chCount,
                timestamp: Math.round((pos / chosenAudioSr) * 1e6),
                data: view,
              });
              aEnc.encode(ad);
              ad.close();
              if (performance.now() - sliceAt > 12) {
                sliceAt = performance.now();
                await yieldFast();
              }
            }
            if (!cancelExportRef.current) {
              await flushGuard(aEnc, 30000);
            }
            if (!cancelExportRef.current && (aEncError || audioSamplesCount === 0)) {
              throw new Error('Falha ao codificar áudio AAC');
            }
          } finally {
            try {
              aEnc.close();
            } catch {
              /* noop */
            }
            encodersRef.current.a = null;
          }
        };

        await encodeAudio();
        if (cancelExportRef.current) throw new Error('cancelled');

        // 2) Renderizar num canvas offscreen dedicado com DPR=1 (sem reflushing DOM nem cópias extras)
        const exportCanvas = document.createElement('canvas');
        exportCanvas.width = w;
        exportCanvas.height = h;
        const exportCtx = exportCanvas.getContext('2d', { alpha: false });
        if (!exportCtx) throw new Error('Canvas 2D indisponível');

        bgCanvasKeyRef.current = '';
        renderBackgroundCanvas(w, h);
        smokeCanvasRef.current = null;
        bgGradRef.current = null;
        vignetteRef.current = null;

        let gotDesc = false;
        let encError = false;
        let dequeueResolve: (() => void) | null = null;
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
            if (dequeueResolve) {
              const r = dequeueResolve;
              dequeueResolve = null;
              r();
            }
          },
        });
        vEnc.ondequeue = () => {
          if (vEnc.encodeQueueSize < 3 && dequeueResolve) {
            const r = dequeueResolve;
            dequeueResolve = null;
            r();
          }
        };
        encodersRef.current.v = vEnc;

        const waitEncoderSlot = (): Promise<void> => {
          if (vEnc.encodeQueueSize < 4 || encError || cancelExportRef.current) {
            return Promise.resolve();
          }
          return new Promise<void>((resolve) => {
            dequeueResolve = resolve;
            requestAnimationFrame(() => {
              if (dequeueResolve === resolve && (vEnc.encodeQueueSize < 4 || encError || cancelExportRef.current)) {
                dequeueResolve = null;
                resolve();
              }
            });
          });
        };

        try {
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

          resetSim();
          audioRef.current?.pause();

          const mono = decMono(decAudio);
          const frameDt = 1 / fps;
          const totalFrames = Math.max(1, Math.ceil((endSec - startSec) * fps));
          const frameDurUs = Math.round(1e6 / fps);
          const progStep = Math.max(1, Math.floor(totalFrames / 120));

          const rawBytes = exportRawBytesRef.current;
          const smoothFloat = exportSmoothFloatRef.current;
          const smoothBytes = exportSmoothBytesRef.current;
          const timeBytes = exportTimeBytesRef.current;
          const ai = analyserInputRef.current;
          ai.freqData = smoothBytes;
          ai.timeData = timeBytes;
          ai.sampleRate = decAudio.sr;
          ai.fftSize = AUDIO_FFT_SIZE;
          activeSrRef.current = decAudio.sr;

          let sliceStart = performance.now();
          for (let frameIndex = 0; frameIndex < totalFrames; frameIndex++) {
            if (cancelExportRef.current || encError) break;

            if (vEnc.encodeQueueSize >= 4) {
              await waitEncoderSlot();
              sliceStart = performance.now();
              if (cancelExportRef.current || encError) break;
            }

            // Tempo exato determinístico: frameIndex / fps
            const timeSec = startSec + frameIndex / fps;
            virtualTimeRef.current = timeSec;
            dtRef.current = frameDt;

            fillPcmAnalyserBuffers(
              mono,
              decAudio.sr,
              timeSec,
              frameDt,
              frameIndex === 0,
              rawBytes,
              smoothFloat,
              smoothBytes,
              timeBytes
            );

            stepAudioAndSim(frameDt, timeSec, ai, exportCanvas);
            drawFrameTo(exportCanvas, exportCtx, timeSec);

            const vf = new (window as any).VideoFrame(exportCanvas, {
              timestamp: Math.round((frameIndex * 1e6) / fps),
              duration: frameDurUs,
            });
            vEnc.encode(vf, { keyFrame: frameIndex % (fps * 2) === 0 });
            vf.close();

            if (frameIndex % progStep === 0 || frameIndex === totalFrames - 1) {
              setProgress('A exportar…', 0.05 + 0.9 * ((frameIndex + 1) / totalFrames));
            }

            // Cede brevemente ao browser (~12ms por fatia) via rAF para manter UI/monitor fluidos
            if (performance.now() - sliceStart >= 12) {
              await yieldRaf();
              sliceStart = performance.now();
            }
          }

          if (cancelExportRef.current) throw new Error('cancelled');
          if (encError) throw new Error('codificador de vídeo falhou');

          setProgress('A finalizar…', 0.96);
          await yieldPaint();
          await flushGuard(vEnc, 60000);
          if (cancelExportRef.current) throw new Error('cancelled');

          const blob = mux.finish();
          if (blob.size < 1024) throw new Error('ficheiro vazio');
          downloadBlob(blob, `audeo-x-${Date.now()}.mp4`);
          setProgress('Concluído', 1);
          return blob;
        } finally {
          vEnc.ondequeue = null;
          try {
            vEnc.close();
          } catch {
            /* noop */
          }
          encodersRef.current.v = null;
          exportCanvas.width = 0;
          exportCanvas.height = 0;
        }
      };

      const runRealtime = async (): Promise<Blob> => {
        if (!('MediaRecorder' in window) || typeof (previewCanvas as any).captureStream !== 'function') {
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

        // Captura na resolução configurada com DPR = 1
        previewCanvas.width = w;
        previewCanvas.height = h;
        bgCanvasKeyRef.current = '';
        renderBackgroundCanvas(w, h);
        smokeCanvasRef.current = null;
        bgGradRef.current = null;
        vignetteRef.current = null;
        resetSim();

        const audio = audioRef.current!;
        const prevLoop = audio.loop;
        audio.loop = false;
        audio.pause();
        audio.currentTime = startSec;

        const mono = decMono(decAudio);
        fillPcmAnalyserBuffers(
          mono,
          sr,
          startSec,
          SIM_H,
          true,
          exportRawBytesRef.current,
          exportSmoothFloatRef.current,
          freqDataRef.current,
          timeDataRef.current
        );
        const ai = analyserInputRef.current;
        ai.freqData = freqDataRef.current;
        ai.timeData = timeDataRef.current;
        ai.sampleRate = sr;
        ai.fftSize = AUDIO_FFT_SIZE;
        activeSrRef.current = sr;
        virtualTimeRef.current = startSec;
        dtRef.current = SIM_H;
        stepAudioAndSim(SIM_H, startSec, ai, previewCanvas);
        drawFrame(startSec);

        const canvasStream: MediaStream = (previewCanvas as any).captureStream(fps);
        const tracks: MediaStreamTrack[] = [...canvasStream.getVideoTracks()];
        let bufSrc: AudioBufferSourceNode | null = null;
        let tempAudioDest: MediaStreamAudioDestinationNode | null = null;
        const spanSec = Math.max(0.1, endSec - startSec);
        const sliceFrames = Math.max(0, endSample - startSample);

        if (actx && chCount > 0 && sliceFrames > 0) {
          try {
            const buf = actx.createBuffer(chCount, sliceFrames, sr);
            for (let c = 0; c < chCount; c++) {
              buf.copyToChannel(decAudio.chans[c].slice(startSample, endSample), c);
            }
            tempAudioDest = actx.createMediaStreamDestination();
            bufSrc = actx.createBufferSource();
            bufSrc.buffer = buf;
            bufSrc.connect(tempAudioDest);
            const aTracks = tempAudioDest.stream.getAudioTracks();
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

        let captureRafId = 0;
        let lastCapTs = performance.now();
        const captureLoop = (ts: number) => {
          captureRafId = requestAnimationFrame(captureLoop);
          const dt = Math.min(Math.max((ts - lastCapTs) / 1000, 0), 0.05);
          lastCapTs = ts;
          dtRef.current = dt || SIM_H;
          const analyser = analyserRef.current;
          if (analyser && !audio.paused && !audio.ended) {
            analyser.getByteFrequencyData(freqDataRef.current);
            analyser.getByteTimeDomainData(timeDataRef.current);
            const curSr = actx?.sampleRate || sr;
            const mediaT = Math.max(startSec, audio.currentTime || startSec);
            activeSrRef.current = curSr;
            virtualTimeRef.current = mediaT;
            ai.freqData = freqDataRef.current;
            ai.timeData = timeDataRef.current;
            ai.sampleRate = curSr;
            ai.fftSize = analyser.fftSize;
            stepAudioAndSim(dt || SIM_H, mediaT, ai, previewCanvas);
            drawFrame(mediaT);
          }
        };

        setProgress('A gravar em tempo real…', 0.02);
        rec.start(250);
        let iv = 0;
        try {
          captureRafId = requestAnimationFrame(captureLoop);
          await yieldRaf();
          if (bufSrc && actx) {
            try {
              bufSrc.start(actx.currentTime + 0.05, 0, spanSec + 0.15);
            } catch {
              /* noop */
            }
          }
          await audio.play();
          await sleep(160);
          if (audio.paused && !audio.ended) await audio.play().catch(() => {});
          if (audio.paused && !audio.ended && !cancelExportRef.current) {
            throw new Error('Não foi possível tocar o áudio para gravar — toca em Exportar outra vez.');
          }
          await new Promise<void>((resolve) => {
            iv = window.setInterval(() => {
              const ct = audio.currentTime;
              if (audio.paused && !audio.ended && !cancelExportRef.current) audio.play().catch(() => {});
              setProgress('A gravar em tempo real…', 0.03 + 0.93 * clamp((ct - startSec) / spanSec, 0, 1));
              if (cancelExportRef.current || audio.ended || ct >= endSec - 0.04) {
                window.clearInterval(iv);
                iv = 0;
                resolve();
              }
            }, 120);
          });
        } finally {
          if (iv) window.clearInterval(iv);
          if (captureRafId) cancelAnimationFrame(captureRafId);
          try {
            bufSrc?.stop();
          } catch {
            /* noop */
          }
          try {
            bufSrc?.disconnect();
          } catch {
            /* noop */
          }
          try {
            tempAudioDest?.disconnect();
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
          canvasStream.getTracks().forEach((t) => t.stop());
          tempAudioDest?.stream.getTracks().forEach((t) => t.stop());
        }

        await stopped;
        rec.ondataavailable = null;
        rec.onstop = null;
        recorderRef.current = null;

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
            exportedBlob = await runRealtime();
          }
        } else {
          exportedBlob = await runRealtime();
        }

        if (cancelExportRef.current) {
          return fail('Exportação cancelada.');
        }
        setExportState({ active: false, phase: '', progress: 1, etaSec: 0, error: null });
        window.setTimeout(() => setExportState((s) => (s.active ? s : { ...s, progress: 0 })), 1200);
        return exportedBlob;
      } catch (e) {
        const cancelled = cancelExportRef.current || (e instanceof Error && e.message === 'cancelled');
        if (cancelled) {
          return fail('Exportação cancelada.');
        }
        console.warn('[export] erro:', e);
        return fail('A exportação falhou neste navegador (sem WebCodecs nem gravador).');
      } finally {
        exportActiveRef.current = false;
        rngRef.current = Math.random;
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
        restoreCanvas();
        if (!animationRef.current) animationRef.current = requestAnimationFrame(frame);
      }
    },
    [ensureGraph, frame, renderBackgroundCanvas]
  );

  // Libertação completa de áudio, streams, URLs e animação ao desmontar
  useEffect(() => {
    return () => {
      cancelExportRef.current = true;
      if (animationRef.current) cancelAnimationFrame(animationRef.current);
      if (audioRef.current) {
        audioRef.current.pause();
        audioRef.current.src = '';
      }
      if (audioUrlRef.current) URL.revokeObjectURL(audioUrlRef.current);
      if (wavUrlRef.current) URL.revokeObjectURL(wavUrlRef.current);
      if (imageUrlRef.current) URL.revokeObjectURL(imageUrlRef.current);
      try {
        sourceNodeRef.current?.disconnect();
      } catch {
        /* noop */
      }
      try {
        analyserRef.current?.disconnect();
      } catch {
        /* noop */
      }
      try {
        gainNodeRef.current?.disconnect();
      } catch {
        /* noop */
      }
      try {
        streamDestRef.current?.disconnect();
      } catch {
        /* noop */
      }
      streamDestRef.current?.stream.getTracks().forEach((t) => t.stop());
      actxRef.current?.close().catch(() => {});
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
