// Hand-designed layout of the first realm (pure data, no Three.js). Metres; +X is east and -Z is north
// (the map draws north at the top). Regions, roads, NPC sites, chests, signs and the river.

export interface Region {
  index: number;
  id: string;
  name: string;
  description: string;
  x: number;
  z: number;
  radius: number;        // barrier radius
  color: string;         // map / barrier tint
  npcTheme: string;
}

export const REGIONS: Region[] = [
  { index: 0, id: "village", name: "Lumen Village", description: "A cozy village where every journey begins.", x: 0, z: 0, radius: 24, color: "#f2c46d", npcTheme: "villagers" },
  { index: 1, id: "forest", name: "Whispering Forest", description: "Ancient pines that remember every answer ever spoken.", x: -66, z: 26, radius: 24, color: "#58b368", npcTheme: "rangers" },
  { index: 2, id: "river", name: "Silverstream Crossing", description: "A shimmering river and the old bridge that spans it.", x: 46, z: -10, radius: 19, color: "#5bb6e0", npcTheme: "ferrymen" },
  { index: 3, id: "academy", name: "Astral Academy", description: "Towers of learning where scholars gather.", x: 88, z: 20, radius: 22, color: "#9a84ec", npcTheme: "scholars" },
  { index: 4, id: "temple", name: "Temple of Echoes", description: "Ruins on the sacred hill, guarding the final wisdom.", x: 4, z: -72, radius: 23, color: "#e8a060", npcTheme: "sages" },
];
export const REGION_COUNT = REGIONS.length;

export const WORLD_RADIUS = 118;   // walkable radius
export const WATER_LEVEL = -0.7;
export const RIVER_HALF_WIDTH = 4.6;
/** Characters stop at the shoreline (where the bank meets the water surface). */
export const RIVER_BLOCK = RIVER_HALF_WIDTH + 1.5;
export const SPAWN = { x: 0, z: 9 };

export const riverX = (z: number) => 62 + 5 * Math.sin(z * 0.035) + 2 * Math.sin(z * 0.09 + 1.3);

/** The bridge crosses where the east road meets the river. */
export const BRIDGE = { z: -8, halfWidth: 1.7, halfLength: RIVER_HALF_WIDTH + 2.2, deck: 1.15 };
export const bridgeCenterX = () => riverX(BRIDGE.z);

export type Pt = [number, number];
/** Road polylines (x, z) from the village plaza. */
export const ROADS: Pt[][] = [
  [[0, 0], [-22, 6], [-44, 18], [-66, 26]],
  [[0, 0], [20, -5], [40, -9], [bridgeCenterX(), BRIDGE.z], [76, 4], [88, 20]],
  [[0, 0], [-2, -24], [2, -48], [4, -72]],
];
export const ROAD_HALF_WIDTH = 1.9;

export interface NpcSite { region: number; slot: number; x: number; z: number; yaw: number }
export interface PropSite { id: string; region: number; x: number; z: number; yaw: number }

/** 3 quest NPCs (slots 0..2) and a guardian (slot -1) per region. */
export const NPC_SITES: NpcSite[] = [
  { region: 0, slot: 0, x: -7, z: -5, yaw: 0.6 }, { region: 0, slot: 1, x: 8, z: -4, yaw: -0.7 }, { region: 0, slot: 2, x: 5, z: 8, yaw: 3.4 },
  { region: 0, slot: -1, x: 0, z: -15, yaw: 0 },
  { region: 1, slot: 0, x: -58, z: 20, yaw: 1.2 }, { region: 1, slot: 1, x: -72, z: 18, yaw: 0.3 }, { region: 1, slot: 2, x: -64, z: 34, yaw: 2.8 },
  { region: 1, slot: -1, x: -78, z: 30, yaw: 1.6 },
  { region: 2, slot: 0, x: 44, z: -16, yaw: 0.4 }, { region: 2, slot: 1, x: 50, z: -2, yaw: 2.6 }, { region: 2, slot: 2, x: 38, z: -6, yaw: 1.7 },
  { region: 2, slot: -1, x: 51.5, z: -11.5, yaw: -2.2 },
  { region: 3, slot: 0, x: 82, z: 12, yaw: 0.8 }, { region: 3, slot: 1, x: 95, z: 15, yaw: -0.8 }, { region: 3, slot: 2, x: 84, z: 27, yaw: 2.5 },
  { region: 3, slot: -1, x: 92, z: 30, yaw: 3.3 },
  { region: 4, slot: 0, x: -4, z: -66, yaw: 0.6 }, { region: 4, slot: 1, x: 12, z: -66, yaw: -0.6 }, { region: 4, slot: 2, x: -6, z: -78, yaw: 1.2 },
  { region: 4, slot: -1, x: 4, z: -80, yaw: 0 },
];

