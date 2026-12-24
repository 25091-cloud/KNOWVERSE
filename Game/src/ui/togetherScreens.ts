// Multiplayer screens: friends, requests, invitations, the room (lobby), co-op missions, quiz battles and results.
import type { Game } from "../game/game";
import type { FoundPlayer, Relation, Social } from "../backend/multiplayer";
import { heroById } from "../actors/heroes";
import { QUICK_MESSAGES, ranking, screenKey, type Match, type MatchMode, type MatchPlayer, type PlayerCard } from "../core/match";
import { ACHIEVEMENTS } from "../core/learning";
import { button, clear, h, text } from "./dom";
import { questionCard, type QuestionCard } from "./questionCard";

const MODE_INFO: Record<MatchMode, { icon: string; title: string; text: string }> = {
  coop: { icon: "🤝", title: "Team mission", text: "2 to 4 players. Everyone gets a different question and holds a clue for a teammate. At the council you must agree on one answer." },
  battle: { icon: "⚔️", title: "Quiz battle", text: "2 to 8 players. The same questions for everyone. Right and fast answers score most." },
};

export class TogetherScreens {
  private screen = "";
  /** The open match panel and how to refresh it without rebuilding it. */
  private live: { el: HTMLElement; update: (m: Match) => void } | null = null;
  private hub: { el: HTMLElement; render: () => void } | null = null;
  private clock: ReturnType<typeof setInterval> | undefined;
  constructor(private readonly game: Game) {}

  private get mp() { return this.game.multiplayer; }

  private avatar(p: PlayerCard, online?: boolean) {
    const hero = heroById(p.avatar);
    return h("span", { class: "face", style: `background:linear-gradient(135deg, ${hero.palette.armour}, ${hero.palette.accent})` }, (p.username[0] ?? "?").toUpperCase(),
      online === undefined ? null : h("i", { class: online ? "on" : "", title: online ? "Online" : "Offline" }));
  }

  /** Runs a server action from a button: disabled while it runs, a message when it fails. */
  private act(label: string | HTMLElement, f: () => Promise<unknown>, cls = "btn small", attrs: Record<string, unknown> = {}) {
    const b = button(label, () => {
      b.disabled = true;
      void f().catch((e: Error) => this.game.ui.toast(e.message, "⚠️")).finally(() => { b.disabled = attrs.disabled === true; });
    }, cls, attrs);
    return b;
  }

  // ---------------------------------------------------------------- hub: play together + friends

