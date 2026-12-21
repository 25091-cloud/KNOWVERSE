// Checking typed answers (code completion, gap fills, speaking). The server implements the SAME rules in SQL
// (kv_norm_text, kv_norm_code, kv_norm_speech, kv_similarity in migration 0007) and re-grades every submission,
// so keep the two in step. Code is compared as text and never executed.
import type { Question } from "./types";

const SINGLE_QUOTES = /[‘’`´ʼ′]/g;
const DOUBLE_QUOTES = /[“”«»„″]/g;
const EDGE_PUNCT = /^[\s.,!?;:¡¿؟،。]+|[\s.,!?;:¡¿؟،。]+$/g;
const SPEECH_PUNCT = /[.,!?;:¡¿؟،。'"()-]/g;

/** Sentences: case-insensitive, one space between words, no punctuation at either end, unified quotes. */
export function normText(s: string): string {
  // U+0307 is dropped after lower-casing: "İ" lower-cases to "i̇" or "i" depending on the locale.
  return s.normalize("NFKC").replace(SINGLE_QUOTES, "'").replace(DOUBLE_QUOTES, '"').toLowerCase().replace(/\u0307/g, "")
    .replace(/\s+/g, " ").replace(EDGE_PUNCT, "");
}

/** Code: case-sensitive, whitespace ignored (so `a+b` equals `a + b`), unified quotes. */
export function normCode(s: string): string {
  return s.normalize("NFKC").replace(SINGLE_QUOTES, "'").replace(DOUBLE_QUOTES, '"').replace(/\s+/g, "");
}

/** Speech transcripts: like normText, and punctuation is ignored everywhere (recognisers differ on it). */
export function normSpeech(s: string): string {
  return normText(s).replace(SPEECH_PUNCT, "").replace(/\s+/g, " ").trim();
}

/** Levenshtein distance over Unicode code points. */
export function levenshtein(a: string, b: string): number {
  const x = Array.from(a), y = Array.from(b);
  if (!x.length) return y.length;
  if (!y.length) return x.length;
  let prev = Array.from({ length: y.length + 1 }, (_, j) => j);
  for (let i = 1; i <= x.length; i++) {
    const cur = [i];
    for (let j = 1; j <= y.length; j++) {
      cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (x[i - 1] === y[j - 1] ? 0 : 1));
    }
    prev = cur;
  }
  return prev[y.length];
}

/** 1 = identical, 0 = nothing in common (by edit distance). */
export function similarity(a: string, b: string): number {
  const n = Math.max(Array.from(a).length, Array.from(b).length);
  return n === 0 ? 1 : 1 - levenshtein(a, b) / n;
}

/** A spoken phrase passes when it is at least 80% similar to an accepted phrase: distance × 5 ≤ length.
 * (Integer form, so the game and the SQL grader can never disagree because of floating-point rounding.) */
export function speechMatches(said: string, accepted: string): boolean {
  const n = Math.max(Array.from(said).length, Array.from(accepted).length);
  return n > 0 && levenshtein(said, accepted) * 5 <= n;
}

/** Number of ___ blanks in a template. */
export const BLANK = /_{3,}/g;
export const countBlanks = (template: string) => (template.match(BLANK) ?? []).length;

/** Is this typed answer correct? `values` holds one string per blank (speaking: one transcript). */
export function checkTyped(q: Question, values: readonly string[]): boolean {
  if (q.kind === "mcq") return false;
  if (q.kind === "speaking") {
    const said = normSpeech(values[0] ?? "");
    return !!said && (q.answers[0] ?? []).some((a) => speechMatches(said, normSpeech(a)));
  }
  if (values.length !== q.answers.length || q.answers.length === 0) return false;
  const norm = q.kind === "code_completion" ? normCode : normText;
  return q.answers.every((accepted, i) => {
    const v = norm(values[i] ?? "");
    return v !== "" && accepted.some((a) => norm(a) === v);
  });
}

/** The answer to show after a typed question, e.g. "goes" or "for · in". */
export function expectedAnswer(q: Question): string {
  if (q.kind === "mcq") return q.options[q.correctAnswerIndex] ?? "";
  return q.answers.map((a) => a[0] ?? "").join("  ·  ");
}
