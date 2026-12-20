import { describe, expect, it } from "vitest";
import { BRIDGE, bridgeCenterX, CHESTS, inRiver, NPC_SITES, onBridge, REGIONS, regionAt, RIVER_BLOCK, riverX, SIGNS, SPAWN, WATER_LEVEL, WORLD_RADIUS } from "../src/world/layout";
import { groundHeight, TEMPLE_PLATEAU, walkHeight } from "../src/world/terrain";
import { CollisionWorld } from "../src/world/collision";
import { detectTier, FrameGovernor } from "../src/engine/quality";

describe("world layout", () => {
  it("places every NPC, chest and sign on dry, walkable land inside the world", () => {
    for (const p of [...NPC_SITES, ...CHESTS, ...SIGNS, { x: SPAWN.x, z: SPAWN.z }]) {
      expect(inRiver(p.x, p.z), `${p.x},${p.z} in river`).toBe(false);
      expect(Math.hypot(p.x, p.z)).toBeLessThan(WORLD_RADIUS);
      // Dry: either above the water line or well away from the river channel.
      expect(walkHeight(p.x, p.z) > WATER_LEVEL + 0.1 || Math.abs(p.x - riverX(p.z)) > RIVER_BLOCK + 3).toBe(true);
    }
  });
  it("puts each region's NPCs inside its barrier and its sign outside", () => {
    for (const s of NPC_SITES) {
      const r = REGIONS[s.region];
      expect(Math.hypot(s.x - r.x, s.z - r.z)).toBeLessThan(r.radius);
    }
    for (const s of SIGNS.filter((x) => x.region > 0)) {
      const r = REGIONS[s.region];
      expect(Math.hypot(s.x - r.x, s.z - r.z)).toBeGreaterThan(r.radius);
    }
  });
  it("only lets characters cross the river on the bridge", () => {
    const z = BRIDGE.z, cx = bridgeCenterX();
    expect(onBridge(cx, z)).toBe(true);
    expect(inRiver(cx, z)).toBe(false);
    expect(inRiver(riverX(40), 40)).toBe(true);
    expect(inRiver(riverX(40) + RIVER_BLOCK + 0.5, 40)).toBe(false);
    expect(walkHeight(cx, z)).toBeGreaterThan(groundHeight(cx, z) + 1);
  });
  it("raises the temple onto its plateau and keeps the village flat", () => {
    const t = REGIONS[4];
    expect(groundHeight(t.x, t.z)).toBeCloseTo(TEMPLE_PLATEAU, 1);
    expect(Math.abs(groundHeight(0, 0) - groundHeight(5, 5))).toBeLessThan(0.1);
  });
  it("finds the region of a point", () => {
    expect(regionAt(0, 0)).toBe(0);
    expect(regionAt(REGIONS[3].x, REGIONS[3].z)).toBe(3);
    expect(regionAt(-30, -90)).toBe(-1);
  });
});

describe("collision", () => {
  it("pushes characters out of circles and boxes and slides along them", () => {
    const w = new CollisionWorld();
    w.add({ kind: "circle", x: 0, z: 0, r: 1 });
    const r = w.resolve(0.2, 0, 0.4);
    expect(Math.hypot(r.x, r.z)).toBeCloseTo(1.4, 5);
    w.add({ kind: "box", x: 10, z: 0, hw: 2, hd: 1, yaw: Math.PI / 4 });
    const b = w.resolve(10, 0, 0.4);
    expect(w.inside({ kind: "box", x: 10, z: 0, hw: 2, hd: 1, yaw: Math.PI / 4 }, b.x, b.z, 0.39)).toBe(false);
  });
  it("keeps the player out of a locked region until it is unlocked", () => {
    const w = new CollisionWorld();
    const f = REGIONS[1];
    w.locked.add(1);
    let x = f.x + f.radius + 1, z = f.z;
    for (let i = 0; i < 40; i++) ({ x, z } = w.move(x, z, -0.3, 0, 0.42));
    expect(Math.hypot(x - f.x, z - f.z)).toBeGreaterThanOrEqual(f.radius);
    w.locked.delete(1);
    for (let i = 0; i < 40; i++) ({ x, z } = w.move(x, z, -0.3, 0, 0.42));
    expect(Math.hypot(x - f.x, z - f.z)).toBeLessThan(f.radius);
  });
  it("blocks the river but not the bridge", () => {
    const w = new CollisionWorld();
    const z = 30, x0 = riverX(z) - RIVER_BLOCK - 1;
    let x = x0;
    for (let i = 0; i < 30; i++) ({ x } = w.move(x, z, 0.3, 0, 0.4));
    expect(x).toBeLessThan(riverX(z) - RIVER_BLOCK + 0.01);
    let bx = bridgeCenterX() - BRIDGE.halfLength - 1;
    for (let i = 0; i < 60; i++) ({ x: bx } = w.move(bx, BRIDGE.z, 0.3, 0, 0.4));
    expect(bx).toBeGreaterThan(bridgeCenterX() + BRIDGE.halfLength);
  });
  it("removes tagged colliders", () => {
    const w = new CollisionWorld();
    w.add({ kind: "circle", x: 0, z: 0, r: 1, tag: "veg" });
    w.add({ kind: "circle", x: 5, z: 0, r: 1 });
    w.removeTag("veg");
    expect(w.overlaps(0, 0, 0.1)).toBe(false);
    expect(w.overlaps(5, 0, 0.1)).toBe(true);
  });
});

describe("quality", () => {
  it("chooses tiers from device hints", () => {
    expect(detectTier({ mobile: true, memoryGb: 2, cores: 4, screenPixels: 1e6 })).toBe("low");
    expect(detectTier({ mobile: true, memoryGb: 6, cores: 8, screenPixels: 2e6, gpu: "Adreno (TM) 642" })).toBe("medium");
    expect(detectTier({ mobile: false, memoryGb: 16, cores: 12, screenPixels: 2e6, gpu: "NVIDIA GeForce RTX 3060" })).toBe("high");
    expect(detectTier({ mobile: false, memoryGb: 16, cores: 12, screenPixels: 2e6, gpu: "Google SwiftShader" })).toBe("low");
  });
  it("lowers resolution when frames are slow and recovers", () => {
    const g = new FrameGovernor();
    for (let i = 0; i < 70; i++) g.sample(1 / 30);
    expect(g.scale).toBeLessThan(1);
    for (let i = 0; i < 1000; i++) g.sample(1 / 60);
    expect(g.scale).toBe(1);
  });
});
