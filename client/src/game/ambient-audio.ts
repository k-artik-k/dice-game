// Subtle environmental audio (wind, occasional birds, extremely distant crowd murmur)
// Zero background music, zero loud cheering, independent ambience volume & mute.

const STORAGE_VOL = 'dg_ambience_vol';
const STORAGE_MUTE = 'dg_ambience_mute';
const STORAGE_SFX_MUTE = 'dg_sfx_mute';

export class TabletopAudio {
  private ctx: AudioContext | null = null;
  private ambienceGain: GainNode | null = null;
  private sfxGain: GainNode | null = null;
  private running = false;
  private birdTimer: number | null = null;
  private sources: AudioNode[] = [];

  public ambienceVolume: number;
  public ambienceMuted: boolean;
  public sfxMuted: boolean;

  constructor() {
    const savedVol = Number(localStorage.getItem(STORAGE_VOL));
    this.ambienceVolume = Number.isFinite(savedVol) && savedVol >= 0 && savedVol <= 1 ? savedVol : 0.45;
    this.ambienceMuted = localStorage.getItem(STORAGE_MUTE) === '1';
    this.sfxMuted = localStorage.getItem(STORAGE_SFX_MUTE) === '1';
  }

  public unlock(): void {
    const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return;

    try {
      if (!this.ctx) {
        this.ctx = new AudioCtx();
        this.ambienceGain = this.ctx.createGain();
        this.ambienceGain.gain.value = this.ambienceMuted ? 0 : this.ambienceVolume;
        this.ambienceGain.connect(this.ctx.destination);

        this.sfxGain = this.ctx.createGain();
        this.sfxGain.gain.value = this.sfxMuted ? 0 : 0.85;
        this.sfxGain.connect(this.ctx.destination);
      }
      if (this.ctx.state === 'suspended') {
        this.ctx.resume().catch(() => {});
      }
      if (!this.running && this.ctx.state === 'running') {
        this.startAmbienceBeds();
      } else if (!this.running) {
        this.ctx.addEventListener(
          'statechange',
          () => {
            if (this.ctx && this.ctx.state === 'running' && !this.running) {
              this.startAmbienceBeds();
            }
          },
          { once: true }
        );
      }
    } catch {
      // Web Audio blocked or unavailable
    }
  }

  public setAmbienceVolume(vol: number): void {
    const clamped = Math.max(0, Math.min(1, vol));
    this.ambienceVolume = clamped;
    localStorage.setItem(STORAGE_VOL, String(clamped));
    if (this.ambienceGain && this.ctx) {
      const target = this.ambienceMuted ? 0 : clamped;
      this.ambienceGain.gain.setTargetAtTime(target, this.ctx.currentTime, 0.08);
    }
  }

  public setAmbienceMuted(muted: boolean): void {
    this.ambienceMuted = muted;
    localStorage.setItem(STORAGE_MUTE, muted ? '1' : '0');
    if (this.ambienceGain && this.ctx) {
      this.ambienceGain.gain.setTargetAtTime(muted ? 0 : this.ambienceVolume, this.ctx.currentTime, 0.08);
    }
  }

  public setSfxMuted(muted: boolean): void {
    this.sfxMuted = muted;
    localStorage.setItem(STORAGE_SFX_MUTE, muted ? '1' : '0');
    if (this.sfxGain && this.ctx) {
      this.sfxGain.gain.setTargetAtTime(muted ? 0 : 0.85, this.ctx.currentTime, 0.04);
    }
  }

  private createNoiseBuffer(seconds: number, pink: boolean): AudioBuffer {
    const ctx = this.ctx!;
    const length = Math.floor(ctx.sampleRate * seconds);
    const buffer = ctx.createBuffer(1, length, ctx.sampleRate);
    const data = buffer.getChannelData(0);

    let b0 = 0, b1 = 0, b2 = 0;
    for (let i = 0; i < length; i++) {
      const white = Math.random() * 2 - 1;
      if (pink) {
        b0 = 0.997 * b0 + white * 0.029;
        b1 = 0.985 * b1 + white * 0.032;
        b2 = 0.950 * b2 + white * 0.048;
        data[i] = (b0 + b1 + b2 + white * 0.015) * 0.6;
      } else {
        data[i] = white;
      }
    }
    return buffer;
  }

  private startAmbienceBeds(): void {
    if (!this.ctx || !this.ambienceGain || this.running) return;
    this.running = true;

    // 1. Gentle wind breeze (filtered pink noise with slow LFO modulation)
    const windBuf = this.createNoiseBuffer(6, true);
    const windSrc = this.ctx.createBufferSource();
    windSrc.buffer = windBuf;
    windSrc.loop = true;

    const windFilter = this.ctx.createBiquadFilter();
    windFilter.type = 'bandpass';
    windFilter.frequency.value = 310;
    windFilter.Q.value = 0.6;

    const windGain = this.ctx.createGain();
    windGain.gain.value = 0.14;

    const lfo = this.ctx.createOscillator();
    lfo.frequency.value = 0.09;
    const lfoDepth = this.ctx.createGain();
    lfoDepth.gain.value = 110;
    lfo.connect(lfoDepth);
    lfoDepth.connect(windFilter.frequency);

    windSrc.connect(windFilter);
    windFilter.connect(windGain);
    windGain.connect(this.ambienceGain);
    windSrc.start();
    lfo.start();
    this.sources.push(windSrc, lfo);

    // 2. Extremely distant crowd murmur (very low volume band-passed pink noise bed)
    const crowdBuf = this.createNoiseBuffer(8, true);
    const crowdSrc = this.ctx.createBufferSource();
    crowdSrc.buffer = crowdBuf;
    crowdSrc.loop = true;

    const crowdFilter = this.ctx.createBiquadFilter();
    crowdFilter.type = 'bandpass';
    crowdFilter.frequency.value = 620;
    crowdFilter.Q.value = 1.4;

    const crowdGain = this.ctx.createGain();
    crowdGain.gain.value = 0.022;

    const crowdLfo = this.ctx.createOscillator();
    crowdLfo.frequency.value = 0.17;
    const crowdDepth = this.ctx.createGain();
    crowdDepth.gain.value = 0.008;
    crowdLfo.connect(crowdDepth);
    crowdDepth.connect(crowdGain.gain);

    crowdSrc.connect(crowdFilter);
    crowdFilter.connect(crowdGain);
    crowdGain.connect(this.ambienceGain);
    crowdSrc.start();
    crowdLfo.start();
    this.sources.push(crowdSrc, crowdLfo);

    // 3. Occasional distant birds
    this.scheduleNextBird();
  }

