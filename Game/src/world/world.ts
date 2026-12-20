// Assembles the realm: terrain, river, sky, landmarks, vegetation, barriers and colliders.
import * as THREE from "three";
import type { QualityProfile } from "../engine/quality";
import { createBarriers, type Barrier } from "./barriers";
import { CollisionWorld } from "./collision";
import { Sky } from "./sky";
import { buildStructures, type Structures } from "./structures";
import { buildTerrain } from "./terrainMesh";
import { walkHeight } from "./terrain";
import { buildVegetation } from "./vegetation";
import { buildRiver, waterUniforms } from "./water";

export class World {
  readonly root = new THREE.Group();
  readonly collision = new CollisionWorld();
  readonly sky: Sky;
  readonly barriers: Barrier[];
  readonly structures: Structures;
  private terrain: THREE.Mesh;
  private vegetation: THREE.Group;
  private readonly time = { value: 0 };
  private t = 0;

  constructor(readonly scene: THREE.Scene, private profile: QualityProfile) {
    this.root.name = "world";
    scene.add(this.root);
    this.sky = new Sky(scene, profile.viewDistance);
    this.sky.configure(profile.shadows, profile.shadowMapSize, profile.shadowDistance, profile.viewDistance);
    this.terrain = buildTerrain(profile.terrainStep);
    this.root.add(this.terrain);
    this.root.add(buildRiver());
    this.structures = buildStructures(this.collision);
    this.root.add(this.structures.group);
    this.vegetation = buildVegetation(this.collision, profile.treeDensity, profile.grassDensity);
    this.root.add(this.vegetation);
    this.barriers = createBarriers(this.time);
    for (const b of this.barriers) this.root.add(b.mesh, b.ring);
  }

  /** Rebuilds what depends on the quality tier (terrain resolution, vegetation density, shadows). */
  applyQuality(profile: QualityProfile) {
    const old = this.profile;
    this.profile = profile;
    this.sky.configure(profile.shadows, profile.shadowMapSize, profile.shadowDistance, profile.viewDistance);
    if (old.terrainStep !== profile.terrainStep) {
      this.root.remove(this.terrain);
      this.terrain.geometry.dispose();
      this.terrain = buildTerrain(profile.terrainStep);
      this.root.add(this.terrain);
    }
    if (old.grassDensity !== profile.grassDensity || old.treeDensity !== profile.treeDensity) {
      // Vegetation colliders were registered once; density changes only affect what is drawn.
      this.root.remove(this.vegetation);
      this.vegetation.traverse((o) => (o as THREE.Mesh).geometry?.dispose());
      this.collision.removeTag("veg");
      this.vegetation = buildVegetation(this.collision, profile.treeDensity, profile.grassDensity);
      this.root.add(this.vegetation);
    }
  }

  /** Locks / unlocks barriers. `instant` skips the dissolve (loading a save or switching adventures). */
  setRegionLocks(unlocked: boolean[], instant: boolean): number[] {
    const opened: number[] = [];
    for (const b of this.barriers) {
      const isUnlocked = unlocked[b.region.index] ?? false;
      if (b.locked && isUnlocked && !instant) opened.push(b.region.index);
      b.setLocked(!isUnlocked, instant);
      if (isUnlocked) this.collision.locked.delete(b.region.index);
      else this.collision.locked.add(b.region.index);
    }
    return opened;
  }

  update(dt: number, focus: THREE.Vector3, camera: THREE.Camera) {
    this.t += dt;
    this.time.value = this.t;
    waterUniforms.uTime.value = this.t;
    this.sky.update(dt, focus, camera);
    for (const a of this.structures.animated) a.update(dt, this.t);
    for (const b of this.barriers) b.update(dt, focus.x, focus.z);
  }

  /** Camera occlusion: how far along from→to the camera may go before hitting terrain or a building. */
  occlusion = (from: THREE.Vector3, to: THREE.Vector3): number => {
    const steps = Math.ceil(from.distanceTo(to) / 0.35);
    for (let i = 1; i <= steps; i++) {
      const t = i / steps;
      const x = from.x + (to.x - from.x) * t, y = from.y + (to.y - from.y) * t, z = from.z + (to.z - from.z) * t;
      if (y < walkHeight(x, z) + 0.45) return (i - 1) / steps;
      if (y < this.collision.blockerTop(x, z)) return (i - 1) / steps;
    }
    return 1;
  };
}
