// Kinematic third-person controller: camera-relative movement with acceleration, turn smoothing, coyote
// time, jump buffering, terrain following, sliding collisions, barrier / river blocking and footstep events.
import * as THREE from "three";
import { walkHeight } from "../world/terrain";
import type { CollisionWorld } from "../world/collision";
import { Character } from "./character";
import type { Palette } from "./heroes";

export const PLAYER_TUNING = {
  walkSpeed: 4.6, sprintSpeed: 7.6, groundAccel: 16, airAccel: 4.5, turnRate: 13,
  gravity: 26, jumpSpeed: 8.4, coyoteTime: 0.12, jumpBuffer: 0.12, radius: 0.42, maxStepUp: 0.6, stride: 2.0,
};

export interface PlayerInput { moveX: number; moveY: number; sprint: boolean; jump: boolean }
export interface PlayerEvents { jumped: boolean; landed: number; footstep: boolean; barrier: number; water: boolean }

const dampAngle = (current: number, target: number, lambda: number, dt: number) => {
  let d = target - current;
  while (d > Math.PI) d -= Math.PI * 2;
  while (d < -Math.PI) d += Math.PI * 2;
  return current + d * (1 - Math.exp(-lambda * dt));
};

export class Player {
  character: Character;
  readonly position = new THREE.Vector3();
  readonly velocity = new THREE.Vector3();
  heading = Math.PI; // facing -Z
  grounded = true;
  frozen = false;
  private coyote = 0;
  private buffer = 0;
  private airTime = 0;
  private strideAcc = 0;
  speed01 = 0;

  constructor(palette: Palette, private readonly world: CollisionWorld, private readonly parent: THREE.Object3D) {
    this.character = new Character(palette);
    parent.add(this.character.root);
  }

  setPalette(p: Palette) {
    this.parent.remove(this.character.root);
    this.character = new Character(p);
    this.parent.add(this.character.root);
    this.sync();
  }

  teleport(x: number, z: number, heading = this.heading) {
    this.position.set(x, walkHeight(x, z), z);
    this.velocity.set(0, 0, 0);
    this.heading = heading;
    this.grounded = true;
    this.sync();
  }

  update(dt: number, input: PlayerInput, cameraYaw: number): PlayerEvents {
    const T = PLAYER_TUNING;
    const ev: PlayerEvents = { jumped: false, landed: 0, footstep: false, barrier: -1, water: false };
    dt = Math.min(dt, 1 / 20);

    // Camera-relative desired velocity.
    let mx = input.moveX, my = input.moveY;
    if (this.frozen) { mx = 0; my = 0; }
    const fx = -Math.sin(cameraYaw), fz = -Math.cos(cameraYaw);
    const rx = Math.cos(cameraYaw), rz = -Math.sin(cameraYaw);
    let wx = rx * mx + fx * my, wz = rz * mx + fz * my;
    const mag = Math.min(1, Math.hypot(wx, wz));
    const speed = (input.sprint ? T.sprintSpeed : T.walkSpeed) * mag;
    if (mag > 0.001) { const l = Math.hypot(wx, wz); wx /= l; wz /= l; }
    const accel = this.grounded ? T.groundAccel : T.airAccel;
    const k = 1 - Math.exp(-accel * dt);
    this.velocity.x += (wx * speed - this.velocity.x) * k;
    this.velocity.z += (wz * speed - this.velocity.z) * k;

    if (mag > 0.05) this.heading = dampAngle(this.heading, Math.atan2(wx, wz), T.turnRate, dt);

    // Jump: buffered press + coyote time after leaving the ground.
    this.buffer = input.jump && !this.frozen ? T.jumpBuffer : Math.max(0, this.buffer - dt);
    this.coyote = this.grounded ? T.coyoteTime : Math.max(0, this.coyote - dt);
    if (this.buffer > 0 && this.coyote > 0) {
      this.velocity.y = T.jumpSpeed;
      this.grounded = false;
      this.buffer = 0; this.coyote = 0;
      ev.jumped = true;
      this.character.play("jump", 0.08, 1.2);
    }

    // Horizontal move with collision.
    const ox = this.position.x, oz = this.position.z;
    const moved = this.world.move(ox, oz, this.velocity.x * dt, this.velocity.z * dt, T.radius);
    let nx = moved.x, nz = moved.z;
    if (moved.barrier >= 0) ev.barrier = moved.barrier;
    if (moved.blockedByWater) ev.water = true;
    // Refuse very steep climbs (the hills at the world edge).
    const gOld = walkHeight(ox, oz), gNew = walkHeight(nx, nz);
    const step = Math.hypot(nx - ox, nz - oz);
    if (this.grounded && step > 1e-4 && (gNew - gOld) / step > 1.1 && gNew - this.position.y > 0.05) { nx = ox; nz = oz; }
    this.position.x = nx; this.position.z = nz;
    // Actual velocity after collisions (prevents "pushing" into walls).
    if (dt > 0) { this.velocity.x = (nx - ox) / dt; this.velocity.z = (nz - oz) / dt; }

    // Vertical.
    const ground = walkHeight(nx, nz);
    if (this.grounded) {
      if (this.position.y - ground > T.maxStepUp) { this.grounded = false; this.airTime = 0; }
      else { this.position.y = ground; this.velocity.y = 0; }
    }
    if (!this.grounded) {
      this.velocity.y -= T.gravity * dt;
      this.position.y += this.velocity.y * dt;
      this.airTime += dt;
      if (this.position.y <= ground && this.velocity.y <= 0) {
        ev.landed = -this.velocity.y;
        this.position.y = ground; this.velocity.y = 0; this.grounded = true;
      }
    }

    // Animation + footsteps.
    const hs = Math.hypot(this.velocity.x, this.velocity.z);
    this.speed01 = hs / T.sprintSpeed;
    if (this.grounded) {
      if (hs > 5.6) this.character.play("sprint", 0.15, hs / 7.2);
      else if (hs > 0.35) this.character.play("walk", 0.15, Math.max(0.6, hs / 3.4));
      else this.character.play("idle", 0.2);
      this.strideAcc += hs * dt;
      if (this.strideAcc > T.stride * (hs > 5.6 ? 1.25 : 1)) { this.strideAcc = 0; ev.footstep = hs > 0.35; }
    } else if (this.velocity.y < -1.5 && this.airTime > 0.18) this.character.play("fall", 0.2);

    this.character.update(dt);
    this.sync();
    return ev;
  }

  /** Turn to face a point (dialogue). */
  face(x: number, z: number) { this.heading = Math.atan2(x - this.position.x, z - this.position.z); this.sync(); }

  sync() {
    this.character.root.position.copy(this.position);
    this.character.root.rotation.y = this.heading;
  }
}
