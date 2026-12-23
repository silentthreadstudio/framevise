import { MIN_TEXT_CAP_PX } from "../../checks/floors.ts";
import { MAX_NEAR_STILL_SECONDS, MAX_STILL_SHARE } from "../../checks/renders.ts";

export const BRIEF: readonly string[] = [
  'Write script.md from the approved concept, ending in "## Plan": one line per scene, with no digits.',
  "Every number in script.md and world.text needs a fact in research/facts.json, or submit refuses it (D57).",
  "A fact: {claim, where, source {url, title, retrieved: YYYY-MM-DD} | measurement id | notAClaim {reason}}.",
  'claim is the exact phrase with the number, where "script.md" or "world.text.<key>". No proof: cut the number.',
  'Then the grey film: in film.json put "beats" in place of "composition", at final lengths, every format.',
  "Grey boxes and the real words only: no look yet. Movement in move.js, paint in look/.",
  "A thing that carries across a join is the same box on both sides. Each beat is 2 frames or longer.",
  `Capitals at least the format's floors, never under ${MIN_TEXT_CAP_PX} px on a 1080 px short side.`,
  `A rest over ${MAX_NEAR_STILL_SECONDS} s needs intendedStill with its reason; at most ${MAX_STILL_SHARE * 100} % of the film is still.`,
  "Then: framevise cues build, framevise render all, framevise mix (with sound), framevise assemble.",
  "Also run framevise check continuity and framevise check reading-time, and fix what they fail.",
  "Submit script: the owner watches film/animatic/ and decides. Change nothing there by hand.",
];
