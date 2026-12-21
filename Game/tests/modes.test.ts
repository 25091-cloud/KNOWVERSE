import { describe, expect, it } from "vitest";
import { detectCategory, isValidModeSet, kindAllowed, subjectKey } from "../src/core/learningModes";
import { checkTyped, countBlanks, normCode, normSpeech, normText, similarity } from "../src/core/answers";
import { findDuplicates, fingerprint, isDuplicate, signature } from "../src/core/dedupe";
import { loadAdventure, parseAdventure, serializeAdventure, validateAdventure } from "../src/core/adventure";
import { QuestSession } from "../src/core/quest";
import { applyMission } from "../src/core/completion";
import { newSave, parseSave, serializeSave } from "../src/core/save";
import { defaultRequest, requestBody, validateRequest } from "../src/core/request";
import type { Question } from "../src/core/types";
// @ts-expect-error plain JS fixtures shared with the e2e runner
import { languageAdventure, programmingAdventure } from "../e2e/mock.mjs";

describe("learning category detection", () => {
  it.each([
    ["Python basics", "programming", "Python"], ["JavaScript for beginners", "programming", "JavaScript"], ["Java OOP", "programming", "Java"],
    ["C++", "programming", "C++"], ["c#", "programming", "C#"], ["PHP", "programming", "PHP"], ["C", "programming", "C"], ["Go", "programming", "Go"],
    ["Learn French grammar", "language", "French"], ["English", "language", "English"], ["español", "language", "Spanish"],
    ["تعلم اللغة الفرنسية", "language", "French"], ["بايثون", "programming", "Python"], ["German for travellers", "language", "German"],
    ["Python in Arabic", "programming", "Python"],
  ])("%s → %s (%s)", (subject, category, language) => {
    const d = detectCategory(subject);
    expect(d.category).toBe(category);
    expect(d.language?.name).toBe(language);
  });

  it.each(["The Solar System", "World War II", "Photosynthesis", "Going to the moon", "C major scale on piano", "Rusty bikes repair"])("%s is a general topic", (subject) => {
    expect(detectCategory(subject).category).toBe("general");
  });

  it("validates mode sets per category and never mixes them", () => {
    expect(isValidModeSet("programming", ["mcq", "code"])).toBe(true);
    expect(isValidModeSet("programming", ["code", "grammar"])).toBe(false);
    expect(isValidModeSet("language", ["speaking", "reading"])).toBe(true);
    expect(isValidModeSet("language", ["mcq"])).toBe(false);
    expect(isValidModeSet("language", [])).toBe(false);
    expect(isValidModeSet("general", [])).toBe(true);
    expect(kindAllowed("programming", ["mcq", "code"], "fill_blank", "grammar")).toBe(false);
    expect(kindAllowed("language", ["grammar"], "code_completion", "code")).toBe(false);
    expect(kindAllowed("language", ["reading"], "mcq", "speaking")).toBe(false);
    expect(kindAllowed("programming", ["code"], "mcq", "mcq")).toBe(false);
    expect(kindAllowed("general", [], "mcq", "")).toBe(true);
  });

  it("validates the creator request", () => {
    const r = { ...defaultRequest(), subject: "Python", category: "programming" as const, modes: [] as string[], targetLanguage: "Python" };
    expect(validateRequest(r).join()).toMatch(/MCQ, Complete the Code/);
    r.modes = ["code"];
    expect(validateRequest(r)).toEqual([]);
    expect(requestBody(r).modes).toEqual(["code"]);
    expect(requestBody({ ...r, category: "general", modes: ["code"] }).modes).toEqual([]);
    expect(subjectKey("Python basics", "programming", "Python")).toBe(subjectKey("Python loops", "programming", "python"));
  });
});

