import { MIN_TEXT_CAP_PX } from "../../checks/floors.ts";
import { MAX_NEAR_STILL_SECONDS, MAX_STILL_SHARE } from "../../checks/renders.ts";

export const BRIEF: readonly string[] = [
  "A fact in research/facts.json: {claim, where, source {url, title, retrieved: YYYY-MM-DD} | measurement id |",
  'notAClaim {reason}}. claim is the exact phrase with the number; where is "script.md" or "world.text.<key>".',
  `Capitals at least the format's floors, never under ${MIN_TEXT_CAP_PX} px on a 1080 px short side.`,
  `A rest over ${MAX_NEAR_STILL_SECONDS} s needs intendedStill with its reason; at most ${MAX_STILL_SHARE * 100} % of the film is still.`,
];