  open(tab: "play" | "friends" = "play") {
    const g = this.game;
    if (this.mp.match) { this.openMatch(); return; }
    let current = tab, found: FoundPlayer[] | null = null, query = "", mode: MatchMode = "coop";
    const body = h("div", { class: "stack" }), tabs = h("div", { class: "seg two", role: "tablist" });
    const panel = g.ui.panel("Play together", [tabs, body], { wide: true });
    panel.dataset.test = "together";

    const play = (s: Social) => {
      const list = g.library.list(), select = h("select", { "data-test": "match-adventure" }, ...list.map((a) => h("option", { value: a.id, selected: a.id === g.adventure.id }, a.title))) as HTMLSelectElement;
      const cards = h("div", { class: "mode-grid two" });
      const drawModes = () => { clear(cards); for (const id of ["coop", "battle"] as MatchMode[]) { const i = MODE_INFO[id]; cards.append(h("button", { type: "button", class: `mode-card${mode === id ? " sel" : ""}`, "aria-pressed": String(mode === id), "data-test": `match-${id}`, onClick: () => { mode = id; drawModes(); } }, h("span", { class: "mi" }, i.icon), h("b", null, i.title), h("small", null, i.text), h("span", { class: "tick" }, mode === id ? "✓" : ""))); } };
      drawModes();
      const code = h("input", { type: "text", maxLength: 9, placeholder: "ABC-DEF", autocapitalize: "characters", autocomplete: "off", spellcheck: false, "aria-label": "Room code", "data-test": "join-code",
        onKeydown: (e: KeyboardEvent) => { e.stopPropagation(); if (e.key === "Enter") join.click(); } }) as HTMLInputElement;
      const join = this.act("Join", async () => { await this.mp.join(code.value); this.openMatch(); }, "btn", { "data-test": "join" });
      return [
        ...s.invites.map((i) => h("div", { class: "card row invite", "data-test": "invite" }, this.avatar(i.from), h("div", { class: "grow" }, h("b", { dir: "auto" }, `${i.from.username} invites you`), h("div", { class: "muted small", dir: "auto" }, `${MODE_INFO[i.mode].title} · ${i.title}`)),
          this.act("Decline", () => this.mp.declineInvite(i.session), "btn small ghost"), this.act("Join", async () => { await this.mp.acceptInvite(i.session); this.openMatch(); }, "btn small green", { "data-test": "accept-invite" }))),
        h("h2", { style: "margin:8px 0 0" }, "Open a room"), cards, h("label", { class: "field" }, "Adventure", select),
        this.act("Open room", async () => { await this.mp.create(mode, select.value, 7); this.openMatch(); }, "btn wide", { "data-test": "create-room" }),
        h("h2", { style: "margin:8px 0 0" }, "Join with a code"), h("div", { class: "row field join-row" }, code, join),
      ];
    };

    const friends = (s: Social) => {
      const results = h("div", { class: "stack", "data-test": "search-results" });
      const relationButton = (p: FoundPlayer) => p.relation === "friends" ? h("span", { class: "badge green" }, "Friends") : p.relation === "outgoing" ? h("span", { class: "badge" }, "Request sent")
        : this.act(p.relation === "incoming" ? "Accept" : "Add friend", async () => { p.relation = await this.mp.requestFriend(p.id) as Relation; drawResults(); }, "btn small", { "data-test": "add-friend" });
      const drawResults = () => {
        clear(results);
        if (found && !found.length) results.append(h("p", { class: "muted", style: "margin:0" }, "Nobody found. Ask your friend for their player code."));
        for (const p of found ?? []) results.append(this.row(p, undefined, relationButton(p)));
      };
      const input = h("input", { type: "text", maxLength: 24, placeholder: "Player code or name", value: query, "aria-label": "Search for a player", "data-test": "friend-search",
        onKeydown: (e: KeyboardEvent) => { e.stopPropagation(); if (e.key === "Enter") search.click(); }, onInput: () => { query = input.value; } }) as HTMLInputElement;
      const search = this.act("Search", async () => {
        if (query.trim().length < 3) { g.ui.toast("Type at least 3 letters.", "🔎"); return; }
        found = await this.mp.search(query);
        drawResults();
      }, "btn", { "data-test": "search" });
      drawResults();
      return [
        h("div", { class: "card row" }, h("div", { class: "grow" }, h("div", { class: "muted small" }, "Your player code"), h("b", { class: "code-big small-code", "data-test": "my-code" }, s.me.code)), button("Copy", () => this.copy(s.me.code, "Player code copied"), "btn small secondary")),
        ...(s.incoming.length ? [h("h2", { style: "margin:6px 0 0" }, "Friend requests"), ...s.incoming.map((p) => this.row(p, undefined, this.act("Decline", () => this.mp.respondFriend(p.id, false), "btn small ghost"), this.act("Accept", () => this.mp.respondFriend(p.id, true), "btn small green", { "data-test": "accept-friend" })))] : []),
        h("h2", { style: "margin:6px 0 0" }, "Find a friend"), h("div", { class: "row field join-row" }, input, search), results,
        h("h2", { style: "margin:6px 0 0" }, `Friends (${s.friends.length})`),
        ...(s.friends.length ? s.friends.map((p) => this.row(p, p.online)) : [h("p", { class: "muted", style: "margin:0" }, "No friends yet. Share your player code, or search for a name.")]),
        ...(s.outgoing.length ? [h("p", { class: "muted small", style: "margin:0", dir: "auto" }, `Waiting for an answer: ${s.outgoing.map((p) => p.username).join(", ")}`)] : []),
        h("label", { class: "toggle" }, h("span", null, "Others can find me by name", h("div", { class: "muted small" }, "Your code always works. Players see only your name, hero, level, achievements and totals.")),
          h("input", { type: "checkbox", checked: s.me.discoverable, "data-test": "discoverable", onChange: (e: Event) => { const box = e.target as HTMLInputElement; void this.mp.setDiscoverable(box.checked).catch((err: Error) => { box.checked = !box.checked; g.ui.toast(err.message, "⚠️"); }); } })),
      ];
    };

    const render = () => {
      const s = this.mp.social, n = (s?.incoming.length ?? 0);
      // Typing is never interrupted by an update from the server.
      if (body.contains(document.activeElement) && document.activeElement instanceof HTMLInputElement && document.activeElement.type === "text" && document.activeElement.value) return;
      tabs.replaceChildren(...([["play", "🎮 Play"], ["friends", `👥 Friends${n ? ` (${n})` : ""}`]] as const).map(([id, label]) => button(label, () => { current = id; render(); }, `seg-btn${current === id ? " sel" : ""}`, { "data-test": `tab-${id}`, role: "tab", "aria-selected": String(current === id) })));
      if (!s) return;
      clear(body).append(...(current === "play" ? play(s) : friends(s)));
    };
    body.append(h("p", { class: "muted" }, "Connecting…"));
    this.hub = { el: panel, render };
    render();
    g.ui.openPanel(panel);
    void (async () => {
      try {
        if (!(await g.ensureOnline())) throw new Error("No connection to the server. Multiplayer needs the internet.");
        await this.mp.start();
        await this.mp.refreshSocial();
        render();
      } catch (e) { if (panel.isConnected && !this.mp.social) clear(body).append(h("div", { class: "error", "data-test": "together-error" }, (e as Error).message)); }
    })();
  }

