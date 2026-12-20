// WebAudio: CC0 samples (Kenney) for footsteps, jumps, coins and UI, synthesised chimes for quiz feedback
// and unlocks, a calm generative soundtrack and a looping ambience bed. Starts on the first user gesture.
import { assetUrl } from "../engine/assets";

type Sample = "jump" | "land" | "coin" | "toggle" | "placement-a" | "walking" | "ambience";
const SAMPLES: Sample[] = ["jump", "land", "coin", "toggle", "placement-a", "walking", "ambience"];

const PENTA = [0, 2, 4, 7, 9];
const CHORDS = [[0, 4, 7], [-3, 0, 4], [-7, -3, 0], [-5, -1, 2]]; // C, Am, F, G (relative to C4)
const midiHz = (semisFromC4: number) => 261.63 * Math.pow(2, semisFromC4 / 12);

export class AudioManager {
  ctx: AudioContext | null = null;
  private master!: GainNode;
  private musicGain!: GainNode;
  private sfxGain!: GainNode;
  private buffers = new Map<Sample, AudioBuffer>();
  private musicVol = 0.5;
  private sfxVol = 0.9;
  private schedulerTimer = 0;
  private nextBar = 0;
  private bar = 0;
  private ambience: AudioBufferSourceNode | null = null;
  private delay!: DelayNode;
  musicOn = false;

