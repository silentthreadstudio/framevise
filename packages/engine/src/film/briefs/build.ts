import { MIN_TEXT_CAP_PX } from "../../checks/floors.ts";
import { MAX_NEAR_STILL_SECONDS, MAX_STILL_SHARE } from "../../checks/renders.ts";

export const BRIEF: readonly string[] = [
  "Put the approved look on each remaining scene, starting from a copy of the approved scene's look/.",
  "Before writing a scene, open the entries its techniques name in film.json (fv-techniques).",
  "Write only look/. Pages, move.js, cue times, lengths and words stay as approved in grey.",
  "Copy every font and image a scene needs into its look/: a link or ../ path renders as nothing.",
  `Capitals at least the format's floors, never under ${MIN_TEXT_CAP_PX} px on a 1080 px short side.`,
  `No rest over ${MAX_NEAR_STILL_SECONDS} s without its intendedStill; at most ${MAX_STILL_SHARE * 100} % of the film is still.`,
  "Then, per scene: framevise cues build, framevise render <scene>, and look at its frames.",
  "Submit build when every scene is dressed.",
];