  private row(p: PlayerCard, online: boolean | undefined, ...actions: (HTMLElement | null)[]) {
    return h("div", { class: "card row player-row", "data-test": `player-${p.username}` }, button(this.avatar(p, online), () => this.profile(p), "face-btn", { "aria-label": `Profile of ${p.username}` }),
      h("div", { class: "grow" }, h("b", { dir: "auto" }, p.username), h("div", { class: "muted small" }, `Level ${p.level}${online === undefined ? "" : online ? " · Online" : " · Offline"}`)), ...actions);
  }

  private profile(p: PlayerCard) {
    const g = this.game, body = h("div", null, h("p", { class: "muted" }, "Loading…"));
    g.ui.openPanel(g.ui.panel("Player profile", [h("div", { class: "row" }, this.avatar(p), h("div", { class: "grow" }, h("b", { style: "font-size:20px", dir: "auto" }, p.username), h("div", { class: "muted" }, `${heroById(p.avatar).name}, ${heroById(p.avatar).title} · Level ${p.level}`))), body]));
    void this.mp.profile(p.id).then((x) => {
      const got = ACHIEVEMENTS.filter((a) => x.achievements.includes(a.id));
      clear(body).append(h("div", { class: "stats", style: "margin-top:14px" }, ...([["Missions passed", x.missions], ["Battles won", x.wins], ["Achievements", got.length], ["Playing since", x.since]] as const).map(([l, v]) => h("div", { class: "stat" }, h("small", null, l), h("b", null, String(v))))),
        got.length ? h("div", { class: "row", style: "margin-top:12px" }, ...got.map((a) => h("span", { class: "badge gold" }, `${a.icon} ${a.title}`))) : "",
        x.relation === "friends" ? h("div", { class: "row end", style: "margin-top:14px" }, button("Remove friend", () => g.ui.confirm("Remove this friend?", `${x.username} will no longer be in your friends list, and you will not be in theirs.`, "Remove",
          () => { void this.mp.removeFriend(x.id).then(() => g.ui.closePanel(), (e: Error) => g.ui.toast(e.message, "⚠️")); }, true), "btn small danger", { "data-test": "remove-friend" })) : "");
    }).catch((e: Error) => clear(body).append(h("div", { class: "error" }, e.message)));
  }

  private copy(value: string, done: string) {
    void (navigator.clipboard?.writeText(value) ?? Promise.reject(new Error())).then(() => this.game.ui.toast(done, "📋"), () => this.game.ui.toast(`Copy it by hand: ${value}`, "📋"));
  }

