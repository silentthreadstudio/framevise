import { MIN_TEXT_CAP_PX } from "../../checks/floors.ts";
import { MAX_NEAR_STILL_SECONDS, MAX_STILL_SHARE } from "../../checks/renders.ts";

export const BRIEF: readonly string[] = [
  'The motion test: finish only the scene or join script.md names "Riskiest", 3 to 10 s, in the approved look.',
  "Before writing, open the entries the scene's techniques name in film.json (fv-techniques, -connect, -shapes).",
  "Write only its look/, intendedStill and effects (sfx); the rest stays as in the approved animatic.",
  "Movement opens only in a scene that a polish round names, or when the owner's note asks for it.",
  `Capitals at least the format's floors, never under ${MIN_TEXT_CAP_PX} px on a 1080 px short side.`,
  `No rest over ${MAX_NEAR_STILL_SECONDS} s without its intendedStill; at most ${MAX_STILL_SHARE * 100} % of the film is still.`,
  "The render says how long the whole film takes to draw: tell the owner. Over 20 minutes: a lighter look first.",
  "Do one polish round before submit: critique/rounds/beat/<n>.json, from 0 (fv-eye).",
  "If the look is what fails, go back: change looks/ and the plan, then framevise submit styleframes, no --option.",
  "That submit is refused and opens the style frames again: render them, then submit with an --option for each look.",
  "After a new pick, write it down here first: stylesheet.md, film.json's colours and floors, the scene's look/.",
];
