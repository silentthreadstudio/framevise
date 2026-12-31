/** engine/jobs: the scheduler every heavy job passes through, and its runners (ADR 008, S4). */
export {
  ASSEMBLE_KIND,
  type AssembleJob,
  type AssembleOutput,
  assembleRunner,
} from "./assemble.ts";
export { type Clip, clipJob } from "./clip.ts";
export {
  ELEVENLABS_KEY,
  ELEVENLABS_KIND,
  ELEVENLABS_PROVIDER,
  ELEVENLABS_VOICE,
  type ElevenLabsInput,
  type ElevenLabsOptions,
  type ElevenLabsOutput,
  elevenLabsRunner,
} from "./elevenlabs.ts";
export { type Chunk, chunks, frameFolder, MAX_CHUNK_FRAMES } from "./frames.ts";
export {
  DEFAULT_HEADROOM,
  type Headroom,
  type MachineLoad,
  pauseReason,
  readMachineLoad,
} from "./headroom.ts";
export {
  CHUNKS_DIR,
  DEFAULT_HYPERFRAMES_VERSION,
  frameFile,
  HYPERFRAMES_KIND,
  type HyperframesInput,
  type HyperframesOptions,
  type HyperframesOutput,
  hyperframesRunner,
  RENDER_STAMP,
} from "./hyperframes.ts";
export {
  ALIGNER_STEP_MS,
  cannotSpeak,
  type LocalVoiceInput,
  type LocalVoiceOptions,
  localVoiceRunner,
  TAKE_SECONDS_MAX,
  VOICE_KIND,
} from "./local-voice.ts";
export {
  AUDIO_WORKER,
  MIX_KIND,
  type MixJobInput,
  type MixJobOutput,
  type MixRunnerOptions,
  mixRunner,
} from "./mix.ts";
export { openKeep } from "./page-engine/keep.ts";
export {
  PAGE_FILM_KIND,
  type PageFilmInput,
  type PageFilmOptions,
  type PageFilmOutput,
  pageFilmRunner,
} from "./page-film.ts";
export { declared, PEAKS, type Peak } from "./peaks.ts";
export { inRow, PICTURE_KIND, type PictureInput, pictureRunner } from "./picture.ts";
export { type PortPool, portPool } from "./ports.ts";
export type { Exit, Proc, Spawn, SpawnOptions } from "./proc/index.ts";
export type { RunContext, Runner, RunOptions, RunResult } from "./runner.ts";
export {
  createScheduler,
  DEFAULT_GPU_SLOTS,
  DEFAULT_KILL_GRACE_MS,
  type Idle,
  type JobHandle,
  type JobResult,
  type Machine,
  type Scheduler,
  type SchedulerOptions,
  type SubmitOptions,
} from "./scheduler.ts";
export { readSecrets, SECRETS_FILE, secretsPath } from "./secrets.ts";