  // ---------------------------------------------------------------- events from the client

  onSocial() { if (this.hub?.el.isConnected) this.hub.render(); }

  /** The room changed: refresh the open screen, or open it when the match begins. */
  onMatch(m: Match | null, old: Match | null) {
    const g = this.game;
    if (!m) {
      this.closeLive();
      if (old?.status === "active") g.ui.toast("You left the match.", "👋");
      return;
    }
    if (m.status === "cancelled") { this.closeLive(); g.ui.toast("The room was closed.", "🚪"); void this.mp.leave().catch(() => undefined); return; }
    const begins = m.status === "active" && old?.status !== "active", ends = m.status === "finished" && old?.status === "active";
    if (begins || ends || this.live?.el.isConnected) this.openMatch();
    if (begins) g.audio.chime("unlock");
    if (ends) { g.audio.chime("reward"); g.sync.request(); }
    if (m.phase === "reveal" && old?.phase === "question") { const me = m.players.find((p) => p.id === m.you); g.audio.chime(m.mode === "coop" || me?.lastCorrect ? "correct" : "wrong"); }
    if (m.coop && old?.coop && m.coop.hearts < old.coop.hearts) g.audio.chime("wrong");
  }

  private closeLive() {
    clearInterval(this.clock);
    const el = this.live?.el;
    this.live = null;
    this.screen = "";
    if (el?.isConnected) this.game.ui.closeTop(el);
  }

  // ---------------------------------------------------------------- the room

  openMatch() {
    const g = this.game, m = this.mp.match;
    if (!m) { this.open(); return; }
    const key = screenKey(m);
    if (this.live?.el.isConnected && key === this.screen) { this.live.update(m); return; }
    // A running solo mission is saved before the match takes the screen.
    if (m.status === "active" && g.mode === "quiz") g.leaveMission();
    const replace = !!this.live?.el.isConnected;
    clearInterval(this.clock);
    const next = m.status === "lobby" ? this.lobby(m) : m.status === "finished" ? this.results(m) : m.phase === "countdown" ? this.countdown(m) : m.mode === "battle" ? this.battle(m) : this.coop(m);
    if (replace) g.ui.replacePanel(this.live!.el, next.el, m.status !== "active");
    else { g.ui.closeAllPanels(); g.ui.openPanel(next.el, { closable: m.status !== "active", onClose: () => clearInterval(this.clock) }); }
    this.live = next;
    this.screen = key;
    next.update(m);
  }

  private quickBar() {
    return h("div", { class: "row quick", "data-test": "quick" }, ...QUICK_MESSAGES.map((q) => button(q.icon, () => { if (this.mp.say(q.id)) this.game.ui.toast(`You: ${q.text}`, q.icon); }, "quick-btn", { title: q.text, "aria-label": q.text, "data-test": `say-${q.id}` })));
  }

  private leaveButton(label = "Leave", cls = "btn small ghost") {
    const leave = () => { this.closeLive(); void this.mp.leave().catch(() => undefined); };
    return button(label, () => { if (this.mp.match?.status === "active") this.game.ui.confirm("Leave the match?", "Your team goes on without you, and you get no reward for this match.", "Leave", leave, true, "Stay"); else leave(); }, cls, { "data-test": "leave-match" });
  }

  /** Counts down on the server's clock. */
  private timer(warn: number) {
    const bar = h("i"), label = h("b", { "data-test": "match-timer" }), el = h("div", { class: "match-timer" }, h("div", { class: "bar gold" }, bar), label);
    const draw = () => {
      const m = this.mp.match;
      if (!m || !m.phaseEndsAt) return;
      const left = Math.max(0, m.phaseEndsAt - this.mp.now), total = Math.max(1, m.phaseEndsAt - m.phaseStartedAt);
      bar.style.width = `${Math.min(100, (100 * left) / total)}%`;
      label.textContent = `${Math.ceil(left / 1000)} s`;
      el.classList.toggle("hurry", left < warn * 1000);
    };
    clearInterval(this.clock);
    this.clock = setInterval(draw, 200);
    draw();
    return el;
  }

