// Utilitários de exportação offline: FFT por frame, RNG determinístico,
// conversão Annex-B -> AVCC e muxer MP4 mínimo (H.264 + AAC).
import { AUDIO_MAX_DB, AUDIO_MIN_DB } from './audioEngine';

const clamp = (v: number, a: number, b: number) => Math.max(a, Math.min(b, v));

// ---------- RNG determinístico (para renderização reproduzível) ----------
export function mulberry32(seed: number): () => number {
  let s = seed | 0;
  return () => {
    s = (s + 0x6d2b79f5) | 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// ---------- Extração de áudio de vídeo: AudioBuffer -> WAV (PCM16) ----------
// Usado quando a fonte é um vídeo: o áudio é extraído primeiro (decodeAudioData)
// e materializado como WAV tocável, entrando depois na mesma cadeia do áudio.
export function audioBufferToWavBlob(buffer: AudioBuffer): Blob {
  const numCh = Math.min(2, buffer.numberOfChannels);
  const sr = buffer.sampleRate;
  const len = buffer.length;
  const blockAlign = numCh * 2;
  const dataSize = len * blockAlign;
  const out = new ArrayBuffer(44 + dataSize);
  const v = new DataView(out);
  const wstr = (off: number, s: string) => { for (let i = 0; i < s.length; i++) v.setUint8(off + i, s.charCodeAt(i)); };
  wstr(0, 'RIFF'); v.setUint32(4, 36 + dataSize, true); wstr(8, 'WAVE'); wstr(12, 'fmt ');
  v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, numCh, true);
  v.setUint32(24, sr, true); v.setUint32(28, sr * blockAlign, true);
  v.setUint16(32, blockAlign, true); v.setUint16(34, 16, true);
  wstr(36, 'data'); v.setUint32(40, dataSize, true);
  const chans: Float32Array[] = [];
  for (let c = 0; c < numCh; c++) chans.push(buffer.getChannelData(c));
  const samples = new Int16Array(out, 44);
  let o = 0;
  for (let i = 0; i < len; i++) {
    for (let c = 0; c < numCh; c++) {
      const s = Math.max(-1, Math.min(1, chans[c][i]));
      samples[o++] = s < 0 ? Math.round(s * 0x8000) : Math.round(s * 0x7fff);
    }
  }
  return new Blob([out], { type: 'audio/wav' });
}

// ---------- FFT 2048 (Cooley–Tukey iterativo) ----------
const FFT_N = 2048;
const fftRe = new Float32Array(FFT_N);
const fftIm = new Float32Array(FFT_N);
// Janela Blackman (mesma especificação do Web Audio AnalyserNode)
const fftWin = new Float32Array(FFT_N);
(() => {
  for (let i = 0; i < FFT_N; i++) {
    fftWin[i] =
      0.35875 -
      0.48829 * Math.cos((2 * Math.PI * i) / (FFT_N - 1)) +
      0.14128 * Math.cos((4 * Math.PI * i) / (FFT_N - 1)) -
      0.01168 * Math.cos((6 * Math.PI * i) / (FFT_N - 1));
  }
})();

// Escreve em `out` (1024 bytes) as magnitudes equivalentes a getByteFrequencyData
// para a janela de 2048 amostras centrada em `centerSample`.
export function computeFrameBytes(samples: Float32Array, centerSample: number, out: Uint8Array): void {
  const N = FFT_N, H = N / 2;
  for (let i = 0; i < N; i++) {
    const idx = centerSample - H + i;
    const s = idx >= 0 && idx < samples.length ? samples[idx] : 0;
    fftRe[i] = s * fftWin[i];
    fftIm[i] = 0;
  }
  // Bit reversal
  for (let i = 1, j = 0; i < N; i++) {
    let bit = N >> 1;
    for (; j & bit; bit >>= 1) j ^= bit;
    j ^= bit;
    if (i < j) {
      let tmp = fftRe[i]; fftRe[i] = fftRe[j]; fftRe[j] = tmp;
      tmp = fftIm[i]; fftIm[i] = fftIm[j]; fftIm[j] = tmp;
    }
  }
  // Butterflies
  for (let len = 2; len <= N; len <<= 1) {
    const ang = (-2 * Math.PI) / len;
    const wr = Math.cos(ang), wi = Math.sin(ang);
    for (let i = 0; i < N; i += len) {
      let cwr = 1, cwi = 0;
      const half = len >> 1;
      for (let j = 0; j < half; j++) {
        const ur = fftRe[i + j], ui = fftIm[i + j];
        const vr = fftRe[i + j + half] * cwr - fftIm[i + j + half] * cwi;
        const vi = fftRe[i + j + half] * cwi + fftIm[i + j + half] * cwr;
        fftRe[i + j] = ur + vr; fftIm[i + j] = ui + vi;
        fftRe[i + j + half] = ur - vr; fftIm[i + j + half] = ui - vi;
        const nwr = cwr * wr - cwi * wi;
        cwi = cwr * wi + cwi * wr;
        cwr = nwr;
      }
    }
  }
  // Mapeamento dB -> byte idêntico ao AnalyserNode (1/N e min/max dB partilhados).
  const LOG10_20 = 20 / Math.LN10;
  const dbSpan = Math.max(1, AUDIO_MAX_DB - AUDIO_MIN_DB);
  const invN = 1 / N;
  for (let k = 0; k < H; k++) {
    const re = fftRe[k];
    const im = fftIm[k];
    const mag = Math.sqrt(re * re + im * im) * invN;
    const db = Math.log(mag + 1e-10) * LOG10_20;
    out[k] = clamp(((db - AUDIO_MIN_DB) / dbSpan) * 255, 0, 255);
  }
}

// Energia de graves (sub + low) a partir de bytes de frequência — mesma fórmula do hook.
export function peakEnergyFromBytes(bytes: Uint8Array, sampleRate: number): number {
  const binHz = sampleRate / FFT_N;
  const peak = (fMin: number, fMax: number) => {
    const a = clamp(Math.round(fMin / binHz), 1, bytes.length - 1);
    const b = Math.max(a + 1, clamp(Math.round(fMax / binHz), 1, bytes.length - 1));
    let m = 0;
    for (let i = a; i < b; i++) if (bytes[i] > m) m = bytes[i];
    return m / 255;
  };
  return clamp(
    Math.pow(peak(20, 90), 1.15) * 1.55 * 0.72 +
    Math.pow(peak(60, 170), 1.15) * 1.3 * 0.38, 0, 1);
}

// ---------- Annex-B -> AVCC ----------
export interface AvccResult {
  data: Uint8Array;
  sync: boolean;
  sps?: Uint8Array;
  pps?: Uint8Array;
}

export function annexBToAvcc(data: Uint8Array): AvccResult {
  const nals: Uint8Array[] = [];
  let sps: Uint8Array | undefined;
  let pps: Uint8Array | undefined;
  let sync = false;
  let start = -1;
  let startLen = 0;
  const flush = (end: number) => {
    if (start < 0) return;
    const nal = data.subarray(start, end);
    if (nal.length === 0) return;
    const type = nal[0] & 0x1f;
    if (type === 7) sps = nal;
    else if (type === 8) pps = nal;
    else if (type === 5) { sync = true; nals.push(nal); }
    else if (type !== 9) nals.push(nal); // salta AUD (9), guarda resto (slice/SEI…)
  };
  for (let i = 0; i + 2 < data.length; i++) {
    if (data[i] === 0 && data[i + 1] === 0 && data[i + 2] === 1) {
      flush(i);
      start = i + 3; startLen = 3;
      i += 2;
    } else if (data[i] === 0 && data[i + 1] === 0 && data[i + 2] === 0 && i + 3 < data.length && data[i + 3] === 1) {
      flush(i);
      start = i + 4; startLen = 4;
      i += 3;
    }
  }
  void startLen;
  flush(data.length);
  const total = nals.reduce((acc, n) => acc + 4 + n.length, 0);
  const out = new Uint8Array(total);
  let off = 0;
  for (const n of nals) {
    new DataView(out.buffer).setUint32(off, n.length);
    out.set(n, off + 4);
    off += 4 + n.length;
  }
  return { data: out, sync, sps, pps };
}

// O VideoEncoder do Chrome entrega AVCC (length-prefixed); outros motores podem
// entregar Annex-B (start codes). Valida AVCC primeiro; se a travessia não fechar
// exatamente no fim, converte Annex-B. Devolve também sync (NAL tipo 5 presente).
export function normalizeVideoChunk(data: Uint8Array): { data: Uint8Array; sync: boolean; sps?: Uint8Array; pps?: Uint8Array } {
  let off = 0;
  let sync = false;
  let valid = data.length >= 5;
  while (valid && off + 4 <= data.length) {
    const len = (data[off] << 24) | (data[off + 1] << 16) | (data[off + 2] << 8) | data[off + 3];
    if (len <= 0 || off + 4 + len > data.length) { valid = false; break; }
    const nal = data[off + 4];
    if (nal & 0x80) { valid = false; break; }
    const type = nal & 0x1f;
    if (type === 0 || type > 23) { valid = false; break; }
    if (type === 5) sync = true;
    off += 4 + len;
  }
  if (valid && off === data.length) return { data, sync };
  return annexBToAvcc(data);
}

export function buildAvcC(sps: Uint8Array, pps: Uint8Array): Uint8Array {
  const out = new Uint8Array(7 + sps.length + 3 + pps.length);
  out[0] = 1;
  out[1] = sps[1]; out[2] = sps[2]; out[3] = sps[3];
  out[4] = 0xff;
  out[5] = 0xe1;
  out[6] = (sps.length >> 8) & 0xff;
  out[7] = sps.length & 0xff;
  out.set(sps, 8);
  const p = 8 + sps.length;
  out[p] = 1;
  out[p + 1] = (pps.length >> 8) & 0xff;
  out[p + 2] = pps.length & 0xff;
  out.set(pps, p + 3);
  return out;
}

// ---------- Muxer MP4 mínimo ----------
interface MuxSample { data: Uint8Array; dts: number; dur: number; sync: boolean; offset: number; pts: number; ctts: number; }

function u32be(n: number): Uint8Array {
  const b = new Uint8Array(4);
  new DataView(b.buffer).setUint32(0, n >>> 0);
  return b;
}
function u64be(n: number): Uint8Array {
  const b = new Uint8Array(8);
  const dv = new DataView(b.buffer);
  dv.setUint32(0, Math.floor(n / 4294967296));
  dv.setUint32(4, n >>> 0);
  return b;
}
function u16be(n: number): Uint8Array {
  const b = new Uint8Array(2);
  new DataView(b.buffer).setUint16(0, n & 0xffff);
  return b;
}
function concat(parts: Uint8Array[]): Uint8Array {
  const total = parts.reduce((a, p) => a + p.length, 0);
  const out = new Uint8Array(total);
  let off = 0;
  for (const p of parts) { out.set(p, off); off += p.length; }
  return out;
}
function box(type: string, ...parts: Uint8Array[]): Uint8Array {
  const size = 8 + parts.reduce((a, p) => a + p.length, 0);
  const out = new Uint8Array(size);
  new DataView(out.buffer).setUint32(0, size);
  for (let i = 0; i < 4; i++) out[4 + i] = type.charCodeAt(i);
  let off = 8;
  for (const p of parts) { out.set(p, off); off += p.length; }
  return out;
}
function fullBox(type: string, version: number, flags: number, ...parts: Uint8Array[]): Uint8Array {
  return box(type, new Uint8Array([version, (flags >> 16) & 255, (flags >> 8) & 255, flags & 255]), ...parts);
}
function runLength<T extends { dur: number }>(samples: T[]): Array<[number, number]> {
  const runs: Array<[number, number]> = [];
  for (const s of samples) {
    const last = runs[runs.length - 1];
    if (last && last[1] === s.dur) last[0]++;
    else runs.push([1, s.dur]);
  }
  return runs;
}

const SR_INDEX: Record<number, number> = {
  96000: 6, 88200: 7, 64000: 8, 48000: 3, 44100: 4, 32000: 5,
  24000: 9, 22050: 10, 16000: 11, 12000: 12, 11025: 13, 8000: 14, 7350: 15,
};

export class Mp4Muxer {
  private video: MuxSample[] = [];
  private audio: MuxSample[] = [];
  private vDesc: Uint8Array | null = null;
  private vStsdRaw: Uint8Array | null = null;
  private aStsdRaw: Uint8Array | null = null;
  private aDesc: Uint8Array | null = null;
  private vW = 0;
  private vH = 0;
  private aSampleRate = 44100;
  private aChannels = 2;
  private aBitrate = 128000;
  private vTimescale = 90000;
  private aTimescale = 44100;
  private skipElst = false;

  setVideoConfig(w: number, h: number, avcC: Uint8Array) {
    this.vW = w; this.vH = h; this.vDesc = avcC;
  }
  setVideoStsd(stsdBox: Uint8Array, timescale: number, w: number, h: number) {
    this.vStsdRaw = stsdBox;
    this.vTimescale = timescale;
    this.vW = w;
    this.vH = h;
  }
  setAudioConfig(sampleRate: number, channels: number, bitrate: number, desc?: Uint8Array) {
    this.aSampleRate = sampleRate;
    this.aTimescale = sampleRate;
    this.aChannels = channels;
    this.aBitrate = bitrate;
    if (desc && desc.length >= 2) this.aDesc = desc;
  }
  setAudioDescription(desc: Uint8Array) {
    if (desc && desc.length >= 2) this.aDesc = desc;
  }
  setAudioStsd(stsdBox: Uint8Array, timescale: number) {
    this.aStsdRaw = stsdBox;
    this.aTimescale = timescale;
    this.aSampleRate = timescale;
    this.skipElst = true;
  }
  addVideoSample(data: Uint8Array, timestampUs: number, durationUs: number, sync: boolean) {
    this.video.push({
      data,
      dts: 0,
      pts: Math.round((timestampUs * 90000) / 1e6),
      ctts: 0,
      dur: Math.max(1, Math.round((durationUs * 90000) / 1e6)),
      sync,
      offset: 0,
    });
  }
  addRawVideoSample(data: Uint8Array, dts: number, dur: number, sync: boolean, ctts = 0) {
    this.video.push({
      data,
      dts,
      pts: dts + ctts,
      ctts,
      dur: Math.max(1, dur),
      sync,
      offset: 0,
    });
  }
  addAudioSample(data: Uint8Array, timestampUs: number, frames = 1024) {
    this.audio.push({
      data,
      dts: Math.round((timestampUs * this.aTimescale) / 1e6),
      dur: frames,
      sync: true,
      offset: 0,
      pts: 0,
      ctts: 0,
    });
  }
  addRawAudioSample(data: Uint8Array, dts: number, dur: number) {
    this.audio.push({
      data,
      dts,
      dur: Math.max(1, dur),
      sync: true,
      offset: 0,
      pts: dts,
      ctts: 0,
    });
  }

  finish(): Blob {
    const ftyp = box(
      'ftyp',
      new Uint8Array([0x69, 0x73, 0x6f, 0x6d]), // isom
      u32be(512),
      new Uint8Array([0x69, 0x73, 0x6f, 0x6d, 0x69, 0x73, 0x6f, 0x32, 0x61, 0x76, 0x63, 0x31, 0x6d, 0x70, 0x34, 0x31])
    );

    const hasAudio = this.audio.length > 0;
    // Para WebCodecs sem B-frames, DTS = PTS; para remux com dts explícito já preenchido, preserva dts
    for (const s of this.video) {
      if (s.dts === 0 && s.pts > 0) s.dts = s.pts;
    }

    const all: Array<{ track: 0 | 1; sample: MuxSample; sec: number }> = [];
    this.video.forEach((s) => all.push({ track: 0, sample: s, sec: s.dts / this.vTimescale }));
    if (hasAudio) this.audio.forEach((s) => all.push({ track: 1, sample: s, sec: s.dts / this.aTimescale }));
    all.sort((x, y) => x.sec - y.sec);

    const totalMdatPayload = all.reduce((acc, a) => acc + a.sample.data.length, 0);
    const mdatHeader = new Uint8Array(8);
    new DataView(mdatHeader.buffer).setUint32(0, 8 + totalMdatPayload);
    for (let i = 0; i < 4; i++) mdatHeader[4 + i] = 'mdat'.charCodeAt(i);

    const videoDurSec = this.video.length
      ? (this.video[this.video.length - 1].dts + this.video[this.video.length - 1].dur) / this.vTimescale
      : 0;
    const audioDurSec = hasAudio
      ? (this.audio[this.audio.length - 1].dts + this.audio[this.audio.length - 1].dur) / this.aTimescale
      : 0;
    const movieDur = Math.max(1, Math.round(Math.max(videoDurSec, audioDurSec) * 1000));

    const buildMoov = (useCo64: boolean): Uint8Array => {
      const mvhd = fullBox('mvhd', 0, 0,
        u32be(0), u32be(0), u32be(1000), u32be(movieDur),
        u32be(0x00010000), u16be(0x0100), u16be(0),
        u32be(0), u32be(0),
        u32be(0x00010000), u32be(0), u32be(0),
        u32be(0), u32be(0x00010000), u32be(0),
        u32be(0), u32be(0), u32be(0x40000000),
        u32be(0), u32be(0), u32be(0), u32be(0), u32be(0), u32be(0),
        u32be(hasAudio ? 3 : 2));

      const traks: Uint8Array[] = [];
      traks.push(this.buildTrack(1, this.video, this.vTimescale, true, movieDur, useCo64));
      if (hasAudio) traks.push(this.buildTrack(2, this.audio, this.aTimescale, false, movieDur, useCo64));
      return box('moov', mvhd, ...traks);
    };

    // Faststart: ftyp + moov + mdat (necessário para galerias mobile lerem duração/miniatura na hora)
    const moovDry = buildMoov(false);
    let dataStart = ftyp.length + moovDry.length + 8;
    const useCo64 = dataStart + totalMdatPayload > 0xffffffff;
    const moovFinal = useCo64 ? buildMoov(true) : moovDry;
    dataStart = ftyp.length + moovFinal.length + 8;

    let pos = dataStart;
    for (const a of all) {
      a.sample.offset = pos;
      pos += a.sample.data.length;
    }

    const moov = buildMoov(useCo64);
    const parts = [ftyp, moov, mdatHeader, ...all.map((a) => a.sample.data)] as unknown as BlobPart[];
    return new Blob(parts, { type: 'video/mp4' });
  }

  private buildTrack(
    trackId: number,
    samples: MuxSample[],
    timescale: number,
    isVideo: boolean,
    movieDur: number,
    useCo64: boolean
  ): Uint8Array {
    const trackDurUnits = samples.reduce((a, s) => a + s.dur, 0);
    const tkhd = fullBox('tkhd', 0, 0x000007,
      u32be(0), u32be(0), u32be(trackId), u32be(0), u32be(movieDur),
      u32be(0), u32be(0),
      u16be(0), u16be(0), u16be(isVideo ? 0 : 0x0100), u16be(0),
      u32be(0x00010000), u32be(0), u32be(0),
      u32be(0), u32be(0x00010000), u32be(0),
      u32be(0), u32be(0), u32be(0x40000000),
      u32be(isVideo ? this.vW * 65536 : 0), u32be(isVideo ? this.vH * 65536 : 0));

    const mdhd = fullBox('mdhd', 0, 0,
      u32be(0), u32be(0), u32be(timescale), u32be(trackDurUnits),
      u16be(0x55c4), u16be(0)); // 'und'

    const handler = isVideo ? 'vide' : 'soun';
    const name = new TextEncoder().encode((isVideo ? 'VideoHandler' : 'AudioHandler') + '\0');
    const hdlr = fullBox('hdlr', 0, 0,
      u32be(0),
      new Uint8Array([...handler].map((c) => c.charCodeAt(0))),
      u32be(0), u32be(0), u32be(0),
      name);

    const dinf = box('dinf', fullBox('dref', 0, 0, u32be(1), fullBox('url ', 0, 1)));

    let stsd: Uint8Array;
    if (isVideo && this.vStsdRaw) {
      stsd = this.vStsdRaw;
    } else if (!isVideo && this.aStsdRaw) {
      stsd = this.aStsdRaw;
    } else {
      let stsdEntry: Uint8Array;
      if (isVideo) {
        const avcC = this.vDesc ? box('avcC', this.vDesc) : box('avcC', new Uint8Array([1, 66, 0, 20, 0xff, 0xe0, 0, 0, 1, 0, 0]));
        const compressor = new Uint8Array(32);
        stsdEntry = box('avc1',
          new Uint8Array(6), u16be(1),
          u16be(0), u16be(0), u32be(0),
          u32be(0), u32be(0),
          u16be(this.vW), u16be(this.vH),
          u32be(0x00480000), u32be(0x00480000),
          u32be(0), u16be(1),
          compressor,
          u16be(0x0018), u16be(0xffff),
          avcC);
      } else {
        let asc: Uint8Array;
        if (this.aDesc && this.aDesc.length >= 2) {
          asc = this.aDesc;
        } else {
          const srIdx = SR_INDEX[this.aSampleRate] ?? 4;
          const spec = (2 << 11) | (srIdx << 7) | (this.aChannels << 3);
          asc = new Uint8Array([(spec >> 8) & 255, spec & 255]);
        }
        const decSpecific = concat([new Uint8Array([0x05, asc.length]), asc]);
        const decConfContent = concat([
          new Uint8Array([0x40, 0x15, 0, 0, 0]),
          u32be(this.aBitrate), u32be(this.aBitrate),
          decSpecific,
        ]);
        const decConf = concat([new Uint8Array([0x04, decConfContent.length]), decConfContent]);
        const slConf = new Uint8Array([0x06, 0x01, 0x02]);
        const esContent = concat([new Uint8Array([0, 2, 0]), decConf, slConf]);
        const esDesc = concat([new Uint8Array([0x03, esContent.length]), esContent]);
        const esds = fullBox('esds', 0, 0, esDesc);
        stsdEntry = box('mp4a',
          new Uint8Array(6), u16be(1),
          u32be(0), u32be(0),
          u16be(this.aChannels), u16be(16),
          u16be(0), u16be(0),
          u32be(this.aSampleRate * 65536),
          esds);
      }
      stsd = fullBox('stsd', 0, 0, u32be(1), stsdEntry);
    }

    const sttsRuns = runLength(samples);
    const stts = fullBox('stts', 0, 0,
      u32be(sttsRuns.length),
      ...sttsRuns.flatMap(([count, delta]) => [u32be(count), u32be(delta)]));

    const syncIdx = samples.map((s, i) => (s.sync ? i + 1 : 0)).filter((n) => n > 0);
    const parts: Uint8Array[] = [stsd, stts];
    if (isVideo && samples.some((s) => s.ctts !== 0)) {
      const cttsRuns: Array<[number, number]> = [];
      for (const s of samples) {
        const last = cttsRuns[cttsRuns.length - 1];
        if (last && last[1] === s.ctts) last[0]++;
        else cttsRuns.push([1, s.ctts]);
      }
      parts.push(fullBox('ctts', 0, 0, u32be(cttsRuns.length), ...cttsRuns.flatMap(([c, o]) => [u32be(c), u32be(o)])));
    }
    if (isVideo && syncIdx.length && syncIdx.length < samples.length) {
      parts.push(fullBox('stss', 0, 0, u32be(syncIdx.length), ...syncIdx.map(u32be)));
    }
    parts.push(fullBox('stsz', 0, 0, u32be(0), u32be(samples.length), ...samples.map((s) => u32be(s.data.length))));
    parts.push(fullBox('stsc', 0, 0, u32be(1), u32be(1), u32be(1), u32be(1)));
    if (useCo64) {
      parts.push(fullBox('co64', 0, 0, u32be(samples.length), ...samples.map((s) => u64be(s.offset))));
    } else {
      parts.push(fullBox('stco', 0, 0, u32be(samples.length), ...samples.map((s) => u32be(s.offset))));
    }

    const stbl = box('stbl', ...parts);

    const mediaInfo = isVideo
      ? fullBox('vmhd', 0, 1, u16be(0), u16be(0), u16be(0), u16be(0))
      : fullBox('smhd', 0, 0, u16be(0), u16be(0));
    const minf = box('minf', mediaInfo, dinf, stbl);
    const mdia = box('mdia', mdhd, hdlr, minf);

    const segDurMs = Math.max(0, Math.round((trackDurUnits / timescale) * 1000) - Math.round((1024 / timescale) * 1000));
    const edts = (!isVideo && !this.skipElst && trackDurUnits > 1024 && segDurMs > 0)
      ? box('edts', fullBox('elst', 0, 0,
          u32be(1),
          u32be(segDurMs),
          u32be(1024), u16be(1), u16be(0)))
      : null;
    return box('trak', tkhd, ...(edts ? [edts] : []), mdia);
  }
}

// ---------- Conversor fMP4 (MediaRecorder) -> MP4 progressivo faststart (compatível com Galerias mobile) ----------
interface Mp4Box {
  type: string;
  start: number;
  headerSize: number;
  end: number;
}

function readBoxes(bytes: Uint8Array, start: number, end: number): Mp4Box[] {
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const list: Mp4Box[] = [];
  let pos = start;
  while (pos + 8 <= end) {
    let size = dv.getUint32(pos);
    let headerSize = 8;
    const type = String.fromCharCode(bytes[pos + 4], bytes[pos + 5], bytes[pos + 6], bytes[pos + 7]);
    if (size === 1) {
      if (pos + 16 > end) break;
      const hi = dv.getUint32(pos + 8);
      const lo = dv.getUint32(pos + 12);
      size = hi * 4294967296 + lo;
      headerSize = 16;
    } else if (size === 0) {
      size = end - pos;
    }
    if (size < headerSize || pos + size > end) break;
    list.push({ type, start: pos, headerSize, end: pos + size });
    pos += size;
  }
  return list;
}

export async function remuxMp4IfFragmented(blob: Blob): Promise<Blob> {
  try {
    const buf = await blob.arrayBuffer();
    const bytes = new Uint8Array(buf);
    const dv = new DataView(buf);
    const top = readBoxes(bytes, 0, bytes.length);
    const hasMoof = top.some((b) => b.type === 'moof');
    if (!hasMoof) return blob;

    const moovBox = top.find((b) => b.type === 'moov');
    if (!moovBox) return blob;

    interface TrackMeta {
      trackId: number;
      isVideo: boolean;
      timescale: number;
      w: number;
      h: number;
      stsd: Uint8Array;
      defDur: number;
      defSize: number;
      defFlags: number;
    }
    const tracks = new Map<number, TrackMeta>();
    const moovChildren = readBoxes(bytes, moovBox.start + moovBox.headerSize, moovBox.end);

    for (const child of moovChildren) {
      if (child.type === 'trak') {
        const tc = readBoxes(bytes, child.start + child.headerSize, child.end);
        const tkhd = tc.find((b) => b.type === 'tkhd');
        const mdia = tc.find((b) => b.type === 'mdia');
        if (!tkhd || !mdia) continue;
        const tkVer = bytes[tkhd.start + tkhd.headerSize];
        const trackIdPos = tkhd.start + tkhd.headerSize + (tkVer === 1 ? 20 : 12);
        const trackId = dv.getUint32(trackIdPos);
        const wOff = tkhd.start + tkhd.headerSize + (tkVer === 1 ? 88 : 76);
        const w = Math.round(dv.getUint32(wOff) / 65536);
        const h = Math.round(dv.getUint32(wOff + 4) / 65536);

        const mc = readBoxes(bytes, mdia.start + mdia.headerSize, mdia.end);
        const mdhd = mc.find((b) => b.type === 'mdhd');
        const hdlr = mc.find((b) => b.type === 'hdlr');
        const minf = mc.find((b) => b.type === 'minf');
        if (!mdhd || !hdlr || !minf) continue;

        const mdVer = bytes[mdhd.start + mdhd.headerSize];
        const tsOff = mdhd.start + mdhd.headerSize + (mdVer === 1 ? 20 : 12);
        const timescale = dv.getUint32(tsOff) || 90000;
        const hTypeOff = hdlr.start + hdlr.headerSize + 8;
        const hType = String.fromCharCode(bytes[hTypeOff], bytes[hTypeOff + 1], bytes[hTypeOff + 2], bytes[hTypeOff + 3]);
        const isVideo = hType === 'vide';
        if (!isVideo && hType !== 'soun') continue;

        const minfC = readBoxes(bytes, minf.start + minf.headerSize, minf.end);
        const stbl = minfC.find((b) => b.type === 'stbl');
        if (!stbl) continue;
        const stblC = readBoxes(bytes, stbl.start + stbl.headerSize, stbl.end);
        const stsd = stblC.find((b) => b.type === 'stsd');
        if (!stsd) continue;

        tracks.set(trackId, {
          trackId,
          isVideo,
          timescale,
          w,
          h,
          stsd: bytes.slice(stsd.start, stsd.end),
          defDur: isVideo ? Math.round(timescale / 30) : 1024,
          defSize: 0,
          defFlags: 0,
        });
      } else if (child.type === 'mvex') {
        const mvexC = readBoxes(bytes, child.start + child.headerSize, child.end);
        for (const t of mvexC) {
          if (t.type !== 'trex') continue;
          const p = t.start + t.headerSize;
          const tid = dv.getUint32(p + 4);
          const meta = tracks.get(tid);
          if (meta) {
            meta.defDur = dv.getUint32(p + 12) || meta.defDur;
            meta.defSize = dv.getUint32(p + 16) || 0;
            meta.defFlags = dv.getUint32(p + 20) || 0;
          }
        }
      }
    }

    const mux = new Mp4Muxer();
    let vTrackId: number | null = null;
    let aTrackId: number | null = null;
    for (const t of tracks.values()) {
      if (t.isVideo && vTrackId === null) {
        vTrackId = t.trackId;
        mux.setVideoStsd(t.stsd, t.timescale, t.w, t.h);
      } else if (!t.isVideo && aTrackId === null) {
        aTrackId = t.trackId;
        mux.setAudioStsd(t.stsd, t.timescale);
      }
    }
    if (vTrackId === null) return blob;

    const runningDts = new Map<number, number>();
    for (let idx = 0; idx < top.length; idx++) {
      const b = top[idx];
      if (b.type !== 'moof') continue;
      const moofC = readBoxes(bytes, b.start + b.headerSize, b.end);
      for (const traf of moofC) {
        if (traf.type !== 'traf') continue;
        const trafC = readBoxes(bytes, traf.start + traf.headerSize, traf.end);
        const tfhd = trafC.find((x) => x.type === 'tfhd');
        if (!tfhd) continue;
        const tfhdP = tfhd.start + tfhd.headerSize;
        const tfFlags = (bytes[tfhdP + 1] << 16) | (bytes[tfhdP + 2] << 8) | bytes[tfhdP + 3];
        const tid = dv.getUint32(tfhdP + 4);
        const meta = tracks.get(tid);
        if (!meta) continue;

        let cursor = tfhdP + 8;
        let baseDataOffset = b.start;
        if (tfFlags & 0x000001) {
          baseDataOffset = dv.getUint32(cursor) * 4294967296 + dv.getUint32(cursor + 4);
          cursor += 8;
        }
        if (tfFlags & 0x000002) cursor += 4; // sample_description_index
        let defDur = meta.defDur;
        let defSize = meta.defSize;
        let defFlags = meta.defFlags;
        if (tfFlags & 0x000008) { defDur = dv.getUint32(cursor); cursor += 4; }
        if (tfFlags & 0x000010) { defSize = dv.getUint32(cursor); cursor += 4; }
        if (tfFlags & 0x000020) { defFlags = dv.getUint32(cursor); }

        const tfdt = trafC.find((x) => x.type === 'tfdt');
        let dts = runningDts.get(tid) ?? 0;
        if (tfdt) {
          const tp = tfdt.start + tfdt.headerSize;
          const ver = bytes[tp];
          dts = ver === 1
            ? dv.getUint32(tp + 4) * 4294967296 + dv.getUint32(tp + 8)
            : dv.getUint32(tp + 4);
        }

        let seqOffset = baseDataOffset;
        for (const trun of trafC) {
          if (trun.type !== 'trun') continue;
          const tp = trun.start + trun.headerSize;
          const trFlags = (bytes[tp + 1] << 16) | (bytes[tp + 2] << 8) | bytes[tp + 3];
          const count = dv.getUint32(tp + 4);
          let c = tp + 8;
          let sampleOff = seqOffset;
          if (trFlags & 0x000001) {
            const dataOffset = dv.getInt32(c);
            sampleOff = baseDataOffset + dataOffset;
            c += 4;
          }
          let firstFlags = defFlags;
          if (trFlags & 0x000004) {
            firstFlags = dv.getUint32(c);
            c += 4;
          }
          const trunVer = bytes[tp];
          for (let s = 0; s < count; s++) {
            const dur = (trFlags & 0x000100) ? dv.getUint32(c) : defDur;
            if (trFlags & 0x000100) c += 4;
            const size = (trFlags & 0x000200) ? dv.getUint32(c) : defSize;
            if (trFlags & 0x000200) c += 4;
            let flags = (s === 0 && (trFlags & 0x000004)) ? firstFlags : defFlags;
            if (trFlags & 0x000400) { flags = dv.getUint32(c); c += 4; }
            let ctts = 0;
            if (trFlags & 0x000800) {
              ctts = trunVer === 0 ? dv.getUint32(c) : dv.getInt32(c);
              c += 4;
            }
            if (size > 0 && sampleOff >= 0 && sampleOff + size <= bytes.length) {
              const sampleBytes = bytes.slice(sampleOff, sampleOff + size);
              if (tid === vTrackId) {
                const isSync = (flags & 0x00010000) === 0;
                mux.addRawVideoSample(sampleBytes, dts, dur, isSync, ctts);
              } else if (tid === aTrackId) {
                mux.addRawAudioSample(sampleBytes, dts, dur);
              }
            }
            sampleOff += size;
            dts += dur;
          }
          seqOffset = sampleOff;
        }
        runningDts.set(tid, dts);
      }
    }

    const out = mux.finish();
    return out.size >= 1024 ? out : blob;
  } catch (e) {
    console.warn('[export] remux fMP4 falhou, usando original:', e);
    return blob;
  }
}