describe("typed answer checking", () => {
  const q = (kind: Question["kind"], template: string, answers: string[][]): Question => ({
    kind, skill: "", text: "Question?", options: [], correctAnswerIndex: -1, code: "", template, passage: "", audioText: "", answers,
    explanation: "Because.", difficulty: "Easy", xpReward: 10,
  });

  it("normalises sentences, code and speech", () => {
    expect(normText("  Je  m’appelle  Marie. ")).toBe("je m'appelle marie");
    expect(normCode("x ** 2")).toBe("x**2");
    expect(normCode("True")).not.toBe(normCode("true"));
    expect(normSpeech("Bonjour, je m'appelle Marie!")).toBe("bonjour je mappelle marie");
    expect(countBlanks("for i in ___(5): ___")).toBe(2);
    expect(similarity("bonjour", "bonjour")).toBe(1);
  });

  it("checks code completion case-sensitively and ignores spaces", () => {
    const c = q("code_completion", "for i in ___(5):", [["range"]]);
    expect(checkTyped(c, ["range"])).toBe(true);
    expect(checkTyped(c, [" range "])).toBe(true);
    expect(checkTyped(c, ["Range"])).toBe(false);
    expect(checkTyped(c, [""])).toBe(false);
    expect(checkTyped(c, ["range", "extra"])).toBe(false);
  });

  it("checks gap fills case-insensitively with alternatives", () => {
    const f = q("fill_blank", "___", [["J'aime le café", "J'adore le café"]]);
    expect(checkTyped(f, ["j’aime le café."])).toBe(true);
    expect(checkTyped(f, ["J'adore le café"])).toBe(true);
    expect(checkTyped(f, ["J'aime la café"])).toBe(false);
  });

  it("accepts close speech transcripts and rejects different phrases", () => {
    const s = q("speaking", "Merci beaucoup.", [["Merci beaucoup."]]);
    expect(checkTyped(s, ["merci beaucoup"])).toBe(true);
    expect(checkTyped(s, ["merci beaucou"])).toBe(true);
    expect(checkTyped(s, ["bonjour"])).toBe(false);
    expect(checkTyped(s, [""])).toBe(false);
  });
});

describe("duplicate questions", () => {
  it("detects exact, reworded and same-answer repeats but not different questions", () => {
    expect(fingerprint("What is the capital of France?")).toBe(fingerprint("what is the capital of france"));
    const a = signature("What is the capital of France?", "Paris");
    expect(isDuplicate(a, signature("Which city is the capital of France?", "Paris"))).toBe(true);
    expect(isDuplicate(a, signature("What is the capital of France ?", "Paris"))).toBe(true);
    expect(isDuplicate(a, signature("What is the capital of Spain?", "Madrid"))).toBe(false);
    expect(isDuplicate(signature("What is binary 1011 in decimal?", "11"), signature("What is binary 110 in decimal?", "6"))).toBe(false);
    expect(isDuplicate(signature("Value of (true AND false)?", "false"), signature("Value of NOT (true OR false)?", "false"))).toBe(false);
  });

  it("rejects an adventure that repeats a question", () => {
    const raw = programmingAdventure();
    raw.levels[0].finalChallenge.questions[0] = { ...raw.levels[0].missions[0].questions[0] };
    const adv = parseAdventure(raw);
    expect(validateAdventure(adv).errors.join()).toMatch(/repeats/);
    expect(findDuplicates(loadAdventure(programmingAdventure()).levels[0].missions[0].questions)).toEqual([]);
  });
});

