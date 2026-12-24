// The other members of a room, walking in this player's world: their hero, a name tag and quick messages.
import * as THREE from "three";
import { Character } from "../actors/character";
import { heroById } from "../actors/heroes";
import { PoseBuffer, type PlayerCard, type Pose } from "../core/match";
import { walkHeight } from "../world/terrain";

const VISIBLE_MS = 12_000; // standing players send a reminder every 3 s

/** A canvas label that always faces the camera. */
function drawTag(sprite: THREE.Sprite, name: string, bubble: string) {
  const c = document.createElement("canvas"), g = c.getContext("2d")!;
  c.width = 512; c.height = 160;
  const pill = (text: string, y: number, h: number, bg: string, fg: string, font: string) => {
    g.font = font;
    const w = Math.min(500, g.measureText(text).width + 44);
    g.fillStyle = bg;
    g.beginPath(); g.roundRect(256 - w / 2, y, w, h, h / 2); g.fill();
    g.fillStyle = fg; g.textAlign = "center"; g.textBaseline = "middle";
    g.fillText(text, 256, y + h / 2 + 2, 470);
  };
  if (bubble) pill(bubble, 4, 66, "rgba(255,255,255,0.96)", "#1b2550", "800 36px Nunito, Cairo, sans-serif");
  pill(name, 88, 60, "rgba(14,21,48,0.82)", "#f4f6ff", "800 34px Nunito, Cairo, sans-serif");
  const old = sprite.material.map;
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  sprite.material.map = tex;
  sprite.material.needsUpdate = true;
  old?.dispose();
}

class RemotePlayer {
  readonly character: Character;
  readonly buffer = new PoseBuffer();
  private readonly tag = new THREE.Sprite(new THREE.SpriteMaterial({ transparent: true, depthWrite: false }));
  private bubbleUntil = 0;

  constructor(readonly card: PlayerCard, parent: THREE.Object3D) {
    this.character = new Character(heroById(card.avatar).palette);
    this.tag.scale.set(2.6, 0.8125, 1);
    this.tag.position.y = 2.35;
    this.tag.renderOrder = 11;
    drawTag(this.tag, card.username, "");
    this.character.root.add(this.tag);
    this.character.root.visible = false;
    parent.add(this.character.root);
  }

  say(text: string, now: number) { this.bubbleUntil = now + 4000; drawTag(this.tag, this.card.username, text); }

  update(dt: number, now: number) {
    const p = this.buffer.at(now), root = this.character.root;
    root.visible = !!p && now - this.buffer.lastAt < VISIBLE_MS;
    if (this.bubbleUntil && now > this.bubbleUntil) { this.bubbleUntil = 0; drawTag(this.tag, this.card.username, ""); }
    if (!p || !root.visible) return;
    root.position.set(p.x, walkHeight(p.x, p.z), p.z);
    root.rotation.y = p.h;
    if (p.s > 0.72) this.character.play("sprint", 0.15, 1.05);
    else if (p.s > 0.05) this.character.play("walk", 0.15, 1.2);
    else this.character.play("idle", 0.2);
    this.character.update(dt);
  }

  dispose() {
    this.character.root.removeFromParent();
    this.tag.material.map?.dispose();
    this.tag.material.dispose();
  }
}

export class RemotePlayers {
  private readonly players = new Map<string, RemotePlayer>();
  constructor(private readonly parent: THREE.Object3D) {}

  /** Keeps one avatar per member; pass an empty list to remove everybody. */
  setMembers(cards: PlayerCard[]) {
    for (const [id, p] of this.players) {
      const c = cards.find((x) => x.id === id);
      if (!c || c.avatar !== p.card.avatar || c.username !== p.card.username) { p.dispose(); this.players.delete(id); }
    }
    for (const c of cards) if (!this.players.has(c.id)) this.players.set(c.id, new RemotePlayer(c, this.parent));
  }
  pose(id: string, p: Pose) { this.players.get(id)?.buffer.push(p, performance.now()); }
  say(id: string, text: string) { this.players.get(id)?.say(text, performance.now()); }
  update(dt: number) { const now = performance.now(); for (const p of this.players.values()) p.update(dt, now); }

  /** For the minimap and the tests. */
  list() {
    const now = performance.now();
    return [...this.players.values()].filter((p) => p.character.root.visible && p.buffer.at(now)).map((p) => ({ id: p.card.id, name: p.card.username, x: p.character.root.position.x, z: p.character.root.position.z }));
  }
}
