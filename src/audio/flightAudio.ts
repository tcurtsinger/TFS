/**
 * All game sound, synthesized with Web Audio (no audio files): a two-stroke engine and prop, wind
 * over the open frame, hull hiss and splashes on the lake, an airframe rumble in the buffet, the stall
 * horn, a crash, and an optional variometer. Follows the volume/mute settings. Browsers only start audio after a click or key, so
 * the context is created on the first pointerdown/keydown (the "Start flying" click counts).
 */
import type { Aircraft } from '../core/contracts';
import { effectiveVolume, onSettingsChange, settings } from '../core/settings';
import { buffetSound, engineSound, splashGain, varioSound, waterSound, windSound } from './soundParams';

/** Seconds for parameters to glide to new values (no clicks). */
const GLIDE = 0.08;
/**
 * The rumble's band (~100 Hz wide) holds a small share of white noise's power, about 1/17 of its
 * level, against ~1/4 for the wider wind band: this brings a full buffet to roughly the engine's level / 5.
 */
const RUMBLE_MAKEUP = 4;

interface Graph {
  ctx: AudioContext;
  master: GainNode;
  noise: AudioBuffer;
  engineSaw: OscillatorNode;
  engineSub: OscillatorNode;
  engineFilter: BiquadFilterNode;
  engineGain: GainNode;
  propOsc: OscillatorNode;
  propGain: GainNode;
  windFilter: BiquadFilterNode;
  windGain: GainNode;
  waterGain: GainNode;
  rumbleFilter: BiquadFilterNode;
  rumbleShake: OscillatorNode;
  rumbleGain: GainNode;
  stallGain: GainNode;
  varioOsc: OscillatorNode;
  varioGain: GainNode;
}

export class FlightAudio {
  private g: Graph | null = null;
  private varioPhase = 0;
  private stallPhase = 0;

  constructor() {
    const start = () => {
      this.ensure();
      void this.g?.ctx.resume();
    };
    window.addEventListener('pointerdown', start, { capture: true });
    window.addEventListener('keydown', start, { capture: true });
    onSettingsChange(() => this.applyVolume());
    // A hidden tab stops requestAnimationFrame, so update() never runs to fade out: suspend the
    // whole context instead, and pick up again when the tab comes back.
    document.addEventListener('visibilitychange', () => {
      const ctx = this.g?.ctx;
      if (!ctx) return;
      if (document.hidden) void ctx.suspend();
      else void ctx.resume();
    });
  }

  /** Call once per rendered frame, after physics (reads this frame's events). */
  update(aircraft: Aircraft, paused: boolean, dt: number): void {
    const g = this.g;
    if (!g) return;
    const t = g.ctx.currentTime;
    const s = aircraft.state;
    const quiet = paused;
    g.master.gain.setTargetAtTime(quiet ? 0 : effectiveVolume() * 0.6, t, quiet ? 0.03 : 0.15);
    if (quiet) return;

    const e = engineSound(s);
    g.engineSaw.frequency.setTargetAtTime(Math.max(1, e.firing), t, GLIDE);
    g.engineSub.frequency.setTargetAtTime(Math.max(1, e.firing / 2), t, GLIDE);
    g.engineFilter.frequency.setTargetAtTime(e.cutoff, t, GLIDE);
    g.engineGain.gain.setTargetAtTime(e.gain * 0.35, t, GLIDE);
    g.propOsc.frequency.setTargetAtTime(Math.max(1, e.bladePass), t, GLIDE);
    g.propGain.gain.setTargetAtTime(e.gain * 0.25, t, GLIDE);

    const w = windSound(s);
    g.windFilter.frequency.setTargetAtTime(w.freq, t, GLIDE);
    g.windGain.gain.setTargetAtTime(w.gain, t, GLIDE);
    g.waterGain.gain.setTargetAtTime(waterSound(s), t, GLIDE);

    const b = buffetSound(s);
    g.rumbleFilter.frequency.setTargetAtTime(b.freq, t, GLIDE);
    g.rumbleShake.frequency.setTargetAtTime(b.rate, t, GLIDE);
    g.rumbleGain.gain.setTargetAtTime(b.gain * RUMBLE_MAKEUP, t, 0.05);

    // Stall horn: a pulsing buzz while the warning is on.
    this.stallPhase = s.stallWarning ? (this.stallPhase + dt * 4) % 1 : 0;
    g.stallGain.gain.setTargetAtTime(s.stallWarning && this.stallPhase < 0.6 ? 0.18 : 0, t, 0.01);

    // Variometer beeps (if turned on in settings).
    const v = varioSound(s);
    if (settings.vario && v.on) {
      this.varioPhase = (this.varioPhase + dt * v.rate) % 1;
      g.varioOsc.frequency.setTargetAtTime(v.freq, t, 0.02);
      g.varioGain.gain.setTargetAtTime(this.varioPhase < 0.5 ? 0.12 : 0, t, 0.008);
    } else {
      this.varioPhase = 0;
      g.varioGain.gain.setTargetAtTime(0, t, 0.02);
    }

    for (const ev of aircraft.events) {
      if (ev.type === 'touchdown' && ev.onWater) this.burst(splashGain(ev.sinkRate), 1_400, 0.5);
      if (ev.type === 'crash') {
        this.burst(1, 900, 1.4);
        this.thump();
      }
    }
  }