  private people(m: Match, note: (p: MatchPlayer) => string, cls: (p: MatchPlayer) => string = () => "") {
    return m.players.filter((p) => !p.left || m.status === "finished").map((p) => h("div", { class: `team-member ${cls(p)}${p.connected || m.status === "finished" ? "" : " away"}`, "data-test": `member-${p.username}` }, this.avatar(p),
      h("div", null, h("b", { dir: "auto" }, p.id === m.you ? `${p.username} (you)` : p.username), h("small", null, p.connected || m.status === "finished" ? note(p) : "reconnecting…"))));
  }

  private lobby(first: Match) {
    const g = this.game, team = h("div", { class: "team" }), settings = h("div", { class: "stack" }), invites = h("div", { class: "row" }), actions = h("div", { class: "row end", style: "margin-top:14px" });
    const invited = new Set<string>();
    const code = `${first.code.slice(0, 3)}-${first.code.slice(3)}`;
    let drawn = "";
    const update = (m: Match) => {
      const host = m.host === m.you, me = m.players.find((p) => p.id === m.you);
      team.replaceChildren(...this.people(m, (p) => (p.id === m.host ? "👑 Host" : p.ready ? "✅ Ready" : "Not ready yet")));
      const key = JSON.stringify([host, m.mode, m.adventure.id, m.questionCount]);
      if (key !== drawn) {
        drawn = key;
        clear(settings);
        if (host) {
          const list = g.library.list();
          const adventure = h("select", { "data-test": "lobby-adventure" }, ...(list.some((a) => a.id === m.adventure.id) ? [] : [h("option", { value: m.adventure.id, selected: true }, m.adventure.title)]), ...list.map((a) => h("option", { value: a.id, selected: a.id === m.adventure.id }, a.title))) as HTMLSelectElement;
          const mode = h("select", { "data-test": "lobby-mode" }, ...(["coop", "battle"] as MatchMode[]).map((x) => h("option", { value: x, selected: x === m.mode }, `${MODE_INFO[x].icon} ${MODE_INFO[x].title}`))) as HTMLSelectElement;
          const count = h("select", { "data-test": "lobby-count" }, ...[5, 7, 10, 15].map((x) => h("option", { value: x, selected: x === m.questionCount }, `${x} questions`))) as HTMLSelectElement;
          const change = () => { void this.mp.configure(mode.value as MatchMode, adventure.value, Number(count.value)).catch((e: Error) => { drawn = ""; g.ui.toast(e.message, "⚠️"); if (this.mp.match) update(this.mp.match); }); };
          for (const x of [adventure, mode, count]) x.addEventListener("change", change);
          settings.append(h("div", { class: "grid2" }, h("label", { class: "field" }, "Game", mode), m.mode === "battle" ? h("label", { class: "field" }, "Length", count) : h("div")), h("label", { class: "field" }, "Adventure", adventure));
        } else settings.append(h("div", { class: "card" }, h("b", null, `${MODE_INFO[m.mode].icon} ${MODE_INFO[m.mode].title}`), h("div", { class: "muted", dir: "auto" }, `${m.adventure.title}${m.mode === "battle" ? ` · ${m.questionCount} questions` : ""}`)));
        settings.append(h("p", { class: "muted small", style: "margin:0" }, MODE_INFO[m.mode].text));
      }
      const free = (this.mp.social?.friends ?? []).filter((f) => f.online && !m.players.some((p) => p.id === f.id));
      invites.replaceChildren(...(free.length ? [h("span", { class: "muted small" }, "Invite:"), ...free.map((f) => this.act(h("span", { dir: "auto" }, invited.has(f.id) ? `✓ ${f.username}` : `＋ ${f.username}`), async () => { await this.mp.invite(f.id); invited.add(f.id); if (this.mp.match) update(this.mp.match); g.ui.toast(`Invitation sent to ${f.username}`, "✉️"); }, "chip", { "data-test": `invite-${f.username}` }))] : []));
      const waiting = m.players.filter((p) => p.id !== m.host && !p.ready).length, alone = m.players.length < 2;
      actions.replaceChildren(this.leaveButton(), button("🌍 Explore together", () => { this.closeLive(); if (g.mode === "menu") g.play(); }, "btn small secondary", { "data-test": "explore" }),
        host ? this.act(alone ? "Waiting for players…" : waiting ? `Waiting for ${waiting} player${waiting === 1 ? "" : "s"}…` : "Start  ▶", () => this.mp.begin(), "btn", { "data-test": "start-match", disabled: alone || waiting > 0 })
          : this.act(me?.ready ? "Not ready" : "I'm ready  ✓", () => this.mp.ready(!me?.ready), me?.ready ? "btn secondary" : "btn", { "data-test": "ready" }));
    };
    const el = g.ui.panel("Your room", [
      h("div", { class: "card row room-code" }, h("div", { class: "grow" }, h("div", { class: "muted small" }, "Room code: share it with your friends"), h("b", { class: "code-big", "data-test": "room-code" }, code)),
        button("Copy", () => this.copy(code, "Room code copied"), "btn small secondary")),
      h("h2", null, "Players"), team, invites, h("h2", null, "The challenge"), settings, this.quickBar(), actions], { wide: true });
    el.dataset.test = "lobby";
    return { el, update };
  }

