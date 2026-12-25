import { MIN_TEXT_CAP_PX } from "../../checks/floors.ts";
import { MAX_NEAR_STILL_SECONDS, MAX_STILL_SHARE } from "../../checks/renders.ts";

export const BRIEF: readonly string[] = [
  "Load fv-beat-plan first: it has the plan, the animatic and its commands.",
  "The animatic is the whole film: the storyboard's own flat shapes, moving as they will move, with basic sound.",
  "research/facts.json is a list of {claim, where, source {url, title, retrieved: YYYY-MM-DD} | measurement id |",
  'notAClaim {reason}}. claim is the exact phrase with the number; where is "script.md" or "world.text.<key>".',
  `Capitals at least the format's floors, never under ${MIN_TEXT_CAP_PX} px on a 1080 px short side.`,
  `A rest over ${MAX_NEAR_STILL_SECONDS} s needs intendedStill with its reason; at most ${MAX_STILL_SHARE * 100} % of the film is still.`,
  "A page that draws another file writes its path out: never build it by script.",
  "One polish round before submit, whatever the scores: critique/rounds/animatic/0.json, redo, then 1.json (fv-eye).",
  "If the story is what fails, go back. If the animatic's gate waits, the user first answers it with changes.",
  "Write why in concepts.md and the new story in concept.json, then framevise submit concept with no --option.",
  "That submit is refused and opens the storyboard again: draw and render the new one, then submit it with --option.",
];
