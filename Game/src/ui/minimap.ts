// Pre-rendered top-down map (terrain colours + hill shading + water + roads) used by the HUD minimap
// (rotates with the camera) and the full map panel.
import * as THREE from "three";
import { CHESTS, REGIONS, RIVER_BLOCK, riverX } from "../world/layout";
import { groundHeight } from "../world/terrain";
import { terrainColor, TERRAIN_HALF } from "../world/terrainMesh";
import type { MarkerKind } from "../actors/markers";

export const MAP_SIZE = 300; // pixels for 300 m → 1 px per metre
let baseMap: HTMLCanvasElement | null = null;

export function mapImage(): HTMLCanvasElement {
  if (baseMap) return baseMap;
  const c = document.createElement("canvas");
  c.width = c.height = MAP_SIZE;
  const g = c.getContext("2d")!;
  const img = g.createImageData(MAP_SIZE, MAP_SIZE);
  const col = new THREE.Color();
  const s = (TERRAIN_HALF * 2) / MAP_SIZE;
  for (let py = 0; py < MAP_SIZE; py++) {
    for (let px = 0; px < MAP_SIZE; px++) {
      const x = -TERRAIN_HALF + (px + 0.5) * s, z = -TERRAIN_HALF + (py + 0.5) * s;
      const hgt = groundHeight(x, z);
      terrainColor(x, z, hgt, col);
      // hill shading from the slope towards the north-west light
      const shade = 1 + (groundHeight(x - 1, z - 1) - hgt) * -0.12;
      let r = col.r, gg = col.g, b = col.b;
      if (Math.abs(x - riverX(z)) < RIVER_BLOCK - 0.4) { r = 0.25; gg = 0.62; b = 0.86; }
      const i = (py * MAP_SIZE + px) * 4;
      // linear → sRGB-ish for display
      img.data[i] = Math.min(255, Math.pow(r * shade, 1 / 2.2) * 255);
      img.data[i + 1] = Math.min(255, Math.pow(gg * shade, 1 / 2.2) * 255);
      img.data[i + 2] = Math.min(255, Math.pow(b * shade, 1 / 2.2) * 255);
      img.data[i + 3] = 255;
    }
  }
  g.putImageData(img, 0, 0);
  baseMap = c;
  return c;
}

export const MARKER_COLORS: Record<MarkerKind, string> = { mission: "#ffcf3f", final: "#62d6ff", locked: "#9aa3b8", done: "#7be07b", none: "#ffffff" };

export interface MapState {
  playerX: number; playerZ: number; heading: number; cameraYaw: number;
  npcs: { x: number; z: number; kind: MarkerKind }[];
  chests: boolean[]; // opened
  locked: boolean[]; // per region
  objective: { x: number; z: number } | null;
  /** The tutor and the other members of the room. */
  tutor: { x: number; z: number } | null;
  friends: { x: number; z: number; name: string }[];
  time: number;
}

const toPx = (v: number) => (v + TERRAIN_HALF) * (MAP_SIZE / (TERRAIN_HALF * 2));

