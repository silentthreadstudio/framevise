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
export { buildCues, type CueInput } from "./sources.ts";
export { parseWords, placeVoice, type VoicePlacement, type Word } from "./voice.ts";
