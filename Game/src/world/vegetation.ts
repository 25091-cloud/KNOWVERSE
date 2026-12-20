// Instanced, procedurally modelled vegetation: pines, round trees, blossom and autumn trees, bushes, rocks,
// grass tufts, flowers and reeds. Each kind is one draw call. Trees get trunk colliders.
import * as THREE from "three";
import { rng } from "../core/random";
import { GeoBuilder, flatMaterial } from "./geo";
import type { CollisionWorld } from "./collision";
import { CHESTS, distanceToRoad, NPC_SITES, REGIONS, RIVER_BLOCK, RIVER_HALF_WIDTH, riverX, ROAD_HALF_WIDTH, SIGNS, SPAWN, WORLD_RADIUS, BRIDGE, bridgeCenterX } from "./layout";
import { groundHeight } from "./terrain";

function pineGeo(): THREE.BufferGeometry {
  const b = new GeoBuilder();
  b.cylinder(0.22, 0.3, 1.4, 6, "#7a5232");
  b.cone(1.6, 2.2, 7, "#3f8a3e", { y: 1.1 });
  b.cone(1.25, 1.9, 7, "#4a9a44", { y: 2.2 });
  b.cone(0.85, 1.6, 7, "#58aa4c", { y: 3.2 });
  return b.build();
}
function roundGeo(leaf: string, leaf2: string): THREE.BufferGeometry {
  const b = new GeoBuilder();
  b.cylinder(0.2, 0.3, 1.8, 6, "#7d5434");
  b.sphere(1.35, 0, leaf, { y: 2.6, sy: 0.9 });
  b.sphere(0.95, 0, leaf2, { x: 0.7, y: 2.2, z: 0.3 });
  b.sphere(0.85, 0, leaf2, { x: -0.6, y: 2.4, z: -0.4 });
  return b.build();
}
function bushGeo(): THREE.BufferGeometry {
  const b = new GeoBuilder();
  b.sphere(0.7, 0, "#5aa84a", { y: 0.4, sy: 0.75 });
  b.sphere(0.5, 0, "#68b852", { x: 0.5, y: 0.35, z: 0.2, sy: 0.8 });
  return b.build();
}
function rockGeo(): THREE.BufferGeometry {
  const b = new GeoBuilder();
  b.sphere(0.8, 0, "#9a9c96", { y: 0.25, sy: 0.6, ry: 0.4 });
  b.sphere(0.45, 0, "#a9aba4", { x: 0.6, y: 0.15, z: 0.3, sy: 0.55 });
  return b.build();
}
function grassGeo(): THREE.BufferGeometry {
  const b = new GeoBuilder();
  const blade = (h: number) => { const g = new THREE.ConeGeometry(0.07, h, 3, 1, true); g.translate(0, h / 2, 0); return g; };
  b.add(blade(0.5), "#6fba4f", { rz: 0.25 });
  b.add(blade(0.42), "#7ec85a", { x: 0.12, rz: -0.3, rx: 0.2 });
  b.add(blade(0.36), "#5fae46", { z: 0.12, rx: -0.3 });
  return b.build();
}
function flowerGeo(): THREE.BufferGeometry {
  const b = new GeoBuilder();
  b.cylinder(0.02, 0.02, 0.35, 3, "#5f9f43");
  b.sphere(0.1, 0, "#ffffff", { y: 0.38 });
  return b.build();
}
function reedGeo(): THREE.BufferGeometry {
  const b = new GeoBuilder();
  for (let i = 0; i < 4; i++) b.cylinder(0.025, 0.04, 1.1 + i * 0.15, 3, "#7f9a4a", { x: Math.cos(i * 1.7) * 0.15, z: Math.sin(i * 1.7) * 0.15, rz: (i - 1.5) * 0.08 });
  b.cylinder(0.05, 0.05, 0.25, 4, "#7a5232", { y: 1.1 });
  return b.build();
}

interface Inst { x: number; y: number; z: number; yaw: number; s: number; color?: THREE.Color }

