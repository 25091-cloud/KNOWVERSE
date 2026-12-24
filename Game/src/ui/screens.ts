// Every screen and panel of the game. All adventure text (AI-generated or not) is inserted as text nodes.
import type { Game, PracticeRun } from "../game/game";
import type { Npc } from "../actors/npc";
import type { Offer } from "../game/director";
import type { MissionOutcome } from "../core/completion";
import type { AnswerFeedback, QuestSession } from "../core/quest";
import { missionKey, type Adventure, type Mission } from "../core/types";
import { HEROES, heroById } from "../actors/heroes";
import { ACHIEVEMENTS, challengeFor, challengeValue, visibleStreak } from "../core/learning";
import { cumulativeXpForLevel, starsFor, xpToNextLevel } from "../core/progression";
import { playerLevel, completedMissionCount, progressFor } from "../core/save";
import { AdventureProgress } from "../core/progress";
import { defaultRequest, DIFFICULTIES, KNOWLEDGE_LEVELS, LANGUAGES, REQUEST_LIMITS, validateRequest, type AdventureRequest } from "../core/request";
import { defaultModes, detectCategory, MODES, modesFor, QUICK_PICKS, type Category, type ModeId } from "../core/learningModes";
import { expectedAnswer } from "../core/answers";
import { totalMissions, totalQuestions } from "../core/types";
import { GenerationError } from "../backend/generator";
import { REGIONS, REGION_COUNT } from "../world/layout";
import { button, clear, fmt, h, text } from "./dom";
import { drawFullMap, MARKER_COLORS } from "./minimap";
import { lumiPortrait } from "./lumiPortrait";
import { adventureDifficulty, levelName, subjectLevel } from "../core/insights";

const TIPS = [
  "Talk to villagers with a golden ! above their heads to start a mission.",
  "Guardians (blue ?) hold each level's final challenge.",
  "Barriers only open when you complete the levels before them.",
  "Answer explanations are part of the lesson — read them!",
  "Create your own adventure about any subject with the AI World Creator.",
  "Lumi, the lantern spirit in the village, explains any question you got wrong.",
  "Open a room and solve a team mission with up to three friends.",
  "Learn every day to grow your 🔥 streak.",
];

export class Screens {
  private accountBox: HTMLElement | null = null;
  constructor(private readonly game: Game) {}

  // ------------------------------------------------------------------------------- loading & menu

  loading() {
    const bar = h("i", { style: "width:0%" });
    const tip = h("div", { class: "tip" }, TIPS[Math.floor(Math.random() * TIPS.length)]);
    const status = h("div", { class: "tip" });
    const el = h("div", { class: "screen loading" }, h("div", { class: "logo" }, "KNOWVERSE"), h("div", { class: "bar gold" }, bar), tip, status);
    return {
      el,
      progress: (r: number) => { bar.style.width = `${Math.round(r * 100)}%`; },
      fail: (msg: string) => { status.className = "error"; status.textContent = msg; },
    };
  }

  menu() {
    const g = this.game;
    const hasSave = !!g.save.heroId;
    const saved = hasSave ? g.savedMission() : null;
    return h("div", { class: "screen menu" },
      h("div", { class: "logo" }, "KNOWVERSE"),
      h("div", { class: "tagline" }, "Learn anything. Explore everything."),
      h("div", { class: "menu-buttons" },
        saved ? button(h("span", { class: "two-line" }, h("span", null, "▶  Continue mission"), h("small", { dir: "auto" }, `${saved.mission.title} · question ${Math.min(saved.saved.index + 1, saved.saved.questionCount)} of ${saved.saved.questionCount}`)),
          () => { if (!g.resumeMission()) g.ui.setScreen(this.menu()); }, "btn", { autofocus: true, "data-test": "menu-resume" }) : null,
        button(hasSave ? "🌍  Continue exploring" : "▶  Play", () => g.play(), saved ? "btn secondary" : "btn", { autofocus: !saved, "data-test": "play" }),
        button("📖  Adventures", () => { void g.audio.unlock(); this.openLibrary(); }, "btn secondary"),
        hasSave ? h("div", { class: "menu-pair" }, button("📊  Progress", () => { void g.audio.unlock(); g.dashboard.open(); }, "btn secondary", { "data-test": "menu-dashboard" }), button("👥  Friends", () => { void g.audio.unlock(); g.together.open(); }, "btn secondary", { "data-test": "menu-together" })) : null,
        button("✨  Create with AI", () => { void g.audio.unlock(); this.openCreator(); }, "btn secondary"),
        hasSave ? button("🧑  Change hero", () => { void g.audio.unlock().then(() => g.audio.startMusic()); g.toHeroSelect(); }, "btn secondary") : null,
        button("⚙️  Settings", () => this.openSettings(), "btn secondary"),
        hasSave ? button("🆕  New game", () => this.confirmNewGame(), "btn ghost", { "data-test": "new-game" }) : null),
      h("div", { class: "menu-foot" }, `Active: ${g.adventure.title}`, h("br"), "v1.0 · Assets: Kenney (CC0) · Made with Three.js"));
  }

  heroSelect() {
    const g = this.game;
    const desc = h("div", { class: "hero-desc" });
    const cards = h("div", { class: "hero-cards" });
    const input = h("input", { type: "text", maxLength: 24, placeholder: "Your name", value: g.save.username, "aria-label": "Your name", "data-test": "name" }) as HTMLInputElement;
    const render = () => {
      clear(cards);
      for (const hero of HEROES) {
        cards.append(h("div", { class: `hero-card${hero.id === g.selectedHero ? " sel" : ""}`, onClick: () => { g.selectHero(hero.id); render(); }, "data-test": `hero-${hero.id}` },
          h("div", { class: "swatch", style: `background:linear-gradient(135deg, ${hero.palette.armour}, ${hero.palette.accent})` }),
          h("b", null, hero.name), h("small", null, hero.title)));
      }
      const sel = heroById(g.selectedHero);
      desc.textContent = `${sel.name}, ${sel.title}: ${sel.description}`;
    };
    render();
    return h("div", { class: "screen hero-screen" },
      h("div", { class: "hero-title" }, "Choose your hero"),
      desc, cards,
      h("div", { class: "hero-form field" }, input, button("Begin  ▶", () => g.confirmHero(input.value), "btn", { "data-test": "begin" })),
      h("div", { class: "row", style: "margin-top:10px" }, button("← Back", () => g.toMenu(), "btn ghost small")));
  }

  // ---------------------------------------------------------------------------------- dialogue

  private avatar(npc: Npc) {
    const p = npc.isGuardian ? "#d8b14a" : REGIONS[npc.site.region].color;
    return h("div", { class: "avatar", style: `background:${p}` }, (npc.defaultName.replace("The ", "")[0] ?? "?").toUpperCase());
  }

  private typewriter(el: HTMLElement, value: string) {
    el.textContent = "";
    let i = 0;
    const step = () => { i += 2; el.textContent = value.slice(0, i); if (i < value.length && el.isConnected) setTimeout(step, 16); };
    setTimeout(step, 30);
    el.addEventListener("click", () => { i = value.length; el.textContent = value; });
  }

