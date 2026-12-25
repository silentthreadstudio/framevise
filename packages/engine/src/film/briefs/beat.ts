import { MIN_TEXT_CAP_PX } from "../../checks/floors.ts";
import { MAX_NEAR_STILL_SECONDS, MAX_STILL_SHARE } from "../../checks/renders.ts";

export const BRIEF: readonly string[] = [
  'Finish only the scene or join script.md names "Riskiest", in the approved look, over the approved grey film.',
  "Before writing, open the entries the scene's techniques name in film.json (fv-techniques, -connect, -shapes).",
  "Write only its look/, intendedStill and effects (sfx); the rest stays unless the owner's note asks.",
  `Capitals at least the format's floors, never under ${MIN_TEXT_CAP_PX} px on a 1080 px short side.`,
  `No rest over ${MAX_NEAR_STILL_SECONDS} s without its intendedStill; at most ${MAX_STILL_SHARE * 100} % of the film is still.`,
];
