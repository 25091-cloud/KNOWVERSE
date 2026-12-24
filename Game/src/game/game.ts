// The game orchestrator: boot, main loop, modes (menu → hero → play ⇄ dialogue → quiz → results →
// unlock cinematic), interactions, saving, cloud sync and the AI creator flow.
import * as THREE from "three";
import { Renderer } from "../engine/renderer";
import { Input } from "../engine/input";
import { CameraRig } from "../engine/camera";
import { preload } from "../engine/assets";
import { World } from "../world/world";
import { CHESTS, NPC_SITES, REGIONS, REGION_COUNT, SPAWN, regionAt } from "../world/layout";
import { walkHeight } from "../world/terrain";
import { Player } from "../actors/player";
import { Npc } from "../actors/npc";
import { Character, CHARACTER_MODEL } from "../actors/character";
import { GUARDIAN_PALETTE, HEROES, heroById, NPC_PALETTES } from "../actors/heroes";
import { Lumi, LUMI_NAME } from "../actors/lumi";
import { AudioManager } from "../audio/audio";
import { Speech } from "../audio/speech";
import { Auth } from "../backend/auth";
import { CloudSync } from "../backend/sync";
import { Learning, type QuestionRef } from "../backend/learning";
import { Multiplayer } from "../backend/multiplayer";
import { ServerError } from "../backend/rpc";
import { TutorClient, type TutorPractice } from "../backend/tutor";
import { AdventureGenerator, GenerationError, MAX_HISTORY, type GenerationProgress, type HistoryItem } from "../backend/generator";
import { applyMission, claimDaily, newId, openChest, type MissionOutcome } from "../core/completion";
import { challengeFor, challengeValue, ensureToday, evaluateAchievements, visibleStreak, type AchievementDef } from "../core/learning";
import { cumulativeXpForLevel, xpToNextLevel } from "../core/progression";
import { QuestSession, type AnswerFeedback } from "../core/quest";
import { requestBody, type AdventureRequest } from "../core/request";
import { newSave, playerLevel, progressFor, type PlayerSave, type SavedMission, type Settings } from "../core/save";
import { findMission, missionKey, type Adventure, type Mission, type Question } from "../core/types";
import { subjectKey } from "../core/learningModes";
import { UI } from "../ui/ui";
import { Hud } from "../ui/hud";
import { Dashboard } from "../ui/dashboard";
import { TogetherScreens } from "../ui/togetherScreens";
import { TutorScreens } from "../ui/tutorScreens";
import { Screens } from "../ui/screens";
import { QuestDirector, type Offer } from "./director";
import { RemotePlayers } from "./remotePlayers";
import { Library, SaveStore, STARTER, storage } from "./store";

export type Mode = "loading" | "menu" | "hero" | "play" | "dialogue" | "quiz" | "results" | "cinematic";

const MODELS = [
  CHARACTER_MODEL, "models/platformer/cloud.glb", "models/arena/column.glb", "models/arena/column-damaged.glb",
  "models/arena/statue.glb", "models/arena/wall.glb", "models/arena/trophy.glb",
];

const NPC_NAMES = [
  ["Mira", "Tobin", "Elsa", "Elder Rowan"], ["Fern", "Oakley", "Bram", "Warden Sylva"], ["Marlo", "Nessa", "Pike", "Keeper Brook"],
  ["Orion", "Lyra", "Quill", "Archmage Vega"], ["Amun", "Iris", "Tarek", "The Oracle"],
];
const NPC_ROLES = ["Villager", "Forest Ranger", "Ferry Keeper", "Scholar", "Temple Sage"];

const INTERACT_RADIUS = 2.6;

/** Exercises outside the missions: Lumi's practice sets and the revision of earlier mistakes. They give no XP. */
export interface PracticeRun {
  kind: "practice" | "review";
  title: string;
  /** Practice: the id of the set on the server. */
  id: string;
  /** Revision: where each question comes from. */
  refs: QuestionRef[];
  /** Where to go afterwards (default: the world). */
  back: (() => void) | null;
}

export class Game {
  readonly ui: UI;
  readonly renderer: Renderer;
  readonly input: Input;
  readonly rig: CameraRig;
  readonly audio = new AudioManager();
  readonly speech = new Speech();
  readonly auth = new Auth();
  readonly saveStore = new SaveStore();
  readonly library = new Library();
  readonly save: PlayerSave;
  readonly sync: CloudSync;
  readonly generator: AdventureGenerator;
  readonly screens: Screens;
  readonly learning: Learning;
  readonly tutor: TutorClient;
  readonly multiplayer: Multiplayer;
  readonly tutorScreens: TutorScreens;
  readonly dashboard: Dashboard;
  readonly together: TogetherScreens;
  lumi!: Lumi;
  remote!: RemotePlayers;
  world!: World;
  player!: Player;
  hud!: Hud;
  npcs: Npc[] = [];
  adventure: Adventure = STARTER;
  director!: QuestDirector;
  mode: Mode = "loading";
  session: QuestSession | null = null;
  /** Set while `session` is practice or revision instead of a mission. */
  practice: PracticeRun | null = null;
  talkingTo: Npc | null = null;
  lastOutcome: MissionOutcome | null = null;
  selectedHero = HEROES[0].id;
  keyHandler: ((code: string) => boolean) | null = null;
  generation: AbortController | null = null;
  /** Set while local data is being wiped, so the pagehide auto-save cannot write the old save back. */
  private resetting = false;

  private lineup: Character[] = [];
  private sessionStartedAt = "";
  private last = performance.now();
  private elapsed = 0;
  private fps = { acc: 0, frames: 0, text: "" };
  private hudTimer = 0;
  private barrierHintAt = -10;
  private waterHintAt = -10;
  private currentRegion = -2;
  private cinematic: { until: number; region: number; then: () => void } | null = null;
  private pendingUnlocks: number[] = [];
  private interactTarget: { kind: "npc"; npc: Npc } | { kind: "chest"; index: number } | { kind: "lumi" } | null = null;
  private accountId = "";
  private readonly tmp = new THREE.Vector3();

