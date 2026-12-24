// Lumi, the Lantern Keeper: the AI tutor's body in the world. An original character built from simple shapes: a small
// lantern spirit with a glowing face, floating over a rune circle beside the village plaza.
import * as THREE from "three";
import { walkHeight } from "../world/terrain";
import type { CollisionWorld } from "../world/collision";

export const LUMI_NAME = "Lumi";
export const LUMI_ROLE = "Lantern Keeper · your tutor";
/** Preferred place: on the player's left when a new game starts. */
export const LUMI_SITE = { x: -4.2, z: 6.4 };

const glowTexture = () => {
  const c = document.createElement("canvas");
  c.width = c.height = 128;
  const g = c.getContext("2d")!, r = g.createRadialGradient(64, 64, 4, 64, 64, 62);
  r.addColorStop(0, "rgba(255,240,190,0.95)"); r.addColorStop(0.35, "rgba(255,205,95,0.45)"); r.addColorStop(1, "rgba(255,190,70,0)");
  g.fillStyle = r; g.fillRect(0, 0, 128, 128);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
};

/** The nearest spot to `site` with room for a character (props around the plaza are placed by a seed). */
export function freeSpot(world: Pick<CollisionWorld, "near">, site: { x: number; z: number }, room = 1.5): { x: number; z: number } {
  const free = (x: number, z: number) => world.near(x, z).every((c) => Math.hypot(c.x - x, c.z - z) > room + (c.kind === "circle" ? c.r : Math.hypot(c.hw, c.hd)));
  for (let ring = 0; ring < 12; ring++) {
    const n = ring === 0 ? 1 : 8;
    for (let i = 0; i < n; i++) {
      const a = (i / n) * Math.PI * 2, x = site.x + Math.cos(a) * ring * 0.6, z = site.z + Math.sin(a) * ring * 0.6;
      if (free(x, z)) return { x, z };
    }
  }
  return site;
}

export class Lumi {
  readonly root = new THREE.Group();
  readonly position = new THREE.Vector3();
  talking = false;
  private readonly body = new THREE.Group();
  private readonly face = new THREE.Group();
  private readonly eyes: THREE.Mesh[] = [];
  private readonly sparks: THREE.Mesh[] = [];
  private readonly glow: THREE.Sprite;
  private readonly rune: THREE.Mesh;
  private t = 0;
  private heading = 0.5;

