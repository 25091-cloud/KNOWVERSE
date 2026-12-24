// Multiplayer data model and pure helpers (tests/multiplayer.test.ts). The snapshot comes from kv_session_snapshot in
// migration 0011 and never contains an answer while a round is open.
import { cleanText } from "./adventure";

export type MatchMode = "coop" | "battle";
export type MatchPhase = "lobby" | "countdown" | "question" | "reveal" | "finished";

export interface PlayerCard { id: string; username: string; avatar: string; level: number }
export interface MatchPlayer extends PlayerCard {
  ready: boolean; connected: boolean; left: boolean; answered: boolean; score: number; correct: number;
  lastCorrect: boolean | null; lastPoints: number | null; placement: number | null; xp: number; coins: number;
}
export interface MatchQuestion {
  kind: "mcq" | "code_completion" | "fill_blank"; skill: string; text: string; options: string[]; code: string; template: string; passage: string; difficulty: string; blanks: number;
}
export interface CoopState {
  hearts: number; maxHearts: number; stage: number; stages: number; kind: "split" | "council" | "";
  solved: string[]; votes: Record<string, number>; event: string;
  /** Options that are already known to be wrong. */
  out: number[];
  clueFor: { user: string; text: string; sent: boolean } | null;
  clueFrom: { user: string; text: string } | null;
}
export interface Match {
  id: string; code: string; mode: MatchMode; status: "lobby" | "active" | "finished" | "cancelled"; version: number; you: string; host: string;
  adventure: { id: string; title: string; subject: string }; questionCount: number; maxPlayers: number;
  round: number; rounds: number; phase: MatchPhase; phaseStartedAt: number; phaseEndsAt: number; serverNow: number; outcome: "won" | "lost" | "done" | "";
  players: MatchPlayer[]; question: MatchQuestion | null; myAnswer: { choice: number; text: string[] | null } | null;
  reveal: { correctAnswerIndex: number; expected: string; explanation: string } | null;
  coop: CoopState | null;
  review: { question: string; expected: string; explanation: string; correct: boolean }[];
}

type Json = Record<string, unknown>;
const obj = (v: unknown): Json => (v && typeof v === "object" && !Array.isArray(v) ? (v as Json) : {});
const arr = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);
const s = (v: unknown) => (typeof v === "string" ? v : "");
const n = (v: unknown, d = 0) => (typeof v === "number" && Number.isFinite(v) ? v : d);
const time = (v: unknown) => { const t = Date.parse(s(v)); return Number.isFinite(t) ? t : 0; };
/** Names are written by players: control characters removed, shortened, always shown as text. */
const name = (v: unknown) => cleanText(v).replace(/[\u200b-\u200f\u202a-\u202e\u2066-\u2069]/g, "").slice(0, 24) || "Explorer";

export const parseCard = (v: unknown): PlayerCard => { const o = obj(v); return { id: s(o.id), username: name(o.username), avatar: s(o.avatar), level: Math.max(1, n(o.level, 1)) }; };

export function parseMatch(raw: unknown): Match | null {
  const o = obj(raw);
  if (!s(o.id) || !["lobby", "active", "finished", "cancelled"].includes(s(o.status))) return null;
  const a = obj(o.adventure), q = o.question ? obj(o.question) : null, c = o.coop ? obj(o.coop) : null, r = o.reveal ? obj(o.reveal) : null, mine = o.myAnswer ? obj(o.myAnswer) : null;
  const clueFor = c?.clueFor ? obj(c.clueFor) : null, clueFrom = c?.clueFrom ? obj(c.clueFrom) : null;
  return {
    id: s(o.id), code: s(o.code), mode: o.mode === "coop" ? "coop" : "battle", status: o.status as Match["status"], version: n(o.version), you: s(o.you), host: s(o.host),
    adventure: { id: s(a.id), title: cleanText(a.title), subject: cleanText(a.subject) }, questionCount: n(o.questionCount, 7), maxPlayers: n(o.maxPlayers, 4),
    round: n(o.round), rounds: n(o.rounds), phase: s(o.phase) as MatchPhase, phaseStartedAt: time(o.phaseStartedAt), phaseEndsAt: time(o.phaseEndsAt), serverNow: time(o.serverNow),
    outcome: s(o.outcome) as Match["outcome"],
    players: arr(o.players).map((p) => {
      const x = obj(p);
      return { ...parseCard(x), ready: x.ready === true, connected: x.connected === true, left: x.left === true, answered: x.answered === true, score: n(x.score), correct: n(x.correct),
        lastCorrect: typeof x.lastCorrect === "boolean" ? x.lastCorrect : null, lastPoints: typeof x.lastPoints === "number" ? x.lastPoints : null,
        placement: typeof x.placement === "number" ? x.placement : null, xp: n(x.xp), coins: n(x.coins) };
    }),
    question: q ? { kind: s(q.kind) as MatchQuestion["kind"], skill: s(q.skill), text: cleanText(q.question), options: arr(q.options).map((x) => cleanText(x)), code: s(q.code), template: s(q.template), passage: cleanText(q.passage), difficulty: s(q.difficulty), blanks: n(q.blanks) } : null,
    myAnswer: mine ? { choice: n(mine.choice, -1), text: Array.isArray(mine.text) ? mine.text.map(s) : null } : null,
    reveal: r ? { correctAnswerIndex: n(r.correctAnswerIndex, -1), expected: s(r.expected), explanation: cleanText(r.explanation) } : null,
    coop: c ? {
      hearts: n(c.hearts), maxHearts: n(c.maxHearts), stage: n(c.stage), stages: n(c.stages), kind: (s(c.kind) as CoopState["kind"]) || "",
      solved: arr(c.solved).map(s), votes: Object.fromEntries(Object.entries(obj(c.votes)).map(([k, v]) => [k, n(v, -1)])), event: s(c.event), out: arr(c.out).map((x) => n(x, -1)),
      clueFor: clueFor ? { user: s(clueFor.user), text: s(clueFor.text), sent: clueFor.sent === true } : null,
      clueFrom: clueFrom ? { user: s(clueFrom.user), text: s(clueFrom.text) } : null,
    } : null,
    review: arr(o.review).map(obj).map((x) => ({ question: cleanText(x.question), expected: s(x.expected), explanation: cleanText(x.explanation), correct: x.correct === true })),
  };
}

