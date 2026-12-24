// Friends and multiplayer sessions. Every action is a server function; Realtime only says "something changed" (the
// game then fetches a snapshot) and carries movement and quick messages between players.
//
//   user:<id>     private channel, written by the server: friend requests and invitations
//   session:<id>  private channel of a room: "state" from the server, "pos" and "say" between members, presence
//
// While a channel is down the game polls instead, so a match goes on over a bad connection.
import type { RealtimeChannel } from "@supabase/supabase-js";
import { isNewer, parseCard, parseMatch, parsePose, PoseSender, quickMessage, type Match, type MatchMode, type PlayerCard, type Pose } from "../core/match";
import type { Auth } from "./auth";
import { rpc, ServerError } from "./rpc";

export interface Friend extends PlayerCard { online: boolean }
export interface Invite { session: string; mode: MatchMode; title: string; from: PlayerCard }
export interface Social {
  me: PlayerCard & { code: string; discoverable: boolean };
  friends: Friend[]; incoming: PlayerCard[]; outgoing: PlayerCard[]; invites: Invite[];
}
export type Relation = "none" | "friends" | "incoming" | "outgoing";
export interface FoundPlayer extends PlayerCard { relation: Relation }
export interface PublicProfile extends FoundPlayer { since: string; missions: number; achievements: string[]; wins: number }
export interface MatchStats { battles: number; wins: number; coop: number; coopWon: number; recent: { mode: MatchMode; title: string; placement: number | null; players: number; outcome: string; correct: number; answered: number; xp: number; endedAt: string }[] }

export interface MultiplayerEvents {
  /** Friends, requests or invitations changed. `fresh` holds what is new since the last look (for a toast). */
  onSocial(social: Social, fresh: { requests: PlayerCard[]; invites: Invite[] }): void;
  /** The room changed; null when the player is not in one any more. */
  onMatch(match: Match | null, previous: Match | null): void;
  onPose(userId: string, pose: Pose): void;
  onSay(userId: string, message: { icon: string; text: string }): void;
  onConnection(connected: boolean): void;
}

const SOCIAL_MS = 75_000;       // the server shows a friend as online for 150 s
const BEAT_ACTIVE_MS = 8_000;   // the server treats a player as gone after 25 s
const BEAT_LOBBY_MS = 15_000;
const POLL_MS = 2_500;          // only while the room's channel is down

const relation = (v: unknown): Relation => (["friends", "incoming", "outgoing"].includes(v as string) ? (v as Relation) : "none");
const cards = (v: unknown) => (Array.isArray(v) ? v.map(parseCard).filter((c) => c.id) : []);

export class Multiplayer {
  social: Social | null = null;
  match: Match | null = null;
  /** Is the room's Realtime channel up? */
  connected = false;
  /** Members whose game is open right now (Realtime presence). */
  present = new Set<string>();
  /** Server clock minus this device's clock, in ms. */
  private clockOffset = 0;
  private userChannel: RealtimeChannel | null = null;
  private userTopic = "";
  private channel: RealtimeChannel | null = null;
  private timer: ReturnType<typeof setInterval> | undefined;
  private lastBeat = 0;
  private lastSocial = 0;
  private refreshing: Promise<void> | null = null;
  private again = false;
  private busyTick = false;
  private readonly poses = new PoseSender();

  constructor(private readonly auth: Auth, private readonly events: MultiplayerEvents) {}

  get online() { return this.auth.configured && this.auth.signedIn; }
  get now() { return Date.now() + this.clockOffset; }
  get inMatch() { return !!this.match && (this.match.status === "lobby" || this.match.status === "active"); }

  /** Call when the account changes and once after start. */
  async start(): Promise<void> {
    if (!this.online) { this.stop(); return; }
    const id = this.auth.userId, c = this.auth.client!;
    if (this.userTopic !== id) {
      this.stop();
      this.userTopic = id;
      this.userChannel = c.channel(`user:${id}`, { config: { private: true } }).on("broadcast", { event: "social" }, () => void this.refreshSocial().catch(() => undefined)).subscribe();
      this.timer = setInterval(() => void this.beat(), 500);
      await this.refreshSocial().catch(() => undefined);
      const raw = await rpc<unknown>(c, "get_active_session").catch(() => null);
      const m = parseMatch(raw);
      if (m && this.userTopic === id && !this.match) this.enter(m);
    }
  }

  stop() {
    clearInterval(this.timer);
    if (this.userChannel) void this.auth.client?.removeChannel(this.userChannel);
    this.userChannel = null;
    this.userTopic = "";
    this.social = null;
    if (this.match) { const old = this.match; this.closeChannel(); this.match = null; this.events.onMatch(null, old); }
  }

  /** The app came back to the front: catch up at once. */
  wake() { if (this.online) { this.lastSocial = 0; this.lastBeat = 0; } }

