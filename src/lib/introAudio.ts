// Motor de efeitos sonoros procedurais (Web Audio API) sincronizados à introdução 3D de galáxia, velocidade e brasas em slow-motion.
// Zero dependências externas; inclui compressor master e fade-out limpo sem estalos.

export type IntroCueId = 'warpStart' | 'slowDrop' | 'brandReveal' | 'glint' | 'exitWarp';

export class IntroAudioEngine {
  private ctx: AudioContext | null = null;
  private master: GainNode | null = null;
  private compressorNode: DynamicsCompressorNode | null = null;
  private noiseBuffer: AudioBuffer | null = null;
  private closed = false;
  private firedCues = new Set<IntroCueId>();

  public async tryUnlock(): Promise<boolean> {
    if (this.closed) return false;
    try {
      if (!this.ctx) {
        const AC =
          window.AudioContext ||
          (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
        if (!AC) return false;

        const ctx = new AC();
        const compressor = ctx.createDynamicsCompressor();
        compressor.threshold.value = -16;
        compressor.knee.value = 18;
        compressor.ratio.value = 4;
        compressor.attack.value = 0.004;
        compressor.release.value = 0.2;

        const master = ctx.createGain();
        master.gain.value = 0.44;

        compressor.connect(master);
        master.connect(ctx.destination);

        this.ctx = ctx;
        this.master = master;
        this.compressorNode = compressor;
        this.noiseBuffer = this.createNoiseBuffer(ctx);
      }
      if (this.ctx.state === 'suspended') {
        await this.ctx.resume();
      }
      return this.ctx.state === 'running';
    } catch {
      return false;
    }
  }

  public triggerCue(id: IntroCueId): void {
    if (this.closed || this.firedCues.has(id)) return;
    if (!this.ctx || this.ctx.state !== 'running' || !this.compressorNode) return;
    this.firedCues.add(id);

    switch (id) {
      case 'warpStart':
        // Aceleração cósmica inicial (sub-riser + whoosh de hipervelocidade)
        this.playWhoosh(180, 2100, 1.45, 0.16);
        this.playSubSweep(38, 74, 1.5, 0.2);
        break;
      case 'slowDrop':
        // Entrada em slow-motion: mergulho grave cinematográfico + cintilação de brasas
        this.playSlowMoDrop();
        this.playEmberSparkle(1.8);
        break;
      case 'brandReveal':
        // Acorde espacial quente para a entrada 3D de ÀUDEO X
        this.playPadTone(146.83, 0.075, 2.4); // D3
        this.playPadTone(220.0, 0.065, 2.4);  // A3
        this.playWhoosh(420, 980, 0.9, 0.09);
        break;
      case 'glint':
        // Reflexo cristalino sobre o logótipo + brasas lentas
        this.playChime(587.33, 0.085, 1.15); // D5
        this.playChime(880.0, 0.055, 1.2);   // A5
        this.playEmberSparkle(1.1);
        break;
      case 'exitWarp':
        // Saída em velocidade para o Hero
        this.playWhoosh(1750, 95, 1.15, 0.18);
        this.playSubSweep(72, 28, 1.05, 0.2);
        break;
    }
  }

  public fadeOutAndClose(): void {
    if (this.closed) return;
    this.closed = true;
    const ctx = this.ctx;
    const master = this.master;
    if (!ctx) return;
    try {
      if (master && ctx.state === 'running') {
        const now = ctx.currentTime;
        master.gain.cancelScheduledValues(now);
        master.gain.setValueAtTime(master.gain.value, now);
        master.gain.linearRampToValueAtTime(0, now + 0.22);
      }
      window.setTimeout(() => {
        try {
          this.master?.disconnect();
          this.compressorNode?.disconnect();
        } catch {
          /* noop */
        }
        ctx.close().catch(() => {});
      }, 260);
    } catch {
      ctx.close().catch(() => {});
    }
    this.ctx = null;
    this.master = null;
    this.compressorNode = null;
    this.noiseBuffer = null;
  }

  private createNoiseBuffer(ctx: AudioContext): AudioBuffer {
    const length = Math.floor(ctx.sampleRate * 1.8);
    const buf = ctx.createBuffer(2, length, ctx.sampleRate);
    for (let ch = 0; ch < 2; ch++) {
      const data = buf.getChannelData(ch);
      let b0 = 0;
      let b1 = 0;
      let b2 = 0;
      for (let i = 0; i < length; i++) {
        const white = Math.random() * 2 - 1;
        b0 = 0.997 * b0 + white * 0.029;
        b1 = 0.985 * b1 + white * 0.032;
        b2 = 0.95 * b2 + white * 0.048;
        data[i] = (b0 + b1 + b2 + white * 0.1) * 0.42;
      }
    }
    return buf;
  }

  private playSubSweep(startHz: number, endHz: number, dur: number, amp: number): void {
    const ctx = this.ctx;
    const dst = this.compressorNode;
    if (!ctx || !dst) return;
    const now = ctx.currentTime;
    const osc = ctx.createOscillator();
    const g = ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(startHz, now);
    osc.frequency.exponentialRampToValueAtTime(Math.max(20, endHz), now + dur);

    g.gain.setValueAtTime(0.0001, now);
    g.gain.linearRampToValueAtTime(amp, now + dur * 0.32);
    g.gain.exponentialRampToValueAtTime(0.0001, now + dur);

    osc.connect(g);
    g.connect(dst);
    osc.start(now);
    osc.stop(now + dur + 0.05);
  }

  private playSlowMoDrop(): void {
    const ctx = this.ctx;
    const dst = this.compressorNode;
    if (!ctx || !dst) return;
    const now = ctx.currentTime;

    // Queda de pitch estilo desaceleração temporal
    const osc = ctx.createOscillator();
    const g = ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(124, now);
    osc.frequency.exponentialRampToValueAtTime(34, now + 0.58);

    g.gain.setValueAtTime(0.001, now);
    g.gain.linearRampToValueAtTime(0.36, now + 0.014);
    g.gain.exponentialRampToValueAtTime(0.0001, now + 0.85);

    osc.connect(g);
    g.connect(dst);
    osc.start(now);
    osc.stop(now + 0.9);

    if (this.noiseBuffer) {
      const src = ctx.createBufferSource();
      src.buffer = this.noiseBuffer;
      const lp = ctx.createBiquadFilter();
      lp.type = 'lowpass';
      lp.frequency.setValueAtTime(2400, now);
      lp.frequency.exponentialRampToValueAtTime(180, now + 0.65);

      const ng = ctx.createGain();
      ng.gain.setValueAtTime(0.001, now);
      ng.gain.linearRampToValueAtTime(0.14, now + 0.02);
      ng.gain.exponentialRampToValueAtTime(0.0001, now + 0.68);

      src.connect(lp);
      lp.connect(ng);
      ng.connect(dst);
      src.start(now);
      src.stop(now + 0.72);
    }
  }

  private playWhoosh(fromHz: number, toHz: number, dur: number, amp: number): void {
    const ctx = this.ctx;
    const dst = this.compressorNode;
    if (!ctx || !dst || !this.noiseBuffer) return;
    const now = ctx.currentTime;

    const src = ctx.createBufferSource();
    src.buffer = this.noiseBuffer;
    const filter = ctx.createBiquadFilter();
    filter.type = 'bandpass';
    filter.Q.value = 1.5;
    filter.frequency.setValueAtTime(Math.max(40, fromHz), now);
    filter.frequency.exponentialRampToValueAtTime(Math.max(40, toHz), now + dur);

    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, now);
    g.gain.linearRampToValueAtTime(amp, now + dur * 0.4);
    g.gain.exponentialRampToValueAtTime(0.0001, now + dur);

    src.connect(filter);
    filter.connect(g);
    g.connect(dst);
    src.start(now);
    src.stop(now + dur + 0.05);
  }

