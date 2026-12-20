// Playable heroes and NPC looks: palette swaps of one rigged low-poly model (Kenney "character-soldier", CC0).
export interface Palette {
  armour: string;  // helmet + chest (reads as hair/hat on villagers)
  accent: string;  // crest + skirt
  skin: string;    // face
  limbs: string;   // hands / ears
  belt?: string;
}

export interface HeroDef { id: string; name: string; title: string; description: string; palette: Palette }

export const HEROES: HeroDef[] = [
  { id: "aria", name: "Aria", title: "The Curious", description: "Asks “why?” until the world answers.", palette: { armour: "#3d7fd9", accent: "#f2c14e", skin: "#f6d3b3", limbs: "#ebbd95" } },
  { id: "kenji", name: "Kenji", title: "The Builder", description: "Learns by taking things apart.", palette: { armour: "#3fa864", accent: "#f08a3c", skin: "#e2b088", limbs: "#cf9a70" } },
  { id: "zara", name: "Zara", title: "The Explorer", description: "Maps every path, then the next one.", palette: { armour: "#8a5cd6", accent: "#f27ab0", skin: "#9a6646", limbs: "#865538" } },
  { id: "leo", name: "Leo", title: "The Guardian", description: "Never gives up on a hard question.", palette: { armour: "#8a94a8", accent: "#d9443b", skin: "#f1c9a5", limbs: "#e0ae84" } },
];

export const heroById = (id: string) => HEROES.find((h) => h.id === id) ?? HEROES[0];

/** NPC looks per region theme: villagers, rangers, ferrymen, scholars, sages. */
export const NPC_PALETTES: Palette[][] = [
  [
    { armour: "#7a4a2a", accent: "#e0a43a", skin: "#f3cfae", limbs: "#e4b48c" },
    { armour: "#2f2a28", accent: "#d65a6a", skin: "#c48c62", limbs: "#b07a52" },
    { armour: "#c9a35c", accent: "#5aa0d6", skin: "#f6d8bc", limbs: "#e8bf9a" },
  ],
  [
    { armour: "#3e6b3a", accent: "#a5784a", skin: "#e8bf9a", limbs: "#d6a57c" },
    { armour: "#55432f", accent: "#7fb35a", skin: "#9a6646", limbs: "#865538" },
    { armour: "#6f8f3c", accent: "#d9c36a", skin: "#f1c9a5", limbs: "#e0ae84" },
  ],
  [
    { armour: "#2e6e8e", accent: "#f0e6d0", skin: "#d9a57a", limbs: "#c48f64" },
    { armour: "#4f8fb0", accent: "#e46a4a", skin: "#f3cfae", limbs: "#e4b48c" },
    { armour: "#7a5a3a", accent: "#4fb0c0", skin: "#a8724e", limbs: "#935f3f" },
  ],
  [
    { armour: "#5a3f9a", accent: "#f2d06b", skin: "#f3cfae", limbs: "#e4b48c" },
    { armour: "#2f3f7a", accent: "#c9a0f0", skin: "#9a6646", limbs: "#865538" },
    { armour: "#8a4a9a", accent: "#7ad0e0", skin: "#e8bf9a", limbs: "#d6a57c" },
  ],
  [
    { armour: "#e8e2d4", accent: "#e0903a", skin: "#d9a57a", limbs: "#c48f64" },
    { armour: "#c9b48a", accent: "#b04a3a", skin: "#f1c9a5", limbs: "#e0ae84" },
    { armour: "#d8d0c0", accent: "#4a8a6a", skin: "#8d5a3b", limbs: "#7a4a30" },
  ],
];
export const GUARDIAN_PALETTE: Palette = { armour: "#d8b14a", accent: "#ffffff", skin: "#f1c9a5", limbs: "#e0ae84", belt: "#6a4a1a" };
