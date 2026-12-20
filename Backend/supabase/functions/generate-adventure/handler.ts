// HTTP protocol of the generate-adventure function (the game's AdventureGenerator.cs is the client):
//
//   POST {action:"start", request:{...}}            -> {generationId, outline}
//   POST {action:"level", generationId, levelIndex} -> {levelIndex, missions, cached}
//   POST {action:"finalize", generationId}          -> {adventureId, adventure}
//   errors                                          -> {error:{code, message, retryable}} with an HTTP status
//
// The adventure is built in steps so that every call fits the Edge Function time limit: one outline call,
// then one call per level (its missions and final challenge are generated in parallel), then a cheap finalize
// that assembles, validates and stores the adventure. Progress is kept in the database, so a retried call
// continues where the last one stopped and a level that is already written is not generated (or paid for) twice.

import { AiError, type JsonGenerator } from "./ai.ts";
import { missionPrompt, outlinePrompt } from "./prompts.ts";
import { type Adventure, type GeneratedMission, type Level, type Mission, missionSchema, type Outline, outlineSchema } from "./schema.ts";
import { buildMission, checkOutline, cleanText, type GenerationRequest, parseRequest, validateAdventure, ValidationError } from "./validate.ts";

// ---------------------------------------------------------------- storage interface (store.ts implements it)

export interface GenerationRow {
  id: string;
  userId: string;
  request: GenerationRequest;
  outline: Outline | null;
  status: "outlining" | "writing" | "finalized" | "failed";
  adventureId: string | null;
}

export interface Store {
  /** Returns the user id for a valid access token, or null. */
  userFromToken(token: string): Promise<string | null>;
  /** Creates a generation row; throws RateLimitedError when the user's daily limit is used up. */
  beginGeneration(userId: string, request: GenerationRequest, dailyLimit: number): Promise<string>;
  getGeneration(id: string, userId: string): Promise<GenerationRow | null>;
  saveOutline(id: string, outline: Outline): Promise<void>;
  failGeneration(id: string, error: string, countsTowardLimit: boolean): Promise<void>;
  getLevel(id: string, levelIndex: number): Promise<Level | null>;
  /** Saves a level; if it already exists the existing row wins (parallel retries are harmless). */
  saveLevel(id: string, levelIndex: number, level: Level): Promise<void>;
  listLevels(id: string): Promise<Map<number, Level>>;
  /** Stores the finished adventure (and its missions) under the given id; returns the id. */
  storeAdventure(userId: string, adventure: Adventure, adventureId: string): Promise<string>;
  getAdventureData(adventureId: string): Promise<Adventure | null>;
  markFinalized(id: string, adventureId: string): Promise<void>;
}

export class RateLimitedError extends Error {}

export interface HandlerDeps {
  store: Store;
  /** The AI back end; null when no AI key is configured. Ignored when resolveGenerator is given. */
  generate?: JsonGenerator | null;
  /** Looks the back end up per request, so a key added while the function runs is picked up. */
  resolveGenerator?: () => Promise<JsonGenerator | null>;
  dailyLimit: number;
  /** Time budget of one invocation in ms (the platform's wall-clock limit minus a safety margin). */
  budgetMs: number;
  random?: () => number;
  now?: () => Date;
  log?: (message: string) => void;
}

// ---------------------------------------------------------------- helpers

const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

class HttpError extends Error {
  constructor(public status: number, public code: string, message: string, public retryable = false) {
    super(message);
  }
}

function json(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), { status, headers: { ...CORS, "Content-Type": "application/json; charset=utf-8" } });
}

function errorResponse(status: number, code: string, message: string, retryable: boolean): Response {
  return json(status, { error: { code, message, retryable } });
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const OUTLINE_MAX_TOKENS = 16000;
const MISSION_MAX_TOKENS = 16000;
/** A failed mission is retried inside the same invocation only if at least this much time is left. */
const RETRY_MIN_REMAINING_MS = 50_000;

/** Runs fn with an AbortSignal that fires when the invocation's time budget runs out. */
async function withDeadline<T>(deadline: number, now: () => number, fn: (signal: AbortSignal) => Promise<T>): Promise<T> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), Math.max(0, deadline - now()));
  try {
    return await fn(controller.signal);
  } finally {
    clearTimeout(timer);
  }
}

// ---------------------------------------------------------------- handler

