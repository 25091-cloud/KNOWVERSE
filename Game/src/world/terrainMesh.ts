// Terrain mesh with painted vertex colours: meadows, forest floor, dirt roads, cobbled plazas, sandy banks,
// the golden temple hill and rocky edge hills.
import * as THREE from "three";
import { distanceToRoad, REGIONS, RIVER_HALF_WIDTH, riverX, ROAD_HALF_WIDTH } from "./layout";
import { groundHeight, TEMPLE_PLATEAU } from "./terrain";

export const TERRAIN_HALF = 150;

const C = {
  grassA: new THREE.Color("#7cc35a"), grassB: new THREE.Color("#93d066"), grassC: new THREE.Color("#69b04e"),
  forest: new THREE.Color("#4f9445"), forestB: new THREE.Color("#5fa24c"),
  dry: new THREE.Color("#b9c262"), academy: new THREE.Color("#7fc77a"),
  road: new THREE.Color("#cfa978"), roadEdge: new THREE.Color("#b99a62"),
  cobble: new THREE.Color("#d9ccaa"), stone: new THREE.Color("#c8c3d6"), templeStone: new THREE.Color("#dccfae"),
  sand: new THREE.Color("#e3d08f"), riverbed: new THREE.Color("#6f9a78"),
  hill: new THREE.Color("#5e9a4a"), rock: new THREE.Color("#8d918a"),
};

const smooth = (e0: number, e1: number, x: number) => { const t = Math.max(0, Math.min(1, (x - e0) / (e1 - e0))); return t * t * (3 - 2 * t); };
const hash2 = (x: number, z: number) => { const s = Math.sin(x * 12.9898 + z * 78.233) * 43758.5453; return s - Math.floor(s); };

export function terrainColor(x: number, z: number, h: number, out: THREE.Color): THREE.Color {
  // Meadow with soft patches.
  const n = Math.sin(x * 0.08) * Math.cos(z * 0.07) + Math.sin(x * 0.21 + z * 0.13) * 0.5;
  out.copy(C.grassA).lerp(n > 0 ? C.grassB : C.grassC, Math.min(1, Math.abs(n) * 0.6));
  out.offsetHSL(0, 0, (hash2(x, z) - 0.5) * 0.035);

  const f = REGIONS[1], a = REGIONS[3], t = REGIONS[4], v = REGIONS[0];
  const df = Math.hypot(x - f.x, z - f.z);
  out.lerp(n > 0 ? C.forest : C.forestB, (1 - smooth(f.radius * 0.6, f.radius * 1.6, df)) * 0.85);
  const da = Math.hypot(x - a.x, z - a.z);
  out.lerp(C.academy, (1 - smooth(a.radius * 0.5, a.radius * 1.3, da)) * 0.5);
  const dt = Math.hypot(x - t.x, z - t.z);
  out.lerp(C.dry, (1 - smooth(t.radius * 0.7, t.radius * 1.8, dt)) * 0.55);

  // Edge hills, rock on the heights.
  const rd = Math.hypot(x, z);
  out.lerp(C.hill, smooth(100, 120, rd) * 0.7);
  out.lerp(C.rock, smooth(7, 13, h) * smooth(110, 125, rd));

  // Plazas.
  const dv = Math.hypot(x - v.x, z - v.z);
  out.lerp(C.cobble, 1 - smooth(8.5, 10, dv));
  out.lerp(C.stone, 1 - smooth(8.5, 10, da));
  out.lerp(C.templeStone, (1 - smooth(10, 11.5, dt)) * (h > TEMPLE_PLATEAU - 0.3 ? 1 : 0));

  // Roads with a darker worn edge.
  const dr = distanceToRoad(x, z);
  if (dr < ROAD_HALF_WIDTH + 1.2) {
    out.lerp(C.roadEdge, 1 - smooth(ROAD_HALF_WIDTH, ROAD_HALF_WIDTH + 1.2, dr));
    out.lerp(C.road, 1 - smooth(ROAD_HALF_WIDTH - 0.6, ROAD_HALF_WIDTH, dr));
  }

  // River banks.
  const rx = Math.abs(x - riverX(z));
  out.lerp(C.sand, 1 - smooth(RIVER_HALF_WIDTH + 1.5, RIVER_HALF_WIDTH + 3.5, rx));
  out.lerp(C.riverbed, 1 - smooth(RIVER_HALF_WIDTH - 1, RIVER_HALF_WIDTH + 1, rx));
  return out;
}

export function buildTerrain(step: number): THREE.Mesh {
  const segs = Math.round((TERRAIN_HALF * 2) / step);
  const geo = new THREE.PlaneGeometry(TERRAIN_HALF * 2, TERRAIN_HALF * 2, segs, segs);
  geo.rotateX(-Math.PI / 2);
  const pos = geo.attributes.position as THREE.BufferAttribute;
  const colors = new Float32Array(pos.count * 3);
  const c = new THREE.Color();
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i), z = pos.getZ(i);
    const h = groundHeight(x, z);
    pos.setY(i, h);
    terrainColor(x, z, h, c);
    colors[i * 3] = c.r; colors[i * 3 + 1] = c.g; colors[i * 3 + 2] = c.b;
  }
  geo.setAttribute("color", new THREE.BufferAttribute(colors, 3));
  geo.deleteAttribute("uv");
  geo.computeVertexNormals();
  geo.computeBoundingSphere();
  const mat = new THREE.MeshLambertMaterial({ vertexColors: true, flatShading: true });
  const mesh = new THREE.Mesh(geo, mat);
  mesh.receiveShadow = true;
  mesh.name = "terrain";
  return mesh;
}