  private playEmberSparkle(spanSec: number): void {
    const ctx = this.ctx;
    const dst = this.compressorNode;
    if (!ctx || !dst || !this.noiseBuffer) return;
    const base = ctx.currentTime;
    const pops = 6;
    for (let i = 0; i < pops; i++) {
      const t = base + (i / pops) * spanSec + Math.random() * 0.14;
      const src = ctx.createBufferSource();
      src.buffer = this.noiseBuffer;
      const bp = ctx.createBiquadFilter();
      bp.type = 'bandpass';
      bp.frequency.setValueAtTime(1900 + (i % 3) * 950, t);
      bp.Q.value = 4.2;

      const g = ctx.createGain();
      g.gain.setValueAtTime(0.0001, t);
      g.gain.linearRampToValueAtTime(0.045, t + 0.006);
      g.gain.exponentialRampToValueAtTime(0.0001, t + 0.07);

      src.connect(bp);
      bp.connect(g);
      g.connect(dst);
      src.start(t, (i * 0.19) % 0.9, 0.09);
    }
  }

  private playPadTone(freq: number, amp: number, dur: number): void {
    const ctx = this.ctx;
    const dst = this.compressorNode;
    if (!ctx || !dst) return;
    const now = ctx.currentTime;

    const osc = ctx.createOscillator();
    const lp = ctx.createBiquadFilter();
    const g = ctx.createGain();

    osc.type = 'sawtooth';
    osc.frequency.setValueAtTime(freq, now);
    lp.type = 'lowpass';
    lp.frequency.setValueAtTime(420, now);
    lp.frequency.linearRampToValueAtTime(950, now + dur * 0.45);
    lp.frequency.linearRampToValueAtTime(340, now + dur);

    g.gain.setValueAtTime(0.0001, now);
    g.gain.linearRampToValueAtTime(amp, now + dur * 0.28);
    g.gain.exponentialRampToValueAtTime(0.0001, now + dur);

    osc.connect(lp);
    lp.connect(g);
    g.connect(dst);
    osc.start(now);
    osc.stop(now + dur + 0.05);
  }

  private playChime(freq: number, amp: number, dur: number): void {
    const ctx = this.ctx;
    const dst = this.compressorNode;
    if (!ctx || !dst) return;
    const now = ctx.currentTime;

    const osc = ctx.createOscillator();
    const osc2 = ctx.createOscillator();
    const g = ctx.createGain();
    const g2 = ctx.createGain();

    osc.type = 'sine';
    osc2.type = 'triangle';
    osc.frequency.setValueAtTime(freq, now);
    osc2.frequency.setValueAtTime(freq * 1.5, now);

    g2.gain.value = 0.22;
    g.gain.setValueAtTime(0.0001, now);
    g.gain.linearRampToValueAtTime(amp, now + 0.025);
    g.gain.exponentialRampToValueAtTime(0.0001, now + dur);

    osc.connect(g);
    osc2.connect(g2);
    g2.connect(g);
    g.connect(dst);

    osc.start(now);
    osc2.start(now);
    osc.stop(now + dur + 0.04);
    osc2.stop(now + dur + 0.04);
  }
}