  /** For checks in dev: the live values of the main voices, or null before the first gesture. */
  debugState(): Record<string, number | string> | null {
    const g = this.g;
    if (!g) return null;
    return {
      state: g.ctx.state,
      master: g.master.gain.value,
      engineHz: g.engineSaw.frequency.value,
      engineGain: g.engineGain.gain.value,
      windGain: g.windGain.gain.value,
      waterGain: g.waterGain.gain.value,
      rumbleGain: g.rumbleGain.gain.value,
      stallGain: g.stallGain.gain.value,
    };
  }

  private applyVolume(): void {
    const g = this.g;
    if (g) g.master.gain.setTargetAtTime(effectiveVolume() * 0.6, g.ctx.currentTime, 0.05);
  }

  /** Build the audio graph once, on the first user gesture. */
  private ensure(): void {
    if (this.g) return;
    const AC = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AC) return;
    const ctx = new AC();
    const master = ctx.createGain();
    master.gain.value = 0;
    // Gentle limiter so a crash on top of full power doesn't clip.
    const comp = ctx.createDynamicsCompressor();
    comp.threshold.value = -10;
    comp.ratio.value = 6;
    master.connect(comp).connect(ctx.destination);

    // Two seconds of white noise, looped by every noise voice.
    const noise = ctx.createBuffer(1, ctx.sampleRate * 2, ctx.sampleRate);
    const data = noise.getChannelData(0);
    let seed = 1;
    for (let i = 0; i < data.length; i++) {
      seed = (seed * 16807) % 2147483647;
      data[i] = (seed / 2147483647) * 2 - 1;
    }
    const noiseSource = () => {
      const n = ctx.createBufferSource();
      n.buffer = noise;
      n.loop = true;
      n.start();
      return n;
    };

    // Engine: a sawtooth at the firing rate plus a square an octave down (two-stroke roughness),
    // through a waveshaper for rasp and a low-pass that opens with throttle.
    const engineSaw = ctx.createOscillator();
    engineSaw.type = 'sawtooth';
    const engineSub = ctx.createOscillator();
    engineSub.type = 'square';
    const subGain = ctx.createGain();
    subGain.gain.value = 0.35;
    const shaper = ctx.createWaveShaper();
    shaper.curve = rasp();
    const engineFilter = ctx.createBiquadFilter();
    engineFilter.type = 'lowpass';
    engineFilter.Q.value = 2;
    const engineGain = ctx.createGain();
    engineGain.gain.value = 0;
    engineSaw.connect(shaper);
    engineSub.connect(subGain).connect(shaper);
    // A little noise in the exhaust.
    const exhaust = noiseSource();
    const exhaustGain = ctx.createGain();
    exhaustGain.gain.value = 0.12;
    exhaust.connect(exhaustGain).connect(engineFilter);
    shaper.connect(engineFilter).connect(engineGain).connect(master);
    engineSaw.start();
    engineSub.start();

    // Prop: a soft triangle at the blade-pass frequency.
    const propOsc = ctx.createOscillator();
    propOsc.type = 'triangle';
    const propGain = ctx.createGain();
    propGain.gain.value = 0;
    propOsc.connect(propGain).connect(master);
    propOsc.start();