/** Snapshots can arrive out of order: keep the newer one. */
export const isNewer = (next: Match, current: Match | null) =>
  !current || next.id !== current.id || next.version > current.version || (next.version === current.version && next.serverNow >= current.serverNow);

/** Same screen (only numbers change) or a new one? */
export const screenKey = (m: Match) => `${m.id}:${m.status}:${m.phase}:${m.round}:${m.mode}`;

export const ranking = (m: Match) => [...m.players].filter((p) => !p.left).sort((a, b) =>
  (a.placement ?? 99) - (b.placement ?? 99) || b.score - a.score || b.correct - a.correct || a.username.localeCompare(b.username));

/** Fixed quick messages: players never exchange free text, which keeps the game safe for children. */
export const QUICK_MESSAGES = [
  { id: "hi", icon: "👋", text: "Hello!" }, { id: "ready", icon: "✅", text: "I'm ready!" }, { id: "clue", icon: "🗝️", text: "Send me a clue, please!" },
  { id: "wait", icon: "🤔", text: "Wait, let me think." }, { id: "agree", icon: "🤝", text: "Let's agree on one answer." }, { id: "great", icon: "🎉", text: "Well done!" },
] as const;
export const quickMessage = (id: unknown) => QUICK_MESSAGES.find((m) => m.id === id) ?? null;

// ---------------------------------------------------------------- movement

export interface Pose { x: number; z: number; h: number; s: number }
interface Timed extends Pose { t: number }

export const POSE_MOVING_MS = 200;    // 5 messages a second while walking
export const POSE_IDLE_MS = 3000;     // a reminder while standing still
const DELAY_MS = 260;                 // remote players are drawn slightly in the past, between two known positions

/** Decides when a pose is worth sending. */
export class PoseSender {
  private last: Timed | null = null;
  next(p: Pose, now: number): Pose | null {
    const l = this.last;
    const moved = !l || Math.hypot(p.x - l.x, p.z - l.z) > 0.05 || Math.abs(p.h - l.h) > 0.15 || (p.s > 0.05) !== (l.s > 0.05);
    if (l && now - l.t < (moved ? POSE_MOVING_MS : POSE_IDLE_MS)) return null;
    this.last = { ...p, t: now };
    const r = (v: number) => Math.round(v * 100) / 100;
    return { x: r(p.x), z: r(p.z), h: r(p.h), s: r(p.s) };
  }
  reset() { this.last = null; }
}

/** Smooth movement from a few positions a second. */
export class PoseBuffer {
  private items: Timed[] = [];
  push(p: Pose, now: number) {
    this.items.push({ ...p, t: now });
    if (this.items.length > 12) this.items.shift();
  }
  get lastAt() { return this.items[this.items.length - 1]?.t ?? -Infinity; }
  at(now: number): Pose | null {
    const it = this.items, t = now - DELAY_MS;
    if (!it.length) return null;
    if (t <= it[0].t) return it[0];
    for (let i = it.length - 1; i > 0; i--) {
      const a = it[i - 1], b = it[i];
      if (t < a.t) continue;
      if (t >= b.t) return { ...b, s: now - b.t > 600 ? 0 : b.s };
      // A long gap means the player stood still and then moved: do not slide slowly through the gap.
      const span = Math.min(b.t - a.t, 400), k = Math.min(1, Math.max(0, (t - (b.t - span)) / span));
      let d = b.h - a.h;
      while (d > Math.PI) d -= Math.PI * 2;
      while (d < -Math.PI) d += Math.PI * 2;
      const far = Math.hypot(b.x - a.x, b.z - a.z) > 12; // teleport
      return far ? b : { x: a.x + (b.x - a.x) * k, z: a.z + (b.z - a.z) * k, h: a.h + d * k, s: b.s };
    }
    return it[it.length - 1];
  }
}

export function parsePose(v: unknown): Pose | null {
  const o = obj(v), ok = [o.x, o.z, o.h, o.s].every((x) => typeof x === "number" && Number.isFinite(x));
  return ok && Math.hypot(o.x as number, o.z as number) < 200 ? { x: o.x as number, z: o.z as number, h: o.h as number, s: Math.min(2, Math.max(0, o.s as number)) } : null;
}
