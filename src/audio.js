/**
 * Zero-dependency Web Audio API retro SFX synthesizer.
 * Uses a master GainNode at gain = 0.25 (matching cp.init()).
 */
export class SoundEngine {
  constructor() {
    this.ctx = null;
    this.master = null;
    this.muted = localStorage.getItem('flappy_muted') === '1';
  }

  ensureContext() {
    if (this.ctx) {
      if (this.ctx.state === 'suspended') {
        this.ctx.resume().catch(() => {});
      }
      return;
    }
    const AudioCtx = window.AudioContext || window.webkitAudioContext;
    if (!AudioCtx) return;
    this.ctx = new AudioCtx();
    this.master = this.ctx.createGain();
    this.master.gain.value = this.muted ? 0 : 0.25;
    this.master.connect(this.ctx.destination);
  }

  setMuted(muted) {
    this.muted = Boolean(muted);
    localStorage.setItem('flappy_muted', this.muted ? '1' : '0');
    if (this.master && this.ctx) {
      this.master.gain.setValueAtTime(this.muted ? 0 : 0.25, this.ctx.currentTime);
    }
  }

  toggleMute() {
    this.setMuted(!this.muted);
    return this.muted;
  }

  play(name) {
    if (this.muted) return;
    this.ensureContext();
    if (!this.ctx || !this.master) return;

    const now = this.ctx.currentTime;
    switch (name) {
      case 'flap':
        this.#tone('triangle', 260, 520, now, 0.08, 0.55);
        break;
      case 'score':
        this.#tone('square', 784, 784, now, 0.07, 0.35);
        this.#tone('square', 1046.5, 1046.5, now + 0.065, 0.14, 0.35);
        break;
      case 'super':
        this.#tone('triangle', 523.25, 523.25, now, 0.07, 0.45);
        this.#tone('triangle', 659.25, 659.25, now + 0.06, 0.07, 0.45);
        this.#tone('triangle', 783.99, 783.99, now + 0.12, 0.07, 0.45);
        this.#tone('triangle', 1046.5, 1046.5, now + 0.18, 0.18, 0.5);
        break;
      case 'hit':
        this.#noiseBurst(now, 0.12, 0.7);
        this.#tone('sawtooth', 180, 65, now, 0.14, 0.6);
        break;
      case 'die':
        this.#tone('sawtooth', 320, 90, now + 0.08, 0.24, 0.45);
        break;
      case 'swoosh':
        this.#tone('sine', 220, 440, now, 0.1, 0.3);
        break;
      default:
        break;
    }
  }

  #tone(type, f0, f1, start, dur, peak) {
    const osc = this.ctx.createOscillator();
    const gain = this.ctx.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(f0, start);
    if (f1 !== f0) {
      osc.frequency.exponentialRampToValueAtTime(Math.max(20, f1), start + dur);
    }
    gain.gain.setValueAtTime(0.001, start);
    gain.gain.linearRampToValueAtTime(peak, start + 0.01);
    gain.gain.exponentialRampToValueAtTime(0.001, start + dur);
    osc.connect(gain);
    gain.connect(this.master);
    osc.start(start);
    osc.stop(start + dur + 0.02);
  }

  #noiseBurst(start, dur, peak) {
    const sampleCount = Math.floor(this.ctx.sampleRate * dur);
    const buffer = this.ctx.createBuffer(1, sampleCount, this.ctx.sampleRate);
    const data = buffer.getChannelData(0);
    for (let i = 0; i < sampleCount; i++) {
      data[i] = (Math.random() * 2 - 1) * (1 - i / sampleCount);
    }
    const src = this.ctx.createBufferSource();
    src.buffer = buffer;
    const gain = this.ctx.createGain();
    gain.gain.setValueAtTime(peak, start);
    gain.gain.exponentialRampToValueAtTime(0.001, start + dur);
    src.connect(gain);
    gain.connect(this.master);
    src.start(start);
  }
}