  private scheduleNextBird(): void {
    const delayMs = 4500 + Math.random() * 9000;
    this.birdTimer = window.setTimeout(() => {
      if (!this.running || !this.ctx || !this.ambienceGain || this.ambienceMuted) {
        if (this.running) this.scheduleNextBird();
        return;
      }
      if (this.ctx.state === 'running' && !document.hidden) {
        this.playBirdChirp();
      }
      this.scheduleNextBird();
    }, delayMs);
  }

  private playBirdChirp(): void {
    if (!this.ctx || !this.ambienceGain) return;
    const now = this.ctx.currentTime;
    const chirps = Math.random() < 0.45 ? 2 : 1;
    const baseFreq = 2500 + Math.random() * 1400;

    for (let i = 0; i < chirps; i++) {
      const t = now + i * 0.14;
      const osc = this.ctx.createOscillator();
      const gain = this.ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(baseFreq, t);
      osc.frequency.exponentialRampToValueAtTime(baseFreq * (1.2 + Math.random() * 0.25), t + 0.06);
      osc.frequency.exponentialRampToValueAtTime(baseFreq * 0.9, t + 0.11);

      gain.gain.setValueAtTime(0.0001, t);
      gain.gain.linearRampToValueAtTime(0.016, t + 0.018);
      gain.gain.exponentialRampToValueAtTime(0.0001, t + 0.12);

      osc.connect(gain);
      gain.connect(this.ambienceGain);
      osc.start(t);
      osc.stop(t + 0.14);
    }
  }

  // Subtle tabletop foley SFX
  public playNotePlace(): void {
    if (this.sfxMuted || !this.ctx || !this.sfxGain || this.ctx.state !== 'running') return;
    const now = this.ctx.currentTime;
    const buf = this.createNoiseBuffer(0.075, false);
    const src = this.ctx.createBufferSource();
    src.buffer = buf;

    const filter = this.ctx.createBiquadFilter();
    filter.type = 'bandpass';
    filter.frequency.setValueAtTime(2200, now);
    filter.frequency.exponentialRampToValueAtTime(1100, now + 0.06);
    filter.Q.value = 1.2;

    const gain = this.ctx.createGain();
    gain.gain.setValueAtTime(0.001, now);
    gain.gain.linearRampToValueAtTime(0.09, now + 0.01);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.07);

    src.connect(filter);
    filter.connect(gain);
    gain.connect(this.sfxGain);
    src.start(now);
  }

  public playDieTap(): void {
    if (this.sfxMuted || !this.ctx || !this.sfxGain || this.ctx.state !== 'running') return;
    const now = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    const gain = this.ctx.createGain();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(420 + Math.random() * 140, now);
    osc.frequency.exponentialRampToValueAtTime(190, now + 0.045);

    gain.gain.setValueAtTime(0.001, now);
    gain.gain.linearRampToValueAtTime(0.08, now + 0.005);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.05);

    osc.connect(gain);
    gain.connect(this.sfxGain);
    osc.start(now);
    osc.stop(now + 0.06);
  }

  public playPayout(won: boolean): void {
    if (this.sfxMuted || !this.ctx || !this.sfxGain || this.ctx.state !== 'running') return;
    const now = this.ctx.currentTime;
    const notes = won ? [392, 493.88, 587.33] : [261.63, 220];
    notes.forEach((freq, i) => {
      const t = now + i * 0.095;
      const osc = this.ctx!.createOscillator();
      const gain = this.ctx!.createGain();
      osc.type = 'triangle';
      osc.frequency.value = freq;
      gain.gain.setValueAtTime(0.001, t);
      gain.gain.linearRampToValueAtTime(0.06, t + 0.012);
      gain.gain.exponentialRampToValueAtTime(0.001, t + 0.18);
      osc.connect(gain);
      gain.connect(this.sfxGain!);
      osc.start(t);
      osc.stop(t + 0.2);
    });
  }

  public dispose(): void {
    this.running = false;
    if (this.birdTimer !== null) {
      clearTimeout(this.birdTimer);
      this.birdTimer = null;
    }
    for (const s of this.sources) {
      try {
        (s as AudioScheduledSourceNode).stop();
      } catch {
        // ignore
      }
    }
    this.sources = [];
    if (this.ctx) {
      this.ctx.close().catch(() => {});
      this.ctx = null;
    }
  }
}

export const tabletopAudio = new TabletopAudio();
