// Hand-built landmarks of every region, modelled procedurally (one merged mesh per region) plus a few
// Kenney pieces for the temple ruins. Every solid thing registers a collider.
import * as THREE from "three";
import { instanced, type Placement } from "../engine/assets";
import { rng } from "../core/random";
import { flatMaterial, GeoBuilder } from "./geo";
import type { CollisionWorld } from "./collision";
import { BRIDGE, bridgeCenterX, CHESTS, distanceToRoad, NPC_SITES, REGIONS, RIVER_BLOCK, riverX, SIGNS, SPAWN, type Region } from "./layout";
import { groundHeight, walkHeight, TEMPLE_PLATEAU } from "./terrain";
import { waterDisc } from "./water";

export interface Animated { update(dt: number, t: number): void }

const WALLS = ["#f3e7cf", "#f6dcc0", "#e9efe6", "#f1d9d0", "#e8e0f2"];
const ROOFS = ["#c8553d", "#3f6fb5", "#7a5a3c", "#d0873a", "#5a8f4a"];

function facing(x: number, z: number, cx: number, cz: number) { return Math.atan2(cx - x, cz - z); }

/** Free spots on a ring around a region centre, away from roads, NPCs, chests, signs and the spawn. */
function ringSpots(region: Region, count: number, rMin: number, rMax: number, clearance: number, world: CollisionWorld, seed: number) {
  const r = rng(seed);
  const spots: { x: number; z: number; yaw: number }[] = [];
  for (let attempt = 0; attempt < 400 && spots.length < count; attempt++) {
    const a = r() * Math.PI * 2, d = rMin + r() * (rMax - rMin);
    const x = region.x + Math.cos(a) * d, z = region.z + Math.sin(a) * d;
    if (distanceToRoad(x, z) < clearance + 1.9) continue;
    if (Math.abs(x - riverX(z)) < RIVER_BLOCK + clearance + 1) continue;
    if (NPC_SITES.some((s) => Math.hypot(s.x - x, s.z - z) < clearance + 2.5)) continue;
    if ([...CHESTS, ...SIGNS].some((s) => Math.hypot(s.x - x, s.z - z) < clearance + 2)) continue;
    if (Math.hypot(SPAWN.x - x, SPAWN.z - z) < clearance + 4) continue;
    if (region.index === 0 && Math.abs(x) < 6 && z > 9) continue; // keep the spawn view open
    if (spots.some((s) => Math.hypot(s.x - x, s.z - z) < clearance * 2 + 1.5)) continue;
    if (world.overlaps(x, z, clearance)) continue;
    spots.push({ x, z, yaw: facing(x, z, region.x, region.z) });
  }
  return spots;
}

function cottage(b: GeoBuilder, world: CollisionWorld, x: number, z: number, yaw: number, v: number, wall = WALLS[v % WALLS.length], roof = ROOFS[v % ROOFS.length]) {
  const y = groundHeight(x, z);
  const w = 5, d = 4, h = 2.7;
  b.push({ x, y, z, ry: yaw });
  b.box(w + 0.3, 0.45, d + 0.3, "#9a9488", { y: -0.15 });
  b.box(w, h, d, wall, { y: 0.3 });
  // timber frame
  for (const sx of [-1, 1]) b.box(0.18, h, 0.18, "#7a5232", { x: sx * (w / 2 - 0.02), y: 0.3, z: d / 2 - 0.02 });
  b.box(w + 0.05, 0.18, 0.18, "#7a5232", { y: 0.3 + h - 0.1, z: d / 2 - 0.02 });
  b.prism(w, 1.9, d, roof, { y: 0.3 + h, ry: Math.PI / 2 });
  b.box(1.05, 1.85, 0.12, "#6b4226", { y: 0.3, z: d / 2 + 0.02 });
  b.box(0.12, 0.12, 0.08, "#f2c14e", { x: 0.32, y: 1.2, z: d / 2 + 0.1 });
  for (const sx of [-1.55, 1.55]) {
    b.box(0.95, 0.95, 0.1, "#ffffff", { x: sx, y: 1.35, z: d / 2 + 0.02 });
    b.box(0.75, 0.75, 0.1, "#9fd4f5", { x: sx, y: 1.45, z: d / 2 + 0.06 });
    b.box(1.0, 0.25, 0.35, "#8a5a32", { x: sx, y: 1.1, z: d / 2 + 0.18 });
    b.sphere(0.16, 0, ["#ff6b8a", "#ffd84a", "#b48cff"][(v + (sx > 0 ? 1 : 0)) % 3], { x: sx - 0.25, y: 1.38, z: d / 2 + 0.2 });
    b.sphere(0.16, 0, "#ff9c4a", { x: sx + 0.25, y: 1.38, z: d / 2 + 0.2 });
  }
  for (const sz of [-0.9, 0.9]) b.box(0.1, 0.8, 0.8, "#9fd4f5", { x: w / 2 + 0.02, y: 1.45, z: sz });
  b.box(0.6, 1.7, 0.6, "#9a9488", { x: 1.4, y: 0.3 + h + 0.6, z: -0.7 });
  b.pop();
  world.add({ kind: "box", x, z, hw: w / 2 + 0.2, hd: d / 2 + 0.2, yaw, top: y + 4.8 });
}