  dialogue(npc: Npc, offer: Offer) {
    const g = this.game;
    const m = offer.mission;
    const name = g.npcName(npc, offer);
    const role = m?.npc.role || npc.defaultRole;
    const line = h("div", { class: "line", dir: "auto" });
    const actions = h("div", { class: "actions" });
    let say = "";
    let missionCard: HTMLElement | null = null;
    if (offer.status === "available" && m) {
      say = `${m.npc.greeting} ${m.npc.offer}`.trim();
      missionCard = h("div", { class: "mission" }, h("b", { dir: "auto" }, `${m.isFinal ? "⭐ Final challenge" : "📜 Mission"}: ${m.title}`), h("div", { class: "muted", dir: "auto" }, `${m.description} · ${m.questions.length} questions`));
      const saved = g.save.activeMission;
      if (saved && saved.adventureId === g.adventure.id && saved.missionKey === missionKey(m) && g.savedMission()) {
        const at = Math.min(saved.index + 1, saved.questionCount);
        actions.append(button("Not now", () => g.closeDialogue(), "btn secondary"),
          button("↻ Restart", () => g.ui.confirm("Restart this mission?", "Your saved answers for this mission will be discarded.", "Restart", () => g.startMission(m, true), true, "Keep them"), "btn secondary", { "data-test": "restart-mission" }),
          button(`▶ Continue (${at}/${saved.questionCount})`, () => g.startMission(m), "btn", { "data-test": "start-mission", autofocus: true }));
      } else {
        actions.append(button("Not now", () => g.closeDialogue(), "btn secondary"), button(m.isFinal ? "Take the challenge" : "Start mission", () => g.startMission(m), "btn", { "data-test": "start-mission", autofocus: true }));
      }
    } else if (offer.status === "locked" && m) {
      say = `${m.npc.greeting} ${offer.lockReason}`.trim();
      actions.append(button("OK", () => g.closeDialogue(), "btn", { autofocus: true }));
    } else if (offer.status === "passed" && m) {
      say = m.npc.completion || "Thank you for your help, friend!";
      for (const r of offer.replayable.slice(-2)) actions.append(button(`↻ Replay: ${r.title}`, () => g.startMission(r), "btn secondary small"));
      actions.append(button("Goodbye", () => g.closeDialogue(), "btn", { autofocus: true }));
    } else {
      const region = REGIONS[npc.site.region];
      say = npc.isGuardian ? `I guard ${region.name}. No challenge awaits here in this adventure.` : `Welcome to ${region.name}! ${region.description}`;
      actions.append(button("Goodbye", () => g.closeDialogue(), "btn", { autofocus: true }));
    }
    this.typewriter(line, say);
    g.keyHandler = null;
    return h("div", { class: "dialogue", "data-test": "dialogue" },
      h("div", { class: "who" }, this.avatar(npc), h("div", null, h("b", { dir: "auto" }, name), h("small", { dir: "auto" }, role))),
      line, missionCard, actions);
  }

  afterMission(npc: Npc, mission: Mission, outcome: MissionOutcome) {
    const g = this.game;
    const line = h("div", { class: "line", dir: "auto" });
    this.typewriter(line, outcome.attempt.passed ? (mission.npc.completion || "Well done!") : "Don't give up — every mistake teaches something. Come back and try again!");
    return h("div", { class: "dialogue" },
      h("div", { class: "who" }, this.avatar(npc), h("div", null, h("b", { dir: "auto" }, mission.npc.name || npc.defaultName), h("small", { dir: "auto" }, mission.npc.role || npc.defaultRole))),
      line,
      h("div", { class: "actions" },
        outcome.attempt.passed ? null : button("Try again", () => g.startMission(mission, true), "btn secondary"),
        button("Continue", () => g.closeDialogue(), "btn", { autofocus: true, "data-test": "continue" })));
  }

  // -------------------------------------------------------------------------------------- quiz