    // Wind: band-passed noise.
    const windFilter = ctx.createBiquadFilter();
    windFilter.type = 'bandpass';
    windFilter.Q.value = 0.6;
    const windGain = ctx.createGain();
    windGain.gain.value = 0;
    noiseSource().connect(windFilter).connect(windGain).connect(master);

    // Water: high-passed noise.
    const waterFilter = ctx.createBiquadFilter();
    waterFilter.type = 'highpass';
    waterFilter.frequency.value = 1_800;
    const waterGain = ctx.createGain();
    waterGain.gain.value = 0;
    noiseSource().connect(waterFilter).connect(waterGain).connect(master);

    // Buffet rumble: low band-passed noise, shaken by a slow sine (tremolo between 0 and 1).
    const rumbleFilter = ctx.createBiquadFilter();
    rumbleFilter.type = 'bandpass';
    rumbleFilter.Q.value = 1.2;
    const rumbleShaken = ctx.createGain();
    rumbleShaken.gain.value = 0.5;
    const rumbleShake = ctx.createOscillator();
    rumbleShake.type = 'sine';
    const shakeDepth = ctx.createGain();
    shakeDepth.gain.value = 0.5;
    rumbleShake.connect(shakeDepth).connect(rumbleShaken.gain);
    rumbleShake.start();
    const rumbleGain = ctx.createGain();
    rumbleGain.gain.value = 0;
    noiseSource().connect(rumbleFilter).connect(rumbleShaken).connect(rumbleGain).connect(master);

    // Stall horn: two square waves a little apart (a buzzy horn).
    const stallGain = ctx.createGain();
    stallGain.gain.value = 0;
    for (const f of [415, 440]) {
      const o = ctx.createOscillator();
      o.type = 'square';
      o.frequency.value = f;
      o.connect(stallGain);
      o.start();
    }
    const stallFilter = ctx.createBiquadFilter();
    stallFilter.type = 'lowpass';
    stallFilter.frequency.value = 2_000;
    stallGain.connect(stallFilter).connect(master);

    // Variometer: a sine.
    const varioOsc = ctx.createOscillator();
    varioOsc.type = 'sine';
    const varioGain = ctx.createGain();
    varioGain.gain.value = 0;
    varioOsc.connect(varioGain).connect(master);
    varioOsc.start();

    this.g = {
      ctx, master, noise, engineSaw, engineSub, engineFilter, engineGain, propOsc, propGain,
      windFilter, windGain, waterGain, rumbleFilter, rumbleShake, rumbleGain, stallGain, varioOsc, varioGain,
    };
  }

  /** A short noise burst (splash, crash debris). */
  private burst(gain: number, cutoff: number, seconds: number): void {
    const g = this.g;
    if (!g) return;
    const t = g.ctx.currentTime;
    const src = g.ctx.createBufferSource();
    src.buffer = g.noise;
    const f = g.ctx.createBiquadFilter();
    f.type = 'lowpass';
    f.frequency.setValueAtTime(cutoff * 2, t);
    f.frequency.exponentialRampToValueAtTime(cutoff / 3, t + seconds);
    const env = g.ctx.createGain();
    env.gain.setValueAtTime(0, t);
    env.gain.linearRampToValueAtTime(gain * 0.6, t + 0.02);
    env.gain.exponentialRampToValueAtTime(0.001, t + seconds);
    src.connect(f).connect(env).connect(g.master);
    src.start(t);
    src.stop(t + seconds + 0.05);
  }

  /** A low thump (impact). */
  private thump(): void {
    const g = this.g;
    if (!g) return;
    const t = g.ctx.currentTime;
    const o = g.ctx.createOscillator();
    o.type = 'sine';
    o.frequency.setValueAtTime(90, t);
    o.frequency.exponentialRampToValueAtTime(35, t + 0.4);
    const env = g.ctx.createGain();
    env.gain.setValueAtTime(0.7, t);
    env.gain.exponentialRampToValueAtTime(0.001, t + 0.6);
    o.connect(env).connect(g.master);
    o.start(t);
    o.stop(t + 0.7);
  }
}

/** Soft-clipping curve for the engine's rasp. */
function rasp(): Float32Array<ArrayBuffer> {
  const n = 1024;
  const curve = new Float32Array(new ArrayBuffer(n * 4));
  for (let i = 0; i < n; i++) {
    const x = (i / (n - 1)) * 2 - 1;
    curve[i] = Math.tanh(2.5 * x);
  }
  return curve;
}