  private countdown(m: Match) {
    const n = h("div", { class: "count-number" }), el = h("div", { class: "panel count", "data-test": "countdown" }, h("h1", null, `${MODE_INFO[m.mode].icon} ${MODE_INFO[m.mode].title}`), text("p", m.adventure.title, "sub"), n,
      h("p", { class: "muted" }, m.mode === "coop" ? "Help each other: clues travel, hearts are shared." : "The first answer counts. Be right, then be fast."));
    const draw = () => { const x = this.mp.match; if (x) n.textContent = String(Math.max(1, Math.ceil((x.phaseEndsAt - this.mp.now) / 1000))); };
    this.clock = setInterval(draw, 200);
    draw();
    return { el, update: () => undefined };
  }

  private connection() {
    return h("div", { class: `muted small conn${this.mp.connected ? " hidden" : ""}` }, "📶 Weak connection. The match goes on and updates every few seconds.");
  }

  /** The part of a match screen both modes share: the question, and the solution once the round is closed. */
  private answerCard(first: Match, submitLabel?: string): { el: HTMLElement; card: QuestionCard | null; reveal: (m: Match) => void } {
    const q = first.question, solution = h("div");
    if (!q) return { el: h("p", { class: "muted" }, "You joined in the middle of this round. The next one is yours."), card: null, reveal: () => undefined };
    const card = questionCard(q, (choice, values) => {
      card.lock(choice, values);
      const again = () => { const now = this.mp.match; if (now?.phase === "question" && now.round === first.round && !now.myAnswer) card.unlock(); };
      void this.mp.answer(first.round, choice, values).catch((e: Error) => { this.game.ui.toast(e.message, "⚠️"); again(); });
    }, { submit: submitLabel });
    return {
      el: h("div", null, card.el, solution), card,
      reveal: (m) => {
        if (!m.reveal) return;
        card.result({ correct: null, correctIndex: m.reveal.correctAnswerIndex, choice: m.myAnswer?.choice ?? -1 });
        solution.replaceChildren(h("div", { class: "explain good", "data-test": "solution" }, h("b", { dir: "auto" }, `Answer: ${m.reveal.expected}`), h("span", { dir: "auto" }, m.reveal.explanation)));
      },
    };
  }

