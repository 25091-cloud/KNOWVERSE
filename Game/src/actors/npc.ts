// A quest giver in the world: character, brain, marker and the missions dealt to it.
import * as THREE from "three";
import type { Mission } from "../core/types";
import { hash } from "../core/random";
import type { NpcSite } from "../world/layout";
import { walkHeight } from "../world/terrain";
import type { CollisionWorld } from "../world/collision";
import { Character, CHARACTER_SCALE } from "./character";
import type { Palette } from "./heroes";
import { Marker, type MarkerKind } from "./markers";
import { NpcBrain } from "./npcBrain";

const dampAngle = (current: number, target: number, lambda: number, dt: number) => {
  let d = target - current;
  while (d > Math.PI) d -= Math.PI * 2;
  while (d < -Math.PI) d += Math.PI * 2;
  return current + d * (1 - Math.exp(-lambda * dt));
};

export class Npc {
  readonly character: Character;
  readonly brain: NpcBrain;
  readonly marker = new Marker(0.84 * CHARACTER_SCALE + 0.75);
  readonly position = new THREE.Vector3();
  heading: number;
  missions: Mission[] = [];
  /** Display name when no mission gives it one. */
  defaultName: string;
  defaultRole: string;
  talking = false;

  constructor(readonly site: NpcSite, palette: Palette, name: string, role: string, private readonly world: CollisionWorld, parent: THREE.Object3D) {
    this.character = new Character(palette);
    this.defaultName = name;
    this.defaultRole = role;
    this.heading = site.yaw;
    this.brain = new NpcBrain(site.x, site.z, { leash: 3.2, guardian: site.slot < 0, seed: hash(`${site.region}:${site.slot}`) });
    this.position.set(site.x, walkHeight(site.x, site.z), site.z);
    this.character.root.add(this.marker.sprite);
    parent.add(this.character.root);
    this.sync();
  }

  get isGuardian() { return this.site.slot < 0; }

  setMarker(kind: MarkerKind) { this.marker.set(kind); }

  /** @param animate false when far away: logic still runs but the skeleton isn't updated. */
  update(dt: number, playerX: number, playerZ: number, animate: boolean) {
    const out = this.brain.update(dt, this.position.x, this.position.z, playerX, playerZ, this.talking);
    if (out.moveX || out.moveZ) {
      const r = this.world.move(this.position.x, this.position.z, out.moveX, out.moveZ, 0.4);
      this.position.x = r.x; this.position.z = r.z;
      this.position.y = walkHeight(r.x, r.z);
    }
    if (out.faceX !== null && out.faceZ !== null) {
      const target = Math.atan2(out.faceX - this.position.x, out.faceZ - this.position.z);
      this.heading = dampAngle(this.heading, target, 7, dt);
    }
    if (out.anim === "wave") this.character.play("interact-right");
    else if (out.anim === "walk") this.character.play("walk", 0.2, 0.75);
    else this.character.play("idle", 0.25);
    this.marker.update(dt);
    if (animate) this.character.update(dt);
    this.sync();
  }

  sync() {
    this.character.root.position.copy(this.position);
    this.character.model.rotation.y = this.heading;
  }
}
