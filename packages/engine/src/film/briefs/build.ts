import { MIN_TEXT_CAP_PX } from "../../checks/floors.ts";
import { MAX_NEAR_STILL_SECONDS, MAX_STILL_SHARE } from "../../checks/renders.ts";

export const BRIEF: readonly string[] = [
  "Put the approved look on each scene not finished yet; if a join was approved, finish its two scenes first.",
  "Before writing a scene, open the entries its techniques name in film.json (fv-techniques).",
  "Write only look/ and intendedStill; pages, move.js, times and words stay as approved in grey.",
  `Capitals at least the format's floors, never under ${MIN_TEXT_CAP_PX} px on a 1080 px short side.`,
  `No rest over ${MAX_NEAR_STILL_SECONDS} s without its intendedStill; at most ${MAX_STILL_SHARE * 100} % of the film is still.`,
];
