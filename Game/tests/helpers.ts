import starter from "../src/data/starter-adventure.json";
import { loadAdventure } from "../src/core/adventure";
import { QuestSession } from "../src/core/quest";
import type { Adventure, Mission } from "../src/core/types";

export const starterAdventure = (): Adventure => loadAdventure(structuredClone(starter));

/** Plays a whole mission, answering correctly for the first `correctCount` questions. */
export function play(m: Mission, correctCount = m.questions.length, seed = 7): QuestSession {
  const s = new QuestSession(m, seed);
  s.start();
  for (let i = 0; i < m.questions.length; i++) {
    const right = s.correctDisplayIndex();
    s.answer(i < correctCount ? right : (right + 1) % 4);
    s.next();
  }
  return s;
}
