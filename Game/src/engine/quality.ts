// Quality tiers (pure): chosen automatically from the device, or by the player in Settings.
export type QualityTier = "low" | "medium" | "high";

export interface QualityProfile {
  pixelRatio: number;      // cap on devicePixelRatio
  shadows: boolean;
  shadowMapSize: number;
  shadowDistance: number;  // half-size of the shadow camera box around the player (m)
  terrainStep: number;     // terrain grid spacing (m)
  grassDensity: number;    // 0..1
  treeDensity: number;     // 0..1
  npcAnimDistance: number; // NPCs farther than this freeze their animation
  viewDistance: number;    // camera far plane / fog end
}

export const QUALITY: Record<QualityTier, QualityProfile> = {
  low: { pixelRatio: 1, shadows: false, shadowMapSize: 512, shadowDistance: 30, terrainStep: 3, grassDensity: 0.25, treeDensity: 0.6, npcAnimDistance: 28, viewDistance: 170 },
  medium: { pixelRatio: 1.5, shadows: true, shadowMapSize: 1024, shadowDistance: 36, terrainStep: 2, grassDensity: 0.6, treeDensity: 0.85, npcAnimDistance: 40, viewDistance: 230 },
  high: { pixelRatio: 2, shadows: true, shadowMapSize: 2048, shadowDistance: 46, terrainStep: 1.5, grassDensity: 1, treeDensity: 1, npcAnimDistance: 60, viewDistance: 300 },
};

export interface DeviceHints { mobile: boolean; memoryGb?: number; cores?: number; screenPixels: number; gpu?: string }

/** Picks a tier from coarse device hints. Errs on the side of smooth frame rates. */
export function detectTier(h: DeviceHints): QualityTier {
  const gpu = (h.gpu ?? "").toLowerCase();
  if (/swiftshader|llvmpipe|software|mali-4|adreno \(tm\) 3|powervr sgx/.test(gpu)) return "low";
  const mem = h.memoryGb ?? 4, cores = h.cores ?? 4;
  if (h.mobile) {
    if (mem <= 3 || cores <= 4) return "low";
    if (mem >= 8 && cores >= 8 && /adreno \(tm\) (7[3-9]\d|8\d\d)|apple|immortalis|xclipse/.test(gpu)) return "high";
    return "medium";
  }
  if (mem <= 2 || cores <= 2) return "low";
  if (/intel/.test(gpu) && !/iris|arc/.test(gpu)) return "medium";
  return "high";
}

/** Adaptive resolution: lowers the pixel ratio when frames are slow, raises it again when there is headroom. */
export class FrameGovernor {
  private acc = 0;
  private frames = 0;
  scale = 1;
  constructor(private readonly min = 0.6) {}
  /** Feed frame times (s); returns true when the scale changed. */
  sample(dt: number): boolean {
    this.acc += dt; this.frames++;
    if (this.acc < 2) return false;
    const fps = this.frames / this.acc;
    this.acc = 0; this.frames = 0;
    const before = this.scale;
    if (fps < 40) this.scale = Math.max(this.min, this.scale - 0.15);
    else if (fps > 57 && this.scale < 1) this.scale = Math.min(1, this.scale + 0.1);
    return before !== this.scale;
  }
}