  /** Must be called from a user gesture (tap / click / key). Safe to call repeatedly. */
  async unlock() {
    if (!this.ctx) {
      const Ctx = window.AudioContext ?? (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      if (!Ctx) return;
      this.ctx = new Ctx();
      this.master = this.ctx.createGain();
      this.master.connect(this.ctx.destination);
      this.musicGain = this.ctx.createGain(); this.musicGain.connect(this.master);
      this.sfxGain = this.ctx.createGain(); this.sfxGain.connect(this.master);
      this.delay = this.ctx.createDelay(1); this.delay.delayTime.value = 0.36;
      const fb = this.ctx.createGain(); fb.gain.value = 0.32;
      const wet = this.ctx.createGain(); wet.gain.value = 0.35;
      this.delay.connect(fb); fb.connect(this.delay); this.delay.connect(wet); wet.connect(this.musicGain);
      this.setVolumes(this.musicVol, this.sfxVol);
      void this.loadSamples();
    }
    if (this.ctx.state === "suspended") await this.ctx.resume().catch(() => undefined);
  }

  private async loadSamples() {
    await Promise.all(SAMPLES.map(async (s) => {
      try {
        const res = await fetch(assetUrl(`audio/${s}.ogg`));
        const buf = await res.arrayBuffer();
        this.buffers.set(s, await this.ctx!.decodeAudioData(buf));
      } catch { /* a missing sample just stays silent */ }
    }));
    if (this.musicOn) this.startAmbience();
  }

  setVolumes(music: number, sfx: number) {
    this.musicVol = music; this.sfxVol = sfx;
    if (!this.ctx) return;
    this.musicGain.gain.setTargetAtTime(music * 0.55, this.ctx.currentTime, 0.1);
    this.sfxGain.gain.setTargetAtTime(sfx, this.ctx.currentTime, 0.05);
  }

  play(name: Sample, volume = 1, rate = 1) {
    const b = this.buffers.get(name);
    if (!this.ctx || !b || this.sfxVol <= 0) return;
    const src = this.ctx.createBufferSource();
    src.buffer = b; src.playbackRate.value = rate;
    const g = this.ctx.createGain(); g.gain.value = volume;
    src.connect(g); g.connect(this.sfxGain);
    src.start();
  }

  footstep() { this.play("walking", 0.25, 0.9 + Math.random() * 0.25); }

  private tone(freq: number, start: number, dur: number, type: OscillatorType, vol: number, out: AudioNode = this.sfxGain) {
    const c = this.ctx!;
    const o = c.createOscillator(), g = c.createGain();
    o.type = type; o.frequency.value = freq;
    g.gain.setValueAtTime(0.0001, start);
    g.gain.exponentialRampToValueAtTime(vol, start + 0.015);
    g.gain.exponentialRampToValueAtTime(0.0001, start + dur);
    o.connect(g); g.connect(out);
    o.start(start); o.stop(start + dur + 0.05);
  }

  chime(kind: "correct" | "wrong" | "levelup" | "unlock" | "click" | "open" | "reward" | "quest" | "select") {
    if (!this.ctx || this.sfxVol <= 0) return;
    const t = this.ctx.currentTime;
    switch (kind) {
      case "correct": this.tone(659, t, 0.25, "triangle", 0.35); this.tone(988, t + 0.09, 0.35, "triangle", 0.3); break;
      case "wrong": this.tone(196, t, 0.28, "square", 0.08); this.tone(155, t + 0.12, 0.32, "square", 0.07); break;
      case "levelup": [0, 4, 7, 12, 16].forEach((s, i) => this.tone(midiHz(s + 12), t + i * 0.09, 0.5, "triangle", 0.28)); break;
      case "unlock": [0, 7, 12, 19, 24].forEach((s, i) => this.tone(midiHz(s), t + i * 0.14, 1.2, "sine", 0.25)); break;
      case "reward": this.play("coin", 0.8); this.tone(1319, t + 0.05, 0.3, "sine", 0.12); break;
      case "quest": this.tone(523, t, 0.2, "triangle", 0.22); this.tone(784, t + 0.1, 0.3, "triangle", 0.2); break;
      case "open": this.play("placement-a", 0.8); this.tone(880, t + 0.1, 0.4, "sine", 0.15); break;
      case "select": this.tone(740, t, 0.08, "sine", 0.12); break;
      case "click": this.play("toggle", 0.5); break;
    }
  }

  startMusic() {
    this.musicOn = true;
    if (!this.ctx || this.schedulerTimer) return;
    this.nextBar = this.ctx.currentTime + 0.2;
    this.schedulerTimer = window.setInterval(() => this.schedule(), 250);
    this.startAmbience();
  }

  stopMusic() {
    this.musicOn = false;
    clearInterval(this.schedulerTimer); this.schedulerTimer = 0;
    try { this.ambience?.stop(); } catch { /* already stopped */ }
    this.ambience = null;
  }

  private startAmbience() {
    const b = this.buffers.get("ambience");
    if (!this.ctx || !b || this.ambience) return;
    const src = this.ctx.createBufferSource();
    src.buffer = b; src.loop = true;
    const g = this.ctx.createGain(); g.gain.value = 0.35;
    src.connect(g); g.connect(this.musicGain);
    src.start();
    this.ambience = src;
  }

  /** Schedules one 4-second bar ahead: a soft pad chord and a few pentatonic plucks. */
  private schedule() {
    const c = this.ctx!;
    while (this.nextBar < c.currentTime + 1.5) {
      const t = this.nextBar, chord = CHORDS[this.bar % 4];
      for (const s of chord) {
        const o = c.createOscillator(), g = c.createGain(), f = c.createBiquadFilter();
        o.type = "triangle"; o.frequency.value = midiHz(s - 12); o.detune.value = (Math.random() - 0.5) * 8;
        f.type = "lowpass"; f.frequency.value = 900;
        g.gain.setValueAtTime(0.0001, t); g.gain.linearRampToValueAtTime(0.05, t + 1.2); g.gain.linearRampToValueAtTime(0.0001, t + 4.1);
        o.connect(f); f.connect(g); g.connect(this.musicGain);
        o.start(t); o.stop(t + 4.2);
      }
      for (let i = 0; i < 8; i++) {
        if (Math.random() < 0.45) continue;
        const note = PENTA[Math.floor(Math.random() * PENTA.length)] + (Math.random() < 0.3 ? 12 : 0) + 12;
        const nt = t + i * 0.5;
        const o = c.createOscillator(), g = c.createGain();
        o.type = "sine"; o.frequency.value = midiHz(note);
        g.gain.setValueAtTime(0.0001, nt); g.gain.exponentialRampToValueAtTime(0.06, nt + 0.01); g.gain.exponentialRampToValueAtTime(0.0001, nt + 0.9);
        o.connect(g); g.connect(this.musicGain); g.connect(this.delay);
        o.start(nt); o.stop(nt + 1);
      }
      this.nextBar += 4; this.bar++;
    }
  }
}