export const CHESTS: PropSite[] = [
  { id: "village", region: 0, x: -14, z: 12, yaw: 0.4 },
  { id: "forest", region: 1, x: -80, z: 16, yaw: 1.1 },
  { id: "river", region: 2, x: 40, z: 2, yaw: 2.2 },
  { id: "academy", region: 3, x: 100, z: 24, yaw: -1.2 },
  { id: "temple", region: 4, x: 16, z: -78, yaw: -0.5 },
];

export function distanceToSegment(px: number, pz: number, a: Pt, b: Pt): number {
  const dx = b[0] - a[0], dz = b[1] - a[1];
  const t = Math.max(0, Math.min(1, ((px - a[0]) * dx + (pz - a[1]) * dz) / (dx * dx + dz * dz || 1)));
  return Math.hypot(px - (a[0] + t * dx), pz - (a[1] + t * dz));
}

/** Signposts stand beside the road where it reaches each region's edge (village: on the plaza by the spawn). */
export const SIGNS: PropSite[] = REGIONS.map((r) => {
  if (r.index === 0) return { id: r.id, region: 0, x: 3.2, z: 12.5, yaw: 0 };
  for (const road of ROADS) {
    const end = road[road.length - 1];
    if (Math.hypot(end[0] - r.x, end[1] - r.z) > 1) continue;
    // Walk back along the road until we are outside the barrier.
    for (let i = road.length - 1; i > 0; i--) {
      const [ax, az] = road[i], [bx, bz] = road[i - 1];
      const len = Math.hypot(bx - ax, bz - az);
      for (let t = 0; t <= len; t += 0.5) {
        const x = ax + ((bx - ax) * t) / len, z = az + ((bz - az) * t) / len;
        if (Math.hypot(x - r.x, z - r.z) >= r.radius + 3) {
          const nx = -(bz - az) / len, nz = (bx - ax) / len; // road normal
          return { id: r.id, region: r.index, x: x + nx * 3.4, z: z + nz * 3.4, yaw: Math.atan2(bx - ax, bz - az) };
        }
      }
    }
  }
  return { id: r.id, region: r.index, x: r.x, z: r.z + r.radius + 3, yaw: 0 };
});

export function distanceToRoad(x: number, z: number): number {
  let d = Infinity;
  for (const road of ROADS) for (let i = 0; i < road.length - 1; i++) d = Math.min(d, distanceToSegment(x, z, road[i], road[i + 1]));
  return d;
}

/** Region whose area contains the point (nearest centre within 1.25 × radius), or -1 for the wilds. */
export function regionAt(x: number, z: number): number {
  let best = -1, bestD = Infinity;
  for (const r of REGIONS) {
    const d = Math.hypot(x - r.x, z - r.z);
    if (d < r.radius * 1.25 && d < bestD) { best = r.index; bestD = d; }
  }
  return best;
}

export const onBridge = (x: number, z: number) =>
  Math.abs(z - BRIDGE.z) <= BRIDGE.halfWidth && Math.abs(x - bridgeCenterX()) <= BRIDGE.halfLength;

export const inRiver = (x: number, z: number) => Math.abs(x - riverX(z)) < RIVER_BLOCK && !onBridge(x, z);