  constructor(world: CollisionWorld, parent: THREE.Object3D) {
    const spot = freeSpot(world, LUMI_SITE);
    this.position.set(spot.x, walkHeight(spot.x, spot.z), spot.z);
    world.add({ kind: "circle", x: spot.x, z: spot.z, r: 0.7, tag: "lumi" });

    const metal = new THREE.MeshLambertMaterial({ color: "#6a4a86" }), trim = new THREE.MeshLambertMaterial({ color: "#f2c14e" });
    const light = new THREE.MeshBasicMaterial({ color: "#ffe9a8" }), ink = new THREE.MeshBasicMaterial({ color: "#3a2450" }), cheek = new THREE.MeshBasicMaterial({ color: "#ffb27a" });
    const add = (g: THREE.BufferGeometry, m: THREE.Material, x: number, y: number, z: number, to: THREE.Object3D = this.body) => { const o = new THREE.Mesh(g, m); o.position.set(x, y, z); to.add(o); return o; };

    add(new THREE.SphereGeometry(0.34, 20, 14), light, 0, 0, 0);
    // Lantern: roof, base, four posts and the ring it is carried by.
    add(new THREE.ConeGeometry(0.5, 0.34, 8), metal, 0, 0.5, 0).castShadow = true;
    add(new THREE.CylinderGeometry(0.4, 0.46, 0.08, 8), trim, 0, 0.33, 0);
    add(new THREE.CylinderGeometry(0.42, 0.3, 0.16, 8), metal, 0, -0.42, 0).castShadow = true;
    add(new THREE.CylinderGeometry(0.44, 0.44, 0.05, 8), trim, 0, -0.32, 0);
    for (let i = 0; i < 4; i++) { const a = Math.PI / 4 + (i * Math.PI) / 2; add(new THREE.CylinderGeometry(0.03, 0.03, 0.64, 6), trim, Math.cos(a) * 0.4, 0, Math.sin(a) * 0.4); }
    add(new THREE.TorusGeometry(0.11, 0.03, 8, 16), trim, 0, 0.77, 0);
    // Two leaf-shaped wings and a wisp of a tail.
    for (const s of [-1, 1]) { const w = add(new THREE.SphereGeometry(0.2, 10, 8), trim, s * 0.55, 0.05, -0.05); w.scale.set(1, 0.38, 0.55); w.rotation.z = s * 0.55; w.name = "wing"; }
    const tail = add(new THREE.ConeGeometry(0.12, 0.36, 8), light, 0, -0.66, 0);
    tail.rotation.x = Math.PI;
    // The face looks along +Z.
    for (const s of [-1, 1]) {
      const e = add(new THREE.SphereGeometry(0.055, 10, 8), ink, s * 0.12, 0.05, 0.305, this.face);
      e.scale.y = 1.45; this.eyes.push(e);
      add(new THREE.SphereGeometry(0.04, 8, 6), cheek, s * 0.2, -0.05, 0.275, this.face).scale.z = 0.4;
    }
    const smile = add(new THREE.TorusGeometry(0.06, 0.014, 6, 12, Math.PI), ink, 0, -0.05, 0.325, this.face);
    smile.rotation.z = Math.PI;
    this.body.add(this.face);

    this.glow = new THREE.Sprite(new THREE.SpriteMaterial({ map: glowTexture(), blending: THREE.AdditiveBlending, depthWrite: false, transparent: true, opacity: 0.75 }));
    this.glow.scale.setScalar(2.4);
    this.body.add(this.glow);
    for (let i = 0; i < 3; i++) this.sparks.push(add(new THREE.OctahedronGeometry(0.06), light, 0, 0, 0, this.root));
    this.rune = new THREE.Mesh(new THREE.RingGeometry(0.72, 0.82, 32), new THREE.MeshBasicMaterial({ color: "#ffcf3f", transparent: true, opacity: 0.55, side: THREE.DoubleSide, depthWrite: false }));
    this.rune.rotation.x = -Math.PI / 2;
    this.rune.position.y = 0.06;
    this.root.add(this.rune, this.body);
    this.root.position.copy(this.position);
    parent.add(this.root);
    this.update(0, spot.x, spot.z + 4);
  }

  update(dt: number, playerX: number, playerZ: number) {
    this.t += dt;
    const t = this.t, dx = playerX - this.position.x, dz = playerZ - this.position.z;
    // Lumi turns to a player who comes close.
    let d = (Math.hypot(dx, dz) < 9 ? Math.atan2(dx, dz) : 0.5) - this.heading;
    while (d > Math.PI) d -= Math.PI * 2;
    while (d < -Math.PI) d += Math.PI * 2;
    this.heading += d * (1 - Math.exp(-5 * dt));
    this.body.rotation.set(0, this.heading, Math.sin(t * 1.3) * 0.06);
    this.body.position.y = 1.45 + Math.sin(t * 1.9) * 0.1;
    this.glow.material.opacity = 0.62 + Math.sin(t * (this.talking ? 9 : 2.4)) * 0.14;
    const blink = t % 4.1 < 0.13 ? 0.15 : 1.45;
    for (const e of this.eyes) e.scale.y = blink;
    this.body.children.forEach((c) => { if (c.name === "wing") c.rotation.x = Math.sin(t * 7) * 0.35; });
    this.sparks.forEach((s, i) => { const a = t * 0.9 + (i * Math.PI * 2) / 3; s.position.set(Math.cos(a) * 0.95, 1.35 + Math.sin(t * 1.7 + i * 2) * 0.32, Math.sin(a) * 0.95); s.rotation.y = t * 2; });
    this.rune.rotation.z = t * 0.3;
  }
}