/** Instances are split into 100 m chunks so frustum and shadow-camera culling skip what is off screen. */
function instancedFrom(geo: THREE.BufferGeometry, list: Inst[], name: string, shadows: boolean): THREE.Group {
  const group = new THREE.Group();
  group.name = name;
  const chunks = new Map<string, Inst[]>();
  for (const it of list) {
    const k = `${Math.floor((it.x + 150) / 100)},${Math.floor((it.z + 150) / 100)}`;
    let c = chunks.get(k);
    if (!c) chunks.set(k, (c = []));
    c.push(it);
  }
  const m = new THREE.Matrix4(), q = new THREE.Quaternion(), up = new THREE.Vector3(0, 1, 0);
  for (const [k, items] of chunks) {
    const mesh = new THREE.InstancedMesh(geo, flatMaterial(), items.length);
    items.forEach((it, i) => {
      q.setFromAxisAngle(up, it.yaw);
      m.compose(new THREE.Vector3(it.x, it.y, it.z), q, new THREE.Vector3(it.s, it.s, it.s));
      mesh.setMatrixAt(i, m);
      if (it.color) mesh.setColorAt(i, it.color);
    });
    mesh.castShadow = shadows; mesh.receiveShadow = !shadows;
    mesh.computeBoundingSphere();
    mesh.name = `${name}:${k}`;
    group.add(mesh);
  }
  return group;
}

/** Areas kept clear of vegetation (roads, water, plazas, NPCs, props, spawn). */
export function isClear(x: number, z: number, margin: number, world: CollisionWorld): boolean {
  if (Math.hypot(x, z) > 150) return false;
  if (distanceToRoad(x, z) < ROAD_HALF_WIDTH + 1.2 + margin) return false;
  if (Math.abs(x - riverX(z)) < RIVER_BLOCK + 0.8 + margin) return false;
  if (Math.abs(z - BRIDGE.z) < 4 && Math.abs(x - bridgeCenterX()) < BRIDGE.halfLength + 6) return false;
  for (const r of REGIONS) {
    const plaza = r.index === 1 ? 7 : r.index === 2 ? 5 : 11;
    if (Math.hypot(x - r.x, z - r.z) < plaza + margin) return false;
  }
  for (const s of NPC_SITES) if (Math.hypot(x - s.x, z - s.z) < 4 + margin) return false;
  for (const s of [...CHESTS, ...SIGNS]) if (Math.hypot(x - s.x, z - s.z) < 2.5 + margin) return false;
  if (Math.hypot(x - SPAWN.x, z - SPAWN.z) < 5) return false;
  return !world.overlaps(x, z, margin + 0.6);
}