  // ---------------------------------------------------------------- friends

  async refreshSocial(): Promise<Social> {
    this.lastSocial = Date.now();
    const o = await rpc<Record<string, unknown>>(this.auth.client, "get_social");
    const me = (o.me ?? {}) as Record<string, unknown>;
    const social: Social = {
      me: { ...parseCard(me), code: String(me.code ?? ""), discoverable: me.discoverable !== false },
      friends: cards(o.friends).map((f, i) => ({ ...f, online: (o.friends as { online?: boolean }[])[i]?.online === true })),
      incoming: cards(o.incoming), outgoing: cards(o.outgoing),
      invites: (Array.isArray(o.invites) ? o.invites as Record<string, unknown>[] : []).map((i) => ({ session: String(i.session), mode: i.mode === "coop" ? "coop" : "battle", title: String(i.title ?? ""), from: parseCard(i.from) })),
    };
    const old = this.social;
    this.social = social;
    this.events.onSocial(social, {
      requests: social.incoming.filter((p) => !old?.incoming.some((x) => x.id === p.id)),
      invites: social.invites.filter((p) => !old?.invites.some((x) => x.session === p.session)),
    });
    return social;
  }

  async search(query: string): Promise<FoundPlayer[]> {
    const rows = await rpc<unknown[]>(this.auth.client, "search_players", { p_query: query });
    return (Array.isArray(rows) ? rows : []).map((r) => ({ ...parseCard(r), relation: relation((r as { relation?: unknown }).relation) }));
  }
  async profile(id: string): Promise<PublicProfile> {
    const r = await rpc<Record<string, unknown>>(this.auth.client, "get_player_profile", { p_user: id });
    return { ...parseCard(r), relation: relation(r.relation), since: String(r.since ?? ""), missions: Number(r.missions) || 0, wins: Number(r.wins) || 0, achievements: Array.isArray(r.achievements) ? r.achievements.map(String) : [] };
  }
  async requestFriend(id: string): Promise<Relation> { const r = relation(await rpc(this.auth.client, "send_friend_request", { p_user: id })); await this.refreshSocial(); return r; }
  async respondFriend(id: string, accept: boolean) { await rpc(this.auth.client, "respond_friend_request", { p_user: id, p_accept: accept }); await this.refreshSocial(); }
  async removeFriend(id: string) { await rpc(this.auth.client, "remove_friend", { p_user: id }); await this.refreshSocial(); }
  async setDiscoverable(on: boolean) {
    const { error } = await this.auth.client!.from("profiles").update({ discoverable: on }).eq("id", this.auth.userId);
    if (error) throw new ServerError("server", "This setting could not be saved. Please try again.", true);
    if (this.social) this.social.me.discoverable = on;
  }
  async stats(): Promise<MatchStats> { return rpc<MatchStats>(this.auth.client, "get_match_stats"); }

  // ---------------------------------------------------------------- rooms

  create(mode: MatchMode, adventureId: string, questions: number) { return this.act("create_session", { p_mode: mode, p_adventure: adventureId, p_question_count: questions }, true); }
  join(code: string) { return this.act("join_session", { p_code: code }, true); }
  acceptInvite(session: string) { return this.act("respond_invite", { p_session: session, p_accept: true }, true); }
  async declineInvite(session: string) { await rpc(this.auth.client, "respond_invite", { p_session: session, p_accept: false }); await this.refreshSocial(); }
  configure(mode: MatchMode, adventureId: string, questions: number) { return this.act("configure_session", { p_session: this.id, p_mode: mode, p_adventure: adventureId, p_question_count: questions }); }
  ready(on: boolean) { return this.act("set_ready", { p_session: this.id, p_ready: on }); }
  begin() { return this.act("start_session", { p_session: this.id }); }
  answer(round: number, choice: number, text: string[] | null) { return this.act("submit_session_answer", { p_session: this.id, p_round: round, p_choice: choice, p_text: text }); }
  sendClue() { return this.act("send_clue", { p_session: this.id }); }
  async invite(friendId: string) { await rpc(this.auth.client, "invite_friend", { p_session: this.id, p_friend: friendId }); }

  async leave(): Promise<void> {
    const old = this.match;
    if (!old) return;
    this.closeChannel();
    this.match = null;
    this.events.onMatch(null, old);
    if (old.status === "lobby" || old.status === "active") await rpc(this.auth.client, "leave_session", { p_session: old.id });
  }

  private get id() { return this.match?.id ?? ""; }

  private async act(name: string, args: Record<string, unknown>, enter = false): Promise<Match> {
    const sent = Date.now();
    const m = parseMatch(await rpc<unknown>(this.auth.client, name, args));
    if (!m) throw new ServerError("session_not_found", "This room does not exist any more.");
    this.sync(m, sent);
    if (enter) this.enter(m); else this.apply(m);
    return m;
  }

