// In-game HUD: player card, coins/streak, map/menu buttons, minimap, quest tracker + daily challenge,
// interaction prompt, touch controls (joystick visual, jump / talk buttons) and an optional FPS meter.
import { button, fmt, h } from "./dom";
import { drawMinimap, type MapState } from "./minimap";
import { lumiPortrait } from "./lumiPortrait";
import type { JoystickState } from "../engine/input";

export interface HudState {
  name: string; level: number; xpIn: number; xpNeed: number; coins: number; streak: number;
  levelTitle: string; objective: string; distance: number | null; completion: number;
  daily: { title: string; value: number; target: number; claimable: boolean; claimed: boolean };
  prompt: string | null; touch: boolean; fps: string | null;
  /** "Mission title · 3/5" when an unfinished mission is saved. */
  resume: string | null;
  /** Friend requests and invitations waiting. */
  news: number;
  /** "Room ABC-DEF · 2 players" while the player is in a multiplayer room. */
  room: string | null;
}

export interface HudCallbacks { onMap(): void; onMenu(): void; onProfile(): void; onInteract(): void; onJump(): void; onClaimDaily(): void; onResume(): void; onTutor(): void; onTogether(): void }

export class Hud {
  readonly el: HTMLElement;
  private refs: Record<string, HTMLElement> = {};
  readonly minimap: HTMLCanvasElement;
  private joyBase: HTMLElement;
  private joyKnob: HTMLElement;
  private last = "";

  constructor(layer: HTMLElement, cb: HudCallbacks) {
    const r = this.refs;
    this.minimap = h("canvas", { class: "minimap", title: "Open map (M)", onClick: () => cb.onMap() });
    r.lvl = h("div", { class: "lvl" }, "1");
    r.name = h("div", { class: "name" });
    r.xpBar = h("i", { style: "width:0%" });
    r.xpText = h("div", { class: "xp" });
    r.coins = h("span", null, "0");
    r.streak = h("span", null, "0");
    const playerCard = h("div", { class: "player-card", onClick: () => cb.onProfile(), style: "cursor:pointer" },
      r.lvl,
      h("div", { class: "meta" }, r.name, h("div", { class: "bar gold", style: "height:7px;margin-top:4px" }, r.xpBar), r.xpText,
        h("div", { class: "pills" }, h("span", { class: "pill", title: "Coins" }, "🪙", r.coins), h("span", { class: "pill", title: "Learning streak (days)" }, "🔥", r.streak))));
    r.levelTitle = h("div", { class: "lvlt", dir: "auto" });
    r.objective = h("div", { class: "obj", dir: "auto" });
    r.completion = h("i", { style: "width:0%" });
    r.dailyText = h("span", null);
    r.dailyBar = h("i", { style: "width:0%" });
    r.dailyClaim = button("Claim", () => cb.onClaimDaily(), "btn small green hidden");
    r.resumeText = h("span", { dir: "auto" });
    r.resume = h("button", { class: "resume hidden", type: "button", "data-test": "hud-resume", onClick: (e: Event) => { e.stopPropagation(); cb.onResume(); } }, h("b", null, "▶ Continue mission"), r.resumeText);
    r.roomText = h("span", { dir: "auto" });
    r.room = h("button", { class: "resume room hidden", type: "button", "data-test": "hud-room", onClick: (e: Event) => { e.stopPropagation(); cb.onTogether(); } }, h("b", null, "👥 Back to your room"), r.roomText);
    r.news = h("i", { class: "news hidden" });
    const together = button(h("span", null, "👥", r.news), () => cb.onTogether(), "icon-btn", { title: "Play together (F)", "aria-label": "Friends and multiplayer", "data-test": "hud-together" });
    const tutor = button(lumiPortrait(34), () => cb.onTutor(), "icon-btn lumi-btn", { title: "Ask Lumi (T)", "aria-label": "Ask Lumi, your tutor", "data-test": "hud-tutor" });
    const tracker = h("div", { class: "tracker" }, r.room, r.resume, r.levelTitle, r.objective, h("div", { class: "bar", style: "height:6px" }, r.completion),
      h("div", { class: "daily" }, "📅", r.dailyText, h("div", { class: "bar gold" }, r.dailyBar), r.dailyClaim));
    const right = h("div", { class: "hud-right" },
      h("div", { class: "hud-buttons" },
        tutor, together,
        button("🗺️", () => cb.onMap(), "icon-btn", { title: "Map (M)", "aria-label": "Map" }),
        button("☰", () => cb.onMenu(), "icon-btn", { title: "Menu (Esc)", "aria-label": "Menu" })),
      this.minimap, tracker);
    r.prompt = h("div", { class: "prompt hidden", onClick: () => cb.onInteract() });
    r.fps = h("div", { class: "fps hidden" });
    this.joyBase = h("div", { class: "joy-base hidden" });
    this.joyKnob = h("div", { class: "joy-knob hidden" });
    r.joyHint = h("div", { class: "joy-hint" }, "MOVE");
    r.talk = h("button", { class: "tbtn talk hidden", "aria-label": "Talk / interact", onPointerdown: (e: Event) => { e.preventDefault(); e.stopPropagation(); cb.onInteract(); } }, "💬");
    const jump = h("button", { class: "tbtn", "aria-label": "Jump", onPointerdown: (e: Event) => { e.preventDefault(); e.stopPropagation(); cb.onJump(); } }, "⤒");
    r.touch = h("div", { class: "touch hidden" }, r.joyHint, this.joyBase, this.joyKnob, h("div", { class: "touch-buttons" }, r.talk, jump));
    this.el = h("div", { style: "position:absolute;inset:0;pointer-events:none" },
      h("div", { class: "hud-top" }, playerCard, right), r.prompt, r.fps, r.touch);
    for (const c of [playerCard, right, r.prompt]) c.style.pointerEvents = "auto";
    layer.append(this.el);
  }