  quiz() {
    const g = this.game;
    const s = g.session!;
    const q = s.question!;
    const lang = g.questionLang;
    const practice = g.practice;
    // Lumi helps with every question the server knows, but final challenges are the player's alone until they answer.
    const canAsk = g.questionRef() !== null;
    const panel = h("div", { class: "panel quiz", "data-test": "quiz", "data-kind": q.kind });
    const footer = h("div", { class: "quiz-footer" });
    const done = s.state === "showingFeedback";

    // Progress: one dot per question, a bar, and the score so far.
    const dots = h("div", { class: "dots" });
    s.review().forEach((r, i) => dots.append(h("span", { class: `dot${i === s.index ? " cur" : r.answered >= 0 ? (r.correct ? " ok" : " bad") : ""}` })));
    const skill = q.skill ? MODES[q.skill as ModeId] : null;

    const body: (HTMLElement | null)[] = [];
    if (q.passage) body.push(h("div", { class: "passage" }, h("div", { class: "label" }, "📖 Read the text"), text("div", q.passage, "ptext")));
    let revealTranscript: (() => void) | null = null;
    if (q.audioText) {
      const transcript = h("div", { class: "transcript hidden", dir: "auto" }, q.audioText);
      const note = h("div", { class: "muted small hidden" });
      const play = (rate: number) => {
        playBtn.disabled = true; slowBtn.disabled = true;
        void g.speech.speak(q.audioText, lang, rate).then((ok) => {
          playBtn.disabled = false; slowBtn.disabled = false;
          if (!ok) { note.textContent = "Audio is not available on this device, so the text is shown instead."; note.classList.remove("hidden"); transcript.classList.remove("hidden"); }
        });
      };
      const playBtn = button("🔊 Play audio", () => play(0.9), "btn secondary small", { "data-test": "play-audio" });
      const slowBtn = button("🐢 Slower", () => play(0.6), "btn ghost small");
      if (!g.speech.canSpeak) { note.textContent = "Audio is not available on this device, so the text is shown instead."; note.classList.remove("hidden"); transcript.classList.remove("hidden"); }
      revealTranscript = () => transcript.classList.remove("hidden");
      body.push(h("div", { class: "audio-card" }, h("div", { class: "label" }, "🎧 Listen"), h("div", { class: "row" }, playBtn, slowBtn), note, transcript));
      if (!done && g.speech.canSpeak) setTimeout(() => { if (panel.isConnected) play(0.9); }, 350);
    }
    body.push(text("div", q.text, "q"));
    if (q.code && q.kind === "mcq") body.push(h("pre", { class: "code", dir: "ltr" }, q.code));

    let showFeedback: (fb: AnswerFeedback) => void;
    const finishFeedback = (fb: AnswerFeedback, anchor: HTMLElement | null) => {
      revealTranscript?.();
      if (fb.correct && anchor && !done && !practice) { const rect = anchor.getBoundingClientRect(); g.ui.floatText(`+${fb.xp} XP`, rect.right - 90, rect.top); }
      const last = s.isLast;
      footer.replaceChildren(
        h("div", { class: `explain ${fb.correct ? "good" : "bad"}`, "data-test": "feedback" },
          h("b", null, fb.correct ? `✅ Correct!${fb.xp && !practice ? `  +${fb.xp} XP` : ""}` : "❌ Not quite."),
          !fb.correct && q.kind !== "mcq" ? h("div", { class: "expected" }, "Correct answer: ", h("code", { dir: "auto" }, fb.expected)) : null,
          h("span", { dir: "auto" }, fb.explanation)),
        h("div", { class: "row end", style: "margin-top:14px" },
          canAsk ? button(h("span", { class: "with-lumi" }, lumiPortrait(24), fb.correct ? "Ask Lumi why" : "Explain my mistake"), () => g.openTutor("explain"), fb.correct ? "btn ghost small" : "btn secondary", { "data-test": "explain-mistake" }) : null,
          button(last ? "See results  ▶" : "Next question  ▶", () => g.next(), "btn", { "data-test": "next", autofocus: true })));
      requestAnimationFrame(() => (footer.querySelector("[data-test=next]") as HTMLElement | null)?.focus());
      g.keyHandler = (code) => {
        if (!g.ui.isTop(panel)) return false;
        if (code === "Enter" || code === "Space" || code === "NumpadEnter") { g.next(); return true; }
        if (code === "Escape") { this.openMissionPause(); return true; }
        return false;
      };
    };

    if (q.kind === "mcq") {
      const opts = s.options();
      const buttons = opts.map((o, i) => button(h("span", { style: "display:contents" }, h("span", { class: "k" }, "ABCD"[i]), h("span", { dir: "auto" }, o)), () => choose(i), "opt", { "data-test": `option-${i}` }));
      body.push(h("div", { class: "options" }, ...buttons));
      showFeedback = (fb) => {
        buttons.forEach((b, k) => { b.disabled = true; if (k === fb.correctDisplayIndex) b.classList.add("correct"); else if (k === fb.selectedDisplayIndex) b.classList.add("wrong"); });
        finishFeedback(fb, buttons[fb.selectedDisplayIndex] ?? null);
      };
      const choose = (i: number) => { const fb = g.answer(i); if (fb) showFeedback(fb); };
      g.keyHandler = (code) => {
        if (!g.ui.isTop(panel)) return false;
        const map: Record<string, number> = { Digit1: 0, Digit2: 1, Digit3: 2, Digit4: 3, KeyA: 0, KeyB: 1, KeyC: 2, KeyD: 3, Numpad1: 0, Numpad2: 1, Numpad3: 2, Numpad4: 3 };
        if (code in map && map[code] < opts.length) { choose(map[code]); return true; }
        if (code === "Escape") { this.openMissionPause(); return true; }
        return false;
      };
    } else {
      const inputs: HTMLInputElement[] = [];
      const hint = h("div", { class: "muted small hidden", "data-test": "typed-hint" });
      const check = button("Check  ✓", () => submit(), "btn", { "data-test": "check" });
      const submit = () => {
        const values = inputs.map((i) => i.value);
        const empty = inputs.findIndex((i) => !i.value.trim());
        if (empty >= 0) {
          hint.textContent = q.kind === "speaking" ? "Say the phrase with 🎤 or type it first." : inputs.length > 1 ? "Fill in every blank first." : "Type your answer first.";
          hint.classList.remove("hidden");
          inputs[empty].focus();
          return;
        }
        const fb = g.answerText(values);
        if (fb) showFeedback(fb);
      };
      const makeInput = (i: number, code: boolean) => {
        const expectedLen = Math.max(...(q.answers[i] ?? [""]).map((a) => a.length), 3);
        const input = h("input", {
          type: "text", class: code ? "blank code-blank" : "blank", autocomplete: "off", autocapitalize: "off", spellcheck: false,
          "aria-label": `Blank ${i + 1}`, "data-test": `blank-${i}`, dir: code ? "ltr" : "auto",
          style: `width:${Math.min(22, expectedLen + 3)}ch`, maxLength: 120,
          onKeydown: (e: KeyboardEvent) => {
            if (e.key !== "Enter") return;
            e.preventDefault();
            const nextEmpty = inputs.find((x) => !x.value.trim());
            if (nextEmpty && nextEmpty !== input) nextEmpty.focus(); else submit();
          },
          onInput: () => { hint.classList.add("hidden"); input.style.width = `${Math.min(40, Math.max(expectedLen + 3, input.value.length + 2))}ch`; },
        }) as HTMLInputElement;
        inputs.push(input);
        return input;
      };
      if (q.kind === "speaking") {
        const typed = h("input", {
          type: "text", class: "blank speak-input", autocomplete: "off", spellcheck: false, dir: "auto", maxLength: 300,
          placeholder: "Or type what you said", "aria-label": "Your phrase", "data-test": "blank-0",
          onKeydown: (e: KeyboardEvent) => { if (e.key === "Enter") { e.preventDefault(); submit(); } },
          onInput: () => hint.classList.add("hidden"),
        }) as HTMLInputElement;
        inputs.push(typed);
        const status = h("div", { class: "muted small", dir: "auto" });
        const hear = button("🔊 Hear it", () => { void g.speech.speak(q.template, lang, 0.85).then((ok) => { if (!ok) status.textContent = "Audio is not available on this device."; }); }, "btn secondary small", { disabled: !g.speech.canSpeak });
        const mic = button("🎤 Speak", () => {
          mic.disabled = true;
          mic.classList.add("listening");
          status.textContent = "Listening… say the phrase now.";
          void g.speech.listen(lang).then((r) => {
            mic.disabled = false;
            mic.classList.remove("listening");
            if (!panel.isConnected || s.state !== "awaitingAnswer") return;
            if (r.ok) { typed.value = r.text; status.textContent = `I heard: “${r.text}”. Press Check, or try again.`; check.focus(); }
            else status.textContent = r.message;
          });
        }, "btn small mic", { "data-test": "mic", disabled: !g.speech.canListen });
        if (!g.speech.canListen) status.textContent = "Speech recognition is not available here, so type the phrase instead.";
        body.push(h("div", { class: "speak-card" }, h("div", { class: "label" }, "🗣️ Say this"), text("div", q.template, "phrase"),
          h("div", { class: "row" }, hear, mic), status, typed));
      } else {
        const code = q.kind === "code_completion";
        const parts = q.template.split(/_{3,}/);
        const holder = code ? h("pre", { class: "code template", dir: "ltr" }) : h("div", { class: "sentence", dir: "auto" });
        parts.forEach((part, i) => {
          holder.append(document.createTextNode(part));
          if (i < parts.length - 1) holder.append(makeInput(i, code));
        });
        body.push(holder);
      }
      body.push(hint);
      footer.append(h("div", { class: "row end", style: "margin-top:14px" }, check));
      showFeedback = (fb) => {
        inputs.forEach((i) => { i.disabled = true; i.classList.add(fb.correct ? "right" : "wrong"); });
        check.remove();
        hint.classList.add("hidden");
        panel.querySelectorAll<HTMLButtonElement>(".mic").forEach((b) => { b.disabled = true; });
        g.speech.cancelListening();
        finishFeedback(fb, inputs[inputs.length - 1] ?? null);
      };
      g.keyHandler = (code) => {
        if (!g.ui.isTop(panel)) return false;
        if (code === "Escape") { this.openMissionPause(); return true; }
        return false;
      };
      if (!done) requestAnimationFrame(() => { if (q.kind !== "speaking") inputs[0]?.focus(); });
      if (done) { const prev = s.currentAnswer().text ?? []; inputs.forEach((i, k) => { i.value = prev[k] ?? ""; }); }
    }

    panel.append(
      h("div", { class: "top" },
        h("span", { class: `badge ${s.mission.isFinal ? "blue" : "gold"}` }, practice ? (practice.kind === "review" ? "🔁 Revision" : "🎯 Practice") : s.mission.isFinal ? "⭐ Final" : "📜 Mission"),
        dots, h("span", { class: "badge", "data-test": "q-count" }, `${s.index + 1}/${s.count}`),
        canAsk && !done && !s.mission.isFinal ? button("💡 Hint", () => { if (s.state === "awaitingAnswer") g.openTutor("hint"); }, "close hint-btn", { "aria-label": "Ask Lumi for a hint", "data-test": "ask-hint" }) : null,
        button("⏸", () => this.openMissionPause(), "close", { "aria-label": "Pause mission", title: "Pause (Esc)", "data-test": "pause-mission" })),
      h("div", { class: "quiz-meta" },
        h("span", { class: "muted", dir: "auto", style: "font-weight:800" }, s.mission.title),
        skill ? h("span", { class: "badge violet" }, `${skill.icon} ${skill.title}`) : null,
        h("span", { class: "badge green" }, `✓ ${s.correctCount}`)),
      h("div", { class: "bar thin" }, h("i", { style: `width:${Math.round((100 * s.answeredCount) / Math.max(1, s.count))}%` })),
      ...body.filter((b): b is HTMLElement => b !== null), footer);
    if (done) { const fb = s.feedback(); if (fb) showFeedback(fb); }
    return panel;
  }

