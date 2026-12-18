// Motor único e determinístico de análise de áudio e geometria radial.
// Partilhado 1:1 entre a prévia ao vivo (AnalyserNode) e a exportação offline (PCM + FFT).

export const AUDIO_FFT_SIZE = 2048;
export const AUDIO_BIN_COUNT = AUDIO_FFT_SIZE / 2; // 1024 bins
export const AUDIO_SMOOTHING_TIME_CONSTANT = 0.28;
export const AUDIO_MIN_DB = -98;
export const AUDIO_MAX_DB = -20;
export const MAX_RADIAL_VERTICES = 256;
export const MAX_PULSE_RINGS = 8;
const RING_SPAWN_COOLDOWN_SEC = 0.22;

const clamp = (v: number, a: number, b: number) => (v < a ? a : v > b ? b : v);
const lerp = (a: number, b: number, t: number) => a + (b - a) * t;

export interface AnalyserDataInput {
  freqData: Uint8Array;
  timeData?: Uint8Array | null;
  sampleRate: number;
  fftSize: number;
}

export interface PulseRingSlot {
  active: boolean;
  age: number;
  maxLife: number;
  strength: number;
  hueSeed: number;
}

export interface AudioFrameOutput {
  bass: number;
  sub: number;
  subBass: number;
  mid: number;
  midHigh: number;
  high: number;
  treble: number;
  level: number;
  beat: number;
  ringDrive: number;
  transient: number;
  dropEnergy: number;
  radialValues: Float32Array;
  radialTransients: Float32Array;
  radialCount: number;
  pulseRings: PulseRingSlot[];
}

export interface AudioEngineState {
  noiseFloor: Float32Array;
  noiseFloorInit: boolean;
  linBins: Float32Array;
  prevLinBins: Float32Array;
  cleanBins: Float32Array;
  trackPeak: number;
  agcGain: number;
  subBaseline: number;
  kickBaseline: number;
  fluxEnvelope: number;
  beatPulse: number;
  ringFast: number;
  dropSmooth: number;
  prevTransient: number;
  prevDemoBeat: number;
  lastRingSpawnTime: number;
  ringSpawnCursor: number;
  radialTarget: Float32Array;
  radialScratchA: Float32Array;
  radialScratchB: Float32Array;
  radialSmooth: Float32Array;
  radialPrev: Float32Array;
  pulseRings: PulseRingSlot[];
}

export interface ComputeAudioFrameOptions {
  state: AudioEngineState;
  dt: number;
  sensitivity: number;
  radialCount: number;
  out: AudioFrameOutput;
}

export function createAudioEngineState(): AudioEngineState {
  return {
    noiseFloor: new Float32Array(AUDIO_BIN_COUNT),
    noiseFloorInit: false,
    linBins: new Float32Array(AUDIO_BIN_COUNT),
    prevLinBins: new Float32Array(AUDIO_BIN_COUNT),
    cleanBins: new Float32Array(AUDIO_BIN_COUNT),
    trackPeak: 0.36,
    agcGain: 1,
    subBaseline: 0,
    kickBaseline: 0,
    fluxEnvelope: 0,
    beatPulse: 0,
    ringFast: 0,
    dropSmooth: 0,
    prevTransient: 0,
    prevDemoBeat: 0,
    lastRingSpawnTime: -9,
    ringSpawnCursor: 0,
    radialTarget: new Float32Array(MAX_RADIAL_VERTICES),
    radialScratchA: new Float32Array(MAX_RADIAL_VERTICES),
    radialScratchB: new Float32Array(MAX_RADIAL_VERTICES),
    radialSmooth: new Float32Array(MAX_RADIAL_VERTICES),
    radialPrev: new Float32Array(MAX_RADIAL_VERTICES),
    pulseRings: Array.from({ length: MAX_PULSE_RINGS }, () => ({
      active: false,
      age: 0,
      maxLife: 0.9,
      strength: 0,
      hueSeed: 0,
    })),
  };
}

