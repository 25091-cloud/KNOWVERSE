// Duplicate and near-duplicate question detection. The Edge Function (dedupe.ts) uses the same algorithm to
// reject repeated AI questions and ask for new ones; the game uses it to keep a history of answered questions
// (sent with every new AI request) and to refuse adventures that repeat a question inside themselves.
import type { Question } from "./types";

/** The part of a question that identifies it: the prompt plus its code/sentence/audio (not a shared passage). */
export function questionContent(q: Pick<Question, "text" | "code" | "template" | "audioText">): string {
  return [q.text, q.code, q.template, q.audioText].filter((s) => s && s.trim()).join(" \n ");
}

/** Lower case, punctuation and symbols dropped (letters, digits and code operators kept), single spaces. */
export function normalizeForDedupe(s: string): string {
  return s.normalize("NFKC").toLowerCase().replace(/[^\p{L}\p{N}+\-*/%=<>!&|^~#]+/gu, " ").replace(/\s+/g, " ").trim();
}

/** 64-bit FNV-1a of the normalized content, as 16 hex digits: equal for exact (normalized) duplicates. */
export function fingerprint(content: string): string {
  let h1 = 0x811c9dc5, h2 = 0x01000193 ^ 0x5bd1e995;
  for (const ch of normalizeForDedupe(content)) {
    const c = ch.codePointAt(0)!;
    h1 = Math.imul(h1 ^ c, 0x01000193) >>> 0;
    h2 = Math.imul(h2 ^ c, 0x5bd1e995) >>> 0;
  }
  return h1.toString(16).padStart(8, "0") + h2.toString(16).padStart(8, "0");
}

/** Character trigrams of the normalized text (works for every script and for code). */
export function trigrams(s: string): Set<string> {
  const t = ` ${normalizeForDedupe(s)} `;
  const chars = Array.from(t);
  const set = new Set<string>();
  for (let i = 0; i + 3 <= chars.length; i++) set.add(chars.slice(i, i + 3).join(""));
  return set;
}

export function jaccard(a: Set<string>, b: Set<string>): number {
  if (!a.size && !b.size) return 1;
  let inter = 0;
  for (const x of a) if (b.has(x)) inter++;
  return inter / (a.size + b.size - inter);
}

/** Same wording (or almost): always a duplicate. */
export const NEAR_DUPLICATE = 0.82;
/** Similar wording AND the same correct answer: the same question reworded. */
export const SAME_ANSWER_SIMILAR = 0.6;

export interface QuestionSignature { fp: string; grams: Set<string>; answer: string; numbers: string }

/** Answers too common to identify a question (true/false, yes/no, plain numbers, one or two characters). */
const GENERIC_ANSWERS = new Set(["true", "false", "yes", "no", "none", "null", "vrai", "faux", "oui", "non", "sí", "si", "ja", "nein", "نعم", "لا", "صح", "خطأ"]);
export const isGenericAnswer = (a: string) => a.length < 3 || /^[\d\s.,+-]+$/.test(a) || GENERIC_ANSWERS.has(a);

/** The numbers in a text, sorted: "binary 1011" and "binary 110" are different questions. */
export function numbersIn(s: string): string {
  return (normalizeForDedupe(s).match(/\d+(?:[.,]\d+)?/g) ?? []).sort().join(",");
}

/** The correct answer of a question, normalized ("" when it has none). */
export function answerOf(q: Pick<Question, "kind" | "options" | "correctAnswerIndex" | "answers">): string {
  const raw = q.kind === "mcq" ? q.options[q.correctAnswerIndex] ?? "" : (q.answers[0]?.[0] ?? "");
  return normalizeForDedupe(raw);
}

export function signature(content: string, answer = ""): QuestionSignature {
  return { fp: fingerprint(content), grams: trigrams(content), answer: normalizeForDedupe(answer), numbers: numbersIn(content) };
}

export function isDuplicate(a: QuestionSignature, b: QuestionSignature): boolean {
  if (a.fp === b.fp) return true;
  const sim = jaccard(a.grams, b.grams);
  if (sim >= NEAR_DUPLICATE && a.numbers === b.numbers) return true;
  return !!a.answer && a.answer === b.answer && !isGenericAnswer(a.answer) && sim >= SAME_ANSWER_SIMILAR;
}

/** Index pairs [later, earlier] of questions that repeat an earlier question in the list. */
export function findDuplicates(questions: Question[]): Array<[number, number]> {
  const sigs = questions.map((q) => signature(questionContent(q), answerOf(q)));
  const pairs: Array<[number, number]> = [];
  for (let i = 1; i < sigs.length; i++) {
    for (let j = 0; j < i; j++) if (isDuplicate(sigs[i], sigs[j])) { pairs.push([i, j]); break; }
  }
  return pairs;
}