  constructor(canvas: HTMLCanvasElement, uiRoot: HTMLElement) {
    this.save = this.saveStore.load();
    this.ui = new UI(uiRoot);
    this.ui.clickSound = () => this.audio.chime("click");
    this.renderer = new Renderer(canvas, this.save.settings.quality);
    this.input = new Input(canvas);
    this.rig = new CameraRig(this.renderer.camera, (a, b) => (this.world ? this.world.occlusion(a, b) : 1));
    this.screens = new Screens(this);
    this.sync = new CloudSync(this.auth, () => this.save, this.library, () => this.onSyncChanged(), () => this.screens.refreshAccount());
    this.generator = new AdventureGenerator({ token: () => this.auth.token() });
    this.learning = new Learning(this.auth, storage());
    this.tutor = new TutorClient(this.auth, storage());
    this.tutorScreens = new TutorScreens(this);
    this.dashboard = new Dashboard(this);
    this.together = new TogetherScreens(this);
    this.multiplayer = new Multiplayer(this.auth, {
      onSocial: (_s, fresh) => {
        for (const p of fresh.requests) this.ui.toast(`${p.username} wants to be your friend`, "👋");
        for (const i of fresh.invites) this.ui.toast(`${i.from.username} invites you to a ${i.mode === "coop" ? "team mission" : "quiz battle"}`, "✉️");
        this.together.onSocial();
      },
      onMatch: (m, old) => {
        this.remote.setMembers((m?.players ?? []).filter((p) => p.id !== m!.you && !p.left));
        this.together.onMatch(m, old);
      },
      onPose: (id, pose) => this.remote.pose(id, pose),
      onSay: (id, q) => {
        this.remote.say(id, `${q.icon} ${q.text}`);
        this.ui.toast(`${this.multiplayer.match?.players.find((p) => p.id === id)?.username ?? "Player"}: ${q.text}`, q.icon);
      },
      onConnection: () => { if (this.multiplayer.match) this.together.onMatch(this.multiplayer.match, this.multiplayer.match); },
    });
    this.input.onShortcut = (code) => this.shortcut(code);
    this.input.onTouchModeChange = () => this.hudTimer = 1;
    this.ui.onPanelChange = () => this.updateInputEnabled();
    this.applySettings({}, false);
  }

  // ---------------------------------------------------------------------------------------------- boot

  async boot() {
    const loading = this.screens.loading();
    this.ui.setScreen(loading.el);
    try {
      await preload(MODELS, (r) => loading.progress(r * 0.7));
      await nextFrame();
      this.world = new World(this.renderer.scene, this.renderer.profile);
      this.renderer.onProfileChange((p) => this.world.applyQuality(p));
      loading.progress(0.85);
      await nextFrame();
      this.player = new Player(heroById(this.save.heroId || HEROES[0].id).palette, this.world.collision, this.renderer.scene);
      this.player.teleport(SPAWN.x, SPAWN.z, Math.PI);
      this.player.character.root.visible = false;
      this.spawnNpcs();
      this.lumi = new Lumi(this.world.collision, this.renderer.scene);
      this.remote = new RemotePlayers(this.renderer.scene);
      this.hud = new Hud(this.ui.hudLayer, {
        onMap: () => this.screens.openMap(), onMenu: () => this.screens.openPause(), onProfile: () => this.screens.openProfile(),
        onInteract: () => this.input.pressInteract(), onJump: () => this.input.pressJump(), onClaimDaily: () => this.claimDaily(), onResume: () => this.resumeMission(),
        onTutor: () => this.openTutor(), onTogether: () => this.together.open(),
      });
      this.bindAdventure(this.save.activeAdventureId, true);
      loading.progress(1);
    } catch (e) {
      console.error(e);
      loading.fail(`The game could not start: ${(e as Error).message}`);
      return;
    }
    // Restore the session (local) and sync in the background; offline play never waits for the network.
    this.auth.onChange(() => { this.screens.refreshAccount(); this.onAccount(); });
    void this.auth.init().then(async () => {
      if (!this.auth.signedIn && this.auth.configured) await this.auth.signInAsGuest();
      this.sync.request();
    });
    document.addEventListener("visibilitychange", () => {
      if (document.hidden) { this.persist(); void this.audio.ctx?.suspend(); }
      else { void this.audio.ctx?.resume(); this.sync.request(); this.multiplayer.wake(); }
    });
    window.addEventListener("pagehide", () => this.persist());
    this.renderer.canvas.addEventListener("webglcontextlost", (e) => { e.preventDefault(); this.ui.toast("Graphics were interrupted — restoring…", "⚠️"); });
    requestAnimationFrame((t) => this.frame(t));
    this.toMenu();
    if (new URLSearchParams(location.search).has("e2e")) installTestHooks(this);
  }

  /** Another account (or none): statistics, conversations and rooms belong to one player. */
  private onAccount() {
    const id = this.auth.userId;
    if (id === this.accountId) return;
    this.accountId = id;
    this.learning.stats = null;
    this.tutorScreens.reset();
    void this.multiplayer.start().catch((e) => console.warn("[Knowverse] Multiplayer is not available", e));
  }

  /** Signs in as a guest when needed; false when the server cannot be reached. */
  async ensureOnline(): Promise<boolean> {
    if (!this.auth.configured) return false;
    if (!this.auth.signedIn) await this.auth.signInAsGuest();
    return !!(await this.auth.token());
  }

  private spawnNpcs() {
    for (const site of NPC_SITES) {
      const guardian = site.slot < 0;
      const palette = guardian ? GUARDIAN_PALETTE : NPC_PALETTES[site.region][site.slot % 3];
      const name = NPC_NAMES[site.region][guardian ? 3 : site.slot];
      const npc = new Npc(site, palette, name, guardian ? "Guardian" : NPC_ROLES[site.region], this.world.collision, this.renderer.scene);
      this.npcs.push(npc);
    }
  }

  // ---------------------------------------------------------------------------------------- adventures

  /** Makes an adventure active: deals its missions to NPCs and sets the barriers from saved progress. */
  bindAdventure(id: string, instant: boolean) {
    this.adventure = this.library.get(id) ?? STARTER;
    this.save.activeAdventureId = this.adventure.id;
    this.director = new QuestDirector(this.adventure, progressFor(this.save, this.adventure.id));
    for (const n of this.npcs) n.missions = this.director.missionsAt(n.site);
    this.refreshWorld(instant);
  }