export function createAudioFrameOutput(): AudioFrameOutput {
  return {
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
    radialValues: new Float32Array(MAX_RADIAL_VERTICES),
    radialTransients: new Float32Array(MAX_RADIAL_VERTICES),
    radialCount: 128,
    pulseRings: Array.from({ length: MAX_PULSE_RINGS }, () => ({
      active: false,
      age: 0,
      maxLife: 0.9,
      strength: 0,
      hueSeed: 0,
    })),
  };
}

export function resetAudioEngineState(state: AudioEngineState, out?: AudioFrameOutput): void {
  state.noiseFloor.fill(0);
  state.noiseFloorInit = false;
  state.linBins.fill(0);
  state.prevLinBins.fill(0);
  state.cleanBins.fill(0);
  state.trackPeak = 0.36;
  state.agcGain = 1;
  state.subBaseline = 0;
  state.kickBaseline = 0;
  state.fluxEnvelope = 0;
  state.beatPulse = 0;
  state.ringFast = 0;
  state.dropSmooth = 0;
  state.prevTransient = 0;
  state.prevDemoBeat = 0;
  state.lastRingSpawnTime = -9;
  state.ringSpawnCursor = 0;
  state.radialTarget.fill(0);
  state.radialScratchA.fill(0);
  state.radialScratchB.fill(0);
  state.radialSmooth.fill(0);
  state.radialPrev.fill(0);
  for (let i = 0; i < state.pulseRings.length; i++) {
    state.pulseRings[i].active = false;
    state.pulseRings[i].age = 0;
    state.pulseRings[i].strength = 0;
  }
  if (out) {
    out.bass = 0;
    out.sub = 0;
    out.subBass = 0;
    out.mid = 0;
    out.midHigh = 0;
    out.high = 0;
    out.treble = 0;
    out.level = 0;
    out.beat = 0;
    out.ringDrive = 0;
    out.transient = 0;
    out.dropEnergy = 0;
    out.radialValues.fill(0);
    out.radialTransients.fill(0);
    for (let i = 0; i < out.pulseRings.length; i++) {
      out.pulseRings[i].active = false;
      out.pulseRings[i].age = 0;
      out.pulseRings[i].strength = 0;
    }
  }
}

function smoothCircularRadial(
  srcArr: Float32Array,
  scratchA: Float32Array,
  scratchB: Float32Array,
  count: number,
  passes = 1
): Float32Array {
  let src = srcArr;
  let dst = scratchA;
  for (let p = 0; p < passes; p++) {
    for (let i = 0; i < count; i++) {
      const im2 = (i - 2 + count) % count;
      const im1 = (i - 1 + count) % count;
      const ip1 = (i + 1) % count;
      const ip2 = (i + 2) % count;
      dst[i] =
        (src[im2] + 4 * src[im1] + 6 * src[i] + 4 * src[ip1] + src[ip2]) * 0.0625;
    }
    src = dst;
    dst = dst === scratchA ? scratchB : scratchA;
  }
  return src;
}

function spawnPulseRing(state: AudioEngineState, timeSec: number, strength: number): void {
  const pool = state.pulseRings;
  let chosen: PulseRingSlot | null = null;
  for (let n = 0; n < pool.length; n++) {
    const idx = (state.ringSpawnCursor + n) % pool.length;
    if (!pool[idx].active) {
      chosen = pool[idx];
      state.ringSpawnCursor = (idx + 1) % pool.length;
      break;
    }
  }
  if (!chosen) {
    let oldestIdx = 0;
    for (let i = 1; i < pool.length; i++) {
      if (pool[i].age > pool[oldestIdx].age) oldestIdx = i;
    }
    chosen = pool[oldestIdx];
    state.ringSpawnCursor = (oldestIdx + 1) % pool.length;
  }
  chosen.active = true;
  chosen.age = 0;
  chosen.maxLife = 0.78 + 0.3 * clamp(strength, 0, 1);
  chosen.strength = clamp(strength, 0.2, 1);
  chosen.hueSeed = (timeSec * 0.23) % 1;
  state.lastRingSpawnTime = timeSec;
}

