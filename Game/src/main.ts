// Entry point: fonts, styles, WebGL check, the game, and the Android back button (Capacitor).
import "@fontsource/nunito/600.css";
import "@fontsource/nunito/800.css";
import "@fontsource/nunito/900.css";
import "@fontsource/cairo/600.css";
import "@fontsource/cairo/800.css";
import "./ui/styles.css";
import "./ui/expansion.css";
import { Capacitor } from "@capacitor/core";
import { Game } from "./game/game";

/** three.js r163+ renders with WebGL 2 only, so WebGL 1 devices get the friendly message instead of a crash. */
function webglAvailable(): boolean {
  try {
    const c = document.createElement("canvas");
    return !!c.getContext("webgl2");
  } catch { return false; }
}

const canvas = document.getElementById("game") as HTMLCanvasElement;
const ui = document.getElementById("ui") as HTMLElement;

if (!webglAvailable()) {
  ui.innerHTML = `<div class="screen loading"><div class="logo">KNOWVERSE</div><p class="error" style="max-width:420px;text-align:center">This device or browser does not support WebGL, which the 3D world needs. Please update your browser or try another device.</p></div>`;
} else {
  const game = new Game(canvas, ui);
  void game.boot();
  // Android hardware back button → same as Escape (close panel / pause). Ignored on the web.
  if (Capacitor.isNativePlatform()) {
    void import("@capacitor/app").then(async ({ App }) => {
      await App.addListener("backButton", () => game.back());
      await App.addListener("pause", () => game.persist());
    }).catch(() => undefined);
  }
  (window as unknown as { knowverse: Game }).knowverse = game;
}