  /** Re-derives markers, barriers, trophy and chests from the save. Returns regions that just opened. */
  refreshWorld(instant: boolean): number[] {
    this.director.refresh(progressFor(this.save, this.adventure.id));
    for (const n of this.npcs) n.setMarker(this.director.marker(n.site));
    const opened = this.world.setRegionLocks(this.director.regionUnlocks(), instant);
    this.world.structures.trophy.visible = this.director.progress.isComplete;
    CHESTS.forEach((c, i) => this.world.structures.chests.setOpen(i, this.save.claimedRewards.includes(`chest:${c.id}`), instant));
    return opened;
  }

  activateAdventure(id: string) {
    if (!this.library.has(id)) return;
    this.bindAdventure(id, true);
    this.player.teleport(SPAWN.x, SPAWN.z, Math.PI);
    this.rig.snap(this.player.position, 0);
    this.persist();
    this.ui.toast(`Active adventure: ${this.adventure.title}`, "📖");
  }

  deleteAdventure(id: string) {
    if (!this.library.remove(id)) return;
    if (this.save.activeAdventureId === id) this.bindAdventure(STARTER.id, true);
    delete this.save.progress[id];
    if (this.save.activeMission?.adventureId === id) this.save.activeMission = null;
    this.persist();
    this.sync.request();
  }

  // ------------------------------------------------------------------------------------------- modes

  toMenu() {
    this.mode = "menu";
    this.closeDialogueUi();
    this.ui.closeAllPanels();
    this.ui.hudLayer.classList.add("hidden");
    this.player.character.root.visible = false;
    this.clearLineup();
    this.ui.setScreen(this.screens.menu());
    this.rig.setShot(null);
    this.updateInputEnabled();
  }

  /** Menu "Play": first-time players pick a hero, returning players jump straight in. */
  play() {
    void this.audio.unlock().then(() => this.audio.startMusic());
    if (!this.save.heroId) this.toHeroSelect();
    else this.enterWorld();
  }

  toHeroSelect() {
    this.mode = "hero";
    this.ui.hudLayer.classList.add("hidden");
    this.player.character.root.visible = false;
    this.selectedHero = this.save.heroId || HEROES[0].id;
    this.clearLineup();
    HEROES.forEach((hero, i) => {
      const c = new Character(hero.palette);
      const x = -3.3 + i * 2.2, z = 5.2;
      c.root.position.set(x, walkHeight(x, z), z);
      c.model.rotation.y = 0;
      this.renderer.scene.add(c.root);
      this.lineup.push(c);
    });
    this.ui.setScreen(this.screens.heroSelect());
    this.selectHero(this.selectedHero);
    this.updateInputEnabled();
  }

  selectHero(id: string) {
    this.selectedHero = id;
    const i = Math.max(0, HEROES.findIndex((h) => h.id === id));
    this.lineup[i]?.play("emote-yes");
    this.audio.chime("select");
  }

  confirmHero(name: string) {
    const changedHero = this.save.heroId !== this.selectedHero;
    this.save.heroId = this.selectedHero;
    this.save.username = name.trim().slice(0, 24) || this.save.username || heroById(this.selectedHero).name;
    if (changedHero) this.player.setPalette(heroById(this.selectedHero).palette);
    this.sync.markProfileDirty();
    this.persist();
    this.sync.request();
    this.clearLineup();
    this.enterWorld();
  }

  private clearLineup() {
    for (const c of this.lineup) this.renderer.scene.remove(c.root);
    this.lineup = [];
  }

  enterWorld(intro = true) {
    this.mode = "play";
    this.ui.setScreen(null);
    this.ui.hudLayer.classList.remove("hidden");
    this.player.character.root.visible = true;
    this.rig.setShot(null);
    this.rig.snap(this.player.position, this.player.heading + Math.PI);
    this.updateInputEnabled();
    this.currentRegion = -2;
    if (!intro) return;
    const obj = this.director.objective();
    const showBanner = () => this.ui.banner(this.adventure.title, obj.levelTitle);
    if (!this.save.seenTutorial) {
      this.screens.openTutorial(() => { this.save.seenTutorial = true; this.persist(); showBanner(); });
    } else showBanner();
  }

  private updateInputEnabled() {
    const enabled = this.mode === "play" && !this.ui.panelOpen;
    if (!enabled && this.input.enabled) this.input.reset();
    this.input.enabled = enabled;
  }

  private shortcut(code: string): boolean {
    // Quiz / results keys only while those screens are up (a stale handler must never swallow Space or Esc).
    if ((this.mode === "quiz" || this.mode === "results") && this.keyHandler?.(code)) return true;
    if (code === "Escape") {
      if (this.ui.panelOpen) { if (this.ui.topClosable) this.ui.closePanel(); return true; }
      if (this.mode === "dialogue") { this.closeDialogue(); return true; }
      if (this.mode === "play") { this.screens.openPause(); return true; }
      return false;
    }
    if (this.mode === "play" && !this.ui.panelOpen) {
      if (code === "KeyM") { this.screens.openMap(); return true; }
      if (code === "KeyP") { this.screens.openProfile(); return true; }
      if (code === "KeyL") { this.screens.openLibrary(); return true; }
      if (code === "KeyT") { this.openTutor(); return true; }
      if (code === "KeyF") { this.together.open(); return true; }
      if (code === "KeyB") { this.dashboard.open(); return true; }
    }
    return false;
  }

  /** Android back button and Escape share one behaviour. */
  back() {
    if (!this.shortcut("Escape") && this.mode === "hero") this.toMenu();
  }

  // -------------------------------------------------------------------------------------- dialogue

  openDialogue(npc: Npc) {
    this.mode = "dialogue";
    this.talkingTo = npc;
    npc.talking = true;
    this.player.face(npc.position.x, npc.position.z);
    this.frameConversation(npc);
    const offer = this.director.offerFor(npc.site);
    this.ui.setOverlay(this.screens.dialogue(npc, offer));
    this.audio.chime("quest");
    this.updateInputEnabled();
  }

  private frameConversation(npc: Npc) {
    const p = this.player.position, n = npc.position;
    const mid = this.tmp.copy(p).add(n).multiplyScalar(0.5);
    const dx = n.x - p.x, dz = n.z - p.z, d = Math.hypot(dx, dz) || 1;
    let sx = dz / d, sz = -dx / d;
    const cam = this.renderer.camera.position;
    if ((cam.x - mid.x) * sx + (cam.z - mid.z) * sz < 0) { sx = -sx; sz = -sz; }
    const position = new THREE.Vector3(mid.x + sx * 3.6 - (dx / d) * 1.4, mid.y + 1.9, mid.z + sz * 3.6 - (dz / d) * 1.4);
    position.y = Math.max(position.y, walkHeight(position.x, position.z) + 1.2);
    this.rig.setShot({ position, lookAt: new THREE.Vector3(mid.x, mid.y + 1.15, mid.z) });
  }