function lamp(b: GeoBuilder, world: CollisionWorld, x: number, z: number) {
  const y = groundHeight(x, z);
  b.cylinder(0.09, 0.12, 2.8, 6, "#3b3f47", { x, y, z });
  b.box(0.42, 0.5, 0.42, "#ffe28a", { x, y: y + 2.75, z });
  b.cone(0.38, 0.35, 4, "#3b3f47", { x, y: y + 3.25, z, ry: Math.PI / 4 });
  world.add({ kind: "circle", x, z, r: 0.2 });
}

function barrel(b: GeoBuilder, x: number, z: number, world: CollisionWorld) {
  const y = groundHeight(x, z);
  b.cylinder(0.38, 0.33, 0.95, 8, "#9b6a3c", { x, y, z });
  b.cylinder(0.4, 0.4, 0.08, 8, "#4b4f56", { x, y: y + 0.2, z });
  b.cylinder(0.4, 0.4, 0.08, 8, "#4b4f56", { x, y: y + 0.7, z });
  world.add({ kind: "circle", x, z, r: 0.42 });
}

function crate(b: GeoBuilder, x: number, z: number, yaw: number, world: CollisionWorld, s = 0.8) {
  const y = groundHeight(x, z);
  b.box(s, s, s, "#c08a4e", { x, y, z, ry: yaw }, 0.06);
  b.box(s + 0.04, 0.1, s + 0.04, "#8a5a32", { x, y: y + s * 0.45, z, ry: yaw });
  world.add({ kind: "box", x, z, hw: s / 2, hd: s / 2, yaw });
}

function stall(b: GeoBuilder, world: CollisionWorld, x: number, z: number, yaw: number, cloth: string) {
  const y = groundHeight(x, z);
  b.push({ x, y, z, ry: yaw });
  for (const [px, pz] of [[-1.3, -0.8], [1.3, -0.8], [-1.3, 0.8], [1.3, 0.8]]) b.cylinder(0.07, 0.07, 2.3, 5, "#7a5232", { x: px, z: pz });
  b.box(2.6, 0.9, 1.0, "#a8784a", { z: 0.35 });
  for (let i = 0; i < 5; i++) b.box(0.56, 0.08, 2.1, i % 2 ? "#ffffff" : cloth, { x: -1.12 + i * 0.56, y: 2.3, rx: 0.18 });
  for (let i = 0; i < 4; i++) b.sphere(0.16, 0, ["#e84a3a", "#ffb02e", "#7fcf4a", "#ffd84a"][i], { x: -0.8 + i * 0.5, y: 1.0, z: 0.5 });
  b.pop();
  world.add({ kind: "box", x, z, hw: 1.4, hd: 0.9, yaw, top: y + 2.4 });
}

function bench(b: GeoBuilder, x: number, z: number, yaw: number, world: CollisionWorld) {
  const y = groundHeight(x, z);
  b.push({ x, y, z, ry: yaw });
  b.box(1.8, 0.1, 0.5, "#a8784a", { y: 0.45 });
  b.box(1.8, 0.45, 0.08, "#a8784a", { y: 0.55, z: -0.22 });
  for (const sx of [-0.75, 0.75]) b.box(0.1, 0.45, 0.45, "#4b4f56", { x: sx });
  b.pop();
  world.add({ kind: "box", x, z, hw: 0.9, hd: 0.3, yaw });
}

function signpost(b: GeoBuilder, x: number, z: number, yaw: number, world: CollisionWorld) {
  const y = groundHeight(x, z);
  b.cylinder(0.1, 0.12, 2.5, 6, "#7a5232", { x, y, z });
  b.push({ x, y, z, ry: yaw });
  b.box(2.3, 0.95, 0.12, "#a8784a", { y: 1.55 });
  b.pop();
  world.add({ kind: "circle", x, z, r: 0.2 });
}

/** Sign boards with the region name (canvas texture), one small mesh each. */
function signBoard(text: string, sub: string, x: number, z: number, yaw: number): THREE.Mesh {
  const c = document.createElement("canvas");
  c.width = 512; c.height = 212;
  const g = c.getContext("2d")!;
  g.fillStyle = "#e9d3a6"; g.fillRect(0, 0, 512, 212);
  g.strokeStyle = "#7a5232"; g.lineWidth = 14; g.strokeRect(7, 7, 498, 198);
  g.fillStyle = "#4a2e14"; g.textAlign = "center"; g.textBaseline = "middle";
  g.font = "800 58px Nunito, sans-serif"; g.fillText(text, 256, 88, 470);
  g.font = "600 30px Nunito, sans-serif"; g.fillStyle = "#7a5232"; g.fillText(sub, 256, 152, 470);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  const m = new THREE.Mesh(new THREE.PlaneGeometry(2.15, 0.86), new THREE.MeshLambertMaterial({ map: tex }));
  const y = groundHeight(x, z);
  m.position.set(x + Math.sin(yaw) * 0.07, y + 2.02, z + Math.cos(yaw) * 0.07);
  m.rotation.y = yaw;
  m.name = `sign-${text}`;
  return m;
}

