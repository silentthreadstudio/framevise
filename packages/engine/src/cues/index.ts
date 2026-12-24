/** engine/cues: mark sources turn into marks, then the frame-snapped cue table (plan § 3.3). */
export {
  beatFile,
  type Cue,
  type CueIssue,
  type CueRule,
  type CueTable,
  longNames,
  type MarkSource,
  type Resolved,
  type ResolveInput,
  resolveCues,
  toFrame,
} from "./build.ts";
export { keptLength, measureSounds } from "./length.ts";
export {
  type BeatTake,
  beatTakes,
  type DrawnFrame,
  recordingMarks,
  type TakeSoundCue,
  type Takes,
  takeSoundCues,
} from "./recording.ts";
export { buildCues, type CueInput } from "./sources.ts";
export {
  parseTake,
  TAKE_FILES,
  type Take,
  type TakeEvent,
  type TakeFile,
  takeSeconds,
} from "./take.ts";
export { parseWords, placeVoice, type VoicePlacement, type Word, wordMark } from "./voice.ts";