  closeDialogue() {
    this.closeDialogueUi();
    this.mode = "play";
    this.updateInputEnabled();
    this.flushUnlocks();
  }

  private closeDialogueUi() {
    if (this.talkingTo) this.talkingTo.talking = false;
    this.talkingTo = null;
    this.ui.setOverlay(null);
    this.rig.setShot(null);
  }

  npcName(npc: Npc, offer?: Offer): string { return offer?.mission?.npc.name || npc.defaultName; }

  // ------------------------------------------------------------------------------------------ quiz

  /**
   * Starts a mission. An unfinished saved attempt of the same mission is resumed unless `fresh` is set; a saved
   * attempt of another mission is never overwritten silently: the player chooses to continue it or discard it.
   */
  startMission(mission: Mission, fresh = false) {
    const saved = this.save.activeMission;
    if (saved && !fresh) {
      const same = saved.adventureId === this.adventure.id && saved.missionKey === missionKey(mission);
      if (same && this.resumeMission()) return;
      if (!same) { this.screens.missionConflict(mission); return; }
    }
    if (saved && fresh && saved.adventureId === this.adventure.id && saved.missionKey === missionKey(mission)) this.save.activeMission = null;
    this.session = new QuestSession(mission, (Date.now() ^ (Math.random() * 0x7fffffff)) >>> 0);
    this.session.start();
    this.sessionStartedAt = new Date().toISOString();
    this.saveMissionProgress();
    this.openQuiz();
  }

  // ------------------------------------------------------------------------------- tutor and practice

  /** Lumi, from the world, the HUD or a mission question (then she knows which question is on the screen). */
  openTutor(mode: "hint" | "explain" | "ask" | null = null) {
    const ref = this.mode === "quiz" ? this.questionRef() : null, s = this.session;
    if (ref && s?.question) {
      const a = s.currentAnswer(), q = s.question, answered = s.state === "showingFeedback";
      const given = !answered ? "" : q.kind === "mcq" ? s.options()[a.displayIndex] ?? "" : (a.text ?? []).join(" · ");
      this.speech.stopSpeaking();
      this.tutorScreens.open({ question: { ...ref, answered, given }, questionText: q.text, mode: mode ?? "ask" });
      return;
    }
    this.lumi.talking = true;
    this.tutorScreens.open();
  }

  /** The question on the screen as the server knows it; null for Lumi's own exercises. */
  questionRef(): QuestionRef | null {
    const s = this.session;
    if (!s?.question) return null;
    if (this.practice) return this.practice.kind === "review" ? this.practice.refs[s.index] ?? null : null;
    return { adventureId: this.adventure.id, missionKey: missionKey(s.mission), index: s.index };
  }

  /** Language for speaking and listening: in a revision each question can come from another adventure. */
  get questionLang(): string { const ref = this.questionRef(); return (ref && this.library.get(ref.adventureId)?.speechLang) || this.adventure.speechLang; }

  startPractice(p: TutorPractice, back: (() => void) | null = () => this.openTutor()) {
    this.runPractice({ kind: "practice", title: p.topic, id: p.id, refs: [], back }, p.questions);
  }

  /** Asks Lumi for exercises on a topic (dashboard buttons), with a cancel button while she writes. */
  async practiseTopic(adventureId: string, topic: string, back: (() => void) | null = null) {
    const p = await this.withLumi("Lumi is writing exercises for you…", async (signal) => this.tutor.practice(adventureId, topic, signal));
    if (p) this.startPractice(p, back);
  }

  /** The questions the player got wrong, again. */
  async startReview(back: (() => void) | null = null) {
    const list = await this.withLumi("Collecting the questions to revise…", async () => { await this.sync.flush(6000); return this.learning.mistakes(8); });
    if (!list) return;
    if (!list.length) { this.ui.toast("No open mistakes. Well done!", "🎉"); return; }
    this.runPractice({ kind: "review", title: "Revision", id: newId(), refs: list.map((m) => m.ref), back }, list.map((m) => m.question));
  }

  private async withLumi<T>(message: string, work: (signal: AbortSignal) => Promise<T>): Promise<T | null> {
    const ctrl = new AbortController();
    const panel = this.screens.lumiWorking(message, () => ctrl.abort());
    this.ui.openPanel(panel, { closable: false });
    try {
      if (!(await this.ensureOnline())) throw new ServerError("offline", "No connection to the server. Check your internet connection and try again.");
      const v = await work(ctrl.signal);
      return ctrl.signal.aborted ? null : v;
    } catch (e) {
      if (!ctrl.signal.aborted) this.ui.toast(e instanceof ServerError ? e.message : "Something went wrong. Please try again.", "⚠️");
      if (!(e instanceof ServerError)) console.error(e);
      return null;
    } finally { this.ui.closeTop(panel); }
  }

  private runPractice(run: PracticeRun, questions: Question[]) {
    if (!questions.length) return;
    // A mission on the screen is saved first; practice never touches the saved mission.
    if (this.session && !this.practice && this.mode === "quiz") this.leaveMission();
    if (this.mode === "menu" || this.mode === "hero") { void this.audio.unlock().then(() => this.audio.startMusic()); this.clearLineup(); this.enterWorld(false); }
    this.practice = run;
    const mission: Mission = {
      id: 0, levelId: 0, isFinal: false, title: run.kind === "review" ? "Revision of your mistakes" : `Practice: ${run.title}`, description: "",
      npc: { name: LUMI_NAME, role: "Lantern Keeper", greeting: "", offer: "", completion: "" }, questions,
    };
    this.session = new QuestSession(mission, (Date.now() ^ (Math.random() * 0x7fffffff)) >>> 0);
    this.session.start();
    this.openQuiz();
  }

  private finishPractice(session: QuestSession, run: PracticeRun) {
    const answers = session.originalAnswers(), texts = session.textAnswers();
    if (run.kind === "practice") void this.learning.submitPractice(run.id, answers, texts);
    else void this.learning.submitReview(run.id, run.refs.map((ref, i) => ({ ref, choice: answers[i], text: texts[i] ?? null })));
    this.mode = "results";
    this.ui.openPanel(this.screens.practiceResults(session, run), { closable: false, replace: true });
    this.audio.chime("reward");
  }