describe("programming and language adventures", () => {
  it("load, validate and round-trip", () => {
    for (const raw of [programmingAdventure(), languageAdventure()]) {
      const adv = loadAdventure(raw);
      const again = loadAdventure(JSON.parse(JSON.stringify(serializeAdventure(adv))));
      expect(again).toEqual(adv);
    }
    const lang = loadAdventure(languageAdventure());
    expect(lang.speechLang).toBe("fr-FR");
    expect(lang.levels[0].missions[0].questions[0].passage).toMatch(/Lyon/);
  });

  it("rejects exercises that do not match the category or the chosen modes", () => {
    const raw = programmingAdventure();
    raw.levels[0].missions[0].questions[1] = { ...raw.levels[0].missions[0].questions[1], kind: "fill_blank", skill: "grammar" };
    expect(validateAdventure(parseAdventure(raw)).errors.join()).toMatch(/does not belong/);
    const lang = languageAdventure();
    lang.modes = ["reading"];
    expect(validateAdventure(parseAdventure(lang)).errors.join()).toMatch(/does not belong/);
    const bad = programmingAdventure();
    bad.levels[0].missions[0].questions[1].answers = [["range"], ["extra"]];
    expect(validateAdventure(parseAdventure(bad)).errors.join()).toMatch(/1 blank\(s\) but 2/);
  });

  it("plays typed questions and records text answers for the server", () => {
    const adv = loadAdventure(programmingAdventure());
    const m = adv.levels[0].missions[0];
    const s = new QuestSession(m, 3);
    s.start();
    s.answer(s.correctDisplayIndex()); s.next();
    expect(s.answerText(["range"]).correct).toBe(true); s.next();
    const fb = s.answerText(["def", "nme"]);
    expect(fb.correct).toBe(false);
    expect(fb.expected).toBe("def  ·  name");
    s.next();
    expect(s.state).toBe("completed");
    const save = newSave();
    const out = applyMission(save, adv, s, 5, new Date("2026-12-20T10:00:00Z"));
    expect(out.attempt.correct).toBe(2);
    const sub = save.pendingSubmissions[0];
    expect(sub.answers).toEqual([0, 0, 0]);
    expect(sub.textAnswers).toEqual([null, ["range"], ["def", "nme"]]);
    expect(save.questionHistory).toHaveLength(3);
    expect(save.questionHistory[0].k).toBe("programming:python");
  });
});

describe("saving a mission in progress", () => {
  it("resumes exactly where the player stopped, with the same option order", () => {
    const adv = loadAdventure(languageAdventure());
    const m = adv.levels[0].missions[0];
    const s = new QuestSession(m, 99);
    s.start();
    const order = s.options();
    s.answer(s.correctDisplayIndex());
    const snap = s.snapshot()!;
    const save = newSave();
    save.activeMission = { ...snap, adventureId: adv.id, missionKey: "L1-M1", questionCount: m.questions.length, startedAt: "a", updatedAt: "b" };
    const loaded = parseSave(serializeSave(save)).activeMission!;
    const r = QuestSession.restore(m, loaded)!;
    expect(r.state).toBe("showingFeedback");
    expect(r.options()).toEqual(order);
    expect(r.correctCount).toBe(1);
    expect(r.feedback()?.correct).toBe(true);
    r.next();
    expect(r.index).toBe(1);
    expect(QuestSession.restore(adv.levels[0].missions[1], { ...loaded, answers: [0] })).toBeNull();
  });

  it("re-grades stored answers instead of trusting stored flags", () => {
    const adv = loadAdventure(programmingAdventure());
    const m = adv.levels[0].missions[0];
    const r = QuestSession.restore(m, { seed: 1, index: 2, state: "awaitingAnswer", answers: [1, 0, -1], texts: [null, ["nope"], null], correct: [true, true, false] })!;
    expect(r.correctCount).toBe(m.questions[0].correctAnswerIndex === 1 ? 1 : 0);
    expect(r.review()[1].correct).toBe(false);
  });

  it("old saves without the new fields still load", () => {
    const s = parseSave(JSON.stringify({ version: 1, username: "Old", totalXp: 50, pendingSubmissions: [{ id: "x", adventureId: "a", missionKey: "L1-M1", answers: [1] }] }));
    expect(s.username).toBe("Old");
    expect(s.activeMission).toBeNull();
    expect(s.questionHistory).toEqual([]);
    expect(s.pendingSubmissions[0].textAnswers).toBeUndefined();
  });
});
