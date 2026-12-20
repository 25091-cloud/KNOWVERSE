// Dev tool: renders the realm from preset viewpoints for screenshot review (not shipped).
import * as THREE from "three";
import { Renderer } from "../src/engine/renderer";
import { preload } from "../src/engine/assets";
import { World } from "../src/world/world";
import { Character, CHARACTER_MODEL } from "../src/actors/character";
import { HEROES, NPC_PALETTES } from "../src/actors/heroes";
import { NPC_SITES, REGIONS } from "../src/world/layout";
import { walkHeight } from "../src/world/terrain";

const q = new URLSearchParams(location.search);
const r = new Renderer(document.getElementById("c") as HTMLCanvasElement, (q.get("q") as "low" | "medium" | "high") ?? "high");
await preload([CHARACTER_MODEL, "models/platformer/cloud.glb", "models/arena/floor-detail.glb", "models/arena/column.glb", "models/arena/column-damaged.glb", "models/arena/statue.glb", "models/arena/wall.glb", "models/arena/banner.glb", "models/arena/trophy.glb"], () => {});
const world = new World(r.scene, r.profile);
const locked = (q.get("locked") ?? "1") === "1";
world.setRegionLocks([true, !locked, !locked, !locked, !locked], true);
HEROES.forEach((h, i) => { const c = new Character(h.palette); c.root.position.set(-3 + i * 2, walkHeight(-3 + i * 2, 6), 6); c.root.rotation.y = 0; c.play(i % 2 ? "walk" : "idle", 0); c.update(0.3 + i * 0.1); r.scene.add(c.root); });
for (const s of NPC_SITES) { const c = new Character(NPC_PALETTES[s.region][Math.max(0, s.slot)]); c.root.position.set(s.x, walkHeight(s.x, s.z), s.z); c.root.rotation.y = s.yaw; c.update(0.1); r.scene.add(c.root); }
const views: Record<string, [number, number, number, number, number, number]> = {
  spawn: [0, 4, 16, 0, 1, 0], village: [22, 14, 26, 0, 0, -2], aerial: [0, 150, 120, 10, 0, -10], forest: [-48, 10, 40, -66, 1, 26],
  river: [36, 9, 6, 60, 0, -8], academy: [74, 10, 0, 92, 4, 20], temple: [8, 14, -46, 4, 5, -74], top: [10, 300, 1, 10, 0, 0],
};
const v = views[q.get("v") ?? "spawn"] ?? views.spawn;
r.camera.position.set(v[0], v[1], v[2]); r.camera.lookAt(v[3], v[4], v[5]);
if (q.get("v") === "top") { r.camera.far = 400; r.camera.updateProjectionMatrix(); (r.scene.fog as THREE.Fog).far = 1000; }
let frames = 0;
const loop = () => { world.update(1 / 60, new THREE.Vector3(v[3], v[4], v[5]), r.camera); r.render(1 / 60); frames++;
  document.getElementById("i")!.textContent = JSON.stringify(r.stats) + " colliders " + world.collision.count;
  if (frames === 5) document.title = "ready"; requestAnimationFrame(loop); };
loop();
void REGIONS;