  private sync(m: Match, sentAt: number) {
    this.lastBeat = Date.now();
    // Half the round trip is the best guess for when the server wrote its clock into the answer.
    if (m.serverNow) this.clockOffset = m.serverNow - (sentAt + (Date.now() - sentAt) / 2);
  }

  private enter(m: Match) {
    if (this.match?.id !== m.id) this.closeChannel();
    this.apply(m);
    if (this.channel || !this.auth.client) return;
    const uid = this.auth.userId;
    const ch = this.auth.client.channel(`session:${m.id}`, { config: { private: true, broadcast: { self: false }, presence: { key: uid } } });
    this.channel = ch;
    const member = (id: unknown): id is string => typeof id === "string" && id !== uid && !!this.match?.players.some((p) => p.id === id);
    ch.on("broadcast", { event: "state" }, ({ payload }) => { if (Number(payload?.version ?? Infinity) > (this.match?.version ?? 0)) void this.refresh(); })
      .on("broadcast", { event: "pos" }, ({ payload }) => { const p = parsePose(payload); if (p && member(payload.u)) this.events.onPose(payload.u, p); })
      .on("broadcast", { event: "say" }, ({ payload }) => { const q = quickMessage(payload?.m); if (q && member(payload.u)) this.events.onSay(payload.u, q); })
      .on("presence", { event: "sync" }, () => {
        const before = this.present;
        this.present = new Set(Object.keys(ch.presenceState()));
        // Somebody arrived: show them where I stand without waiting for the next step.
        if ([...this.present].some((id) => !before.has(id))) this.poses.reset();
      })
      .subscribe((status) => {
        if (this.channel !== ch) return;
        const up = status === "SUBSCRIBED";
        if (up) { void ch.track({ at: Date.now() }); this.poses.reset(); void this.refresh(); }
        if (up !== this.connected) { this.connected = up; this.events.onConnection(up); }
      });
  }

  private closeChannel() {
    const ch = this.channel;
    this.channel = null;
    this.connected = false;
    this.present = new Set();
    this.poses.reset();
    if (ch) void this.auth.client?.removeChannel(ch);
  }

  private apply(m: Match) {
    if (!isNewer(m, this.match)) return;
    const old = this.match;
    this.match = m;
    this.events.onMatch(m, old);
  }

  /** Fetches a snapshot; calls during a running request are merged into one more. */
  refresh(): Promise<void> {
    if (this.refreshing) { this.again = true; return this.refreshing; }
    this.refreshing = (async () => {
      try { do { this.again = false; await this.tick(); } while (this.again); } finally { this.refreshing = null; }
    })();
    return this.refreshing;
  }

  private async tick() {
    const id = this.id;
    if (!id) return;
    const sent = Date.now();
    this.lastBeat = sent;
    try {
      const m = parseMatch(await rpc<unknown>(this.auth.client, "session_tick", { p_session: id }));
      if (m && this.match?.id === id) { this.sync(m, sent); this.apply(m); }
    } catch (e) {
      if (e instanceof ServerError && (e.code === "not_a_member" || e.code === "session_not_found") && this.match?.id === id) {
        const old = this.match;
        this.closeChannel();
        this.match = null;
        this.events.onMatch(null, old);
      }
      // Anything else: the next beat tries again.
    }
  }

  /** Twice a second: is it time for a heartbeat, for the next phase, or to poll? */
  private async beat() {
    if (!this.online || (typeof document !== "undefined" && document.hidden) || this.busyTick) return;
    this.busyTick = true;
    try {
      const m = this.match, now = Date.now();
      if (m && this.inMatch) {
        const since = now - this.lastBeat;
        // The phase should be over: ask the server to move on (about once a second, the server decides).
        const due = m.status === "active" && m.phaseEndsAt > 0 && this.now > m.phaseEndsAt + (m.mode === "battle" && m.phase === "question" ? 1100 : 100);
        if ((due && since > 900) || since > (m.status === "active" ? BEAT_ACTIVE_MS : BEAT_LOBBY_MS) || (!this.connected && since > POLL_MS)) await this.refresh();
      }
      if (now - this.lastSocial > SOCIAL_MS) await this.refreshSocial().catch(() => undefined);
    } finally { this.busyTick = false; }
  }

  // ---------------------------------------------------------------- between players

  /** Called every frame; sends at most 5 positions a second and only when somebody is there to see them. */
  move(p: Pose) {
    if (!this.channel || !this.connected || this.present.size < 2) return;
    const out = this.poses.next(p, performance.now());
    if (out) void this.channel.send({ type: "broadcast", event: "pos", payload: { u: this.auth.userId, ...out } });
  }

  say(id: string) {
    if (!quickMessage(id) || !this.channel || !this.connected) return false;
    void this.channel.send({ type: "broadcast", event: "say", payload: { u: this.auth.userId, m: id } });
    return true;
  }
}