  /** Quiz ⏸ / Esc / Android back: resume, save and leave, or cancel (with a confirmation). */
  openMissionPause() {
    const g = this.game;
    const s = g.session;
    if (!s || g.mode !== "quiz") return;
    g.speech.stopSpeaking();
    if (g.practice) {
      g.ui.openPanel(g.ui.panel("Practice paused", [
        h("p", { class: "sub" }, "If you stop now, the answers of this round are not counted."),
        h("div", { class: "stack" }, button("▶  Resume", () => g.ui.closePanel(), "btn wide", { autofocus: true, "data-test": "resume-mission" }), button("✖  Stop practice", () => g.closePractice(), "btn danger wide", { "data-test": "stop-practice" })),
      ], { close: false }));
      return;
    }
    g.ui.openPanel(g.ui.panel("Mission paused", [
      text("p", s.mission.title, "sub"),
      h("div", { class: "card" },
        h("div", { class: "row" }, h("b", { style: "flex:1" }, `Question ${s.index + 1} of ${s.count}`), h("span", { class: "badge green" }, `✓ ${s.correctCount} correct`)),
        h("div", { class: "bar gold", style: "margin-top:8px" }, h("i", { style: `width:${Math.round((100 * s.answeredCount) / Math.max(1, s.count))}%` }))),
      h("div", { class: "stack", style: "margin-top:14px" },
        button("▶  Resume", () => g.ui.closePanel(), "btn wide", { autofocus: true, "data-test": "resume-mission" }),
        button("💾  Save & leave", () => g.leaveMission(), "btn secondary wide", { "data-test": "save-leave" }),
        button("✖  Cancel mission", () => g.ui.confirm("Cancel this mission?",
          "Your answers in this attempt will be discarded. Your XP, level, coins, completed missions and achievements are not affected.",
          "Cancel mission", () => g.cancelMission(), true, "Keep playing"), "btn danger wide", { "data-test": "cancel-mission" })),
      h("p", { class: "muted small", style: "margin:12px 0 0" }, "Progress is saved after every answer, so you can also close the game and continue later."),
    ], { close: false }));
  }

  /** Starting a mission while another one is saved: continue the saved one or discard it, never silently. */
  missionConflict(next: Mission) {
    const g = this.game;
    const found = g.savedMission();
    const saved = g.save.activeMission;
    const title = found ? `“${found.mission.title}” (question ${Math.min(found.saved.index + 1, found.saved.questionCount)} of ${found.saved.questionCount})` : "another mission";
    g.ui.openPanel(g.ui.panel("Unfinished mission", [
      h("p", { class: "sub", dir: "auto" }, `You have an unfinished mission: ${title}. Starting “${next.title}” will discard its answers.`),
      h("div", { class: "stack" },
        found ? button(`▶  Continue ${found.mission.title}`, () => { g.ui.closePanel(); g.closeDialogue(); g.resumeMission(); }, "btn wide", { autofocus: true, "data-test": "conflict-continue" }) : null,
        button(`Discard it and start “${next.title}”`, () => { g.ui.closePanel(); if (g.save.activeMission === saved) g.save.activeMission = null; g.startMission(next, true); }, "btn danger wide", { "data-test": "conflict-discard" }),
        button("Not now", () => g.ui.closePanel(), "btn ghost wide", { "data-test": "conflict-cancel" })),
    ], { close: false }));
  }

  /** Main menu → New Game: explains exactly what happens to the current progress before anything is deleted. */
  confirmNewGame() {
    const g = this.game, s = g.save, a = g.auth;
    const level = playerLevel(s);
    const summary = `Level ${level} · ${fmt(s.totalXp)} XP · ${completedMissionCount(s)} missions · ${Object.keys(s.achievements).length} achievements`;
    const email = a.signedIn && !a.isGuest;
    const unsynced = s.pendingSubmissions.length + s.pendingClaims.length;
    const agree = h("input", { type: "checkbox", "data-test": "newgame-agree" }) as HTMLInputElement;
    const start = button("Start a new game", () => {
      start.disabled = true;
      start.textContent = "Starting…";
      void g.newGame();
    }, email ? "btn" : "btn danger", { "data-test": "newgame-confirm", disabled: !email });
    agree.addEventListener("change", () => { start.disabled = !agree.checked; });
    g.ui.openPanel(g.ui.panel("Start a new game?", [
      h("div", { class: "card" }, h("b", null, "Current progress"), h("div", { class: "muted" }, summary)),
      email
        ? h("p", { class: "sub", style: "margin-top:12px" }, `You will be signed out of ${a.email}. Your progress stays safe in that account: sign in again any time to get it back. This device starts fresh as a new guest.`)
        : h("div", null,
          h("p", { class: "error", style: "margin-top:12px" }, "This progress is stored only on this device as a guest. Starting a new game deletes it permanently."),
          a.configured ? h("p", { class: "sub" }, "To keep it, save it with an email first; then you can start a new game safely.") : null,
          h("label", { class: "toggle" }, "I understand that my current progress will be lost", agree)),
      email && unsynced ? h("p", { class: "error" }, `${unsynced} result(s) have not been uploaded yet. Connect to the internet first, or they will be lost.`) : null,
      h("div", { class: "row end", style: "margin-top:14px" },
        button("Keep my game", () => g.ui.closePanel(), "btn secondary", { autofocus: true }),
        !email && a.configured ? button("Save with email first", () => { g.ui.closePanel(); this.openProfile(); }, "btn secondary") : null,
        start),
    ], { close: false }));
  }

  results(s: QuestSession, o: MissionOutcome) {
    const g = this.game;
    const stars = starsFor(o.attempt.correct, o.attempt.total);
    const pct = Math.round((100 * o.attempt.correct) / Math.max(1, o.attempt.total));
    const review = h("div", { class: "review hidden" });
    for (const r of s.review()) {
      review.append(h("div", { class: `item${r.correct ? "" : " bad"}` },
        text("div", r.question.text, ""),
        r.question.kind !== "mcq" && r.text && !r.correct ? h("div", { class: "muted", dir: "auto" }, `Your answer: ${r.text.join("  ·  ")}`) : null,
        h("div", { class: "muted", dir: "auto" }, `${r.correct ? "✅" : "❌"} ${expectedAnswer(r.question)}`),
        h("div", { class: "muted", dir: "auto", style: "font-size:13px" }, r.question.explanation)));
    }
    const unlocks: HTMLElement[] = [];
    for (const r of o.regionsUnlocked) unlocks.push(h("div", { class: "ok" }, `🔓 ${REGIONS[r].name} unlocked!`));
    if (o.levelCompleted) unlocks.push(h("div", { class: "ok" }, "🏁 Level complete!"));
    if (o.adventureCompleted) unlocks.push(h("div", { class: "ok" }, "🏆 Adventure complete!"));
    if (o.levelAfter > o.levelBefore) unlocks.push(h("div", { class: "ok" }, `⬆️ You reached level ${o.levelAfter}!`));
    for (const a of o.achievements) unlocks.push(h("div", { class: "ok" }, `${a.icon} Achievement: ${a.title}`));
    const replayNote = o.attempt.passed && !o.firstPass && o.awarded.xp === 0 ? h("p", { class: "muted" }, "Replays only award XP and coins above your previous best.") : null;
    g.keyHandler = (code) => (code === "Enter" || code === "NumpadEnter" ? (g.closeResults(), true) : code === "Escape");
    return h("div", { class: "panel results", "data-test": "results" },
      h("h1", null, o.attempt.passed ? (o.attempt.perfect ? "Perfect!" : "Mission complete!") : "Almost there!"),
      h("div", { class: "stars" }, ...[0, 1, 2].map((i) => h("span", { class: i < stars ? "" : "off", style: `animation-delay:${0.15 + i * 0.18}s` }, "⭐"))),
      h("div", { class: "score" }, `${o.attempt.correct} / ${o.attempt.total}`),
      h("div", { class: "muted" }, `${pct}% correct · ${s.mission.isFinal ? "70" : "60"}% needed to pass`),
      h("div", { class: "rewards" },
        h("div", { class: "reward" }, h("b", { "data-test": "xp-award" }, `+${fmt(o.awarded.xp)}`), h("small", null, "XP")),
        h("div", { class: "reward" }, h("b", null, `+${fmt(o.awarded.coins)}`), h("small", null, "coins 🪙"))),
      replayNote,
      h("div", { class: "unlock-list" }, ...unlocks),
      button("Review answers", () => review.classList.toggle("hidden"), "btn ghost small"),
      review,
      h("div", { class: "row end", style: "margin-top:16px" },
        o.attempt.passed ? null : button("↻ Retry", () => g.closeResults(true), "btn secondary"),
        button("Continue", () => g.closeResults(), "btn", { autofocus: true, "data-test": "results-continue" })));
  }

