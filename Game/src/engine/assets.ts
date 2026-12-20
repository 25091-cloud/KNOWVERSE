// glTF loading with a cache, plus helpers that turn models into cheap instanced or merged meshes.
import * as THREE from "three";
import { GLTFLoader, type GLTF } from "three/examples/jsm/loaders/GLTFLoader.js";
import { mergeGeometries } from "three/examples/jsm/utils/BufferGeometryUtils.js";

const loader = new GLTFLoader();
const cache = new Map<string, GLTF>();
const pending = new Map<string, Promise<GLTF>>();
const materialCache = new Map<THREE.Texture | null, THREE.MeshLambertMaterial>();

export const assetUrl = (p: string) => `${import.meta.env.BASE_URL}${p}`;

export function loadGltf(path: string): Promise<GLTF> {
  const hit = cache.get(path);
  if (hit) return Promise.resolve(hit);
  let p = pending.get(path);
  if (!p) {
    p = loader.loadAsync(assetUrl(path)).then((g) => { cache.set(path, g); pending.delete(path); return g; });
    pending.set(path, p);
  }
  return p;
}

/** Loads a list of models, reporting progress (0..1). Fails with a readable error naming the missing file. */
export async function preload(paths: string[], onProgress: (r: number) => void): Promise<void> {
  let done = 0;
  await Promise.all(paths.map(async (p) => {
    try { await loadGltf(p); } catch (e) { throw new Error(`Could not load ${p}: ${(e as Error).message ?? e}`); }
    onProgress(++done / paths.length);
  }));
}

export function gltf(path: string): GLTF {
  const g = cache.get(path);
  if (!g) throw new Error(`Model not preloaded: ${path}`);
  return g;
}

/** One shared matte material per texture (Kenney kits share a single colour-map texture). */
export function matteMaterial(map: THREE.Texture | null): THREE.MeshLambertMaterial {
  let m = materialCache.get(map);
  if (!m) {
    if (map) { map.colorSpace = THREE.SRGBColorSpace; map.anisotropy = 4; }
    m = new THREE.MeshLambertMaterial({ map });
    materialCache.set(map, m);
  }
  return m;
}

/** All geometry of a model merged into one geometry in model space (position/normal/uv), plus its texture. */
const mergedCache = new Map<string, { geometry: THREE.BufferGeometry; material: THREE.MeshLambertMaterial }>();
export function mergedModel(path: string): { geometry: THREE.BufferGeometry; material: THREE.MeshLambertMaterial } {
  const hit = mergedCache.get(path);
  if (hit) return hit;
  const root = gltf(path).scene;
  root.updateMatrixWorld(true);
  const parts: THREE.BufferGeometry[] = [];
  let map: THREE.Texture | null = null;
  root.traverse((o) => {
    const mesh = o as THREE.Mesh;
    if (!mesh.isMesh) return;
    const src = Array.isArray(mesh.material) ? mesh.material[0] : mesh.material;
    map ??= (src as THREE.MeshStandardMaterial).map ?? null;
    const g = mesh.geometry.clone();
    g.applyMatrix4(mesh.matrixWorld);
    for (const name of Object.keys(g.attributes)) if (!["position", "normal", "uv"].includes(name)) g.deleteAttribute(name);
    if (!g.attributes.uv) g.setAttribute("uv", new THREE.Float32BufferAttribute(new Float32Array(g.attributes.position.count * 2), 2));
    parts.push(g.index ? g.toNonIndexed() : g);
  });
  const geometry = mergeGeometries(parts, false);
  if (!geometry) throw new Error(`Could not merge ${path}`);
  geometry.computeBoundingSphere();
  const out = { geometry, material: matteMaterial(map) };
  mergedCache.set(path, out);
  return out;
}

export interface Placement { x: number; y: number; z: number; yaw?: number; scale?: number; sx?: number; sy?: number; sz?: number }

const tmpM = new THREE.Matrix4(), tmpQ = new THREE.Quaternion(), tmpS = new THREE.Vector3(), tmpP = new THREE.Vector3(), up = new THREE.Vector3(0, 1, 0);
export function placementMatrix(p: Placement, out = tmpM): THREE.Matrix4 {
  tmpQ.setFromAxisAngle(up, p.yaw ?? 0);
  const s = p.scale ?? 1;
  tmpS.set(p.sx ?? s, p.sy ?? s, p.sz ?? s);
  tmpP.set(p.x, p.y, p.z);
  return out.compose(tmpP, tmpQ, tmpS);
}

/** One draw call for every copy of a model. */
export function instanced(path: string, placements: Placement[], shadows = { cast: true, receive: true }): THREE.InstancedMesh {
  const { geometry, material } = mergedModel(path);
  const mesh = new THREE.InstancedMesh(geometry, material, Math.max(1, placements.length));
  placements.forEach((p, i) => mesh.setMatrixAt(i, placementMatrix(p)));
  mesh.count = placements.length;
  mesh.castShadow = shadows.cast;
  mesh.receiveShadow = shadows.receive;
  mesh.computeBoundingSphere();
  mesh.name = path;
  return mesh;
}