  /** Ends practice (finished or stopped) and goes back to where it was started. */
  closePractice(goBack = true) {
    const back = this.practice?.back;
    this.practice = null;
    this.endQuizUi();
    if (goBack) back?.();
  }

  private openQuiz() {
    this.mode = "quiz";
    this.ui.setOverlay(null);
    this.ui.closeAllPanels();
    this.ui.openPanel(this.screens.quiz(), { closable: false });
    this.updateInputEnabled();
  }

  /** The saved unfinished mission and where it belongs, or null when there is none or it no longer fits. */
  savedMission(): { saved: SavedMission; adventure: Adventure; mission: Mission } | null {
    const saved = this.save.activeMission;
    if (!saved) return null;
    const adventure = this.library.get(saved.adventureId);
    const mission = adventure ? findMission(adventure, saved.missionKey) : null;
    if (!adventure || !mission || mission.questions.length !== saved.questionCount) return null;
    return { saved, adventure, mission };
  }

  /** Continues the saved mission exactly where it stopped (switching adventure and entering the world if needed). */
  resumeMission(): boolean {
    this.practice = null;
    const found = this.savedMission();
    const session = found ? QuestSession.restore(found.mission, found.saved) : null;
    if (!found || !session) {
      // Keep a save whose adventure has simply not been downloaded yet; drop one that can never be restored.
      if (this.save.activeMission && (this.library.has(this.save.activeMission.adventureId) || found)) {
        this.save.activeMission = null;
        this.persist();
        this.ui.toast("Your saved mission could not be restored because its adventure changed.", "⚠️");
      } else if (this.save.activeMission) this.ui.toast("That mission's adventure is not on this device yet. Sign in and sync, then try again.", "⚠️");
      return false;
    }
    if (found.adventure.id !== this.adventure.id) this.bindAdventure(found.adventure.id, true);
    if (this.mode === "menu" || this.mode === "hero" || this.mode === "loading") {
      void this.audio.unlock().then(() => this.audio.startMusic());
      this.clearLineup();
      this.enterWorld(false);
    }
    if (this.talkingTo && this.talkingTo.missions.every((m) => missionKey(m) !== found.saved.missionKey)) this.closeDialogueUi();
    this.session = session;
    this.sessionStartedAt = found.saved.startedAt || new Date().toISOString();
    this.openQuiz();
    this.ui.toast(`Welcome back! Question ${session.index + 1} of ${session.count}.`, "▶️");
    return true;
  }

  /** Writes the running mission to the save (called after every answer, so closing the game loses nothing). */
  private saveMissionProgress() {
    if (this.practice) return;
    const s = this.session;
    const snap = s?.snapshot();
    if (!s || !snap) return;
    this.save.activeMission = {
      ...snap, adventureId: this.adventure.id, missionKey: missionKey(s.mission), questionCount: s.count,
      startedAt: this.sessionStartedAt, updatedAt: new Date().toISOString(),
    };
    this.persist();
  }

  answer(displayIndex: number): AnswerFeedback | null {
    if (!this.session || this.session.state !== "awaitingAnswer" || this.session.question?.kind !== "mcq") return null;
    return this.afterAnswer(this.session.answer(displayIndex));
  }

  /** Typed answers (one value per blank; speaking: the transcript or typed phrase). */
  answerText(values: string[]): AnswerFeedback | null {
    if (!this.session || this.session.state !== "awaitingAnswer" || this.session.question?.kind === "mcq") return null;
    return this.afterAnswer(this.session.answerText(values));
  }

  private afterAnswer(fb: AnswerFeedback): AnswerFeedback {
    this.saveMissionProgress();
    this.audio.chime(fb.correct ? "correct" : "wrong");
    if (this.talkingTo) this.talkingTo.character.play(fb.correct ? "emote-yes" : "emote-no");
    return fb;
  }

  /** Next question, or the results when the mission is over. */
  next() {
    if (!this.session || this.session.state !== "showingFeedback") return;
    this.speech.stopSpeaking();
    if (this.session.next()) {
      this.saveMissionProgress();
      this.ui.openPanel(this.screens.quiz(), { closable: false, replace: true });
      return;
    }
    this.finishMission();
  }

  /** Pause menu → "Save & leave": keeps the saved attempt and returns to the world. */
  leaveMission() {
    if (this.practice) { this.closePractice(false); return; }
    if (!this.session) return;
    this.saveMissionProgress();
    this.endQuizUi();
    this.ui.toast("Mission saved. Continue it any time from the quest tracker or the main menu.", "💾");
  }

  /** Pause menu → "Cancel mission" (after a confirmation): discards this attempt and goes back to the mission offer. */
  cancelMission() {
    const s = this.session;
    if (s && this.save.activeMission?.missionKey === missionKey(s.mission) && this.save.activeMission.adventureId === this.adventure.id) {
      this.save.activeMission = null;
      this.persist();
    }
    const npc = this.talkingTo;
    this.endQuizUi(!!npc);
    if (npc) this.openDialogue(npc);
    this.ui.toast("Mission cancelled. Your other progress is safe.", "↩️");
  }

  private endQuizUi(keepNpc = false) {
    this.session = null;
    this.keyHandler = null;
    this.speech.stopSpeaking();
    this.speech.cancelListening();
    this.ui.closeAllPanels();
    if (keepNpc) { this.mode = "play"; this.updateInputEnabled(); return; }
    if (this.talkingTo) this.closeDialogue(); else { this.mode = "play"; this.updateInputEnabled(); }
  }

  private finishMission() {
    const session = this.session!;
    if (this.practice) { this.finishPractice(session, this.practice); return; }
    const now = new Date();
    const outcome = applyMission(this.save, this.adventure, session, REGION_COUNT, now);
    this.lastOutcome = outcome;
    this.pendingUnlocks.push(...outcome.regionsUnlocked);
    this.persist();
    this.sync.request();
    this.refreshWorld(true);
    // Barriers that just opened stay visually closed until the reveal plays.
    for (const r of this.pendingUnlocks) this.world.barriers.find((b) => b.region.index === r)?.setLocked(true, true);
    this.mode = "results";
    this.ui.openPanel(this.screens.results(session, outcome), { closable: false, replace: true });
    this.audio.chime(outcome.attempt.passed ? "reward" : "wrong");
    if (outcome.levelAfter > outcome.levelBefore) setTimeout(() => { this.audio.chime("levelup"); this.ui.banner(`Level ${outcome.levelAfter}!`, "You leveled up"); }, 700);
    for (const a of outcome.achievements) this.announceAchievement(a);
    if (outcome.dailyReady) this.ui.toast("Daily challenge complete! Claim your reward in the tracker.", "📅");
  }

