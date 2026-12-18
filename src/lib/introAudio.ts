// Motor de áudio unificado da Landing Page (intro 3D sutil + som ambiente suave em loop).
// Vive exclusivamente na rota principal ('/'); é encerrado com fade-out ao navegar para o editor.

export type IntroCueId = 'warpStart' | 'slowDrop' | 'brandReveal' | 'glint' | 'exitWarp';

export class LandingAudioEngine {
  private ctx: AudioContext | null = null;
  private master: GainNode | null = null;
  private compressorNode: DynamicsCompressorNode | null = null;
  private ambientGain: GainNode | null = null;
  private sfxGain: GainNode | null = null;
  private ambientSource: AudioBufferSourceNode | null = null;
  private noiseBuffer: AudioBuffer | null = null;
  private ambientBuffer: AudioBuffer | null = null;

  private started = false;
  private closed = false;
  private ambientPlaying = false;
  private firedCues = new Set<IntroCueId>();
  private unlockListenersAttached = false;

  private readonly handleUserGesture = () => {
    if (this.closed) return;
    this.unlockNow();
  };

  private readonly handleVisibilityChange = () => {
    if (this.closed || !this.ctx || !this.master) return;
    if (document.hidden) {
      if (this.ctx.state === 'running') {
        const now = this.ctx.currentTime;
        this.master.gain.cancelScheduledValues(now);
        this.master.gain.setTargetAtTime(0.0001, now, 0.12);
      }
    } else {
      this.unlockNow();
      if (this.ctx.state === 'running') {
        const now = this.ctx.currentTime;
        this.master.gain.cancelScheduledValues(now);
        this.master.gain.setTargetAtTime(0.36, now, 0.25);
      }
    }
  };

  public start(): void {
    this.closed = false;
    this.started = true;
    this.firedCues.clear();
    this.attachUnlockListeners();
    document.addEventListener('visibilitychange', this.handleVisibilityChange);
    // Tenta iniciar imediatamente (funciona se o browser já permitir autoplay; caso contrário, desbloqueia no 1.º gesto)
    this.unlockNow();
  }

  public dispose(): void {
    if (this.closed) return;
    this.closed = true;
    this.started = false;
    this.ambientPlaying = false;
    this.detachUnlockListeners();
    document.removeEventListener('visibilitychange', this.handleVisibilityChange);

    const ctx = this.ctx;
    const master = this.master;
    const comp = this.compressorNode;
    const ambSrc = this.ambientSource;

    this.ctx = null;
    this.master = null;
    this.compressorNode = null;
    this.ambientGain = null;
    this.sfxGain = null;
    this.ambientSource = null;
    this.noiseBuffer = null;
    this.ambientBuffer = null;

    if (!ctx) return;
    try {
      if (master && ctx.state === 'running') {
        const now = ctx.currentTime;
        master.gain.cancelScheduledValues(now);
        master.gain.setValueAtTime(master.gain.value, now);
        master.gain.linearRampToValueAtTime(0, now + 0.24);
      }
      window.setTimeout(() => {
        try {
          ambSrc?.stop();
          ambSrc?.disconnect();
          comp?.disconnect();
          master?.disconnect();
        } catch {
          /* noop */
        }
        ctx.close().catch(() => {});
      }, 280);
    } catch {
      ctx.close().catch(() => {});
    }
  }

  public triggerCue(id: IntroCueId): boolean {
    if (this.closed || !this.started) return true;
    if (this.firedCues.has(id)) return true;
    if (!this.ctx || this.ctx.state !== 'running' || !this.sfxGain) return false;
    this.firedCues.add(id);

    switch (id) {
      case 'warpStart':
        // Arranque espacial bem sutil e suave
        this.playWhoosh(180, 1450, 1.35, 0.055);
        this.playSubSweep(40, 66, 1.3, 0.085);
        break;
      case 'slowDrop':
        // Queda suave de slow-motion + cintilação leve de brasas
        this.playSlowMoDrop();
        this.playEmberSparkle(1.6);
        break;
      case 'brandReveal':
        // Respiro harmónico delicado na entrada de ÀUDEO X
        this.playWhoosh(360, 820, 0.9, 0.04);
        break;
      case 'glint':
        // Brilho cristalino sutil no reflexo ótico
        this.playChime(587.33, 0.036, 1.15); // D5
        this.playChime(880.0, 0.024, 1.25);  // A5
        break;
      case 'exitWarp':
        // Transição suave para a página principal
        this.playWhoosh(1280, 110, 1.1, 0.065);
        this.playSubSweep(64, 32, 0.95, 0.08);
        break;
    }
    return true;
  }