export function buildVegetation(world: CollisionWorld, treeDensity: number, grassDensity: number): THREE.Group {
  const group = new THREE.Group();
  group.name = "vegetation";
  const r = rng(2024);
  const pines: Inst[] = [], rounds: Inst[] = [], blossoms: Inst[] = [], autumns: Inst[] = [], bushes: Inst[] = [], rocks: Inst[] = [];
  const tint = (base: string, v: number) => new THREE.Color(base).offsetHSL((r() - 0.5) * 0.03, 0, (r() - 0.5) * v);

  // Trees on a jittered grid with a density field.
  const spacing = 5.2;
  for (let gx = -150; gx <= 150; gx += spacing) {
    for (let gz = -150; gz <= 150; gz += spacing) {
      const x = gx + (r() - 0.5) * spacing * 0.9, z = gz + (r() - 0.5) * spacing * 0.9;
      const rd = Math.hypot(x, z);
      const forest = REGIONS[1], academy = REGIONS[3], temple = REGIONS[4], village = REGIONS[0];
      const df = Math.hypot(x - forest.x, z - forest.z);
      let density = 0.09;
      if (df < forest.radius * 1.5) density = 0.75 - (df / (forest.radius * 1.5)) * 0.35;
      if (rd > 98) density = Math.max(density, 0.55);
      if (Math.hypot(x - village.x, z - village.z) < 30) density *= 0.5;
      if (r() > density * treeDensity) continue;
      if (!isClear(x, z, 1.2, world)) continue;
      const y = groundHeight(x, z) - 0.1;
      const s = 0.85 + r() * 0.75;
      const it: Inst = { x, y, z, yaw: r() * Math.PI * 2, s, color: tint("#ffffff", 0.12) };
      const da = Math.hypot(x - academy.x, z - academy.z), dt = Math.hypot(x - temple.x, z - temple.z);
      let list: Inst[];
      if (df < forest.radius * 1.6 || rd > 98) list = r() < 0.8 ? pines : rounds;
      else if (da < academy.radius * 1.6) list = r() < 0.55 ? blossoms : rounds;
      else if (dt < temple.radius * 1.7) list = r() < 0.55 ? autumns : pines;
      else list = r() < 0.6 ? rounds : pines;
      if (list === pines) it.s *= 1.15;
      list.push(it);
      if (rd < WORLD_RADIUS + 3) world.add({ kind: "circle", x, z, r: 0.35 * it.s + 0.15, tag: "veg" });
    }
  }

  // Bushes and rocks.
  for (let i = 0; i < 520 * treeDensity; i++) {
    const a = r() * Math.PI * 2, d = Math.sqrt(r()) * 135;
    const x = Math.cos(a) * d, z = Math.sin(a) * d;
    if (!isClear(x, z, 0.4, world)) continue;
    const y = groundHeight(x, z);
    if (r() < 0.6) bushes.push({ x, y, z, yaw: r() * 6.28, s: 0.7 + r() * 0.8, color: tint("#ffffff", 0.15) });
    else {
      const s = 0.5 + r() * 1.3;
      rocks.push({ x, y: y - 0.1, z, yaw: r() * 6.28, s, color: tint("#ffffff", 0.1) });
      if (s > 1 && d < WORLD_RADIUS) world.add({ kind: "circle", x, z, r: 0.75 * s, tag: "veg" });
    }
  }
  // Boulders along the river banks.
  for (let z = -120; z < 120; z += 7) {
    for (const side of [-1, 1]) {
      if (r() > 0.45) continue;
      const x = riverX(z) + side * (RIVER_HALF_WIDTH + 2.2 + r() * 1.5);
      if (Math.abs(z - BRIDGE.z) < 6) continue;
      rocks.push({ x, y: groundHeight(x, z) - 0.15, z, yaw: r() * 6.28, s: 0.6 + r() * 0.7, color: tint("#ffffff", 0.08) });
    }
  }

  group.add(instancedFrom(pineGeo(), pines, "pines", true));
  group.add(instancedFrom(roundGeo("#5fb34c", "#71c25a"), rounds, "round-trees", true));
  group.add(instancedFrom(roundGeo("#f4a6c8", "#ffc4dc"), blossoms, "blossom-trees", true));
  group.add(instancedFrom(roundGeo("#e8893a", "#f2b04a"), autumns, "autumn-trees", true));
  group.add(instancedFrom(bushGeo(), bushes, "bushes", true));
  group.add(instancedFrom(rockGeo(), rocks, "rocks", true));

  // Ground cover (no shadows, no colliders).
  const grass: Inst[] = [], flowers: Inst[] = [], reeds: Inst[] = [];
  const palette = ["#ffffff", "#ffd84a", "#ff7a9a", "#b48cff", "#7ad0ff", "#ff9c4a"];
  const count = Math.floor(7000 * grassDensity);
  for (let i = 0; i < count; i++) {
    const a = r() * Math.PI * 2, d = Math.sqrt(r()) * 120;
    const x = Math.cos(a) * d, z = Math.sin(a) * d;
    if (!isClear(x, z, -0.6, world)) continue;
    const y = groundHeight(x, z) - 0.02;
    if (r() < 0.16) flowers.push({ x, y, z, yaw: r() * 6.28, s: 0.8 + r() * 0.6, color: new THREE.Color(palette[Math.floor(r() * palette.length)]) });
    else grass.push({ x, y, z, yaw: r() * 6.28, s: 0.7 + r() * 0.9 });
  }
  for (let z = -140; z < 140; z += 1.6) {
    for (const side of [-1, 1]) {
      if (r() > 0.55 * Math.max(0.3, grassDensity)) continue;
      const x = riverX(z) + side * (RIVER_HALF_WIDTH + 1.0 + r() * 0.9);
      if (Math.abs(z - BRIDGE.z) < 3) continue;
      reeds.push({ x, y: groundHeight(x, z) - 0.1, z, yaw: r() * 6.28, s: 0.8 + r() * 0.5 });
    }
  }
  group.add(instancedFrom(grassGeo(), grass, "grass", false));
  group.add(instancedFrom(flowerGeo(), flowers, "flowers", false));
  group.add(instancedFrom(reedGeo(), reeds, "reeds", false));
  return group;
}