  closeResults(retry = false) {
    const session = this.session;
    this.ui.closeAllPanels();
    this.session = null;
    this.keyHandler = null;
    if (retry && session) { this.startMission(session.mission, true); return; }
    const npc = this.talkingTo;
    const outcome = this.lastOutcome;
    if (npc && session && outcome) {
      this.mode = "dialogue";
      this.ui.setOverlay(this.screens.afterMission(npc, session.mission, outcome));
      this.updateInputEnabled();
    } else this.closeDialogue();
  }

  /** Plays the barrier reveal for regions unlocked by the last mission. */
  private flushUnlocks() {
    const region = this.pendingUnlocks.shift();
    if (region === undefined) return;
    const r = REGIONS[region];
    this.mode = "cinematic";
    this.updateInputEnabled();
    const p = this.player.position;
    const dir = new THREE.Vector3(r.x - p.x, 0, r.z - p.z).normalize();
    const position = new THREE.Vector3(p.x - dir.x * 6, p.y + 7, p.z - dir.z * 6);
    position.y = Math.max(position.y, walkHeight(position.x, position.z) + 3);
    this.rig.setShot({ position, lookAt: new THREE.Vector3(r.x, walkHeight(r.x, r.z) + 3, r.z) });
    setTimeout(() => {
      this.world.barriers.find((b) => b.region.index === region)?.setLocked(false);
      this.world.collision.locked.delete(region);
      this.audio.chime("unlock");
      this.ui.banner(`${r.name} unlocked!`, r.description);
    }, 900);
    this.cinematic = { until: this.elapsed + 4.2, region, then: () => {
      this.rig.setShot(null);
      this.mode = "play";
      this.updateInputEnabled();
      if (this.director.progress.isComplete) this.ui.toast("Adventure complete! A trophy now stands in the Temple of Echoes.", "🏆");
      this.flushUnlocks();
    } };
  }

  // ------------------------------------------------------------------------------------- rewards

  claimDaily() {
    if (!claimDaily(this.save, new Date())) return;
    const c = challengeFor(new Date());
    this.audio.chime("reward");
    this.ui.toast(`Daily reward: +${c.rewardXp} XP, +${c.rewardCoins} coins`, "🎁");
    this.checkAchievements();
    this.persist();
    this.sync.request();
  }

  private openChestAt(index: number) {
    const c = CHESTS[index];
    if (!openChest(this.save, c.id)) return;
    this.world.structures.chests.setOpen(index, true);
    this.audio.chime("open");
    setTimeout(() => this.audio.chime("reward"), 350);
    this.ui.toast("Treasure! +20 coins", "🪙");
    this.checkAchievements();
    this.persist();
    this.sync.request();
  }

  checkAchievements(lastPerfect = false, lastFinal = false): AchievementDef[] {
    const list = evaluateAchievements({ save: this.save, regionsUnlocked: this.director.progress.unlockedRegionCount, totalRegions: REGION_COUNT, lastPerfect, lastFinalPassed: lastFinal }, new Date());
    for (const a of list) this.announceAchievement(a);
    return list;
  }

  private announceAchievement(a: AchievementDef) {
    setTimeout(() => { this.ui.toast(`Achievement unlocked: ${a.title}`, a.icon); this.audio.chime("levelup"); }, 1200);
  }

  // ------------------------------------------------------------------------------------- creator

  async generate(request: AdventureRequest, onProgress: (p: GenerationProgress) => void): Promise<Adventure> {
    if (!this.auth.configured) throw new GenerationError("Online features are not configured in this build.", false, "not_configured");
    if (!this.auth.signedIn) {
      const r = await this.auth.signInAsGuest();
      if (!r.ok) throw new GenerationError(r.message, true, "not_signed_in");
    }
    this.generation?.abort();
    const ctrl = new AbortController();
    this.generation = ctrl;
    try {
      const adv = await this.generator.generate(request, onProgress, ctrl.signal, this.historyFor(request));
      this.library.store(adv);
      this.save.adventuresCreated++;
      this.checkAchievements();
      this.persist();
      this.sync.request();
      return adv;
    } finally { if (this.generation === ctrl) this.generation = null; }
  }

  /** Questions already answered on the same subject, so the AI writes new ones (the server checks again). */
  historyFor(request: AdventureRequest): HistoryItem[] {
    const body = requestBody(request);
    const key = subjectKey(body.subject, body.category, body.targetLanguage);
    return this.save.questionHistory.filter((e) => e.k === key).slice(-MAX_HISTORY).map((e) => ({ text: e.t, answer: e.a }));
  }

  cancelGeneration() { this.generation?.abort(); this.generation = null; }

  // ------------------------------------------------------------------------------------ settings

  applySettings(patch: Partial<Settings>, persist = true) {
    Object.assign(this.save.settings, patch);
    const s = this.save.settings;
    this.renderer.setQuality(s.quality);
    this.audio.setVolumes(s.music, s.sfx);
    this.rig.sensitivity = s.camSensitivity;
    this.rig.invertY = s.invertY;
    if (persist) this.persist();
  }

  resetLocalData() {
    this.resetting = true;
    this.saveStore.clear();
    this.library.clearLocal();
    this.learning.clearLocal();
    this.tutor.clearLocal();
    location.reload();
  }

  /**
   * Main menu → New Game (after the player confirmed). Email accounts are signed out first, so their progress stays
   * safe on the server; guest progress is deleted (the player was warned and offered to add an email first).
   * Settings are kept. The page reloads into a fresh guest and the hero selection.
   */
  async newGame() {
    if (this.auth.signedIn && !this.auth.isGuest) await this.sync.flush().catch(() => undefined);
    this.resetting = true;
    const settings = { ...this.save.settings };
    if (this.multiplayer.inMatch) await this.multiplayer.leave().catch(() => undefined);
    if (this.auth.signedIn) await this.auth.signOut();
    const fresh = newSave();
    fresh.settings = settings;
    this.saveStore.write(fresh);
    this.library.clearLocal();
    this.learning.clearLocal();
    this.tutor.clearLocal();
    location.reload();
  }