  update(s: HudState) {
    const key = JSON.stringify(s);
    if (key === this.last) return;
    this.last = key;
    const r = this.refs;
    r.lvl.textContent = String(s.level);
    r.name.textContent = s.name || "Explorer";
    r.xpBar.style.width = `${Math.round((100 * s.xpIn) / Math.max(1, s.xpNeed))}%`;
    r.xpText.textContent = `${fmt(s.xpIn)} / ${fmt(s.xpNeed)} XP`;
    r.coins.textContent = fmt(s.coins);
    r.streak.textContent = String(s.streak);
    r.levelTitle.textContent = s.levelTitle;
    r.objective.textContent = s.objective + (s.distance !== null && s.distance > 4 ? ` · ${Math.round(s.distance)} m` : "");
    r.completion.style.width = `${Math.round(s.completion * 100)}%`;
    r.dailyText.textContent = s.daily.claimed ? "Daily done ✓" : `${s.daily.title} ${Math.min(s.daily.value, s.daily.target)}/${s.daily.target}`;
    r.dailyBar.style.width = `${Math.min(100, (100 * s.daily.value) / Math.max(1, s.daily.target))}%`;
    r.dailyClaim.classList.toggle("hidden", !s.daily.claimable);
    r.prompt.classList.toggle("hidden", !s.prompt || s.touch);
    if (s.prompt) r.prompt.replaceChildren(h("kbd", null, "E"), h("span", { dir: "auto" }, s.prompt));
    r.touch.classList.toggle("hidden", !s.touch);
    r.talk.classList.toggle("hidden", !s.prompt);
    r.fps.classList.toggle("hidden", !s.fps);
    r.resume.classList.toggle("hidden", !s.resume);
    r.resumeText.textContent = s.resume ?? "";
    r.room.classList.toggle("hidden", !s.room);
    r.roomText.textContent = s.room ?? "";
    r.news.classList.toggle("hidden", !s.news);
    r.news.textContent = String(s.news);
    if (s.fps) r.fps.textContent = s.fps;
  }

  joystick(j: JoystickState) {
    this.joyBase.classList.toggle("hidden", !j.active);
    this.joyKnob.classList.toggle("hidden", !j.active);
    this.refs.joyHint.classList.toggle("hidden", j.active);
    if (!j.active) return;
    this.joyBase.style.left = `${j.baseX}px`; this.joyBase.style.top = `${j.baseY}px`;
    const dx = j.knobX - j.baseX, dy = j.knobY - j.baseY, d = Math.hypot(dx, dy), max = 58;
    const k = d > max ? max / d : 1;
    this.joyKnob.style.left = `${j.baseX + dx * k}px`; this.joyKnob.style.top = `${j.baseY + dy * k}px`;
  }

  drawMap(st: MapState) { drawMinimap(this.minimap, st); }
}
