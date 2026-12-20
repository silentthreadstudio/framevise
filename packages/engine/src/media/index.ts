/** engine/media: assemble per format, mix through the audio worker, measure (plan § 2.2). */
export {
  type Assembled,
  type AssembleInput,
  assemble,
  type BeatRender,
} from "./assemble.ts";
export { type Exec, localExec } from "./exec.ts";
export {
  BLANK_TOLERANCE,
  type Blanks,
  blanks,
  CHANGE_THRESHOLD,
  changedPct,
  type Frames,
  frames,
  type ImageDiff,
  imageDiff,
  type Join,
  joins,
  type Loudness,
  loudness,
  ONSET_LEVEL,
  type Probe,
  peakOffset,
  probe,
  SAMPLE_RATE,
  ShortReadError,
  type SoundPoints,
  type Still,
  soundPoints,
  ssim,
  stills,
} from "./measure.ts";
export {
  beatStarts,
  type Deliverable,
  filmSeconds,
  type MixOutput,
  type MixPlan,
  mixJob,
  type PlacedEffect,
  placeEffects,
  type RunMixOptions,
  runMix,
} from "./mix.ts";
export {
  parseRecipe,
  type RenderedSynth,
  renderSynthAssets,
  type SynthRecipe,
  synthesize,
  wav,
} from "./synth.ts";
