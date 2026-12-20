// Terrain height function (pure). The mesh, collisions, vegetation and the camera all sample this.
import { BRIDGE, bridgeCenterX, distanceToRoad, REGIONS, RIVER_HALF_WIDTH, riverX, WATER_LEVEL } from "./layout";

const smooth = (e0: number, e1: number, x: number) => {
  const t = Math.max(0, Math.min(1, (x - e0) / (e1 - e0)));
  return t * t * (3 - 2 * t);
};

/** Cheap smooth noise from layered sines (deterministic, no tables). */
function noise(x: number, z: number): number {
  return (
    Math.sin(x * 0.045 + 1.7) * Math.cos(z * 0.038 - 0.6) * 1.1 +
    Math.sin(x * 0.11 - z * 0.07 + 2.1) * 0.45 +
    Math.cos(x * 0.21 + z * 0.17) * 0.18
  );
}

export const TEMPLE_PLATEAU = 4.2; // height of the temple hilltop

/** Ground height without the bridge deck (the river bed is below the water). */
export function groundHeight(x: number, z: number): number {
  let h = noise(x, z) * 0.9;

  // Flatten plazas and roads so buildings and paths sit nicely.
  for (const r of REGIONS) {
    const d = Math.hypot(x - r.x, z - r.z);
    const flat = 1 - smooth(r.radius * 0.45, r.radius * 0.9, d);
    h = h * (1 - flat) + (r.index === 4 ? 0 : 0.1) * flat;
  }
  const road = distanceToRoad(x, z);
  h = h * smooth(1.5, 6, road) + 0.05 * (1 - smooth(1.5, 6, road));

  // Temple hill: a plateau the north road climbs gradually.
  const t = REGIONS[4];
  const td = Math.hypot(x - t.x, z - t.z);
  h += TEMPLE_PLATEAU * (1 - smooth(t.radius * 0.55, t.radius * 1.9, td));

  // Ring of hills at the edge of the world.
  const rd = Math.hypot(x, z);
  h += smooth(104, 135, rd) * 14 + smooth(112, 140, rd) * noise(x * 2, z * 2) * 3;

  // River channel.
  const rx = Math.abs(x - riverX(z));
  const bank = smooth(RIVER_HALF_WIDTH - 1.5, RIVER_HALF_WIDTH + 3.5, rx);
  h = h * bank + (WATER_LEVEL - 1.2) * (1 - bank);
  return h;
}

/** Walkable height, including the bridge deck (an arch over the river). */
export function walkHeight(x: number, z: number): number {
  const g = groundHeight(x, z);
  const bx = x - bridgeCenterX();
  if (Math.abs(z - BRIDGE.z) <= BRIDGE.halfWidth + 0.05 && Math.abs(bx) <= BRIDGE.halfLength) {
    const arch = BRIDGE.deck * Math.cos((bx / BRIDGE.halfLength) * Math.PI * 0.5) + 0.1;
    return Math.max(g, arch);
  }
  return g;
}