  /** After practice or revision: no XP, but every mistake with its explanation. */
  practiceResults(s: QuestSession, run: PracticeRun) {
    const g = this.game, right = s.correctCount, all = right === s.count;
    g.keyHandler = (code) => (code === "Enter" || code === "NumpadEnter" ? (g.closePractice(), true) : code === "Escape");
    return h("div", { class: "panel results", "data-test": "practice-results" }, lumiPortrait(84),
      h("h1", null, all ? "Every one right!" : right * 2 >= s.count ? "Good work!" : "Every try helps!"),
      h("div", { class: "score" }, `${right} / ${s.count}`),
      h("p", { class: "muted" }, run.kind === "review" ? (right ? `${right} question${right === 1 ? "" : "s"} cleared from your list of mistakes.` : "They stay on your list. Read the explanations and try again later.") : "Practice gives no XP. It sharpens your topics and sets the difficulty of the next exercises."),
      h("div", { class: "review" }, ...s.review().map((r) => h("div", { class: `item${r.correct ? "" : " bad"}` }, text("div", r.question.text, ""), h("div", { class: "muted", dir: "auto" }, `${r.correct ? "✅" : "❌"} ${expectedAnswer(r.question)}`), r.correct ? null : h("div", { class: "muted small", dir: "auto" }, r.question.explanation)))),
      h("div", { class: "row end", style: "margin-top:16px" }, button("Continue", () => g.closePractice(), "btn", { autofocus: true, "data-test": "practice-continue" })));
  }

  lumiWorking(message: string, cancel: () => void) {
    const el = h("div", { class: "panel lumi-working", "data-test": "lumi-working" }, lumiPortrait(110), h("b", null, message), h("div", { class: "thinking" }, h("i"), h("i"), h("i")), button("Cancel", () => { cancel(); this.game.ui.closeTop(el); }, "btn ghost small"));
    return el;
  }

  // ------------------------------------------------------------------------------------ panels

  openPause() {
    const g = this.game;
    const saved = g.savedMission();
    g.ui.openPanel(g.ui.panel("Paused", [
      h("div", { class: "stack" },
        button("▶  Resume", () => g.ui.closePanel(), "btn wide", { autofocus: true }),
        saved ? button(`📜  Continue mission: ${saved.mission.title}`, () => { g.ui.closePanel(); g.resumeMission(); }, "btn secondary wide", { "data-test": "pause-resume-mission" }) : null,
        button("🗺️  World map", () => this.openMap(), "btn secondary wide"),
        button("🏮  Ask Lumi, your tutor", () => { g.ui.closePanel(); g.openTutor(); }, "btn secondary wide", { "data-test": "pause-tutor" }),
        button("📊  Learning dashboard", () => g.dashboard.open(), "btn secondary wide", { "data-test": "pause-dashboard" }),
        button("👥  Play together", () => g.together.open(), "btn secondary wide", { "data-test": "pause-together" }),
        button("🧑  Profile & achievements", () => this.openProfile(), "btn secondary wide"),
        button("📖  Adventures", () => this.openLibrary(), "btn secondary wide"),
        button("✨  Create with AI", () => this.openCreator(), "btn secondary wide"),
        button("⚙️  Settings", () => this.openSettings(), "btn secondary wide"),
        button("🏠  Main menu", () => { g.persist(); g.toMenu(); }, "btn ghost wide")),
    ]));
  }

  openMap() {
    const g = this.game;
    const canvas = h("canvas", { class: "map-canvas" });
    const regions = h("div");
    const prog = g.director.progress;
    for (const r of REGIONS) {
      const unlocked = prog.isRegionUnlocked(r.index);
      const levels = prog.levelsInRegion(r.index);
      const block = prog.blockingLevel(r.index);
      const status = unlocked ? (levels.length ? `Levels ${levels.map((l) => l + 1).join(", ")}` : "Bonus area") : block ? `🔒 Complete “${block.title}”` : "🔒 Finish the adventure";
      regions.append(h("div", { class: "region-row" }, h("span", { class: "dot", style: `background:${r.color}` }), h("div", { class: "grow" }, h("b", null, r.name), h("div", { class: "muted", style: "font-size:13px", dir: "auto" }, status)), unlocked ? h("span", { class: "badge green" }, "Open") : h("span", { class: "badge" }, "Sealed")));
    }
    const legend = h("div", { class: "legend" },
      ...(["mission", "final", "locked", "done"] as const).map((k) => h("span", null, h("span", { style: `display:inline-block;width:10px;height:10px;border-radius:50%;background:${MARKER_COLORS[k]};margin-right:5px` }), { mission: "New mission", final: "Final challenge", locked: "Locked", done: "Completed" }[k])),
      h("span", null, "🟧 Treasure"), h("span", null, "⬆ You"));
    g.ui.openPanel(g.ui.panel("World map", [h("div", { class: "grid2" }, h("div", null, canvas, legend), regions)], { wide: true }));
    requestAnimationFrame(() => drawFullMap(canvas, g.mapState()));
  }

  openProfile() {
    const g = this.game, s = g.save, now = new Date();
    const level = playerLevel(s);
    const hero = heroById(s.heroId);
    const daily = challengeFor(now);
    const dv = challengeValue(daily, s.today);
    const claimed = s.claimedRewards.includes(daily.key);
    const ach = h("div", { class: "ach-grid" }, ...ACHIEVEMENTS.map((a) => h("div", { class: `ach${s.achievements[a.id] !== undefined ? "" : " locked"}` }, h("div", { class: "i" }, a.icon), h("b", null, a.title), h("small", null, a.description))));
    const nameInput = h("input", { type: "text", value: s.username, maxLength: 24, "aria-label": "Name" }) as HTMLInputElement;
    this.accountBox = h("div", { class: "card" });
    this.refreshAccount();
    g.ui.openPanel(g.ui.panel("Profile", [
      h("div", { class: "row" },
        h("div", { class: "lvl", style: `width:64px;height:64px;font-size:26px;background:linear-gradient(135deg, ${hero.palette.armour}, ${hero.palette.accent});color:#fff` }, String(level)),
        h("div", { style: "flex:1;min-width:200px" },
          h("div", { class: "row field" }, nameInput, button("Save", () => { s.username = nameInput.value.trim().slice(0, 24) || s.username; g.sync.markProfileDirty(); g.persist(); g.sync.request(); g.ui.toast("Name saved", "✅"); }, "btn small")),
          h("div", { class: "muted", style: "margin-top:6px;font-weight:800" }, `${hero.name}, ${hero.title} · Level ${level}`),
          h("div", { class: "bar gold", style: "margin-top:6px" }, h("i", { style: `width:${(100 * (s.totalXp - cumulativeXpForLevel(level))) / xpToNextLevel(level)}%` })))),
      h("div", { class: "stats", style: "margin-top:14px" },
        stat(fmt(s.totalXp), "Total XP"), stat(fmt(s.coins), "Coins 🪙"), stat(String(visibleStreak(s, now)), "Streak 🔥"), stat(String(s.bestStreak), "Best streak"),
        stat(String(completedMissionCount(s)), "Missions"), stat(fmt(s.totalCorrect), "Correct answers"), stat(String(s.completedAdventures.length), "Adventures done"), stat(String(s.adventuresCreated), "Created with AI")),
      h("h2", null, "Daily challenge"),
      h("div", { class: "card" }, h("b", null, daily.title), h("div", { class: "bar gold", style: "margin:8px 0" }, h("i", { style: `width:${Math.min(100, (100 * dv) / daily.target)}%` })),
        h("div", { class: "row" }, h("span", { class: "muted", style: "flex:1" }, claimed ? "Reward claimed ✓ — come back tomorrow!" : `${Math.min(dv, daily.target)}/${daily.target} · Reward: ${daily.rewardXp} XP + ${daily.rewardCoins} coins`),
          !claimed && dv >= daily.target ? button("Claim", () => { g.claimDaily(); g.ui.closePanel(); this.openProfile(); }, "btn small green") : null)),
      h("h2", null, `Achievements (${Object.keys(s.achievements).length}/${ACHIEVEMENTS.length})`), ach,
      h("h2", null, "Account & cloud save"), this.accountBox,
    ], { wide: true }));
  }