  persist() { if (!this.resetting) this.saveStore.write(this.save); }

  private onSyncChanged() {
    this.persist();
    if (this.director) {
      // Server data may have unlocked regions on another device: open them without a cinematic.
      this.refreshWorld(true);
    }
    this.screens.refreshAccount();
  }

  // -------------------------------------------------------------------------------------- frame

  private frame(now: number) {
    requestAnimationFrame((t) => this.frame(t));
    const dt = Math.min(0.05, Math.max(0, (now - this.last) / 1000));
    this.last = now;
    this.elapsed += dt;
    this.input.update();
    const p = this.player.position;

    if (this.mode === "menu") {
      this.rig.orbit(dt, new THREE.Vector3(0, 2, 0), 27, 11, 0.06);
    } else if (this.mode === "hero") {
      const i = Math.max(0, HEROES.findIndex((h) => h.id === this.selectedHero));
      const hero = this.lineup[i];
      if (hero) {
        const hp = hero.root.position;
        this.rig.setShot({ position: new THREE.Vector3(hp.x * 0.55, hp.y + 1.75, hp.z + 5.4), lookAt: new THREE.Vector3(hp.x, hp.y + 0.95, hp.z) });
      }
      this.rig.update(dt, p, [0, 0], 0, false, 0, false);
      for (const c of this.lineup) c.update(dt);
    } else {
      const playing = this.mode === "play" && !this.ui.panelOpen;
      const ev = this.player.update(dt, {
        moveX: playing ? this.input.moveX : 0, moveY: playing ? this.input.moveY : 0,
        sprint: this.input.sprint, jump: playing && this.input.consumeJump(),
      }, this.rig.yaw);
      if (ev.jumped) this.audio.play("jump", 0.5);
      if (ev.landed > 9) this.audio.play("land", Math.min(0.8, ev.landed / 20));
      if (ev.footstep) this.audio.footstep();
      if (playing) this.handleWorldFeedback(ev.barrier, ev.water);
      const look = playing ? this.input.consumeLook() : (this.input.consumeLook(), [0, 0] as [number, number]);
      const zoom = playing ? this.input.consumeZoom() : 0;
      this.rig.update(dt, p, look, zoom, this.player.speed01 > 0.1, this.player.heading, this.input.touchMode);
      if (playing) this.updateInteraction(); else this.interactTarget = null;
      if (this.cinematic && this.elapsed >= this.cinematic.until) { const c = this.cinematic; this.cinematic = null; c.then(); }
    }

    const animDist = this.renderer.profile.npcAnimDistance;
    const cam = this.renderer.camera.position;
    for (const n of this.npcs) {
      const d = Math.hypot(n.position.x - cam.x, n.position.z - cam.z);
      n.character.root.visible = d < this.renderer.profile.viewDistance * 0.6;
      n.update(dt, p.x, p.z, d < animDist);
    }
    this.lumi.update(dt, this.mode === "menu" || this.mode === "hero" ? cam.x : p.x, this.mode === "menu" || this.mode === "hero" ? cam.z : p.z);
    this.remote.update(dt);
    if (this.mode !== "menu" && this.mode !== "hero" && this.mode !== "loading") this.multiplayer.move({ x: p.x, z: p.z, h: this.player.heading, s: this.player.speed01 });
    this.world.update(dt, this.mode === "menu" ? new THREE.Vector3(0, 0, 0) : p, this.renderer.camera);

    this.fps.acc += dt; this.fps.frames++;
    if (this.fps.acc >= 0.5) {
      const s = this.renderer.stats;
      this.fps.text = `${Math.round(this.fps.frames / this.fps.acc)} fps · ${s.calls} calls · ${s.tier}${s.scale < 1 ? ` ×${s.scale.toFixed(2)}` : ""}`;
      this.fps.acc = 0; this.fps.frames = 0;
    }
    this.hudTimer -= dt;
    if (this.mode !== "menu" && this.mode !== "hero" && this.mode !== "loading") {
      this.hud.joystick(this.input.joystick);
      if (this.hudTimer <= 0) { this.hudTimer = 0.1; this.updateHud(); }
    }
    this.renderer.render(dt);
  }

  private handleWorldFeedback(barrier: number, water: boolean) {
    if (barrier >= 0 && this.elapsed - this.barrierHintAt > 3) {
      this.barrierHintAt = this.elapsed;
      const r = REGIONS[barrier];
      const level = this.director.progress.blockingLevel(barrier);
      const idx = level ? this.adventure.levels.indexOf(level) + 1 : 0;
      this.ui.hint(level ? `🔒 ${r.name} is sealed. Complete Level ${idx}: ${level.title} to open it.` : `🔒 ${r.name} opens when you finish the whole adventure.`, 3200);
      this.audio.chime("wrong");
    }
    if (water && this.elapsed - this.waterHintAt > 6) { this.waterHintAt = this.elapsed; this.ui.hint("The river is too deep — cross at the bridge.", 2200); }
    const region = regionAt(this.player.position.x, this.player.position.z);
    if (region !== this.currentRegion) {
      if (region >= 0 && this.currentRegion !== -2 && !this.world.collision.locked.has(region)) this.ui.banner(REGIONS[region].name, REGIONS[region].description);
      this.currentRegion = region;
    }
  }

  private updateInteraction() {
    const p = this.player.position;
    type Target = { kind: "npc"; npc: Npc } | { kind: "chest"; index: number } | { kind: "lumi" };
    let best = null as Target | null, bestD = INTERACT_RADIUS;
    for (const n of this.npcs) {
      const d = Math.hypot(n.position.x - p.x, n.position.z - p.z);
      if (d < bestD) { bestD = d; best = { kind: "npc", npc: n }; }
    }
    for (let i = 0; i < CHESTS.length; i++) {
      const c = CHESTS[i];
      if (this.save.claimedRewards.includes(`chest:${c.id}`)) continue;
      const d = Math.hypot(c.x - p.x, c.z - p.z);
      if (d < bestD) { bestD = d; best = { kind: "chest", index: i }; }
    }
    const dl = Math.hypot(this.lumi.position.x - p.x, this.lumi.position.z - p.z);
    if (dl < bestD) best = { kind: "lumi" };
    this.interactTarget = best;
    if (this.input.consumeInteract() && best) {
      if (best.kind === "npc") this.openDialogue(best.npc);
      else if (best.kind === "chest") this.openChestAt(best.index);
      else { this.player.face(this.lumi.position.x, this.lumi.position.z); this.audio.chime("quest"); this.openTutor(); }
    }
  }