function updatePulseRings(state: AudioEngineState, out: AudioFrameOutput, dt: number): void {
  for (let i = 0; i < state.pulseRings.length; i++) {
    const src = state.pulseRings[i];
    if (src.active) {
      src.age += dt;
      if (src.age >= src.maxLife) {
        src.active = false;
      }
    }
    const dst = out.pulseRings[i];
    dst.active = src.active;
    dst.age = src.age;
    dst.maxLife = src.maxLife;
    dst.strength = src.strength;
    dst.hueSeed = src.hueSeed;
  }
}

function bandAvg(bins: Float32Array, len: number, binHz: number, fMin: number, fMax: number): number {
  const a = clamp(Math.round(fMin / binHz), 1, len - 1);
  const b = Math.max(a + 1, clamp(Math.round(fMax / binHz), 1, len - 1));
  let sum = 0;
  for (let i = a; i < b; i++) sum += bins[i];
  return sum / (b - a);
}

function bandPeak(bins: Float32Array, len: number, binHz: number, fMin: number, fMax: number): number {
  const a = clamp(Math.round(fMin / binHz), 1, len - 1);
  const b = Math.max(a + 1, clamp(Math.round(fMax / binHz), 1, len - 1));
  let m = 0;
  for (let i = a; i < b; i++) {
    if (bins[i] > m) m = bins[i];
  }
  return m;
}

function bandPositiveFlux(
  cur: Float32Array,
  prev: Float32Array,
  len: number,
  binHz: number,
  fMin: number,
  fMax: number
): { avgFlux: number; peakFlux: number } {
  const a = clamp(Math.round(fMin / binHz), 1, len - 1);
  const b = Math.max(a + 1, clamp(Math.round(fMax / binHz), 1, len - 1));
  let sum = 0;
  let peak = 0;
  for (let i = a; i < b; i++) {
    const d = cur[i] - prev[i];
    if (d > 0) {
      sum += d;
      if (d > peak) peak = d;
    }
  }
  return { avgFlux: sum / (b - a), peakFlux: peak };
}

