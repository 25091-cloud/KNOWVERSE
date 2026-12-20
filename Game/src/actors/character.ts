// A rigged character instance: palette-swapped texture, animation mixer with cross-fades.
import * as THREE from "three";
import { clone as cloneSkinned } from "three/examples/jsm/utils/SkeletonUtils.js";
import { gltf } from "../engine/assets";
import type { Palette } from "./heroes";

export const CHARACTER_MODEL = "models/arena/character-soldier.glb";
export const CHARACTER_SCALE = 2; // model is 0.84 units tall → about 1.7 m

// Cells of the 16 × 4 colour map (each 32 × 128 px) the model samples, found by UV analysis (tools/palette.mjs).
const CELLS: Record<keyof Palette, [number, number][]> = {
  skin: [[1, 2]],
  limbs: [[13, 3]],
  armour: [[9, 3]],
  accent: [[11, 2]],
  belt: [[5, 3]],
};

const textureCache = new Map<string, THREE.Texture>();
const materialCache = new Map<string, THREE.MeshLambertMaterial>();

function hexToRgb(hex: string): [number, number, number] {
  const v = parseInt(hex.replace("#", ""), 16);
  return [(v >> 16) & 255, (v >> 8) & 255, v & 255];
}

/** Recolours palette cells while keeping each cell's original light-to-dark gradient. */
export function paletteTexture(source: CanvasImageSource & { width: number; height: number }, p: Palette): THREE.Texture {
  const key = JSON.stringify(p);
  const hit = textureCache.get(key);
  if (hit) return hit;
  const canvas = document.createElement("canvas");
  canvas.width = source.width; canvas.height = source.height;
  const ctx = canvas.getContext("2d", { willReadFrequently: true })!;
  ctx.drawImage(source, 0, 0);
  const cw = canvas.width / 16, ch = canvas.height / 4;
  for (const [part, cells] of Object.entries(CELLS) as [keyof Palette, [number, number][]][]) {
    const color = p[part];
    if (!color) continue;
    const [tr, tg, tb] = hexToRgb(color);
    for (const [c, r] of cells) {
      const img = ctx.getImageData(c * cw, r * ch, cw, ch);
      const d = img.data;
      let sum = 0;
      for (let i = 0; i < d.length; i += 4) sum += d[i] * 0.299 + d[i + 1] * 0.587 + d[i + 2] * 0.114;
      const avg = Math.max(1, sum / (d.length / 4));
      for (let i = 0; i < d.length; i += 4) {
        const k = (d[i] * 0.299 + d[i + 1] * 0.587 + d[i + 2] * 0.114) / avg;
        d[i] = Math.min(255, tr * k); d[i + 1] = Math.min(255, tg * k); d[i + 2] = Math.min(255, tb * k);
      }
      ctx.putImageData(img, c * cw, r * ch);
    }
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.flipY = false; // glTF UV convention
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.magFilter = THREE.NearestFilter;
  tex.generateMipmaps = false;
  tex.minFilter = THREE.LinearFilter;
  textureCache.set(key, tex);
  return tex;
}

function paletteMaterial(p: Palette): THREE.MeshLambertMaterial {
  const key = JSON.stringify(p);
  let m = materialCache.get(key);
  if (!m) {
    const base = gltf(CHARACTER_MODEL);
    let src: (CanvasImageSource & { width: number; height: number }) | null = null;
    base.scene.traverse((o) => {
      const mesh = o as THREE.Mesh;
      if (mesh.isMesh && !src) src = ((mesh.material as THREE.MeshStandardMaterial).map?.image ?? null) as typeof src;
    });
    if (!src) throw new Error("Character texture missing");
    m = new THREE.MeshLambertMaterial({ map: paletteTexture(src, p) });
    materialCache.set(key, m);
  }
  return m;
}

export type AnimName = "idle" | "walk" | "sprint" | "jump" | "fall" | "interact-right" | "emote-yes" | "emote-no" | "pick-up" | "sit" | "crouch";
const ONE_SHOTS = new Set<string>(["jump", "interact-right", "emote-yes", "emote-no", "pick-up"]);

export class Character {
  readonly root = new THREE.Group();
  readonly model: THREE.Object3D;
  readonly mixer: THREE.AnimationMixer;
  private readonly actions = new Map<string, THREE.AnimationAction>();
  current: AnimName | "" = "";
  private oneShotUntil = 0;
  private time = 0;
  private queued: AnimName = "idle";

  constructor(palette: Palette, castShadow = true) {
    const src = gltf(CHARACTER_MODEL);
    this.model = cloneSkinned(src.scene);
    this.model.scale.setScalar(CHARACTER_SCALE);
    const mat = paletteMaterial(palette);
    this.model.traverse((o) => {
      const mesh = o as THREE.Mesh;
      if (mesh.isMesh) { mesh.material = mat; mesh.castShadow = castShadow; mesh.receiveShadow = false; }
    });
    this.root.add(this.model);
    this.mixer = new THREE.AnimationMixer(this.model);
    for (const clip of src.animations) this.actions.set(clip.name, this.mixer.clipAction(clip));
    this.play("idle", 0);
  }

  /** Cross-fades to an animation. One-shots (jump, emotes) play once and then return to `queued`. */
  play(name: AnimName, fade = 0.18, timeScale = 1) {
    const isOneShot = ONE_SHOTS.has(name);
    if (!isOneShot) {
      this.queued = name;
      if (this.time < this.oneShotUntil) return;
    }
    if (this.current === name && !isOneShot) { this.actions.get(name)!.timeScale = timeScale; return; }
    const next = this.actions.get(name);
    if (!next) return;
    const prev = this.current ? this.actions.get(this.current) : undefined;
    next.reset();
    next.timeScale = timeScale;
    next.setLoop(isOneShot ? THREE.LoopOnce : THREE.LoopRepeat, Infinity);
    next.clampWhenFinished = isOneShot;
    next.enabled = true;
    next.setEffectiveWeight(1);
    if (prev && fade > 0) next.crossFadeFrom(prev, fade, false);
    else if (prev) prev.stop();
    next.play();
    this.current = name;
    if (isOneShot) this.oneShotUntil = this.time + next.getClip().duration / Math.max(0.01, timeScale);
  }

  get busy() { return this.time < this.oneShotUntil; }

  update(dt: number) {
    this.time += dt;
    if (this.current && ONE_SHOTS.has(this.current) && this.time >= this.oneShotUntil) {
      this.oneShotUntil = 0;
      this.play(this.queued, 0.15);
    }
    this.mixer.update(dt);
  }
}