  private attachUnlockListeners(): void {
    if (this.unlockListenersAttached) return;
    this.unlockListenersAttached = true;
    const opts: AddEventListenerOptions = { capture: true, passive: true };
    window.addEventListener('pointerdown', this.handleUserGesture, opts);
    window.addEventListener('mousedown', this.handleUserGesture, opts);
    window.addEventListener('touchstart', this.handleUserGesture, opts);
    window.addEventListener('touchend', this.handleUserGesture, opts);
    window.addEventListener('click', this.handleUserGesture, opts);
    window.addEventListener('keydown', this.handleUserGesture, opts);
    window.addEventListener('wheel', this.handleUserGesture, opts);
  }

  private detachUnlockListeners(): void {
    if (!this.unlockListenersAttached) return;
    this.unlockListenersAttached = false;
    const opts: EventListenerOptions = { capture: true };
    window.removeEventListener('pointerdown', this.handleUserGesture, opts);
    window.removeEventListener('mousedown', this.handleUserGesture, opts);
    window.removeEventListener('touchstart', this.handleUserGesture, opts);
    window.removeEventListener('touchend', this.handleUserGesture, opts);
    window.removeEventListener('click', this.handleUserGesture, opts);
    window.removeEventListener('keydown', this.handleUserGesture, opts);
    window.removeEventListener('wheel', this.handleUserGesture, opts);
  }

  private ensureContext(): AudioContext | null {
    if (this.closed) return null;
    if (this.ctx) return this.ctx;

    try {
      const AC =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      if (!AC) return null;

      const ctx = new AC();
      const compressor = ctx.createDynamicsCompressor();
      compressor.threshold.value = -18;
      compressor.knee.value = 20;
      compressor.ratio.value = 3.5;
      compressor.attack.value = 0.008;
      compressor.release.value = 0.25;

      const master = ctx.createGain();
      master.gain.value = 0.36;

      const ambientGain = ctx.createGain();
      ambientGain.gain.value = 0.0001;

      const sfxGain = ctx.createGain();
      sfxGain.gain.value = 0.85;

      ambientGain.connect(compressor);
      sfxGain.connect(compressor);
      compressor.connect(master);
      master.connect(ctx.destination);

      this.ctx = ctx;
      this.master = master;
      this.compressorNode = compressor;
      this.ambientGain = ambientGain;
      this.sfxGain = sfxGain;
      this.noiseBuffer = this.createNoiseBuffer(ctx);
      this.ambientBuffer = this.createAmbientLoopBuffer(ctx);

      ctx.onstatechange = () => {
        if (!this.closed && ctx.state === 'running') {
          this.onUnlocked();
        }
      };

      return ctx;
    } catch {
      return null;
    }
  }

  private unlockNow(): void {
    const ctx = this.ensureContext();
    if (!ctx || this.closed) return;

    if (ctx.state === 'running') {
      this.onUnlocked();
      return;
    }

    try {
      const promise = ctx.resume();
      if (promise && typeof promise.then === 'function') {
        promise
          .then(() => {
            if (!this.closed && ctx.state === 'running') {
              this.onUnlocked();
            }
          })
          .catch(() => {});
      }
    } catch {
      /* noop */
    }
  }

  private onUnlocked(): void {
    if (this.closed || !this.ctx || this.ctx.state !== 'running') return;
    this.detachUnlockListeners();
    this.startAmbientLoop();
  }

  private startAmbientLoop(): void {
    if (
      this.closed ||
      this.ambientPlaying ||
      !this.ctx ||
      !this.ambientBuffer ||
      !this.ambientGain
    ) {
      return;
    }
    this.ambientPlaying = true;
    const now = this.ctx.currentTime;

    const src = this.ctx.createBufferSource();
    src.buffer = this.ambientBuffer;
    src.loop = true;
    src.loopStart = 0;
    src.loopEnd = this.ambientBuffer.duration;
    src.connect(this.ambientGain);
    src.start(now);

    this.ambientSource = src;

    // Entra com fade-in bem suave e contínuo
    this.ambientGain.gain.cancelScheduledValues(now);
    this.ambientGain.gain.setValueAtTime(0.0001, now);
    this.ambientGain.gain.exponentialRampToValueAtTime(0.24, now + 2.2);
  }