  /** Re-renders the account card (auth state / sync status) if it is on screen. */
  refreshAccount() {
    const box = this.accountBox;
    if (!box || !box.isConnected) return;
    const g = this.game, a = g.auth;
    clear(box);
    if (!a.configured) { box.append(h("p", { class: "muted" }, "Online features are not configured in this build. Everything is saved on this device.")); return; }
    const syncText = { offline: "Offline — progress is saved on this device", syncing: "Syncing…", synced: `Synced ✓${g.sync.lastSync ? ` at ${new Date(g.sync.lastSync).toLocaleTimeString()}` : ""}`, error: `Sync problem: ${g.sync.lastError || "unknown"} (will retry)` }[g.sync.status];
    box.append(h("div", { class: "row" }, h("b", { style: "flex:1" }, !a.signedIn ? "Not signed in" : a.isGuest ? "Guest account" : a.email), h("span", { class: "badge" }, syncText)));
    const msg = h("div");
    const email = h("input", { type: "email", placeholder: "Email", autocomplete: "email" }) as HTMLInputElement;
    const pass = h("input", { type: "password", placeholder: "Password (6+ characters)", autocomplete: "current-password" }) as HTMLInputElement;
    const run = async (f: () => Promise<{ ok: boolean; message: string }>) => {
      msg.className = "muted"; msg.textContent = "Please wait…";
      const r = await f();
      msg.className = r.ok ? "ok" : "error"; msg.textContent = r.message || (r.ok ? "Done." : "Failed.");
      if (r.ok) g.sync.request();
    };
    if (!a.signedIn || a.isGuest) {
      box.append(h("p", { class: "muted", style: "margin:8px 0" }, a.isGuest ? "Add an email to keep your progress safe and play on other devices. Your progress is kept." : "Sign in to sync your progress."),
        h("div", { class: "grid2 field" }, email, pass),
        h("div", { class: "row", style: "margin-top:10px" },
          a.isGuest ? button("Save progress with email", () => run(() => a.upgradeGuest(email.value, pass.value)), "btn small") : button("Create account", () => run(() => a.signUp(email.value, pass.value, g.save.username)), "btn small"),
          button("Sign in", () => run(() => a.signIn(email.value, pass.value)), "btn small secondary"),
          !a.signedIn ? button("Play as guest", () => run(() => a.signInAsGuest()), "btn small ghost") : null),
        msg);
    } else {
      box.append(h("div", { class: "row", style: "margin-top:10px" }, button("Sync now", () => g.sync.request(), "btn small secondary"), button("Sign out", () => { void a.signOut(); }, "btn small ghost")));
    }
  }

  openLibrary() {
    const g = this.game;
    const list = h("div", { class: "stack" });
    for (const adv of g.library.list()) {
      const p = new AdventureProgress(adv, progressFor(g.save, adv.id), REGION_COUNT);
      const active = adv.id === g.adventure.id;
      list.append(h("div", { class: "card adv" },
        h("div", { class: "title" }, h("b", { dir: "auto" }, adv.title), active ? h("span", { class: "badge gold" }, "Active") : adv.source === "starter" ? h("span", { class: "badge" }, "Built-in") : h("span", { class: "badge blue" }, "AI")),
        h("div", { class: "muted", dir: "auto" }, `${adv.subject} · ${adv.levels.length} levels · ${totalMissions(adv)} missions · ${totalQuestions(adv)} questions · ${adv.language}`),
        modeBadges(adv),
        h("div", { class: "bar" }, h("i", { style: `width:${Math.round(p.completionRatio * 100)}%` })),
        h("div", { class: "row" },
          h("span", { class: "muted", style: "flex:1;font-weight:800" }, p.isComplete ? "Completed 🏆" : `${Math.round(p.completionRatio * 100)}% complete`),
          button("Details", () => this.openPreview(adv.id, false), "btn small ghost"),
          adv.source !== "starter" ? button("Delete", () => g.ui.confirm("Delete adventure?", `“${adv.title}” and its progress will be removed from this device and your account.`, "Delete", () => { g.deleteAdventure(adv.id); g.ui.closePanel(); this.openLibrary(); }, true), "btn small danger") : null,
          active ? null : button("Play", () => { g.activateAdventure(adv.id); g.ui.closeAllPanels(); if (g.mode === "menu") g.play(); }, "btn small", { "data-test": `play-${adv.id}` }))));
    }
    g.ui.openPanel(g.ui.panel("Adventures", [
      h("p", { class: "sub" }, "Your adventures. Missions, NPCs and barriers follow the active one."),
      button("✨  Create a new adventure with AI", () => this.openCreator(), "btn wide"),
      h("div", { style: "height:12px" }), list,
    ], { wide: true }));
  }

  openPreview(id: string, fresh: boolean) {
    const g = this.game;
    const adv = g.library.get(id);
    if (!adv) return;
    const levels = h("div", { class: "stack" }, ...adv.levels.map((l, i) => h("div", { class: "card" },
      h("b", { dir: "auto" }, `Level ${i + 1}: ${l.title}`), h("span", { class: "muted", style: "float:right" }, REGIONS[Math.min(i, REGION_COUNT - 1)] ? "" : ""),
      h("div", { class: "muted", dir: "auto" }, l.description),
      h("div", { class: "row", style: "margin-top:6px" }, ...l.topics.slice(0, 6).map((t) => h("span", { class: "badge", dir: "auto" }, t))))));
    g.ui.openPanel(g.ui.panel(fresh ? "Your adventure is ready!" : "Adventure", [
      text("h2", adv.title, ""),
      text("p", adv.description, "sub"),
      modeBadges(adv),
      adv.learningObjectives.length ? h("div", { class: "card" }, h("b", null, "You will learn to:"), h("ul", null, ...adv.learningObjectives.map((o) => h("li", { dir: "auto" }, o)))) : null,
      h("h2", null, `${adv.levels.length} levels · ${totalQuestions(adv)} questions`), levels,
      h("div", { class: "row end", style: "margin-top:14px" },
        button(fresh ? "Later" : "Close", () => g.ui.closePanel(), "btn secondary"),
        adv.id === g.adventure.id ? null : button("▶  Start this adventure", () => { g.activateAdventure(adv.id); g.ui.closeAllPanels(); if (g.mode === "menu") g.play(); }, "btn", { "data-test": "start-adventure" })),
    ], { wide: true }), { replace: fresh });
  }

  /** From the dashboard: a new adventure on a subject at the difficulty the player is ready for. */
  openCreatorFor(subject: string, difficulty: AdventureRequest["difficulty"]) {
    const d = detectCategory(subject);
    this.openCreator({ ...defaultRequest(), subject, difficulty, category: d.category, modes: defaultModes(d.category), targetLanguage: autoTarget(subject, d.category) });
  }