export function createHandler(deps: HandlerDeps): (req: Request) => Promise<Response> {
  const log = deps.log ?? ((m: string) => console.error(m));
  const random = deps.random ?? Math.random;
  const nowDate = deps.now ?? (() => new Date());
  const nowMs = () => Date.now();

  async function requireUser(req: Request): Promise<string> {
    const auth = req.headers.get("Authorization") ?? "";
    const token = auth.startsWith("Bearer ") ? auth.slice(7).trim() : "";
    if (!token) throw new HttpError(401, "unauthorized", "Please sign in to create adventures.");
    const userId = await deps.store.userFromToken(token);
    if (!userId) throw new HttpError(401, "unauthorized", "Your session expired. Please sign in again.");
    return userId;
  }

  async function requireGenerator(): Promise<JsonGenerator> {
    const generate = deps.resolveGenerator ? await deps.resolveGenerator() : deps.generate;
    if (!generate) {
      throw new HttpError(424, "not_configured", "The server's AI key is not configured yet (see Documentation/SETUP.md).");
    }
    return generate;
  }

  async function loadGeneration(body: Record<string, unknown>, userId: string): Promise<GenerationRow> {
    const id = typeof body.generationId === "string" ? body.generationId : "";
    if (!UUID.test(id)) throw new HttpError(400, "invalid_request", "Missing or invalid generationId.");
    const gen = await deps.store.getGeneration(id, userId);
    if (!gen) throw new HttpError(404, "not_found", "This adventure generation was not found. Please start again.");
    if (gen.status === "failed") throw new HttpError(409, "conflict", "This adventure generation failed. Please start again.");
    if (!gen.outline) throw new HttpError(409, "conflict", "This adventure generation has no outline yet. Please start again.");
    return gen;
  }

  // ---- start: validate the request, check the daily limit, write the outline
  async function start(body: Record<string, unknown>, userId: string, deadline: number): Promise<Response> {
    let request: GenerationRequest;
    try {
      request = parseRequest(body.request);
    } catch (e) {
      if (e instanceof ValidationError) throw new HttpError(400, "invalid_request", e.issues.join("\n"));
      throw e;
    }
    const generate = await requireGenerator();
    let generationId: string;
    try {
      generationId = await deps.store.beginGeneration(userId, request, deps.dailyLimit);
    } catch (e) {
      if (e instanceof RateLimitedError) {
        throw new HttpError(403, "rate_limited", `You can create up to ${deps.dailyLimit} adventures per day. Try again tomorrow.`);
      }
      throw e;
    }

    try {
      const raw = await withDeadline(deadline, nowMs, (signal) =>
        generate({ label: "outline", prompt: outlinePrompt(request), schema: outlineSchema, maxTokens: OUTLINE_MAX_TOKENS, signal })
      ) as Outline;
      if (raw.suitable === false) {
        const reason = cleanText(raw.unsuitableReason).slice(0, 300) ||
          "This subject can't be turned into a learning adventure. Please choose another subject.";
        await deps.store.failGeneration(generationId, "unsuitable: " + reason, true);
        return errorResponse(422, "unsuitable_subject", reason, false);
      }
      let outline: Outline;
      try {
        outline = checkOutline(raw, request);
      } catch (e) {
        if (e instanceof ValidationError) {
          throw new AiError(502, "ai_malformed", "The AI's plan was incomplete. Please try again.", true, "outline: " + e.message);
        }
        throw e;
      }
      await deps.store.saveOutline(generationId, outline);
      return json(200, { generationId, outline });
    } catch (e) {
      // Problems on our side (or the AI service's) do not use up the player's daily limit; refusals do.
      const counts = e instanceof AiError && e.code === "ai_refused";
      await deps.store.failGeneration(generationId, e instanceof Error ? e.message : String(e), counts).catch((err) =>
        log(`failGeneration(${generationId}) failed: ${err}`)
      );
      throw e;
    }
  }

  /** Generates one mission (or the final challenge), retrying once when there is time left. */
  async function writeMission(
    generate: JsonGenerator,
    gen: GenerationRow,
    levelIndex: number,
    kind: "mission" | "final",
    missionIndex: number,
    deadline: number,
  ): Promise<Mission> {
    const request = gen.request;
    const outline = gen.outline as Outline;
    const level = outline.levels[levelIndex];
    const meta = kind === "final"
      ? {
        title: level.finalChallenge.title,
        npcName: level.finalChallenge.guardianName,
        npcRole: level.finalChallenge.guardianRole,
        expectedQuestions: request.finalQuestions,
      }
      : {
        id: missionIndex + 1,
        title: level.missions[missionIndex].title,
        npcName: level.missions[missionIndex].npcName,
        npcRole: level.missions[missionIndex].npcRole,
        expectedQuestions: request.questionsPerMission,
      };
    const label = `L${levelIndex + 1}-${kind === "final" ? "FINAL" : `M${missionIndex + 1}`}`;
    const prompt = missionPrompt({ req: request, outline, levelIndex, kind, missionIndex, questionCount: meta.expectedQuestions });

    for (let attempt = 1;; attempt++) {
      try {
        const generated = await withDeadline(deadline, nowMs, (signal) =>
          generate({ label, prompt, schema: missionSchema, maxTokens: MISSION_MAX_TOKENS, signal })
        ) as GeneratedMission;
        return buildMission(generated, { ...meta, path: label }, random);
      } catch (e) {
        const err = e instanceof ValidationError
          ? new AiError(502, "ai_malformed", "Some generated questions were invalid. Please try again.", true, `${label}: ${e.message}`)
          : e;
        const retryable = err instanceof AiError && err.retryable && err.code !== "ai_timeout";
        if (attempt < 2 && retryable && deadline - nowMs() > RETRY_MIN_REMAINING_MS) {
          log(`${label}: attempt ${attempt} failed (${err instanceof AiError ? err.detail ?? err.message : err}); retrying`);
          continue;
        }
        throw err;
      }
    }
  }

  // ---- level: write every mission and the final challenge of one level
  async function level(body: Record<string, unknown>, userId: string, deadline: number): Promise<Response> {
    const gen = await loadGeneration(body, userId);
    const outline = gen.outline as Outline;
    const levelIndex = body.levelIndex;
    if (typeof levelIndex !== "number" || !Number.isInteger(levelIndex) || levelIndex < 0 || levelIndex >= outline.levels.length) {
      throw new HttpError(400, "invalid_request", "Missing or invalid levelIndex.");
    }
    if (gen.status === "finalized") return json(200, { levelIndex, cached: true });
    const existing = await deps.store.getLevel(gen.id, levelIndex);
    if (existing) return json(200, { levelIndex, missions: existing.missions.length, cached: true });

    const generate = await requireGenerator();
    const plan = outline.levels[levelIndex];
    const [finalChallenge, ...missions] = await Promise.all([
      writeMission(generate, gen, levelIndex, "final", 0, deadline),
      ...plan.missions.map((_, j) => writeMission(generate, gen, levelIndex, "mission", j, deadline)),
    ]);
    const built: Level = {
      id: levelIndex + 1,
      title: plan.title,
      description: plan.description,
      topics: plan.topics,
      missions,
      finalChallenge,
    };
    await deps.store.saveLevel(gen.id, levelIndex, built);
    return json(200, { levelIndex, missions: missions.length, cached: false });
  }

  // ---- finalize: assemble, validate, store
  async function finalize(body: Record<string, unknown>, userId: string): Promise<Response> {
    const gen = await loadGeneration(body, userId);
    if (gen.status === "finalized" && gen.adventureId) {
      const stored = await deps.store.getAdventureData(gen.adventureId);
      if (stored) return json(200, { adventureId: gen.adventureId, adventure: stored });
    }
    const outline = gen.outline as Outline;
    const request = gen.request;
    const saved = await deps.store.listLevels(gen.id);
    const missing = outline.levels.map((_, i) => i).filter((i) => !saved.has(i));
    if (missing.length) {
      throw new HttpError(409, "conflict", `Levels not written yet: ${missing.map((i) => i + 1).join(", ")}.`);
    }
    const adventure: Adventure = {
      schemaVersion: 1,
      title: outline.title,
      subject: outline.subject || request.subject,
      difficulty: request.difficulty,
      description: outline.description,
      language: request.language,
      currentKnowledge: request.currentLevel,
      targetLevel: request.targetLevel,
      source: "ai",
      createdAt: nowDate().toISOString(),
      learningObjectives: outline.learningObjectives,
      levels: outline.levels.map((_, i) => saved.get(i) as Level),
    };
    const issues = validateAdventure(adventure);
    if (issues.length) {
      await deps.store.failGeneration(gen.id, "validation: " + issues.slice(0, 10).join("; "), false);
      log(`finalize ${gen.id}: validation failed: ${issues.slice(0, 10).join("; ")}`);
      throw new HttpError(502, "ai_malformed", "The generated adventure did not pass validation. Please start again.");
    }
    // The generation id doubles as the adventure id, so a retried finalize updates the same row.
    const adventureId = await deps.store.storeAdventure(userId, adventure, gen.id);
    await deps.store.markFinalized(gen.id, adventureId);
    return json(200, { adventureId, adventure: { id: adventureId, ...adventure } });
  }

  return async (req: Request): Promise<Response> => {
    if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });
    if (req.method !== "POST") return errorResponse(405, "invalid_request", "Use POST.", false);
    const deadline = nowMs() + deps.budgetMs;
    let action = "?";
    try {
      let body: Record<string, unknown>;
      try {
        const parsed = await req.json();
        if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) throw new Error("not an object");
        body = parsed as Record<string, unknown>;
      } catch {
        throw new HttpError(400, "invalid_request", "The request body must be a JSON object.");
      }
      action = typeof body.action === "string" ? body.action : "";
      const userId = await requireUser(req);
      switch (action) {
        case "start":
          return await start(body, userId, deadline);
        case "level":
          return await level(body, userId, deadline);
        case "finalize":
          return await finalize(body, userId);
        default:
          throw new HttpError(400, "invalid_request", "Unknown action. Use start, level or finalize.");
      }
    } catch (e) {
      if (e instanceof HttpError) return errorResponse(e.status, e.code, e.message, e.retryable);
      if (e instanceof AiError) {
        log(`${action}: ${e.code} ${e.detail ?? e.message}`);
        return errorResponse(e.status, e.code, e.message, e.retryable);
      }
      log(`${action}: unexpected error: ${e instanceof Error ? e.stack ?? e.message : String(e)}`);
      return errorResponse(500, "internal", "Something went wrong on the server. Please try again.", true);
    }
  };
}