  private updateHud() {
    const s = this.save, now = new Date();
    ensureToday(s, now);
    const level = playerLevel(s);
    const obj = this.director.objective();
    const daily = challengeFor(now);
    let prompt: string | null = null;
    const t = this.interactTarget;
    if (t?.kind === "npc") prompt = `Talk to ${this.npcName(t.npc, this.director.offerFor(t.npc.site))}`;
    else if (t?.kind === "chest") prompt = "Open treasure chest";
    else if (t?.kind === "lumi") prompt = `Talk to ${LUMI_NAME}, your tutor`;
    const target = obj.site ? this.npcs.find((n) => n.site === obj.site) : null;
    const saved = this.mode === "play" ? this.savedMission() : null;
    const social = this.multiplayer.social, room = this.multiplayer.inMatch ? this.multiplayer.match : null;
    this.hud.update({
      news: (social?.incoming.length ?? 0) + (social?.invites.length ?? 0),
      room: room ? `${room.code.slice(0, 3)}-${room.code.slice(3)} · ${room.players.length} player${room.players.length === 1 ? "" : "s"}` : null,
      name: s.username, level, xpIn: s.totalXp - cumulativeXpForLevel(level), xpNeed: xpToNextLevel(level), coins: s.coins,
      streak: visibleStreak(s, now), levelTitle: obj.levelTitle, objective: obj.text,
      distance: target ? Math.hypot(target.position.x - this.player.position.x, target.position.z - this.player.position.z) : null,
      completion: this.director.progress.completionRatio,
      daily: { title: daily.type === "missions" ? "Missions" : daily.type === "correct" ? "Correct answers" : "Perfect mission", value: challengeValue(daily, s.today), target: daily.target, claimable: challengeValue(daily, s.today) >= daily.target && !s.claimedRewards.includes(daily.key), claimed: s.claimedRewards.includes(daily.key) },
      prompt: this.mode === "play" ? prompt : null, touch: this.input.touchMode && this.mode === "play", fps: s.settings.showFps ? this.fps.text : null,
      resume: saved ? `${saved.mission.title} · ${Math.min(saved.saved.index + 1, saved.mission.questions.length)}/${saved.mission.questions.length}` : null,
    });
    this.hud.drawMap(this.mapState(target ?? null));
  }

  mapState(target: Npc | null = null) {
    const obj = this.director.objective();
    const t = target ?? (obj.site ? this.npcs.find((n) => n.site === obj.site) ?? null : null);
    return {
      playerX: this.player.position.x, playerZ: this.player.position.z, heading: this.player.heading, cameraYaw: this.rig.yaw,
      npcs: this.npcs.map((n) => ({ x: n.position.x, z: n.position.z, kind: n.marker.kind })),
      chests: CHESTS.map((c) => this.save.claimedRewards.includes(`chest:${c.id}`)),
      locked: REGIONS.map((r) => this.world.collision.locked.has(r.index)),
      objective: t ? { x: t.position.x, z: t.position.z } : null,
      tutor: { x: this.lumi.position.x, z: this.lumi.position.z }, friends: this.remote.list(),
      time: this.elapsed,
    };
  }
}

const nextFrame = () => new Promise<void>((r) => requestAnimationFrame(() => r()));

/** Test hooks for the Playwright suite (only with ?e2e=1). Never used by the game itself. */
function installTestHooks(game: Game) {
  (window as unknown as { __kv: unknown }).__kv = {
    game,
    state: () => ({
      mode: game.mode, panel: game.ui.panelOpen, adventure: game.adventure.id, xp: game.save.totalXp, coins: game.save.coins,
      level: playerLevel(game.save), hero: game.save.heroId, name: game.save.username,
      locked: REGIONS.map((r) => game.world.collision.locked.has(r.index)),
      player: { x: game.player.position.x, y: game.player.position.y, z: game.player.position.z },
      npcs: game.npcs.map((n) => ({ name: n.defaultName, region: n.site.region, slot: n.site.slot, marker: n.marker.kind, x: n.position.x, z: n.position.z })),
      stats: game.renderer.stats, pendingSubmissions: game.save.pendingSubmissions.length, signedIn: game.auth.signedIn,
      sync: game.sync.status, library: game.library.list().map((a) => a.id),
      complete: game.director.progress.isComplete, trophy: game.world.structures.trophy.visible,
      achievements: Object.keys(game.save.achievements),
      activeMission: game.save.activeMission ? { key: game.save.activeMission.missionKey, adventure: game.save.activeMission.adventureId, index: game.save.activeMission.index, state: game.save.activeMission.state } : null,
      question: game.session?.question ? { index: game.session.index, kind: game.session.question.kind, skill: game.session.question.skill, state: game.session.state } : null,
      history: game.save.questionHistory.length,
      practice: game.practice?.kind ?? null, lumi: { x: game.lumi.position.x, z: game.lumi.position.z },
      match: game.multiplayer.match ? { id: game.multiplayer.match.id, code: game.multiplayer.match.code, status: game.multiplayer.match.status, phase: game.multiplayer.match.phase, round: game.multiplayer.match.round, connected: game.multiplayer.connected, players: game.multiplayer.match.players.length } : null,
      friendsInWorld: game.remote.list(), room: game.multiplayer.present.size,
    }),
    teleport: (x: number, z: number) => { game.player.teleport(x, z); game.rig.snap(game.player.position); },
    correctIndex: () => game.session?.correctDisplayIndex() ?? -1,
    /** The first accepted answer of each blank of the current typed question (speaking: the phrase). */
    typedAnswer: () => game.session?.question?.answers.map((a) => a[0] ?? "") ?? [],
    /** Where the next objective's NPC stands (to walk / teleport there in tests). */
    objectiveNpc: () => {
      const o = game.director.objective();
      const n = o.site ? game.npcs.find((x) => x.site === o.site) : null;
      return n ? { x: n.position.x, z: n.position.z, mission: o.mission?.title ?? "", final: !!o.mission?.isFinal } : null;
    },
    npcAt: (region: number, slot: number) => { const n = game.npcs.find((x) => x.site.region === region && x.site.slot === slot); return n ? { x: n.position.x, z: n.position.z, marker: n.marker.kind } : null; },
  };
}