function drawOverlays(g: CanvasRenderingContext2D, st: MapState, scale: number, labels: boolean) {
  for (const r of REGIONS) {
    if (!st.locked[r.index]) continue;
    g.save();
    g.beginPath(); g.arc(toPx(r.x), toPx(r.z), r.radius, 0, Math.PI * 2);
    g.fillStyle = "rgba(20, 24, 48, 0.42)"; g.fill();
    g.lineWidth = 2 / scale; g.strokeStyle = r.color; g.setLineDash([4 / scale, 3 / scale]); g.stroke();
    g.restore();
  }
  if (labels) {
    g.font = `800 ${11 / scale}px Nunito, sans-serif`; g.textAlign = "center";
    for (const r of REGIONS) {
      g.fillStyle = "rgba(0,0,0,.55)"; g.fillText(r.name, toPx(r.x) + 0.6 / scale, toPx(r.z) - r.radius - 3 / scale + 0.6 / scale);
      g.fillStyle = "#fff"; g.fillText(r.name, toPx(r.x), toPx(r.z) - r.radius - 3 / scale);
      if (st.locked[r.index]) { g.font = `${14 / scale}px sans-serif`; g.fillText("🔒", toPx(r.x), toPx(r.z) + 5 / scale); g.font = `800 ${11 / scale}px Nunito, sans-serif`; }
    }
  }
  CHESTS.forEach((c, i) => {
    g.fillStyle = st.chests[i] ? "rgba(120,90,60,.6)" : "#f2a33a";
    g.strokeStyle = "#3a2410"; g.lineWidth = 1 / scale;
    const s = 4 / scale;
    g.fillRect(toPx(c.x) - s, toPx(c.z) - s * 0.7, s * 2, s * 1.4); g.strokeRect(toPx(c.x) - s, toPx(c.z) - s * 0.7, s * 2, s * 1.4);
  });
  for (const n of st.npcs) {
    if (n.kind === "none") continue;
    g.beginPath(); g.arc(toPx(n.x), toPx(n.z), 4 / scale, 0, Math.PI * 2);
    g.fillStyle = MARKER_COLORS[n.kind]; g.fill();
    g.lineWidth = 1.5 / scale; g.strokeStyle = "#1a1a2a"; g.stroke();
  }
  if (st.tutor) {
    g.beginPath(); g.arc(toPx(st.tutor.x), toPx(st.tutor.z), 4 / scale, 0, Math.PI * 2);
    g.fillStyle = "#ffe9a8"; g.fill(); g.lineWidth = 2 / scale; g.strokeStyle = "#6a4a86"; g.stroke();
  }
  for (const f of st.friends) {
    g.beginPath(); g.arc(toPx(f.x), toPx(f.z), 5 / scale, 0, Math.PI * 2);
    g.fillStyle = "#4cc3ff"; g.fill(); g.lineWidth = 2 / scale; g.strokeStyle = "#ffffff"; g.stroke();
    if (labels) { g.font = `800 ${10 / scale}px Nunito, Cairo, sans-serif`; g.textAlign = "center"; g.fillStyle = "#fff"; g.fillText(f.name, toPx(f.x), toPx(f.z) - 8 / scale); }
  }
  if (st.objective) {
    const pulse = 6 + Math.sin(st.time * 5) * 2;
    g.beginPath(); g.arc(toPx(st.objective.x), toPx(st.objective.z), pulse / scale, 0, Math.PI * 2);
    g.lineWidth = 2.5 / scale; g.strokeStyle = "#ffcf3f"; g.stroke();
  }
}

function drawPlayer(g: CanvasRenderingContext2D, x: number, y: number, angle: number, size: number) {
  g.save();
  g.translate(x, y); g.rotate(angle);
  g.beginPath(); g.moveTo(0, -size); g.lineTo(size * 0.7, size * 0.75); g.lineTo(0, size * 0.35); g.lineTo(-size * 0.7, size * 0.75); g.closePath();
  g.fillStyle = "#ffffff"; g.fill(); g.lineWidth = 2; g.strokeStyle = "#1e2a5a"; g.stroke();
  g.restore();
}

/** Circular minimap: 70 m radius around the player, rotated so the camera's forward is up. */
export function drawMinimap(canvas: HTMLCanvasElement, st: MapState) {
  const dpr = Math.min(2, window.devicePixelRatio || 1);
  const w = canvas.clientWidth || 150;
  if (canvas.width !== Math.round(w * dpr)) { canvas.width = canvas.height = Math.round(w * dpr); }
  const g = canvas.getContext("2d")!;
  const size = canvas.width, scale = size / 140; // 140 m across
  g.setTransform(1, 0, 0, 1, 0, 0);
  g.clearRect(0, 0, size, size);
  g.save();
  g.beginPath(); g.arc(size / 2, size / 2, size / 2, 0, Math.PI * 2); g.clip();
  g.fillStyle = "#4f8a3e"; g.fillRect(0, 0, size, size);
  g.translate(size / 2, size / 2);
  g.rotate(st.cameraYaw);
  g.scale(scale, scale);
  g.translate(-toPx(st.playerX), -toPx(st.playerZ));
  g.drawImage(mapImage(), 0, 0);
  drawOverlays(g, st, scale, false);
  g.restore();
  drawPlayer(g, size / 2, size / 2, Math.PI - st.heading + st.cameraYaw, size * 0.06);
  // north tick
  g.save();
  g.translate(size / 2, size / 2); g.rotate(st.cameraYaw);
  g.fillStyle = "#ff5f6d"; g.font = `900 ${size * 0.1}px Nunito`; g.textAlign = "center"; g.textBaseline = "middle";
  g.fillText("N", 0, -size * 0.42);
  g.restore();
}

/** Full map for the map panel (north up). */
export function drawFullMap(canvas: HTMLCanvasElement, st: MapState) {
  const dpr = Math.min(2, window.devicePixelRatio || 1);
  const w = canvas.clientWidth || 500;
  canvas.width = canvas.height = Math.round(w * dpr);
  const g = canvas.getContext("2d")!;
  const scale = canvas.width / MAP_SIZE;
  g.setTransform(scale, 0, 0, scale, 0, 0);
  g.imageSmoothingEnabled = true;
  g.drawImage(mapImage(), 0, 0);
  drawOverlays(g, st, scale, true);
  g.setTransform(1, 0, 0, 1, 0, 0);
  drawPlayer(g, toPx(st.playerX) * scale, toPx(st.playerZ) * scale, Math.PI - st.heading, 9 * dpr);
}