// ---------------------------------------------------------------------------------------------------------

export interface Structures { group: THREE.Group; animated: Animated[]; chests: ChestSet; trophy: THREE.Object3D }

const flameMat = () => new THREE.MeshBasicMaterial({ color: "#ffb347", transparent: true, opacity: 0.92, fog: true });

class Flames implements Animated {
  readonly mesh: THREE.InstancedMesh;
  private readonly m = new THREE.Matrix4();
  constructor(private readonly spots: { x: number; y: number; z: number; s: number }[]) {
    const g = new THREE.ConeGeometry(0.32, 0.95, 6); g.translate(0, 0.47, 0);
    this.mesh = new THREE.InstancedMesh(g, flameMat(), spots.length);
    this.mesh.name = "flames";
    this.update(0, 0);
  }
  update(_dt: number, t: number) {
    this.spots.forEach((s, i) => {
      const f = 1 + Math.sin(t * 13 + i * 2.1) * 0.12 + Math.sin(t * 7.3 + i) * 0.08;
      this.m.makeRotationY(t * 2 + i).scale(new THREE.Vector3(s.s, s.s * f, s.s)).setPosition(s.x, s.y, s.z);
      this.mesh.setMatrixAt(i, this.m);
    });
    this.mesh.instanceMatrix.needsUpdate = true;
  }
}

export class ChestSet {
  readonly bodies: THREE.InstancedMesh;
  readonly lids: THREE.InstancedMesh;
  private open: number[] = CHESTS.map(() => 0);
  private target: number[] = CHESTS.map(() => 0);
  private readonly m = new THREE.Matrix4();

  constructor(world: CollisionWorld) {
    const body = new GeoBuilder();
    body.box(1.1, 0.6, 0.75, "#9b6a3c");
    body.box(1.14, 0.1, 0.79, "#f2c14e", { y: 0.12 });
    body.box(1.14, 0.1, 0.79, "#f2c14e", { y: 0.46 });
    body.box(0.18, 0.22, 0.06, "#f2c14e", { y: 0.42, z: 0.39 });
    const lid = new GeoBuilder();
    const half = new THREE.CylinderGeometry(0.38, 0.38, 1.1, 8, 1, false, 0, Math.PI);
    half.rotateZ(Math.PI / 2); half.rotateX(Math.PI / 2);
    lid.add(half, "#b07a46", { z: 0.375 });
    lid.box(1.12, 0.06, 0.06, "#f2c14e", { y: 0.0, z: 0.75 });
    this.bodies = new THREE.InstancedMesh(body.build(), flatMaterial(), CHESTS.length);
    this.lids = new THREE.InstancedMesh(lid.build(), flatMaterial(), CHESTS.length);
    CHESTS.forEach((c) => world.add({ kind: "box", x: c.x, z: c.z, hw: 0.6, hd: 0.45, yaw: c.yaw }));
    this.bodies.castShadow = this.lids.castShadow = true;
    this.bodies.name = "chest-bodies"; this.lids.name = "chest-lids";
    this.update(0, 0, true);
  }

  setOpen(index: number, open: boolean, instant = false) {
    this.target[index] = open ? 1 : 0;
    if (instant) this.open[index] = this.target[index];
  }

  update(dt: number, _t: number, force = false) {
    let dirty = force;
    CHESTS.forEach((_c, i) => {
      if (this.open[i] !== this.target[i]) {
        this.open[i] += Math.sign(this.target[i] - this.open[i]) * Math.min(Math.abs(this.target[i] - this.open[i]), dt * 2.5);
        dirty = true;
      }
    });
    if (!dirty) return;
    const q = new THREE.Quaternion(), up = new THREE.Vector3(0, 1, 0), side = new THREE.Vector3(1, 0, 0);
    CHESTS.forEach((c, i) => {
      const y = groundHeight(c.x, c.z);
      q.setFromAxisAngle(up, c.yaw);
      this.m.compose(new THREE.Vector3(c.x, y, c.z), q, new THREE.Vector3(1, 1, 1));
      this.bodies.setMatrixAt(i, this.m);
      // Lid hinges at the back edge (local z = -0.375, y = 0.6).
      const e = 1 - Math.pow(1 - this.open[i], 3);
      const hinge = new THREE.Matrix4().makeTranslation(0, 0.6, -0.375);
      const rot = new THREE.Matrix4().makeRotationAxis(side, -e * 1.9);
      const lidM = this.m.clone().multiply(hinge).multiply(rot);
      this.lids.setMatrixAt(i, lidM);
    });
    this.bodies.instanceMatrix.needsUpdate = true;
    this.lids.instanceMatrix.needsUpdate = true;
  }
}