export function computeAudioFrame(
  timeSec: number,
  analyserData: AnalyserDataInput | null,
  options: ComputeAudioFrameOptions
): AudioFrameOutput {
  const { state, sensitivity, out } = options;
  const dt = clamp(options.dt, 1 / 240, 0.05);
  const count = clamp(Math.round(options.radialCount), 64, MAX_RADIAL_VERTICES);
  out.radialCount = count;

  if (timeSec < state.lastRingSpawnTime) {
    state.lastRingSpawnTime = timeSec - RING_SPAWN_COOLDOWN_SEC;
  }

  if (!analyserData || analyserData.freqData.length === 0) {
    // Modo demonstração determinístico: alterna entre pausa vocal calma e batidas fortes com recuo rápido
    const barPhase = (timeSec * 0.45) % 4;
    const isDropBar = barPhase >= 1.25 && barPhase <= 3.65;
    const rawPulse = Math.pow(Math.max(0, Math.sin(timeSec * Math.PI * 2 * 1.12)), 4.6);
    const beat = isDropBar ? rawPulse : rawPulse * 0.12;
    const subBass = (isDropBar ? 0.08 : 0.0) + beat * (isDropBar ? 0.88 : 0.14);
    const mid = (isDropBar ? 0.16 : 0.04) + beat * (isDropBar ? 0.48 : 0.08);
    const high = (isDropBar ? 0.14 : 0.03) + beat * (isDropBar ? 0.42 : 0.06);
    const transient = clamp(beat * (isDropBar ? 1.1 : 0.22) - 0.05, 0, 1);

    state.beatPulse = beat;
    state.ringFast = lerp(state.ringFast, clamp(subBass * 0.65 + beat * 0.45, 0, 1), 0.5);
    const dropTarget = isDropBar ? clamp(0.25 + subBass * 0.5 + transient * 0.35, 0, 1) : 0.02 + beat * 0.1;
    state.dropSmooth = lerp(state.dropSmooth, dropTarget, 1 - Math.exp(-dt * (dropTarget > state.dropSmooth ? 14 : 5)));

    out.bass = clamp(subBass * 0.95, 0, 1);
    out.sub = clamp(subBass * 0.9, 0, 1);
    out.subBass = clamp(subBass, 0, 1);
    out.mid = clamp(mid, 0, 1);
    out.midHigh = clamp(mid * 0.6 + high * 0.4, 0, 1);
    out.high = clamp(high, 0, 1);
    out.treble = clamp(high * 0.95, 0, 1);
    out.transient = transient;
    out.beat = beat;
    out.ringDrive = clamp(subBass * 0.55 + beat * 0.45, 0, 1);
    out.level = clamp(subBass * 0.55 + mid * 0.28 + high * 0.17, 0, 1);
    out.dropEnergy = state.dropSmooth;

    const beatEnv = clamp(beat * 0.65 + subBass * 0.45, 0, 1);
    const half = count >> 1;
    const w2 = 0.5 + 0.5 * Math.sin(timeSec * 0.95);
    const w3 = 0.5 + 0.5 * Math.cos(timeSec * 0.72 + 1.1);
    const w6 = 0.5 + 0.5 * Math.sin(timeSec * 1.25 + 2.1);
    for (let i = 0; i < count; i++) {
      const distTop = Math.min(i, count - i);
      const u = half > 0 ? distTop / half : 0;
      const alpha = (i / count) * Math.PI * 2;
      const h2 = Math.pow(0.5 + 0.5 * Math.cos(alpha * 2), 2.3);
      const h3 = Math.pow(0.5 + 0.5 * Math.cos(alpha * 3), 2.5);
      const h6 = Math.pow(0.5 + 0.5 * Math.cos(alpha * 6), 2.8);
      const h10 = Math.pow(0.5 + 0.5 * Math.cos(alpha * 10), 3.1);
      const lobeMix =
        0.18 +
        (w2 * 0.48 * h2 + w3 * 0.34 * h3 + w6 * 0.32 * h6 + 0.22 * h10);
      const crownBias = 0.46 + 0.54 * (1 - u * 0.52);
      state.radialTarget[i] = clamp(beatEnv * lobeMix * crownBias * 1.18, 0.008, 1);
    }
    const smoothed = smoothCircularRadial(
      state.radialTarget,
      state.radialScratchA,
      state.radialScratchB,
      count,
      1
    );
    const kAtt = 1 - Math.exp(-dt * 120);
    const kRel = 1 - Math.exp(-dt * 24);
    for (let i = 0; i < count; i++) {
      const prevS = state.radialSmooth[i];
      const nextS = lerp(prevS, smoothed[i], smoothed[i] > prevS ? kAtt : kRel);
      state.radialSmooth[i] = nextS;
      out.radialValues[i] = nextS;
      out.radialTransients[i] = clamp((smoothed[i] - state.radialPrev[i]) * 2.8, 0, 1);
      state.radialPrev[i] = smoothed[i];
    }

    if (beat > 0.55 && state.prevDemoBeat <= 0.55 && timeSec - state.lastRingSpawnTime >= RING_SPAWN_COOLDOWN_SEC) {
      spawnPulseRing(state, timeSec, clamp(transient * 0.65 + subBass * 0.45, 0.28, 1));
    }
    state.prevDemoBeat = beat;
    updatePulseRings(state, out, dt);
    return out;
  }

  const freqData = analyserData.freqData;
  const len = Math.min(freqData.length, AUDIO_BIN_COUNT);
  const sampleRate = analyserData.sampleRate > 0 ? analyserData.sampleRate : 48000;
  const fftSize = analyserData.fftSize > 0 ? analyserData.fftSize : AUDIO_FFT_SIZE;
  const binHz = sampleRate / fftSize;

  // 1) Conversão perceptual (dB -> energia linear ponderada) + detecção real de silêncio
  const lin = state.linBins;
  const prevLin = state.prevLinBins;
  const nf = state.noiseFloor;
  const clean = state.cleanBins;

  let tdRms = 1;
  const td = analyserData.timeData;
  if (td && td.length > 0) {
    let sumSq = 0;
    const step = 4;
    let n = 0;
    for (let i = 0; i < td.length; i += step) {
      const v = (td[i] - 128) / 128;
      sumSq += v * v;
      n++;
    }
    tdRms = Math.sqrt(sumSq / Math.max(1, n));
  }

  if (!state.noiseFloorInit) {
    let maxByte = 0;
    for (let k = 0; k < len; k++) {
      if (freqData[k] > maxByte) maxByte = freqData[k];
    }
    if (maxByte > 4) {
      for (let k = 0; k < len; k++) {
        const b = freqData[k] / 255;
        nf[k] = Math.pow(b, 2.0) * 0.35;
      }
      state.noiseFloorInit = true;
    }
  }

  for (let k = 0; k < len; k++) {
    prevLin[k] = lin[k];
    const normByte = freqData[k] / 255;
    // Curva exponencial restaura contraste dinâmico real: ruído/voz baixa ficam perto de 0, kicks saltam
    const e = Math.pow(normByte, 2.15);
    lin[k] = e;

    // Piso lento de ruído de fundo apenas para estática estacionária (não anula kicks)
    if (e < nf[k]) {
      nf[k] += (e - nf[k]) * 0.25;
    } else {
      nf[k] += (e - nf[k]) * 0.008;
    }
    clean[k] = Math.max(0, e - nf[k] * 0.45);
  }

  // Silêncio absoluto ou quase-silêncio
  const silent = tdRms < 0.004;

  // 2) Isolamento rigoroso das bandas de percussão vs banda vocal (300–2800 Hz)
  const subAvg = bandAvg(clean, len, binHz, 24, 90);
  const subPeak = bandPeak(clean, len, binHz, 24, 95);
  const bassAvg = bandAvg(clean, len, binHz, 35, 145);
  const bassPeak = bandPeak(clean, len, binHz, 40, 155);
  const punchAvg = bandAvg(clean, len, binHz, 95, 220);
  const vocalAvg = bandAvg(clean, len, binHz, 320, 2600);
  const midHighAvg = bandAvg(clean, len, binHz, 2200, 6800);
  const highAvg = bandAvg(clean, len, binHz, 2800, 8500);
  const trebleAvg = bandAvg(clean, len, binHz, 3500, 12000);

  // Fluxo espectral positivo (só dispara em ATAQUES percussivos, ignora voz contínua e pads longos)
  const subFlux = bandPositiveFlux(lin, prevLin, len, binHz, 24, 130);
  const kickFlux = bandPositiveFlux(lin, prevLin, len, binHz, 90, 230);
  const highFlux = bandPositiveFlux(lin, prevLin, len, binHz, 2600, 7500);

  // 3) Normalização com teto seguro (NUNCA infla 4x durante voz calma ou silêncio!)
  const rawPercussion = silent
    ? 0
    : Math.max(
        subPeak * 0.72 + subAvg * 0.28,
        bassPeak * 0.65 + punchAvg * 0.35,
        (subFlux.peakFlux * 1.4 + kickFlux.peakFlux * 0.9) * 0.85
      );

  if (rawPercussion > state.trackPeak) {
    state.trackPeak = lerp(state.trackPeak, rawPercussion, 1 - Math.exp(-dt * 9.0));
  } else {
    state.trackPeak = Math.max(0.28, lerp(state.trackPeak, rawPercussion, 1 - Math.exp(-dt * 0.28)));
  }

  const sens = clamp(sensitivity, 0.3, 2.5);
  const baseGain = clamp(0.68 / Math.max(state.trackPeak, 0.28), 0.72, 1.75);
  state.agcGain = lerp(state.agcGain, baseGain, 1 - Math.exp(-dt * 4.0));
  const g = state.agcGain * sens;

  // 4) Linha de base móvel nas frequências graves para distinguir batida isolada de zumbido contínuo
  const subEnergy = clamp((subPeak * 0.62 + subAvg * 0.38) * g, 0, 1.5);
  const kickEnergy = clamp((bassPeak * 0.55 + punchAvg * 0.45) * g, 0, 1.5);
  const kBaseSub = subEnergy > state.subBaseline ? 1 - Math.exp(-dt * 1.6) : 1 - Math.exp(-dt * 6.5);
  const kBaseKick = kickEnergy > state.kickBaseline ? 1 - Math.exp(-dt * 2.0) : 1 - Math.exp(-dt * 7.5);
  state.subBaseline = lerp(state.subBaseline, subEnergy, kBaseSub);
  state.kickBaseline = lerp(state.kickBaseline, kickEnergy, kBaseKick);

  // Razão anti-voz: quando há muita voz (320-2600Hz) sem grave real nem ataque de grave, atenua
  const lowToVocalRatio = clamp((subEnergy + kickEnergy * 0.6 + 0.04) / (vocalAvg * g * 1.15 + 0.08), 0.12, 1.35);
  const vocalReject = clamp((lowToVocalRatio - 0.18) / 0.55, 0.08, 1);

  // Fluxo percussivo ponderado (ataques de bumbo + estalo de caixa/chimbal apenas quando há corpo de batida)
  const rawLowOnset =
    (subFlux.avgFlux * 1.8 + subFlux.peakFlux * 0.95 + kickFlux.avgFlux * 1.2 + kickFlux.peakFlux * 0.55) * g;
  const rawHighSnap = highFlux.avgFlux * g * (0.28 + 0.72 * clamp(subEnergy * 1.5, 0, 1));
  const onsetExcess = Math.max(0, subEnergy - state.subBaseline * 0.72) * 0.78 +
                      Math.max(0, kickEnergy - state.kickBaseline * 0.75) * 0.48;

  const onsetStrength = silent
    ? 0
    : clamp(
        Math.max(0, (rawLowOnset * 0.95 + rawHighSnap * 0.45 + onsetExcess * 0.85) * vocalReject - 0.045),
        0,
        1.25
      );

  // Preserva proporcionalidade real entre batida fraca (0.2), média (0.55) e pesada (1.0)
  const proportionalTransient = silent ? 0 : clamp(Math.pow(onsetStrength * 1.18, 1.12), 0, 1);
  const kFluxAtt = 1 - Math.exp(-dt * 280);
  const kFluxRel = 1 - Math.exp(-dt * 34); // Recuo rápido para fechar entre batidas
  state.fluxEnvelope = lerp(
    state.fluxEnvelope,
    proportionalTransient,
    proportionalTransient > state.fluxEnvelope ? kFluxAtt : kFluxRel
  );

  // SubBass pulsado (gate rigoroso para voz/silêncio ficar em 0 absoluto)
  const subRawGated = silent
    ? 0
    : clamp(Math.max(0, (subEnergy * 0.72 + kickEnergy * 0.28) * vocalReject - 0.075) * 1.22, 0, 1);
  const targetSubBass = Math.pow(subRawGated, 1.18);
  const targetSub = silent ? 0 : clamp(Math.max(0, subPeak * g * vocalReject - 0.07) * 1.2, 0, 1);
  const targetBass = silent ? 0 : clamp(Math.max(0, (bassAvg * 0.5 + bassPeak * 0.5) * g * vocalReject - 0.075) * 1.18, 0, 1);
  const targetMid = silent ? 0 : clamp(Math.max(0, punchAvg * g - 0.06) * 1.1, 0, 1);
  const targetMidHigh = silent ? 0 : clamp(Math.max(0, midHighAvg * g - 0.05) * 1.15, 0, 1);
  const targetHigh = silent ? 0 : clamp(Math.max(0, highAvg * g - 0.05) * 1.2, 0, 1);
  const targetTreble = silent ? 0 : clamp(Math.max(0, trebleAvg * g - 0.05) * 1.2, 0, 1);

  const kUpLow = 1 - Math.exp(-dt * 260);
  const kUp = 1 - Math.exp(-dt * 140);
  const kDownLow = 1 - Math.exp(-dt * 36); // Fecha rápido após cada grave
  const kDown = 1 - Math.exp(-dt * 30);

  out.subBass = lerp(out.subBass, targetSubBass, targetSubBass > out.subBass ? kUpLow : kDownLow);
  out.sub = lerp(out.sub, targetSub, targetSub > out.sub ? kUpLow : kDownLow);
  out.bass = lerp(out.bass, targetBass, targetBass > out.bass ? kUpLow : kDownLow);
  out.mid = lerp(out.mid, targetMid, targetMid > out.mid ? kUp : kDown);
  out.midHigh = lerp(out.midHigh, targetMidHigh, targetMidHigh > out.midHigh ? kUp : kDown);
  out.high = lerp(out.high, targetHigh, targetHigh > out.high ? kUp : kDown);
  out.treble = lerp(out.treble, targetTreble, targetTreble > out.treble ? kUp : kDown);
  out.transient = state.fluxEnvelope;

  // Beat pulse proporcional à força REAL da batida (batida fraca -> pulso baixo, drop -> 1.0), com decaimento rápido
  state.beatPulse *= Math.exp(-dt * 15.5);
  const hitTarget = clamp(out.transient * 0.85 + Math.max(0, out.subBass - state.subBaseline * 0.55) * 0.55, 0, 1);
  if (hitTarget > state.beatPulse && hitTarget > 0.04) {
    state.beatPulse = lerp(state.beatPulse, hitTarget, 1 - Math.exp(-dt * 240));
  }
  out.beat = silent ? 0 : clamp(state.beatPulse, 0, 1);

  // RingDrive & DropEnergy: estritamente ligados à batida real (0 em trechos só cantados)
  const driveRaw = clamp(out.subBass * 0.52 + out.beat * 0.58 + out.transient * 0.38, 0, 1);
  state.ringFast = lerp(
    state.ringFast,
    driveRaw,
    1 - Math.exp(-dt * (driveRaw > state.ringFast ? 180 : 24))
  );
  const gatedDrive = Math.max(0, state.ringFast - 0.04) / 0.96;
  out.ringDrive = clamp(Math.pow(gatedDrive, 1.1), 0, 1);
  out.level = clamp(out.subBass * 0.55 + out.mid * 0.25 + out.high * 0.2, 0, 1);

  const dropRaw = clamp(Math.max(0, out.subBass * 0.52 + out.beat * 0.45 + out.transient * 0.32 - 0.08) * 1.15, 0, 1);
  const kDrop = 1 - Math.exp(-dt * (dropRaw > state.dropSmooth ? 22 : 4.8));
  state.dropSmooth = lerp(state.dropSmooth, dropRaw, kDrop);
  out.dropEnergy = state.dropSmooth;

  // 5) Vértices radiais alinhados ao eixo vertical (topo = 0) com simetria perfeita esquerda-direita:
  //    - Trecho sem batida (só voz/silêncio) -> anel fechado e calmo (0.005..0.025)
  //    - Batida fraca -> picos médios/baixos proporcionais que recuam logo
  //    - Batida forte / drop -> picos altos, afiados e múltiplos em volta do círculo que abrem e fecham no ritmo
  const half = count >> 1;
  const minBin = clamp(Math.round(28 / binHz), 1, len - 2);
  const maxBin = clamp(Math.round(7200 / binHz), minBin + 4, len - 2);
  const logRatio = maxBin / minBin;

  const beatGate = clamp(out.beat * 0.62 + out.subBass * 0.5 + out.transient * 0.42, 0, 1.15);
  const bassDrive = clamp(out.subBass * 0.8 + out.transient * 0.45, 0, 1);
  const midDrive = clamp(out.mid * 0.85 + out.midHigh * 0.25, 0, 1);
  const highDrive = clamp(out.high * 0.9, 0, 1);

  const morphPhase = timeSec * 0.52;
  const w2 = 0.35 + 0.65 * (0.5 + 0.5 * Math.sin(morphPhase)) * (0.4 + bassDrive);
  const w3 = 0.3 + 0.55 * (0.5 + 0.5 * Math.cos(morphPhase * 0.83 + 1.2)) * (0.35 + midDrive);
  const w5 = 0.28 + 0.55 * (0.5 + 0.5 * Math.sin(morphPhase * 1.18 + 2.1)) * (0.3 + highDrive);
  const w8 = 0.24 + 0.48 * (0.5 + 0.5 * Math.cos(morphPhase * 1.47 + 0.7)) * (0.25 + highDrive);
  const wNorm = Math.max(0.01, w2 + w3 + w5 + w8);

  for (let i = 0; i < count; i++) {
    const distTop = Math.min(i, count - i);
    const u = half > 0 ? distTop / half : 0;
    const bf = minBin * Math.pow(logRatio, u);
    const b0 = clamp(Math.round(bf), 1, len - 2);
    const freqHz = b0 * binHz;

    // Suprime fortemente a faixa exclusiva da voz humana (320-2100 Hz) para o círculo não abrir na voz sem batida
    const isVocalZone = freqHz > 280 && freqHz < 2200;
    const bandWeight = isVocalZone ? 0.22 : freqHz <= 280 ? 1.15 : 0.82;

    const spec = (clean[b0 - 1] * 0.25 + clean[b0] * 0.5 + clean[b0 + 1] * 0.25) * bandWeight;

    // Picos múltiplos afiados e simétricos no círculo
    const alpha = (i / count) * Math.PI * 2;
    const h2 = Math.pow(0.5 + 0.5 * Math.cos(alpha * 2), 2.35);
    const h3 = Math.pow(0.5 + 0.5 * Math.cos(alpha * 3), 2.55);
    const h5 = Math.pow(0.5 + 0.5 * Math.cos(alpha * 5), 2.75);
    const h8 = Math.pow(0.5 + 0.5 * Math.cos(alpha * 8), 2.95);
    const microSpikes = Math.pow(0.5 + 0.5 * Math.cos(alpha * 12), 3.2);

    const macroLobe = (w2 * h2 + w3 * h3 + w5 * h5 + w8 * h8) / wNorm;
    const crownBias = 0.5 + 0.5 * (1 - u * 0.48);

    // Sem batida -> gate zero => radialTarget fica mínimo (~0.008)
    const specDriven = clamp(spec * g * 1.1, 0, 1) * (0.28 + 0.72 * beatGate);
    const peakShape = 0.2 + 0.8 * macroLobe + 0.26 * microSpikes * (0.35 + highDrive * 0.65);
    const beatPunch = beatGate * (0.32 + 0.68 * macroLobe) * crownBias;

    const val = (specDriven * peakShape * 0.65 + beatPunch * 0.72) * clamp(0.18 + beatGate * 0.92, 0, 1.15);
    state.radialTarget[i] = silent ? 0 : clamp(val, 0.006, 1);
  }

  const smoothed = smoothCircularRadial(
    state.radialTarget,
    state.radialScratchA,
    state.radialScratchB,
    count,
    1
  );

  // Ataque imediato na batida + retorno rápido para que os picos cresçam e encolham visivelmente
  const kRadAtt = 1 - Math.exp(-dt * 135);
  const kRadRel = 1 - Math.exp(-dt * 26);
  for (let i = 0; i < count; i++) {
    const target = smoothed[i];
    const prevS = state.radialSmooth[i];
    const v = lerp(prevS, target, target > prevS ? kRadAtt : kRadRel);
    state.radialSmooth[i] = v;
    out.radialValues[i] = v;
    out.radialTransients[i] = clamp((target - state.radialPrev[i]) * 3.0, 0, 1);
    state.radialPrev[i] = target;
  }

  // 6) Spawn sincronizado de anéis expansivos apenas em batidas reais com força proporcional
  if (
    out.transient > 0.16 &&
    (out.transient - state.prevTransient > 0.02 || out.beat > 0.42) &&
    timeSec - state.lastRingSpawnTime >= RING_SPAWN_COOLDOWN_SEC
  ) {
    spawnPulseRing(state, timeSec, clamp(out.transient * 0.65 + out.beat * 0.45, 0.22, 1));
  }
  state.prevTransient = out.transient;
  updatePulseRings(state, out, dt);

  return out;
}
