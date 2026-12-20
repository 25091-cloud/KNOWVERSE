// NPC behaviour as a small pure state machine (unit-tested): idle → wander (on a leash around home) →
// notice the player (turn to face, wave) → talk (frozen, facing the player). Guardians never wander.
import { rng } from "../core/random";

export type BrainState = "idle" | "wander" | "notice" | "talk";
export interface BrainOutput { moveX: number; moveZ: number; faceX: number | null; faceZ: number | null; anim: "idle" | "walk" | "wave" }

export interface BrainOptions { leash: number; guardian: boolean; seed: number; noticeRadius?: number; walkSpeed?: number }

export class NpcBrain {
  state: BrainState = "idle";
  private timer: number;
  private tx = 0;
  private tz = 0;
  private waved = false;
  private readonly rand: () => number;
  readonly noticeRadius: number;
  readonly walkSpeed: number;

  constructor(readonly homeX: number, readonly homeZ: number, readonly opts: BrainOptions) {
    this.rand = rng(opts.seed);
    this.timer = 1 + this.rand() * 3;
    this.noticeRadius = opts.noticeRadius ?? 6;
    this.walkSpeed = opts.walkSpeed ?? 1.3;
  }

  /** @param talking whether the game has this NPC in a dialogue right now */
  update(dt: number, x: number, z: number, playerX: number, playerZ: number, talking: boolean): BrainOutput {
    const out: BrainOutput = { moveX: 0, moveZ: 0, faceX: null, faceZ: null, anim: "idle" };
    const pd = Math.hypot(playerX - x, playerZ - z);

    if (talking) { this.state = "talk"; out.faceX = playerX; out.faceZ = playerZ; return out; }
    if (this.state === "talk") { this.state = "idle"; this.timer = 2 + this.rand() * 2; }

    if (pd < this.noticeRadius) {
      if (this.state !== "notice") { this.state = "notice"; this.waved = false; }
      out.faceX = playerX; out.faceZ = playerZ;
      if (!this.waved) { this.waved = true; out.anim = "wave"; }
      return out;
    }
    if (this.state === "notice") { this.state = "idle"; this.timer = 1.5 + this.rand() * 2; }

    this.timer -= dt;
    if (this.state === "idle") {
      if (this.timer <= 0 && !this.opts.guardian) {
        const a = this.rand() * Math.PI * 2, r = this.opts.leash * (0.3 + 0.7 * this.rand());
        this.tx = this.homeX + Math.cos(a) * r; this.tz = this.homeZ + Math.sin(a) * r;
        this.state = "wander"; this.timer = 8; // give up after 8 s if blocked
      } else if (this.timer <= 0) this.timer = 3;
      return out;
    }
    // wander
    const dx = this.tx - x, dz = this.tz - z, d = Math.hypot(dx, dz);
    if (d < 0.3 || this.timer <= 0) {
      this.state = "idle"; this.timer = 2.5 + this.rand() * 4;
      return out;
    }
    const step = Math.min(d, this.walkSpeed * dt);
    out.moveX = (dx / d) * step; out.moveZ = (dz / d) * step;
    out.faceX = this.tx; out.faceZ = this.tz;
    out.anim = "walk";
    return out;
  }

  /** Distance from home (tests: never exceeds the leash plus a step). */
  leashDistance(x: number, z: number) { return Math.hypot(x - this.homeX, z - this.homeZ); }
}