  // Gera um loop estéreo de 16 segundos sem qualquer costura (acordes quentes + sinos suaves)
  private createAmbientLoopBuffer(ctx: AudioContext): AudioBuffer {
    const sr = ctx.sampleRate;
    const duration = 16.0;
    const totalSamples = Math.round(sr * duration);
    const buf = ctx.createBuffer(2, totalSamples, sr);
    const left = buf.getChannelData(0);
    const right = buf.getChannelData(1);

    // Progressão suave de 4 acordes quentes (Dadd9 -> Bm7 -> Gmaj9 -> Asus2)
    const chords: Array<{ center: number; freqs: number[] }> = [
      { center: 2.0, freqs: [73.42, 146.83, 220.0, 293.66, 329.63] },  // Dadd9
      { center: 6.0, freqs: [61.74, 123.47, 185.0, 293.66, 440.0] },   // Bm7
      { center: 10.0, freqs: [49.0, 98.0, 146.83, 246.94, 369.99] },   // Gmaj9
      { center: 14.0, freqs: [55.0, 110.0, 164.81, 246.94, 329.63] },  // Asus2
    ];

    const halfSpan = 2.85; // Cada acorde dura 5.7s com crossfade circular perfeito de 1.7s
    for (let c = 0; c < chords.length; c++) {
      const chord = chords[c];
      for (let fIdx = 0; fIdx < chord.freqs.length; fIdx++) {
        const freq = chord.freqs[fIdx];
        const amp = fIdx === 0 ? 0.095 : fIdx === 1 ? 0.075 : 0.052;
        const pan = fIdx === 0 ? 0 : (fIdx % 2 === 0 ? -0.32 : 0.32);
        const lGain = amp * (1 - Math.max(0, pan));
        const rGain = amp * (1 + Math.min(0, pan));
        const detune = 1 + (fIdx % 2 === 0 ? 0.0018 : -0.0018);

        for (let i = 0; i < totalSamples; i++) {
          const t = i / sr;
          // Distância circular dentro dos 16s para zero descontinuidade na emenda do loop
          let dt = Math.abs(t - chord.center);
          if (dt > duration * 0.5) dt = duration - dt;
          if (dt >= halfSpan) continue;

          const u = dt / halfSpan; // 0 no centro, 1 nas bordas
          const env = 0.5 * (1 + Math.cos(Math.PI * u)); // envelope suave elevado ao cosseno
          const ph = 2 * Math.PI * freq * t;
          const ph2 = 2 * Math.PI * (freq * detune) * t + fIdx * 0.7;
          const sample =
            (Math.sin(ph) * 0.72 + Math.sin(ph2) * 0.28 + Math.sin(ph * 2) * 0.06) *
            env;

          left[i] += sample * lGain;
          right[i] += sample * rGain;
        }
      }
    }

    // Quatro notas etéreas muito suaves estilo piano elétrico/harpa ao longo dos 16s
    const chimes: Array<{ time: number; freq: number; pan: number }> = [
      { time: 1.5, freq: 659.25, pan: -0.35 }, // E5
      { time: 5.5, freq: 587.33, pan: 0.35 },  // D5
      { time: 9.5, freq: 739.99, pan: -0.25 }, // F#5
      { time: 13.5, freq: 440.0, pan: 0.28 },  // A4
    ];

    for (let k = 0; k < chimes.length; k++) {
      const ch = chimes[k];
      const startIdx = Math.floor(ch.time * sr);
      const chimeLen = Math.floor(2.3 * sr);
      const lGain = 0.042 * (1 - Math.max(0, ch.pan));
      const rGain = 0.042 * (1 + Math.min(0, ch.pan));

      for (let j = 0; j < chimeLen; j++) {
        const idx = (startIdx + j) % totalSamples;
        const lt = j / sr;
        const attack = Math.min(1, lt / 0.045);
        const decay = Math.exp(-lt * 1.95);
        const tone =
          (Math.sin(2 * Math.PI * ch.freq * lt) * 0.8 +
            Math.sin(2 * Math.PI * (ch.freq * 2) * lt) * 0.16) *
          attack *
          decay;
        left[idx] += tone * lGain;
        right[idx] += tone * rGain;
      }
    }

    // Filtro passa-baixas analógico suave para deixar tudo aveludado
    const alpha = 0.14;
    let lpL = 0;
    let lpR = 0;
    for (let pass = 0; pass < 2; pass++) {
      for (let i = 0; i < totalSamples; i++) {
        lpL += alpha * (left[i] - lpL);
        lpR += alpha * (right[i] - lpR);
        left[i] = lpL;
        right[i] = lpR;
      }
    }

    return buf;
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
        data[i] = (b0 + b1 + b2 + white * 0.1) * 0.36;
      }
    }
    return buf;
  }

  private playSubSweep(startHz: number, endHz: number, dur: number, amp: number): void {
    const ctx = this.ctx;
    const dst = this.sfxGain;
    if (!ctx || !dst) return;
    const now = ctx.currentTime;
    const osc = ctx.createOscillator();
    const g = ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(startHz, now);
    osc.frequency.exponentialRampToValueAtTime(Math.max(20, endHz), now + dur);

    g.gain.setValueAtTime(0.0001, now);
    g.gain.linearRampToValueAtTime(amp, now + dur * 0.35);
    g.gain.exponentialRampToValueAtTime(0.0001, now + dur);

    osc.connect(g);
    g.connect(dst);
    osc.start(now);
    osc.stop(now + dur + 0.05);
  }

  private playSlowMoDrop(): void {
    const ctx = this.ctx;
    const dst = this.sfxGain;
    if (!ctx || !dst) return;
    const now = ctx.currentTime;

    const osc = ctx.createOscillator();
    const g = ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(86, now);
    osc.frequency.exponentialRampToValueAtTime(36, now + 0.65);

    g.gain.setValueAtTime(0.0001, now);
    g.gain.linearRampToValueAtTime(0.14, now + 0.035);
    g.gain.exponentialRampToValueAtTime(0.0001, now + 0.9);

    osc.connect(g);
    g.connect(dst);
    osc.start(now);
    osc.stop(now + 0.95);

    if (this.noiseBuffer) {
      const src = ctx.createBufferSource();
      src.buffer = this.noiseBuffer;
      const lp = ctx.createBiquadFilter();
      lp.type = 'lowpass';
      lp.frequency.setValueAtTime(1400, now);
      lp.frequency.exponentialRampToValueAtTime(160, now + 0.68);

      const ng = ctx.createGain();
      ng.gain.setValueAtTime(0.0001, now);
      ng.gain.linearRampToValueAtTime(0.05, now + 0.03);
      ng.gain.exponentialRampToValueAtTime(0.0001, now + 0.7);

      src.connect(lp);
      lp.connect(ng);
      ng.connect(dst);
      src.start(now);
      src.stop(now + 0.75);
    }
  }

  private playWhoosh(fromHz: number, toHz: number, dur: number, amp: number): void {
    const ctx = this.ctx;
    const dst = this.sfxGain;
    if (!ctx || !dst || !this.noiseBuffer) return;
    const now = ctx.currentTime;

    const src = ctx.createBufferSource();
    src.buffer = this.noiseBuffer;
    const filter = ctx.createBiquadFilter();
    filter.type = 'bandpass';
    filter.Q.value = 1.05;
    filter.frequency.setValueAtTime(Math.max(40, fromHz), now);
    filter.frequency.exponentialRampToValueAtTime(Math.max(40, toHz), now + dur);

    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, now);
    g.gain.linearRampToValueAtTime(amp, now + dur * 0.42);
    g.gain.exponentialRampToValueAtTime(0.0001, now + dur);

    src.connect(filter);
    filter.connect(g);
    g.connect(dst);
    src.start(now);
    src.stop(now + dur + 0.05);
  }

  private playEmberSparkle(spanSec: number): void {
    const ctx = this.ctx;
    const dst = this.sfxGain;
    if (!ctx || !dst || !this.noiseBuffer) return;
    const base = ctx.currentTime;
    const pops = 4;
    for (let i = 0; i < pops; i++) {
      const t = base + (i / pops) * spanSec + Math.random() * 0.16;
      const src = ctx.createBufferSource();
      src.buffer = this.noiseBuffer;
      const bp = ctx.createBiquadFilter();
      bp.type = 'bandpass';
      bp.frequency.setValueAtTime(1600 + (i % 3) * 650, t);
      bp.Q.value = 3.2;

      const g = ctx.createGain();
      g.gain.setValueAtTime(0.0001, t);
      g.gain.linearRampToValueAtTime(0.018, t + 0.01);
      g.gain.exponentialRampToValueAtTime(0.0001, t + 0.08);

      src.connect(bp);
      bp.connect(g);
      g.connect(dst);
      src.start(t, (i * 0.21) % 0.9, 0.1);
    }
  }

  private playChime(freq: number, amp: number, dur: number): void {
    const ctx = this.ctx;
    const dst = this.sfxGain;
    if (!ctx || !dst) return;
    const now = ctx.currentTime;

    const osc = ctx.createOscillator();
    const g = ctx.createGain();

    osc.type = 'sine';
    osc.frequency.setValueAtTime(freq, now);

    g.gain.setValueAtTime(0.0001, now);
    g.gain.linearRampToValueAtTime(amp, now + 0.03);
    g.gain.exponentialRampToValueAtTime(0.0001, now + dur);

    osc.connect(g);
    g.connect(dst);

    osc.start(now);
    osc.stop(now + dur + 0.05);
  }
}