export function buildStructures(world: CollisionWorld): Structures {
  const group = new THREE.Group();
  group.name = "structures";
  const animated: Animated[] = [];
  const flameSpots: { x: number; y: number; z: number; s: number }[] = [];
  const [village, forest, river, academy, temple] = REGIONS;

  // ---- Lumen Village -----------------------------------------------------------------------------------
  const vb = new GeoBuilder();
  // Fountain
  {
    const y = groundHeight(0, 0);
    vb.cylinder(2.9, 3.0, 0.7, 10, "#b9b2a4", { y });
    vb.cylinder(2.55, 2.55, 0.05, 10, "#2a6f96", { y: y + 0.3 });
    vb.cylinder(0.35, 0.45, 1.7, 8, "#c9c2b4", { y });
    vb.cylinder(1.05, 0.55, 0.35, 10, "#b9b2a4", { y: y + 1.6 });
    vb.sphere(0.32, 1, "#9fd4f5", { y: y + 2.2 });
    world.add({ kind: "circle", x: 0, z: 0, r: 3.0, top: y + 2.3 });
    const water = waterDisc(2.5); water.position.set(0, y + 0.55, 0); group.add(water);
    const top = waterDisc(0.95); top.position.set(0, y + 1.92, 0); group.add(top);
  }
  ringSpots(village, 9, 14, 21, 3.2, world, 11).forEach((s, i) => cottage(vb, world, s.x, s.z, s.yaw, i));
  ringSpots(village, 2, 10.5, 12, 1.6, world, 12).forEach((s, i) => stall(vb, world, s.x, s.z, s.yaw, i ? "#3f6fb5" : "#d9443b"));
  ringSpots(village, 4, 4.5, 7.5, 1.1, world, 13).forEach((s) => bench(vb, s.x, s.z, s.yaw, world));
  ringSpots(village, 6, 8, 22, 0.6, world, 14).forEach((s, i) => (i % 2 ? barrel(vb, s.x, s.z, world) : crate(vb, s.x, s.z, s.yaw, world)));
  // Well
  {
    const [s] = ringSpots(village, 1, 9, 13, 1.6, world, 15);
    if (s) {
      const y = groundHeight(s.x, s.z);
      vb.cylinder(1.0, 1.05, 0.9, 10, "#a9a294", { x: s.x, y, z: s.z });
      vb.cylinder(0.85, 0.85, 0.05, 10, "#2a5f86", { x: s.x, y: y + 0.7, z: s.z });
      for (const sx of [-0.85, 0.85]) vb.box(0.14, 2.1, 0.14, "#7a5232", { x: s.x + sx, y, z: s.z });
      vb.prism(2.0, 0.8, 1.2, "#c8553d", { x: s.x, y: y + 2.05, z: s.z, ry: Math.PI / 2 }, 0.15);
      world.add({ kind: "circle", x: s.x, z: s.z, r: 1.1, top: y + 2.8 });
    }
  }
  // Lamps along the roads near the village.
  for (const [x, z] of [[-11, 6.4], [10.5, -0.5], [3.2, -11], [-3.2, -20], [-26, 10.5], [24, -2.5]]) lamp(vb, world, x, z);
  group.add(vb.mesh("village"));

  // ---- Whispering Forest -------------------------------------------------------------------------------
  const fb = new GeoBuilder();
  {
    const y = groundHeight(forest.x, forest.z);
    for (let i = 0; i < 9; i++) {
      const a = (i / 9) * Math.PI * 2;
      fb.sphere(0.28, 0, "#8a8c86", { x: forest.x + Math.cos(a) * 0.95, y: y + 0.08, z: forest.z + Math.sin(a) * 0.95, sy: 0.7 });
    }
    fb.cylinder(0.12, 0.12, 1.4, 6, "#6b4226", { x: forest.x - 0.6, y: y + 0.12, z: forest.z, rz: Math.PI / 2, ry: 0.5 });
    fb.cylinder(0.12, 0.12, 1.4, 6, "#6b4226", { x: forest.x - 0.6, y: y + 0.12, z: forest.z, rz: Math.PI / 2, ry: -0.6 });
    flameSpots.push({ x: forest.x, y: y + 0.12, z: forest.z, s: 1.1 });
    world.add({ kind: "circle", x: forest.x, z: forest.z, r: 1.15 });
    // Log seats
    for (let i = 0; i < 3; i++) {
      const a = 0.6 + (i / 3) * Math.PI * 2, x = forest.x + Math.cos(a) * 3.4, z = forest.z + Math.sin(a) * 3.4;
      fb.cylinder(0.32, 0.32, 1.8, 7, "#8a5a32", { x, y: groundHeight(x, z) + 0.3, z, rz: Math.PI / 2, ry: -a });
      world.add({ kind: "box", x, z, hw: 0.35, hd: 0.9, yaw: -a + Math.PI / 2 });
    }
  }
  ringSpots(forest, 2, 9, 14, 2.2, world, 21).forEach((s) => {
    const y = groundHeight(s.x, s.z);
    fb.cone(2.2, 2.6, 4, "#d9c49a", { x: s.x, y, z: s.z, ry: s.yaw + Math.PI / 4 });
    fb.box(0.9, 1.3, 0.1, "#6b4a2a", { x: s.x + Math.sin(s.yaw) * 1.45, y, z: s.z + Math.cos(s.yaw) * 1.45, ry: s.yaw, rx: -0.45 });
    world.add({ kind: "circle", x: s.x, z: s.z, r: 1.9, top: y + 2.4 });
  });
  ringSpots(forest, 1, 13, 18, 3.2, world, 22).forEach((s) => cottage(fb, world, s.x, s.z, s.yaw, 2, "#a8784a", "#4f8a3e"));
  {
    // The ancient tree behind the guardian.
    const g = NPC_SITES.find((s) => s.region === 1 && s.slot < 0)!;
    const x = g.x - 6, z = g.z + 2, y = groundHeight(x, z);
    fb.cylinder(1.3, 2.1, 7.5, 8, "#6b4a2e", { x, y, z });
    for (const [ox, oy, oz, r, c] of [[0, 9, 0, 4.6, "#3f8a3e"], [2.8, 7.6, 1.2, 3.2, "#4a9a44"], [-2.6, 8, -1.4, 3.4, "#459340"], [0.6, 11.2, -0.6, 3.0, "#58aa4c"]] as const)
      fb.sphere(r, 1, c, { x: x + ox, y: y + oy, z: z + oz });
    for (let i = 0; i < 5; i++) { const a = i * 1.26; fb.cylinder(0.25, 0.6, 2.2, 5, "#6b4a2e", { x: x + Math.cos(a) * 1.8, y: y - 0.3, z: z + Math.sin(a) * 1.8, rz: Math.cos(a) * 0.6, rx: -Math.sin(a) * 0.6 }); }
    world.add({ kind: "circle", x, z, r: 2.3 });
  }
  // Mushrooms
  {
    const r = rng(23);
    for (let i = 0; i < 26; i++) {
      const a = r() * Math.PI * 2, d = 5 + r() * 20, x = forest.x + Math.cos(a) * d, z = forest.z + Math.sin(a) * d;
      if (distanceToRoad(x, z) < 3 || world.overlaps(x, z, 0.5) || NPC_SITES.some((s) => Math.hypot(s.x - x, s.z - z) < 3)) continue;
      const y = groundHeight(x, z), s = 0.6 + r() * 0.9;
      fb.cylinder(0.08 * s, 0.1 * s, 0.4 * s, 5, "#f2ead8", { x, y, z });
      fb.sphere(0.28 * s, 0, i % 4 ? "#e0453a" : "#f0a030", { x, y: y + 0.4 * s, z, sy: 0.55 });
    }
  }
  group.add(fb.mesh("forest"));

  // ---- Silverstream Crossing ---------------------------------------------------------------------------
  const rb = new GeoBuilder();
  {
    // Stone arch bridge following walkHeight's arch.
    const cx = bridgeCenterX(), z = BRIDGE.z, hl = BRIDGE.halfLength, hw = BRIDGE.halfWidth;
    const segs = 14;
    for (let i = 0; i < segs; i++) {
      const x0 = -hl + (i / segs) * hl * 2, x1 = -hl + ((i + 1) / segs) * hl * 2, xm = (x0 + x1) / 2;
      const y0 = walkHeight(cx + x0, z), y1 = walkHeight(cx + x1, z);
      const len = Math.hypot(x1 - x0, y1 - y0), ang = Math.atan2(y1 - y0, x1 - x0);
      rb.box(len + 0.05, 0.35, hw * 2, "#b9a98a", { x: cx + xm, y: (y0 + y1) / 2 - 0.35, z, rz: ang }, 0.05);
      for (const sz of [-1, 1]) {
        rb.box(len + 0.05, 0.5, 0.22, "#a89a7e", { x: cx + xm, y: (y0 + y1) / 2 - 0.05, z: z + sz * (hw - 0.05), rz: ang });
        if (i % 2 === 0) rb.box(0.26, 0.85, 0.26, "#9a8c70", { x: cx + x0, y: y0 - 0.05, z: z + sz * (hw - 0.05) });
      }
      rb.box(len, 0.7, hw * 2 - 0.2, "#9a8c70", { x: cx + xm, y: (y0 + y1) / 2 - 1.05, z, rz: ang });
    }
    for (const sx of [-1, 1]) {
      rb.box(1.2, 3.2, hw * 2 + 0.6, "#9a8c70", { x: cx + sx * (hl - 0.2), y: -2.2, z });
      for (const sz of [-1, 1]) rb.box(0.4, 1.3, 0.4, "#8a7c60", { x: cx + sx * hl, y: walkHeight(cx + sx * hl, z) - 0.1, z: z + sz * (hw + 0.1) });
    }
    rb.box(0.9, 2.6, hw * 2 - 0.3, "#8a7c60", { x: cx, y: -2.8, z });
    // Bridge railings stop players walking off the side.
    for (const sz of [-1, 1]) world.add({ kind: "box", x: cx, z: z + sz * (hw + 0.15), hw: hl + 0.4, hd: 0.15, yaw: 0 });
  }
  {
    // Water mill with a turning wheel.
    const mz = -27, mx = riverX(mz) - RIVER_BLOCK - 3.2, y = groundHeight(mx, mz);
    rb.box(4.4, 3.4, 4.2, "#e9dcc2", { x: mx, y: y - 0.1, z: mz });
    rb.prism(4.4, 2.0, 4.2, "#7a5a3c", { x: mx, y: y + 3.3, z: mz });
    rb.box(1.0, 1.8, 0.12, "#6b4226", { x: mx - 2.22, y, z: mz, ry: Math.PI / 2 });
    world.add({ kind: "box", x: mx, z: mz, hw: 2.4, hd: 2.3, yaw: 0, top: y + 5.3 });
    const wheel = new GeoBuilder();
    for (let i = 0; i < 8; i++) wheel.box(0.35, 4.2, 0.12, "#8a5a32", { rz: (i / 8) * Math.PI, y: -2.1 });
    wheel.cylinder(2.05, 2.05, 0.5, 12, "#6b4226", { rx: Math.PI / 2, z: -0.25 });
    wheel.cylinder(1.75, 1.75, 0.6, 12, "#9b6a3c", { rx: Math.PI / 2, z: -0.3 });
    const wm = wheel.mesh("mill-wheel");
    const pivot = new THREE.Group();
    pivot.position.set(mx + 2.9, y + 1.2, mz);
    pivot.rotation.y = Math.PI / 2;
    pivot.add(wm);
    group.add(pivot);
    animated.push({ update: (dt) => { wm.rotation.z -= dt * 0.7; } });
  }
  ringSpots(river, 2, 9, 15, 3.2, world, 31).forEach((s, i) => cottage(rb, world, s.x, s.z, s.yaw, i + 3, "#e9efe6", "#2e6e8e"));
  {
    // A moored boat and a little dock.
    const bz = 6, bx = riverX(bz) - 3.5, wy = -0.75;
    rb.box(1.4, 0.5, 3.4, "#8a5a32", { x: bx, y: wy - 0.2, z: bz, ry: 0.2 });
    rb.box(1.1, 0.1, 3.0, "#b07a46", { x: bx, y: wy + 0.18, z: bz, ry: 0.2 });
    rb.box(0.9, 0.12, 0.3, "#6b4226", { x: bx, y: wy + 0.35, z: bz, ry: 0.2 });
    for (let i = 0; i < 5; i++) rb.box(1.6, 0.12, 0.42, "#a8784a", { x: riverX(-1 + i * 0.5) - RIVER_BLOCK + 0.7, y: -0.35, z: -1 + i * 0.5 }, 0.05);
  }
  for (const [x, z] of [[40, -12.5], [44, 0.5]]) lamp(rb, world, x, z);
  group.add(rb.mesh("river"));

  // ---- Astral Academy ----------------------------------------------------------------------------------
  const ab = new GeoBuilder();
  const tower = (x: number, z: number, r: number, h: number, roof: string) => {
    const y = groundHeight(x, z);
    ab.cylinder(r + 0.3, r + 0.4, 0.6, 10, "#a9a2b8", { x, y: y - 0.1, z });
    ab.cylinder(r, r, h, 10, "#e3def0", { x, y, z });
    for (let k = 1; k <= Math.floor(h / 3.5); k++) ab.cylinder(r + 0.08, r + 0.08, 0.25, 10, "#b9b2cc", { x, y: y + k * 3.5, z });
    ab.cone(r + 0.8, h * 0.45, 10, roof, { x, y: y + h, z });
    ab.sphere(0.28, 0, "#f2c14e", { x, y: y + h + h * 0.45 + 0.2, z });
    for (let k = 0; k < 6; k++) {
      const a = (k / 6) * Math.PI * 2 + 0.3;
      for (let f = 0; f < Math.floor(h / 3.5); f++) ab.box(0.55, 0.9, 0.2, "#ffe9a8", { x: x + Math.cos(a) * r, y: y + 2 + f * 3.5, z: z + Math.sin(a) * r, ry: -a + Math.PI / 2 });
    }
    ab.box(1.2, 2.2, 0.3, "#5a3f9a", { x: x + Math.sin(facing(x, z, academy.x, academy.z)) * r, y, z: z + Math.cos(facing(x, z, academy.x, academy.z)) * r, ry: facing(x, z, academy.x, academy.z) });
    world.add({ kind: "circle", x, z, r: r + 0.4, top: y + h * 1.4 });
  };
  tower(101, 11, 3.3, 13, "#6a4fc4");
  tower(77, 31, 2.1, 8.5, "#3f6fd0");
  tower(101, 31, 2.1, 9, "#8a4fc4");
  {
    // Library hall.
    const x = 90, z = 3, yaw = facing(x, z, academy.x, academy.z), y = groundHeight(x, z);
    ab.push({ x, y, z, ry: yaw });
    ab.box(10.4, 0.5, 6.4, "#a9a2b8", { y: -0.2 });
    ab.box(10, 4.2, 6, "#e3def0", { y: 0.3 });
    ab.prism(10, 2.4, 6, "#5a3f9a", { y: 4.5, ry: Math.PI / 2 });
    for (let i = -2; i <= 2; i++) ab.cylinder(0.32, 0.36, 4.2, 8, "#f4f0fa", { x: i * 2.2, y: 0.3, z: 3.4 });
    ab.box(10.6, 0.4, 1.4, "#cfc8e0", { y: 4.4, z: 3.3 });
    ab.box(1.6, 2.8, 0.2, "#6a4fc4", { y: 0.3, z: 3.02 });
    for (const sx of [-3.6, 3.6]) ab.box(1.2, 1.8, 0.2, "#ffe9a8", { x: sx, y: 1.6, z: 3.02 });
    ab.pop();
    world.add({ kind: "box", x, z, hw: 5.3, hd: 3.3, yaw, top: y + 7 });
    // columns are in front of the wall; give them their own colliders
    for (let i = -2; i <= 2; i++) world.add({ kind: "circle", x: x + Math.cos(yaw) * i * 2.2 + Math.sin(yaw) * 3.4, z: z - Math.sin(yaw) * i * 2.2 + Math.cos(yaw) * 3.4, r: 0.42 });
  }
  {
    // Crystal pedestal at the plaza centre.
    const y = groundHeight(academy.x, academy.z);
    ab.cylinder(1.7, 1.9, 0.6, 8, "#b9b2cc", { x: academy.x, y, z: academy.z });
    for (let k = 0; k < 4; k++) { const a = k * Math.PI / 2 + Math.PI / 4; ab.box(0.3, 1.6, 0.3, "#cfc8e0", { x: academy.x + Math.cos(a) * 1.4, y: y + 0.5, z: academy.z + Math.sin(a) * 1.4 }); }
    world.add({ kind: "circle", x: academy.x, z: academy.z, r: 1.9 });
    const crystal = new THREE.Mesh(new THREE.OctahedronGeometry(1.1, 0), new THREE.MeshLambertMaterial({ color: "#a98cff", emissive: "#6a4fd8", emissiveIntensity: 0.9, flatShading: true }));
    crystal.scale.set(1, 1.6, 1);
    crystal.position.set(academy.x, y + 4, academy.z);
    crystal.castShadow = true;
    crystal.name = "academy-crystal";
    group.add(crystal);
    animated.push({ update: (dt, t) => { crystal.rotation.y += dt * 0.8; crystal.position.y = y + 4 + Math.sin(t * 1.4) * 0.3; } });
  }
  for (const [x, z] of [[79, 9], [96, 23], [81, 22]]) lamp(ab, world, x, z);
  group.add(ab.mesh("academy"));

  // ---- Temple of Echoes (Kenney "arena" ruins, CC0) ----------------------------------------------------
  const ty = groundHeight(temple.x, temple.z);
  {
    // Flagstone floor laid flush with the plateau.
    const fb2 = new GeoBuilder();
    const r = rng(41);
    for (let gx = -5; gx <= 5; gx++) for (let gz = -5; gz <= 5; gz++) {
      if (Math.hypot(gx, gz) > 4.6) continue;
      const x = temple.x + gx * 2.05, z = temple.z + gz * 2.05;
      fb2.box(1.95, 0.06, 1.95, ["#d8ccb0", "#cfc2a4", "#e2d7bd", "#c6b998"][Math.floor(r() * 4)], { x, y: ty - 0.03, z, ry: (r() - 0.5) * 0.05 });
    }
    fb2.cylinder(2.2, 2.2, 0.08, 16, "#b8aa88", { x: temple.x, y: ty - 0.02, z: temple.z });
    fb2.cylinder(1.6, 1.6, 0.1, 16, "#e6c870", { x: temple.x, y: ty - 0.02, z: temple.z });
    const floor = fb2.mesh("temple-floor", false);
    group.add(floor);
  }
  const cols: Placement[] = [], broken: Placement[] = [];
  for (let i = 0; i < 12; i++) {
    const a = (i / 12) * Math.PI * 2;
    if (Math.abs(Math.sin(a) - 1) < 0.3) continue; // leave the entrance (towards +Z) open
    const x = temple.x + Math.cos(a) * 11.5, z = temple.z + Math.sin(a) * 11.5;
    const p = { x, y: groundHeight(x, z) - 0.05, z, scale: 3.4, yaw: a };
    (i % 4 === 1 ? broken : cols).push(p);
    world.add({ kind: "circle", x, z, r: 1.05, top: p.y + 3.4 });
  }
  group.add(instanced("models/arena/column.glb", cols));
  group.add(instanced("models/arena/column-damaged.glb", broken));
  {
    const sx = temple.x, sz = temple.z - 13;
    const sb = new GeoBuilder();
    sb.box(3.2, 1.2, 3.2, "#c9bc9a", { x: sx, y: groundHeight(sx, sz) - 0.1, z: sz });
    sb.box(3.6, 0.3, 3.6, "#b5a884", { x: sx, y: groundHeight(sx, sz) - 0.1, z: sz });
    // Braziers either side of the statue.
    for (const dx of [-4, 4]) {
      const bx = sx + dx, bz = sz + 2.5, by = groundHeight(bx, bz);
      sb.cylinder(0.25, 0.35, 1.2, 6, "#8a7c60", { x: bx, y: by, z: bz });
      sb.cylinder(0.65, 0.4, 0.4, 8, "#6b6050", { x: bx, y: by + 1.2, z: bz });
      flameSpots.push({ x: bx, y: by + 1.5, z: bz, s: 0.9 });
      world.add({ kind: "circle", x: bx, z: bz, r: 0.6 });
    }
    // Trophy pedestal (the trophy appears when the adventure is complete).
    const px = temple.x + 7, pz = temple.z - 8;
    sb.cylinder(0.8, 0.95, 1.1, 8, "#c9bc9a", { x: px, y: groundHeight(px, pz), z: pz });
    world.add({ kind: "circle", x: px, z: pz, r: 1.0 });
    group.add(sb.mesh("temple"));
    world.add({ kind: "box", x: sx, z: sz, hw: 1.8, hd: 1.8, yaw: 0, top: groundHeight(sx, sz) + 6 });
    group.add(instanced("models/arena/statue.glb", [{ x: sx, y: groundHeight(sx, sz) + 1.1, z: sz, scale: 3.6 }]));
  }
  const walls: Placement[] = [];
  for (let i = 0; i < 9; i++) {
    const a = Math.PI * (1.18 + (i / 8) * 0.64), r = 16;
    const x = temple.x + Math.cos(a) * r, z = temple.z + Math.sin(a) * r;
    const yaw = -a + Math.PI / 2;
    walls.push({ x, y: groundHeight(x, z) - 0.1, z, scale: 3.6, yaw });
    world.add({ kind: "box", x, z, hw: 1.85, hd: 1.1, yaw, top: groundHeight(x, z) + 3.4 });
  }
  group.add(instanced("models/arena/wall.glb", walls));
  {
    // Temple banners flanking the entrance.
    const bb = new GeoBuilder();
    for (const dx of [-3.4, 3.4]) {
      const x = temple.x + dx, z = temple.z + 13, y = groundHeight(x, z);
      bb.cylinder(0.1, 0.13, 4.6, 6, "#6b4a2a", { x, y, z });
      bb.box(1.5, 0.12, 0.12, "#6b4a2a", { x, y: y + 4.2, z });
      bb.box(1.3, 2.6, 0.08, "#d9773a", { x, y: y + 1.6, z: z + 0.08 });
      bb.box(1.3, 0.25, 0.1, "#f2c14e", { x, y: y + 1.75, z: z + 0.09 });
      bb.cone(0.65, 0.5, 3, "#d9773a", { x, y: y + 1.62, z: z + 0.08, rx: Math.PI, sz: 0.12 });
      bb.sphere(0.18, 0, "#f2c14e", { x, y: y + 4.7, z });
      world.add({ kind: "circle", x, z, r: 0.3 });
    }
    group.add(bb.mesh("temple-banners"));
  }
  const trophy = instanced("models/arena/trophy.glb", [{ x: temple.x + 7, y: groundHeight(temple.x + 7, temple.z - 8) + 1.1, z: temple.z - 8, scale: 2.2 }]);
  trophy.visible = false;
  group.add(trophy);
  animated.push({ update: (dt) => { trophy.rotation.y += dt * 0.6; } });
  void TEMPLE_PLATEAU;

  // ---- Signposts -----------------------------------------------------------------------------------------
  const sb = new GeoBuilder();
  SIGNS.forEach((s) => {
    signpost(sb, s.x, s.z, s.yaw, world);
    const reg = REGIONS[s.region];
    group.add(signBoard(reg.name, s.region === 0 ? "Start your journey here" : `Region ${s.region + 1}`, s.x, s.z, s.yaw));
  });
  group.add(sb.mesh("signposts"));

  const flames = new Flames(flameSpots);
  group.add(flames.mesh);
  animated.push(flames);

  const chests = new ChestSet(world);
  group.add(chests.bodies, chests.lids);
  animated.push({ update: (dt, t) => chests.update(dt, t) });

  return { group, animated, chests, trophy };
}