  openCreator(prefill: AdventureRequest = defaultRequest()) {
    const g = this.game;
    const r: AdventureRequest = { ...prefill, modes: [...prefill.modes] };
    // The category follows the subject until the player picks one by hand.
    let manualCategory = prefill.subject.trim() !== "" && prefill.category !== detectCategory(prefill.subject).category;
    // The language field follows the subject until the player edits it.
    let targetEdited = prefill.targetLanguage.trim() !== "" && prefill.targetLanguage !== autoTarget(prefill.subject, prefill.category);
    const err = h("div", { class: "error hidden", "data-test": "creator-error" });
    const sel = (label: string, key: keyof AdventureRequest, options: { v: string; l: string }[]) =>
      h("label", { class: "field" }, label, h("select", { onChange: (e: Event) => { (r as unknown as Record<string, unknown>)[key] = (e.target as HTMLSelectElement).value; } },
        ...options.map((o) => h("option", { value: o.v, selected: String(r[key]) === o.v }, o.l))));
    const num = (label: string, key: "levelCount" | "missionsPerLevel" | "questionsPerMission" | "finalQuestions", [min, max]: readonly [number, number]) =>
      h("label", { class: "field" }, `${label} (${min}–${max})`, h("input", { type: "number", min, max, value: String(r[key]), inputMode: "numeric", onInput: (e: Event) => { r[key] = Number((e.target as HTMLInputElement).value); } }));

    const subject = h("input", { type: "text", maxLength: 120, placeholder: "e.g. Python, French, The Solar System…", value: r.subject, autofocus: true, "data-test": "subject",
      onInput: () => { r.subject = subject.value; detect(); } }) as HTMLInputElement;
    // Difficulty follows the player's results on this subject until they choose one themselves.
    const advice = h("div", { class: "muted small hidden", "data-test": "difficulty-advice" });
    const difficulty = sel("Difficulty", "difficulty", DIFFICULTIES.map((v) => ({ v, l: v })));
    const difficultySelect = difficulty.querySelector("select") as HTMLSelectElement;
    let difficultyChosen = prefill.subject.trim() !== "";
    difficultySelect.addEventListener("change", () => { difficultyChosen = true; });
    const advise = () => {
      const level = subjectLevel(g.learning.loadCache(), r.subject);
      advice.classList.toggle("hidden", level === null);
      if (level === null) return;
      const d = adventureDifficulty(level);
      advice.textContent = `Your results in ${r.subject.trim()} are at ${levelName(level)} level, so ${d} fits you.`;
      if (!difficultyChosen) { r.difficulty = d; difficultySelect.value = d; }
    };
    const chips = h("div", { class: "chips" }, ...QUICK_PICKS.map((name) => button(name, () => { subject.value = name; r.subject = name; manualCategory = false; detect(); }, "chip", { "data-test": `pick-${name}` })));
    const detected = h("div", { class: "detected", "data-test": "detected" });
    const segs = (["general", "programming", "language"] as Category[]).map((c) =>
      button(CATEGORY_LABEL[c], () => { manualCategory = true; setCategory(c); }, "seg-btn", { "data-test": `cat-${c}`, role: "radio" }));
    const target = h("input", { type: "text", maxLength: 40, value: r.targetLanguage, "data-test": "target-language", placeholder: "e.g. Python or French",
      onInput: () => { r.targetLanguage = target.value; targetEdited = target.value.trim() !== ""; } }) as HTMLInputElement;
    const targetField = h("label", { class: "field" }, "", target);
    const modeTitle = h("h2", { style: "margin:4px 0 2px" });
    const modeSub = h("p", { class: "muted small", style: "margin:0 0 8px" });
    const modeGrid = h("div", { class: "mode-grid", role: "group" });
    const modeBox = h("div", { class: "mode-box", "data-test": "modes" }, modeTitle, modeSub, modeGrid);
    const notes = h("textarea", { rows: 2, maxLength: 300, placeholder: "Optional: focus areas, age group, exam…", onInput: (e: Event) => { r.notes = (e.target as HTMLTextAreaElement).value; } }, r.notes);
    const levels = KNOWLEDGE_LEVELS.map((v) => ({ v, l: v }));

    const modeCard = (icon: string, title: string, desc: string, on: boolean, click: () => void, test: string) =>
      h("button", { type: "button", class: `mode-card${on ? " sel" : ""}`, "aria-pressed": String(on), "data-test": test, onClick: (e: Event) => { e.stopPropagation(); click(); } },
        h("span", { class: "mi" }, icon), h("b", null, title), h("small", null, desc), h("span", { class: "tick" }, on ? "✓" : ""));

    const renderModes = () => {
      clear(modeGrid);
      segs.forEach((b, i) => { const on = (["general", "programming", "language"] as Category[])[i] === r.category; b.classList.toggle("sel", on); b.setAttribute("aria-checked", String(on)); });
      modeBox.classList.toggle("hidden", r.category === "general");
      targetField.classList.toggle("hidden", r.category === "general");
      targetField.firstChild!.textContent = r.category === "programming" ? "Programming language" : "Language you are learning";
      if (r.category === "programming") {
        modeTitle.textContent = "What do you want to practice?";
        modeSub.textContent = "Choose one option.";
        const choice = r.modes.length === 2 ? "both" : r.modes[0];
        const set = (m: ModeId[]) => { r.modes = m; renderModes(); };
        modeGrid.append(
          modeCard(MODES.mcq.icon, "MCQ", MODES.mcq.description, choice === "mcq", () => set(["mcq"]), "mode-mcq"),
          modeCard(MODES.code.icon, "Complete the Code", MODES.code.description, choice === "code", () => set(["code"]), "mode-code"),
          modeCard("⚡", "Both", "A mix of multiple-choice questions and code to complete.", choice === "both", () => set(["mcq", "code"]), "mode-both"));
      } else if (r.category === "language") {
        modeTitle.textContent = "What do you want to learn?";
        modeSub.textContent = "Pick one or more skills.";
        const all = modesFor("language");
        for (const id of all) {
          const m = MODES[id], on = r.modes.includes(id);
          modeGrid.append(modeCard(m.icon, m.title, m.description, on, () => {
            r.modes = on ? r.modes.filter((x) => x !== id) : all.filter((x) => x === id || r.modes.includes(x));
            renderModes();
          }, `mode-${id}`));
        }
        const everything = all.every((id) => r.modes.includes(id));
        modeGrid.append(modeCard("🌟", "All skills", "Every skill, mixed through the adventure.", everything, () => { r.modes = everything ? [] : [...all]; renderModes(); }, "mode-all"));
      }
      err.classList.add("hidden");
    };

    const setCategory = (c: Category) => {
      if (c !== r.category) r.modes = defaultModes(c);
      r.category = c;
      syncTarget();
      showDetected();
      renderModes();
    };

    const showDetected = () => {
      const d = detectCategory(r.subject);
      detected.textContent = !r.subject.trim() ? "Type a subject or pick one below."
        : manualCategory ? `Kind of subject: ${CATEGORY_LABEL[r.category]} (chosen by you)`
          : d.language ? `Detected: ${d.category === "programming" ? "💻 programming language" : "🗣️ language"} · ${d.language.name}` : "Detected: 📚 general topic (multiple-choice questions)";
    };

    const syncTarget = () => {
      if (r.category === "general") r.targetLanguage = "";
      else if (!targetEdited) r.targetLanguage = autoTarget(r.subject, r.category);
      target.value = r.targetLanguage;
    };

    const detect = () => {
      advise();
      if (!manualCategory) setCategory(detectCategory(r.subject).category);
      else { syncTarget(); showDetected(); }
    };

    const submit = () => {
      const errors = validateRequest(r);
      if (errors.length) { err.textContent = errors.join("\n"); err.classList.remove("hidden"); err.scrollIntoView({ block: "nearest" }); return; }
      this.openGenerating({ ...r, modes: [...r.modes] });
    };
    g.ui.openPanel(g.ui.panel("✨ AI World Creator", [
      h("p", { class: "sub" }, "Describe what you want to learn. The AI designs levels, missions, characters and exercises — then the world fills with them."),
      h("div", { class: "stack" },
        h("label", { class: "field" }, "Subject", subject),
        chips,
        h("div", { class: "card cat-card" }, detected, h("div", { class: "seg", role: "radiogroup", "aria-label": "Kind of subject" }, ...segs)),
        targetField,
        modeBox,
        h("div", { class: "grid2" }, sel("I know", "currentLevel", levels), sel("I want to reach", "targetLevel", levels)),
        h("div", { class: "grid2" }, sel("Explanations language", "language", LANGUAGES.map((l) => ({ v: l.code, l: l.label }))), difficulty),
        advice,
        h("div", { class: "grid2" }, num("Levels", "levelCount", REQUEST_LIMITS.levels), num("Missions per level", "missionsPerLevel", REQUEST_LIMITS.missions)),
        h("div", { class: "grid2" }, num("Questions per mission", "questionsPerMission", REQUEST_LIMITS.questions), num("Final challenge questions", "finalQuestions", REQUEST_LIMITS.finalQuestions)),
        h("label", { class: "field" }, "Notes", notes),
        err,
        h("p", { class: "muted", style: "font-size:13px;margin:0" }, "Generated content is checked automatically (right kinds of exercises, one correct answer, an explanation each, no repeats of questions you already answered) but AI can still make mistakes."),
        button("✨  Generate adventure", submit, "btn wide", { "data-test": "generate" })),
    ]));
    if (prefill.subject.trim() && !prefill.modes.length && prefill.category === "general") detect();
    showDetected();
    renderModes();
    advise();
  }

