/** engine/media: assemble per format, mix through the audio worker, measure (plan § 2.2). */
export {
  type Assembled,
  type AssembleInput,
  assemble,
  type BeatRender,
  replaceTrack,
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
  type Level,
  type Loudness,
  levelAround,
  loudness,
  ONSET_LEVEL,
  type Probe,
  peakOffset,
  probe,
  quietest,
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
  SILENT,
  SOUND_FILES,
  SOUND_ROOT,
  soundFolder,
  soundOf,
  sounds,
  type VideoSound,
} from "./sound.ts";
export {
  parseRecipe,
  type RenderedSynth,
  renderSynthAssets,
  type SynthRecipe,
  synthesize,
  wav,
} from "./synth.ts";
export { lanesOf, PEAKS_MAX, type SoundSource, type VideoInfo, videoInfo } from "./timeline.ts";
