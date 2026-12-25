// Lightweight Web Audio API sound engine with safe gesture unlock & mute control

class SoundEngine {
  constructor() {
    this.enabled = localStorage.getItem('rs_sound') !== 'off';
    this.ctx = null;
    this.timers = new Set();
  }

  unlock() {
    if (!this.enabled) return;
    const AudioCtx = window.AudioContext || window.webkitAudioContext;
    if (!AudioCtx) return;
    try {
      if (!this.ctx) {
        this.ctx = new AudioCtx();
      }
      if (this.ctx.state === 'suspended') {
        this.ctx.resume().catch(() => {});
      }
    } catch {
      // Audio unavailable
    }
  }

  setEnabled(enabled) {
    this.enabled = Boolean(enabled);
    localStorage.setItem('rs_sound', this.enabled ? 'on' : 'off');
    if (!this.enabled) {
      this.stopPending();
    } else {
      this.unlock();
    }
  }

  stopPending() {
    for (const id of this.timers) clearTimeout(id);
    this.timers.clear();
  }

  schedule(fn, delayMs) {
    if (!this.enabled) return;
    const id = setTimeout(() => {
      this.timers.delete(id);
      if (this.enabled) fn();
    }, delayMs);
    this.timers.add(id);
  }

  tone(freq, duration, type = 'sine', volume = 0.09, slideTo = null) {
    if (!this.enabled) return;
    if (!this.ctx || this.ctx.state !== 'running') return;
    try {
      const now = this.ctx.currentTime;
      const osc = this.ctx.createOscillator();
      const gain = this.ctx.createGain();
      osc.type = type;
      osc.frequency.setValueAtTime(freq, now);
      if (slideTo !== null) {
        osc.frequency.exponentialRampToValueAtTime(slideTo, now + duration);
      }
      gain.gain.setValueAtTime(0.0001, now);
      gain.gain.linearRampToValueAtTime(volume, now + 0.01);
      gain.gain.exponentialRampToValueAtTime(0.0001, now + duration);
      osc.connect(gain);
      gain.connect(this.ctx.destination);
      osc.start(now);
      osc.stop(now + duration + 0.02);
    } catch {
      // ignore oscillator failures
    }
  }

  chipPlace() {
    this.tone(760, 0.055, 'triangle', 0.08, 1080);
  }

  chipRemove() {
    this.tone(520, 0.06, 'triangle', 0.06, 360);
  }

  tickUrgent() {
    this.tone(880, 0.045, 'sine', 0.045);
  }

  lockBets() {
    this.tone(330, 0.14, 'triangle', 0.08, 220);
  }

  dieReveal() {
    this.tone(240 + Math.random() * 140, 0.055, 'triangle', 0.075, 160);
    this.schedule(() => this.tone(420 + Math.random() * 180, 0.035, 'sine', 0.04), 28);
  }

  win() {
    this.tone(523.25, 0.13, 'triangle', 0.09);
    this.schedule(() => this.tone(659.25, 0.14, 'triangle', 0.09), 110);
    this.schedule(() => this.tone(783.99, 0.28, 'triangle', 0.1), 220);
  }

  loss() {
    this.tone(260, 0.18, 'triangle', 0.065, 195);
  }

  houseDiscard() {
    this.tone(196, 0.35, 'sawtooth', 0.045, 130);
    this.schedule(() => this.tone(155.56, 0.4, 'triangle', 0.055, 110), 120);
  }

  chat() {
    this.tone(940, 0.065, 'sine', 0.04);
  }
}

export const sound = new SoundEngine();
