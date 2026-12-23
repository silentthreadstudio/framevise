/** engine/checks: the mechanical critics, each returning its findings (plan § 2.2, AC5, A7). */
export { checkContinuity, type PageNames, pageNames } from "./continuity.ts";
export { checkCueRange, checkSync, SYNC_FRAMES } from "./cues.ts";
export {
  checkDeterminism,
  DETERMINISM_SECONDS,
  type DeterminismSubject,
  hyperframesFrames,
  type RenderFrames,
} from "./determinism.ts";
export {
  BOX_CELL,
  BOX_SHARE,
  BOX_SPREAD,
  BOX_TONE,
  checkFadeBoxes,
  type Transition,
} from "./fades.ts";
export { checkFloors, lowestFloor, type TextLine, textLines } from "./floors.ts";
export { checkOnsets, ONSET_FRAMES, type OnsetEffect } from "./onsets.ts";
export {
  checkReadingTime,
  READING_MARGIN_SECONDS,
  READING_TIGHT_SHARE,
  READING_WORDS_PER_SECOND,
} from "./reading.ts";
export {
  checkBlank,
  checkFreeze,
  checkJoins,
  checkLength,
  checkLoudness,
  checkMotion,
  checkPicture,
  type FormatFiles,
  FREEZE_NOISE,
  LOUDNESS_TOLERANCE,
  type LoudnessLimits,
  MAX_NEAR_STILL_SECONDS,
  MAX_STILL_SECONDS,
  MAX_STILL_SHARE,
  MOTION_CHANGE,
  MOTION_FLOOR,
  MOTION_SHARE,
  type PublishedJoin,
  SSIM_FLOOR,
  STILL_MEASURE,
} from "./renders.ts";
export {
  A7_CHECKS,
  AC5_CHECKS,
  type CheckKind,
  type CheckReport,
  type Finding,
  report,
  type Verdict,
  verdictOf,
} from "./report.ts";
export {
  assetFiles,
  CHECK_KINDS,
  CHECKS_VERSION,
  type CheckRunOptions,
  DELIVERABLES_DIR,
  EFFECT_FLOOR_DBFS,
  EFFECT_UNDER_PEAK_DB,
  FLOORS_SOURCE,
  FORMAT_KINDS,
  HEARD_FLOOR_DBFS,
  runChecks,
  VOICE_STEM,
} from "./run.ts";
export { checkVoiceCuts, SILENCE_DBFS } from "./voice.ts";
export { checkWordCuts, WORD_TOLERANCE } from "./words.ts";
