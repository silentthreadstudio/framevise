/** engine/cues: timeline drivers turn into marks, then the frame-snapped cue table (plan § 3.3). */
export {
  buildCues,
  type Cue,
  type CueInput,
  type CueIssue,
  type CueRule,
  type CueTable,
  type Resolved,
  toFrame,
} from "./build.ts";
export { parseWords, placeVoice, type VoicePlacement, type Word } from "./voice.ts";
