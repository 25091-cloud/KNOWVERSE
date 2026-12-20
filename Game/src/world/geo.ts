// Procedural low-poly geometry: primitives with per-vertex colours merged into a single mesh per group,
// so a whole village is one draw call. Flat-shaded Lambert matches the Kenney art style.
import * as THREE from "three";
import { mergeGeometries } from "three/examples/jsm/utils/BufferGeometryUtils.js";

let flatMat: THREE.MeshLambertMaterial | null = null;
export function flatMaterial(): THREE.MeshLambertMaterial {
  return (flatMat ??= new THREE.MeshLambertMaterial({ vertexColors: true, flatShading: true }));
}

const tmpColor = new THREE.Color();
const m4 = new THREE.Matrix4(), q = new THREE.Quaternion(), e = new THREE.Euler(), v = new THREE.Vector3(), s = new THREE.Vector3();

export interface Xf { x?: number; y?: number; z?: number; rx?: number; ry?: number; rz?: number; sx?: number; sy?: number; sz?: number }

export function xf(t: Xf): THREE.Matrix4 {
  e.set(t.rx ?? 0, t.ry ?? 0, t.rz ?? 0);
  q.setFromEuler(e);
  v.set(t.x ?? 0, t.y ?? 0, t.z ?? 0);
  s.set(t.sx ?? 1, t.sy ?? 1, t.sz ?? 1);
  return m4.compose(v, q, s);
}

export class GeoBuilder {
  private parts: THREE.BufferGeometry[] = [];
  /** A parent transform applied to everything added (e.g. a building's placement). */
  private stack: THREE.Matrix4[] = [];

  push(t: Xf) { const m = xf(t).clone(); this.stack.push(this.stack.length ? this.stack[this.stack.length - 1].clone().multiply(m) : m); return this; }
  pop() { this.stack.pop(); return this; }

  add(geo: THREE.BufferGeometry, color: THREE.ColorRepresentation, t: Xf = {}, jitter = 0) {
    let g = geo.index ? geo.toNonIndexed() : geo.clone();
    for (const name of Object.keys(g.attributes)) if (name !== "position" && name !== "normal") g.deleteAttribute(name);
    const m = xf(t).clone();
    if (this.stack.length) m.premultiply(this.stack[this.stack.length - 1]);
    g.applyMatrix4(m);
    const n = g.attributes.position.count;
    const colors = new Float32Array(n * 3);
    tmpColor.set(color);
    if (jitter) tmpColor.offsetHSL(0, 0, (Math.random() - 0.5) * jitter);
    for (let i = 0; i < n; i++) { colors[i * 3] = tmpColor.r; colors[i * 3 + 1] = tmpColor.g; colors[i * 3 + 2] = tmpColor.b; }
    g.setAttribute("color", new THREE.BufferAttribute(colors, 3));
    this.parts.push(g);
    return this;
  }

  box(w: number, h: number, d: number, color: THREE.ColorRepresentation, t: Xf = {}, jitter = 0) {
    // Origin at the bottom centre: easier to stack.
    const g = new THREE.BoxGeometry(w, h, d); g.translate(0, h / 2, 0);
    return this.add(g, color, t, jitter);
  }
  cylinder(rt: number, rb: number, h: number, seg: number, color: THREE.ColorRepresentation, t: Xf = {}, jitter = 0) {
    const g = new THREE.CylinderGeometry(rt, rb, h, seg); g.translate(0, h / 2, 0);
    return this.add(g, color, t, jitter);
  }
  cone(r: number, h: number, seg: number, color: THREE.ColorRepresentation, t: Xf = {}, jitter = 0) {
    const g = new THREE.ConeGeometry(r, h, seg); g.translate(0, h / 2, 0);
    return this.add(g, color, t, jitter);
  }
  /** Triangular roof prism: width along X, depth along Z, apex height h. */
  prism(w: number, h: number, d: number, color: THREE.ColorRepresentation, t: Xf = {}, overhang = 0.35) {
    const hw = w / 2 + overhang, hd = d / 2 + overhang;
    const shape = new THREE.Shape([new THREE.Vector2(-hw, 0), new THREE.Vector2(hw, 0), new THREE.Vector2(0, h)]);
    const g = new THREE.ExtrudeGeometry(shape, { depth: hd * 2, bevelEnabled: false });
    g.translate(0, 0, -hd);
    return this.add(g, color, t);
  }
  sphere(r: number, detail: number, color: THREE.ColorRepresentation, t: Xf = {}, jitter = 0) {
    return this.add(new THREE.IcosahedronGeometry(r, detail), color, t, jitter);
  }

  get empty() { return this.parts.length === 0; }

  build(): THREE.BufferGeometry {
    const g = mergeGeometries(this.parts, false);
    if (!g) throw new Error("GeoBuilder: nothing to merge");
    g.computeBoundingSphere();
    for (const p of this.parts) p.dispose();
    this.parts = [];
    return g;
  }

  mesh(name: string, shadows = true): THREE.Mesh {
    const mesh = new THREE.Mesh(this.build(), flatMaterial());
    mesh.name = name;
    mesh.castShadow = shadows; mesh.receiveShadow = true;
    return mesh;
  }
}
