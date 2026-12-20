// Floating quest markers above NPCs: "!" new mission, "?" final challenge ready, lock, check (done).
import * as THREE from "three";

export type MarkerKind = "mission" | "final" | "locked" | "done" | "none";

const STYLE: Record<Exclude<MarkerKind, "none">, { bg: string; ring: string; glyph: string; fg: string }> = {
  mission: { bg: "#ffcf3f", ring: "#7a4a00", glyph: "!", fg: "#4a2a00" },
  final: { bg: "#62d6ff", ring: "#0a3d66", glyph: "?", fg: "#06304f" },
  locked: { bg: "#b9bfcc", ring: "#3b4252", glyph: "🔒", fg: "#2b3140" },
  done: { bg: "#7be07b", ring: "#1d5e1d", glyph: "✓", fg: "#124012" },
};

const materials = new Map<MarkerKind, THREE.SpriteMaterial>();

function markerMaterial(kind: Exclude<MarkerKind, "none">): THREE.SpriteMaterial {
  let m = materials.get(kind);
  if (m) return m;
  const s = STYLE[kind];
  const c = document.createElement("canvas");
  c.width = c.height = 128;
  const g = c.getContext("2d")!;
  // Badge with a soft shadow and a pointer tail.
  g.fillStyle = "rgba(0,0,0,0.25)";
  g.beginPath(); g.arc(66, 58, 46, 0, Math.PI * 2); g.fill();
  g.fillStyle = s.ring;
  g.beginPath(); g.arc(64, 54, 46, 0, Math.PI * 2); g.fill();
  g.beginPath(); g.moveTo(48, 92); g.lineTo(80, 92); g.lineTo(64, 122); g.closePath(); g.fill();
  g.fillStyle = s.bg;
  g.beginPath(); g.arc(64, 54, 39, 0, Math.PI * 2); g.fill();
  g.fillStyle = "rgba(255,255,255,0.35)";
  g.beginPath(); g.ellipse(52, 38, 18, 10, -0.5, 0, Math.PI * 2); g.fill();
  g.fillStyle = s.fg;
  g.font = kind === "locked" ? "44px sans-serif" : "bold 64px Nunito, sans-serif";
  g.textAlign = "center"; g.textBaseline = "middle";
  g.fillText(s.glyph, 64, kind === "locked" ? 56 : 58);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  m = new THREE.SpriteMaterial({ map: tex, depthWrite: false, transparent: true, fog: false });
  materials.set(kind, m);
  return m;
}

export class Marker {
  readonly sprite = new THREE.Sprite();
  kind: MarkerKind = "none";
  private t = Math.random() * 6;
  constructor(private readonly height: number) {
    this.sprite.scale.set(0.9, 0.9, 1);
    this.sprite.position.y = height;
    this.sprite.visible = false;
    this.sprite.renderOrder = 10;
  }
  set(kind: MarkerKind) {
    if (kind === this.kind) return;
    this.kind = kind;
    this.sprite.visible = kind !== "none";
    if (kind !== "none") this.sprite.material = markerMaterial(kind);
  }
  update(dt: number) {
    this.t += dt;
    const pulse = this.kind === "mission" || this.kind === "final" ? 1 + Math.sin(this.t * 4) * 0.06 : 1;
    this.sprite.position.y = this.height + Math.sin(this.t * 2.2) * 0.12;
    this.sprite.scale.set(0.9 * pulse, 0.9 * pulse, 1);
  }
}