  private battle(first: Match) {
    const team = h("div", { class: "team compact" }), note = h("div", { class: "muted small", "data-test": "battle-note" }), a = this.answerCard(first), conn = this.connection();
    if (first.myAnswer) a.card?.lock(first.myAnswer.choice, first.myAnswer.text);
    const update = (m: Match) => {
      const open = m.phase === "question";
      const sorted = { ...m, players: ranking(m) };
      team.replaceChildren(...this.people(sorted, (p) => (open ? `${p.score} · ${p.answered ? "answered" : "thinking…"}` : `${p.score}${p.lastPoints ? ` (+${p.lastPoints})` : ""}`), (p) => (open ? (p.answered ? "done" : "") : p.lastCorrect ? "good" : "bad")));
      if (m.myAnswer) a.card?.lock(m.myAnswer.choice, m.myAnswer.text);
      a.reveal(m);
      const me = m.players.find((p) => p.id === m.you);
      note.textContent = open ? (m.myAnswer ? "Answer sent. Waiting for the others…" : "") : me?.lastCorrect ? `Right! +${me.lastPoints} points` : m.myAnswer ? "Not this time." : "Time is up.";
      conn.classList.toggle("hidden", this.mp.connected);
    };
    const el = h("div", { class: "panel wide match", "data-test": "battle", "data-phase": first.phase }, h("div", { class: "row match-head" }, h("span", { class: "badge gold" }, "⚔️ Quiz battle"), h("b", { "data-test": "round" }, `Question ${first.round + 1} of ${first.rounds}`), h("span", { style: "flex:1" }), this.leaveButton("Leave")),
      this.timer(6), h("div", { class: "match-grid" }, h("div", null, a.el, note, conn), h("div", null, team, this.quickBar())));
    return { el, update };
  }

  private coop(first: Match) {
    const c0 = first.coop!, council = c0.kind === "council";
    const hearts = h("span", { class: "hearts", "data-test": "hearts" }), team = h("div", { class: "team compact" }), clue = h("div", { class: "stack" }), note = h("div", { class: "muted small", "data-test": "coop-note" }), conn = this.connection();
    const a = this.answerCard(first, "Answer  ✓");
    const name = (m: Match, id: string) => m.players.find((p) => p.id === id)?.username ?? "your teammate";
    const update = (m: Match) => {
      const c = m.coop!, open = m.phase === "question", solved = c.solved.includes(m.you);
      hearts.textContent = "❤️".repeat(c.hearts) + "🖤".repeat(Math.max(0, c.maxHearts - c.hearts));
      hearts.setAttribute("aria-label", `${c.hearts} of ${c.maxHearts} hearts left`);
      team.replaceChildren(...this.people(m, (p) => (council ? (p.id in c.votes ? `chose ${"ABCD"[c.votes[p.id]]}` : open ? "thinking…" : "agreed") : c.solved.includes(p.id) ? "🔓 solved" : "solving…"), (p) => (council ? (p.id in c.votes ? "done" : "") : c.solved.includes(p.id) ? "good" : "")));
      if (a.card) {
        a.card.ruleOut(first.question?.kind === "mcq" ? c.out : []);
        if (council) {
          a.card.unlock();
          if (m.you in c.votes) a.card.el.querySelectorAll(".opt")[c.votes[m.you]]?.classList.add("picked");
          a.card.votes((first.question?.options ?? []).map((_, i) => m.players.filter((p) => c.votes[p.id] === i).map((p) => p.username)));
        } else if (solved) a.card.lock(m.myAnswer?.choice ?? -1, m.myAnswer?.text ?? null);
        else if (open) a.card.unlock();
      }
      a.reveal(m);
      clear(clue);
      if (!council && open) {
        if (c.clueFor) {
          const to = name(m, c.clueFor.user);
          clue.append(h("div", { class: "card clue mine", "data-test": "clue-for" }, h("b", { dir: "auto" }, `🗝️ You hold a clue for ${to}`), text("div", c.clueFor.text, "muted"), c.clueFor.sent ? h("span", { class: "badge green" }, "Sent") : this.act(`Send it to ${to}`, () => this.mp.sendClue(), "btn small", { "data-test": "send-clue" })));
        }
        if (c.clueFrom && !solved) clue.append(h("div", { class: "card clue", "data-test": "clue-from" }, h("b", { dir: "auto" }, `📨 Clue from ${name(m, c.clueFrom.user)}`), c.clueFrom.text ? text("div", c.clueFrom.text, "") : h("div", { class: "muted small", dir: "auto" }, `${name(m, c.clueFrom.user)} holds a clue for you. Ask with 🗝️.`)));
      }
      note.textContent = !open ? (m.round >= c.stages - 1 ? "The last gate opens!" : "The gate opens!") : council ? "Council: discuss with quick messages. Everyone must choose the same answer." : solved ? "Solved! Help your teammates." : c.event === "timeout" ? "Time ran out and cost a heart." : "Only you see this question. A wrong answer costs a heart.";
      conn.classList.toggle("hidden", this.mp.connected);
    };
    const el = h("div", { class: "panel wide match", "data-test": "coop", "data-kind": c0.kind, "data-phase": first.phase }, h("div", { class: "row match-head" }, h("span", { class: "badge blue" }, council ? "🏛️ Council" : "🤝 Gate"), h("b", { "data-test": "round" }, `Gate ${c0.stage + 1} of ${c0.stages}`), hearts, h("span", { style: "flex:1" }), this.leaveButton("Leave")),
      this.timer(15), h("div", { class: "match-grid" }, h("div", null, a.el, note, clue, conn), h("div", null, team, this.quickBar())));
    return { el, update };
  }

