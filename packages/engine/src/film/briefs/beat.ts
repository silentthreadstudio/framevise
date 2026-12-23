import { MIN_TEXT_CAP_PX } from "../../checks/floors.ts";
import { MAX_NEAR_STILL_SECONDS, MAX_STILL_SHARE } from "../../checks/renders.ts";

export const BRIEF: readonly string[] = [
  'Finish only the scene or join script.md names "Riskiest", in the approved look, over the approved grey film.',
  "Before writing, open the entries the scene's techniques name in film.json (fv-techniques).",
  "Write only its look/. Pages, move.js, cue times, lengths and words stay, unless the owner's note asks.",
  "Copy every font and image it needs into its look/: a link or ../ path renders as nothing.",
  `Capitals at least the format's floors, never under ${MIN_TEXT_CAP_PX} px on a 1080 px short side.`,
  `No rest over ${MAX_NEAR_STILL_SECONDS} s without its intendedStill; at most ${MAX_STILL_SHARE * 100} % of the film is still.`,
  "Then: framevise cues build, framevise render, framevise mix (with sound), framevise assemble --beat.",
  "For a join, also assemble the whole film and give the owner the seconds around the join.",
  "Look at your own frames and run framevise check all before you hand it back.",
  "Sent back a second time: offer two new ideas of what the scene is before tuning, unless the owner asks to tune.",
];