  openGenerating(request: AdventureRequest) {
    const g = this.game;
    const bar = h("i", { style: "width:2%" });
    const stage = h("b", null, "Starting…");
    const detail = h("div", { class: "muted", dir: "auto" });
    const err = h("div", { class: "error hidden", "data-test": "gen-error" });
    const actions = h("div", { class: "row end", style: "margin-top:16px" });
    const cancel = button("Cancel", () => { g.cancelGeneration(); g.ui.closePanel(); }, "btn secondary");
    actions.append(cancel);
    g.ui.openPanel(g.ui.panel("Creating your world", [
      h("div", { class: "card" }, stage, h("div", { class: "bar gold", style: "margin:10px 0" }, bar), detail),
      h("p", { class: "muted", style: "font-size:13px" }, "This usually takes 30–90 seconds. You can keep this screen open; the adventure is saved to your account when it's done."),
      err, actions,
    ], { close: false }), { closable: false });
    g.generate(request, (p) => { bar.style.width = `${Math.round(p.ratio * 100)}%`; stage.textContent = p.stage; detail.textContent = p.detail; })
      .then((adv) => { g.audio.chime("unlock"); this.openPreview(adv.id, true); })
      .catch((e: unknown) => {
        if (e instanceof GenerationError && e.code === "cancelled") return;
        const ge = e instanceof GenerationError ? e : new GenerationError(String((e as Error)?.message ?? e), true);
        err.textContent = ge.message;
        err.classList.remove("hidden");
        stage.textContent = "Something went wrong";
        actions.replaceChildren(button("Back", () => { g.ui.closePanel(); }, "btn secondary"),
          button("Edit request", () => { g.ui.closePanel(); g.ui.closePanel(); this.openCreator(request); }, "btn secondary"));
        if (ge.retryable) actions.append(button("↻ Try again", () => { g.ui.closePanel(); this.openGenerating(request); }, "btn", { "data-test": "retry" }));
      });
  }

  openSettings() {
    const g = this.game, s = g.save.settings;
    const range = (label: string, key: "music" | "sfx" | "camSensitivity", min: number, max: number, step: number) =>
      h("label", { class: "field" }, label, h("input", { type: "range", min, max, step, value: String(s[key]), onInput: (e: Event) => g.applySettings({ [key]: Number((e.target as HTMLInputElement).value) }) }));
    const toggle = (label: string, key: "invertY" | "showFps") =>
      h("label", { class: "toggle" }, label, h("input", { type: "checkbox", checked: s[key], onChange: (e: Event) => g.applySettings({ [key]: (e.target as HTMLInputElement).checked }) }));
    g.ui.openPanel(g.ui.panel("Settings", [
      h("div", { class: "stack" },
        h("label", { class: "field" }, "Graphics quality", h("select", { "data-test": "quality", onChange: (e: Event) => g.applySettings({ quality: (e.target as HTMLSelectElement).value as typeof s.quality }) },
          ...(["auto", "low", "medium", "high"] as const).map((q) => h("option", { value: q, selected: s.quality === q }, q === "auto" ? `Auto (${g.renderer.tier})` : q[0].toUpperCase() + q.slice(1))))),
        range("Music volume", "music", 0, 1, 0.05), range("Sound effects volume", "sfx", 0, 1, 0.05), range("Camera sensitivity", "camSensitivity", 0.4, 2, 0.1),
        toggle("Invert camera Y axis", "invertY"), toggle("Show FPS / performance", "showFps"),
        h("h2", null, "Controls"), this.controlsTable(),
        h("h2", null, "About"),
        h("p", { class: "muted" }, "KNOWVERSE — an educational open-world adventure. 3D models and sounds by Kenney (kenney.nl, CC0). Fonts: Nunito & Cairo (SIL OFL). Engine: Three.js (MIT)."),
        h("div", { class: "row" }, button("Reset local data", () => g.ui.confirm("Reset local data?", "This deletes the progress and adventures stored on this device. If you are signed in, your cloud progress downloads again.", "Reset", () => g.resetLocalData(), true), "btn small danger"))),
    ]));
  }

  private controlsTable() {
    return h("div", { class: "tips" },
      h("kbd", null, "W A S D / ←↑↓→"), h("span", null, "Move (left thumb on touch screens)"),
      h("kbd", null, "Shift"), h("span", null, "Sprint (push the joystick fully)"),
      h("kbd", null, "Space"), h("span", null, "Jump"),
      h("kbd", null, "E / Enter"), h("span", null, "Talk / open"),
      h("kbd", null, "Mouse drag"), h("span", null, "Rotate camera (right thumb on touch)"),
      h("kbd", null, "Wheel / pinch"), h("span", null, "Zoom"),
      h("kbd", null, "1–4"), h("span", null, "Answer a question"),
      h("kbd", null, "M · P · L · Esc"), h("span", null, "Map · Profile · Adventures · Menu"),
      h("kbd", null, "T · F · B"), h("span", null, "Tutor · Friends · Dashboard"));
  }

  openTutorial(onDone: () => void) {
    const g = this.game;
    const touch = g.input.touchMode || matchMedia("(pointer: coarse)").matches;
    g.ui.openPanel(g.ui.panel("Welcome, explorer!", [
      h("p", { class: "sub" }, "Lumenor's regions are sealed by magic barriers. Learn from its people to open them."),
      touch ? h("div", { class: "tips" },
        h("kbd", null, "Left thumb"), h("span", null, "Move — push fully to run"),
        h("kbd", null, "Right thumb"), h("span", null, "Look around · pinch to zoom"),
        h("kbd", null, "⤒"), h("span", null, "Jump"),
        h("kbd", null, "💬"), h("span", null, "Talk when you are close to someone"))
        : this.controlsTable(),
      h("div", { class: "card", style: "margin-top:14px" }, h("b", null, "Your goal"), h("p", { class: "muted", style: "margin:6px 0 0" }, "Find characters with a golden ! and complete their missions. Pass every mission of a level, then the Guardian's final challenge, to open the next region.")),
      h("div", { class: "row end", style: "margin-top:14px" }, button("Let's go!", () => g.ui.closePanel(), "btn", { autofocus: true, "data-test": "tutorial-ok" })),
    ], { close: false }), { onClose: onDone });
  }
}

const CATEGORY_LABEL: Record<Category, string> = { general: "📚 Topic", programming: "💻 Programming", language: "🗣️ Language" };

/** The language being learned, as guessed from the subject ("Learn French grammar" → "French"). */
function autoTarget(subject: string, category: Category): string {
  if (category === "general") return "";
  const d = detectCategory(subject);
  return d.language && d.category === category ? d.language.name : subject.trim().slice(0, 40);
}

/** "💻 Python · 🔘 MCQ · 🧩 Complete the Code" badges for an adventure (nothing for general topics). */
function modeBadges(adv: Adventure): HTMLElement | null {
  if (adv.category === "general" || !adv.modes.length) return null;
  return h("div", { class: "row", style: "gap:6px" },
    h("span", { class: "badge blue", dir: "auto" }, `${CATEGORY_LABEL[adv.category].split(" ")[0]} ${adv.targetLanguage || adv.subject}`),
    ...adv.modes.map((m) => MODES[m as ModeId]).filter(Boolean).map((m) => h("span", { class: "badge violet" }, `${m.icon} ${m.title}`)));
}

function stat(value: string, label: string) { return h("div", { class: "stat" }, h("b", null, value), h("small", null, label)); }