  private results(m: Match) {
    const g = this.game, me = m.players.find((p) => p.id === m.you), order = ranking(m), winners = order.filter((p) => p.placement === 1);
    const medal = (p: MatchPlayer) => ["🥇", "🥈", "🥉"][(p.placement ?? 9) - 1] ?? `${p.placement ?? "–"}.`;
    const title = m.mode === "coop" ? (m.outcome === "won" ? "Mission complete!" : "So close!") : winners.length > 1 ? "A tie!" : winners[0]?.id === m.you ? "You win!" : `${winners[0]?.username ?? "Nobody"} wins!`;
    const review = h("div", { class: "review hidden" }, ...m.review.map((r) => h("div", { class: `item${r.correct ? "" : " bad"}` }, text("div", r.question, ""), h("div", { class: "muted", dir: "auto" }, `${r.correct ? "✅" : "❌"} ${r.expected}`), h("div", { class: "muted small", dir: "auto" }, r.explanation))));
    const again = () => { const { mode, adventure, questionCount } = m; void this.mp.leave().catch(() => undefined).then(() => this.mp.create(mode, adventure.id, questionCount)).then(() => this.openMatch()).catch((e: Error) => g.ui.toast(e.message, "⚠️")); };
    const el = h("div", { class: "panel results match-results", "data-test": "match-results" }, h("h1", { dir: "auto", "data-test": "match-title" }, title),
      h("p", { class: "sub", dir: "auto" }, m.mode === "coop" ? (m.outcome === "won" ? `Your team opened every gate with ${m.coop?.hearts ?? 0} heart${m.coop?.hearts === 1 ? "" : "s"} left.` : "Your team ran out of hearts. Send clues early and agree before you choose.") : m.adventure.title),
      h("div", { class: "stack podium" }, ...order.map((p) => h("div", { class: `card row${p.id === m.you ? " me" : ""}`, "data-test": `result-${p.username}` }, m.mode === "battle" ? h("span", { class: "medal" }, medal(p)) : null, this.avatar(p),
        h("div", { class: "grow", style: "text-align:start" }, h("b", { dir: "auto" }, p.username), h("div", { class: "muted small" }, m.mode === "battle" ? `${p.correct} of ${m.rounds} right` : `${p.correct} right at the first try`)), m.mode === "battle" ? h("b", null, String(p.score)) : null))),
      h("div", { class: "rewards" }, h("div", { class: "reward" }, h("b", { "data-test": "match-xp" }, `+${me?.xp ?? 0}`), h("small", null, "XP")), h("div", { class: "reward" }, h("b", null, `+${me?.coins ?? 0}`), h("small", null, "coins 🪙"))),
      me && !me.xp && me.correct ? h("p", { class: "muted small" }, "Match rewards have a daily limit. Your answers still count for your learning progress.") : null,
      m.review.length ? button("Review answers", () => review.classList.toggle("hidden"), "btn ghost small") : null, review,
      h("div", { class: "row end", style: "margin-top:16px" }, m.host === m.you && g.library.has(m.adventure.id) ? button("New room", again, "btn secondary", { "data-test": "rematch" }) : null, button("Done", () => { this.closeLive(); void this.mp.leave().catch(() => undefined); }, "btn", { "data-test": "match-done" })));
    return { el, update: () => undefined };
  }
}
