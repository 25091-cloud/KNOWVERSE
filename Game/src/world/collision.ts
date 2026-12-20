// Kinematic collision for characters (pure): circles and oriented boxes on the XZ plane, locked-region
// barriers that keep the player outside, the river (only crossable on the bridge) and the world edge.
import { inRiver, REGIONS, WORLD_RADIUS } from "./layout";

/** `top` (world Y) lets the camera know what it cannot pass through; omit for things it may clip (trunks). */
export interface CircleCollider { kind: "circle"; x: number; z: number; r: number; top?: number; tag?: string }
export interface BoxCollider { kind: "box"; x: number; z: number; hw: number; hd: number; yaw: number; top?: number; tag?: string }
export type Collider = CircleCollider | BoxCollider;

const CELL = 8;

export class CollisionWorld {
  private grid = new Map<string, Collider[]>();
  /** Regions whose barrier is closed (index → true). */
  locked = new Set<number>();

  add(c: Collider) {
    const ext = c.kind === "circle" ? c.r : Math.hypot(c.hw, c.hd);
    for (let gx = Math.floor((c.x - ext) / CELL); gx <= Math.floor((c.x + ext) / CELL); gx++) {
      for (let gz = Math.floor((c.z - ext) / CELL); gz <= Math.floor((c.z + ext) / CELL); gz++) {
        const k = `${gx},${gz}`;
        let list = this.grid.get(k);
        if (!list) this.grid.set(k, (list = []));
        list.push(c);
      }
    }
  }

  /** Removes every collider with the tag (e.g. vegetation before it is rebuilt for another quality tier). */
  removeTag(tag: string) {
    for (const [k, list] of this.grid) {
      const kept = list.filter((c) => c.tag !== tag);
      if (kept.length) this.grid.set(k, kept); else this.grid.delete(k);
    }
  }

  near(x: number, z: number): Collider[] {
    const out = new Set<Collider>();
    const gx = Math.floor(x / CELL), gz = Math.floor(z / CELL);
    for (let i = -1; i <= 1; i++) for (let j = -1; j <= 1; j++) for (const c of this.grid.get(`${gx + i},${gz + j}`) ?? []) out.add(c);
    return [...out];
  }

  /** Whether a circle overlaps any collider (used to keep trees out of buildings). */
  overlaps(x: number, z: number, r: number): boolean {
    for (const c of this.near(x, z)) if (this.inside(c, x, z, r)) return true;
    return false;
  }

  /** Point (with margin r) inside a collider's footprint. */
  inside(c: Collider, x: number, z: number, r = 0): boolean {
    if (c.kind === "circle") return Math.hypot(x - c.x, z - c.z) < c.r + r;
    const cos = Math.cos(c.yaw), sin = Math.sin(c.yaw);
    const lx = (x - c.x) * cos - (z - c.z) * sin, lz = (x - c.x) * sin + (z - c.z) * cos;
    return Math.abs(lx) < c.hw + r && Math.abs(lz) < c.hd + r;
  }

  /** Highest camera blocker at a point, or -Infinity. */
  blockerTop(x: number, z: number): number {
    let top = -Infinity;
    for (const c of this.near(x, z)) if (c.top !== undefined && c.top > top && this.inside(c, x, z, 0.25)) top = c.top;
    return top;
  }

  get count() { let n = 0; for (const l of this.grid.values()) n += l.length; return n; }

  /** The locked barrier the point is inside (with the character radius), or -1. */
  barrierAt(x: number, z: number, radius = 0): number {
    for (const r of REGIONS) {
      if (this.locked.has(r.index) && Math.hypot(x - r.x, z - r.z) < r.radius + radius) return r.index;
    }
    return -1;
  }

  /** Pushes a circle of `radius` at (x, z) out of all colliders and barriers. Returns the corrected position. */
  resolve(x: number, z: number, radius: number): { x: number; z: number; barrier: number } {
    let barrier = -1;
    for (let iter = 0; iter < 3; iter++) {
      for (const c of this.near(x, z)) {
        if (c.kind === "circle") {
          const dx = x - c.x, dz = z - c.z, d = Math.hypot(dx, dz), min = c.r + radius;
          if (d < min) {
            const nx = d > 1e-6 ? dx / d : 1, nz = d > 1e-6 ? dz / d : 0;
            x = c.x + nx * min; z = c.z + nz * min;
          }
        } else {
          const cos = Math.cos(c.yaw), sin = Math.sin(c.yaw);
          const lx = (x - c.x) * cos - (z - c.z) * sin, lz = (x - c.x) * sin + (z - c.z) * cos;
          const qx = Math.max(-c.hw, Math.min(c.hw, lx)), qz = Math.max(-c.hd, Math.min(c.hd, lz));
          let dx = lx - qx, dz = lz - qz, d = Math.hypot(dx, dz);
          if (d < radius) {
            let nlx: number, nlz: number;
            if (d > 1e-6) { nlx = qx + (dx / d) * radius; nlz = qz + (dz / d) * radius; }
            else {
              // centre inside the box: leave through the nearest face
              const px = c.hw - Math.abs(lx), pz = c.hd - Math.abs(lz);
              if (px < pz) { nlx = Math.sign(lx || 1) * (c.hw + radius); nlz = lz; } else { nlx = lx; nlz = Math.sign(lz || 1) * (c.hd + radius); }
              dx = dz = 0; d = 0;
            }
            x = c.x + nlx * cos + nlz * sin; z = c.z - nlx * sin + nlz * cos;
          }
        }
      }
      for (const r of REGIONS) {
        if (!this.locked.has(r.index)) continue;
        const dx = x - r.x, dz = z - r.z, d = Math.hypot(dx, dz), min = r.radius + radius;
        if (d < min) {
          barrier = r.index;
          const nx = d > 1e-6 ? dx / d : 1, nz = d > 1e-6 ? dz / d : 0;
          x = r.x + nx * min; z = r.z + nz * min;
        }
      }
      const rd = Math.hypot(x, z);
      if (rd > WORLD_RADIUS) { x *= WORLD_RADIUS / rd; z *= WORLD_RADIUS / rd; }
    }
    return { x, z, barrier };
  }

  /** Moves from (x, z) by (dx, dz) sliding along obstacles; the river can only be crossed on the bridge. */
  move(x: number, z: number, dx: number, dz: number, radius: number): { x: number; z: number; barrier: number; blockedByWater: boolean } {
    let nx = x + dx, nz = z + dz, blockedByWater = false;
    if (inRiver(nx, nz)) {
      blockedByWater = true;
      if (!inRiver(x + dx, z)) { nx = x + dx; nz = z; }
      else if (!inRiver(x, z + dz)) { nx = x; nz = z + dz; }
      else { nx = x; nz = z; }
    }
    const r = this.resolve(nx, nz, radius);
    if (inRiver(r.x, r.z) && !inRiver(x, z)) return { x, z, barrier: r.barrier, blockedByWater: true };
    return { ...r, blockedByWater };
  }
}
