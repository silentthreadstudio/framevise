/**
 * Measured peaks: what each job kind declares to the scheduler, with where the figure came from. A
 * runner declares from this table; a runner with no row here is refused in review. Memory is the
 * peak footprint on a 16 GB M1 Pro, GPU-heavy means WebGL on ANGLE Metal or an MPS model; a
 * HyperFrames render is in software raster but still takes the GPU slot, since the owner runs one
 * render at a time and it loads the CPU heavily. demucs and beat_this run on the CPU (demucs fails
 * on MPS) and have no measured memory peak yet, so they have no row. A runner that starts no
 * process holds no slot, so its row declares nothing to admit.
 */
import type { Resources } from "@framevise/spec";

export interface Peak extends Resources {
  /** Where the figure was measured. */
  source: string;
}

/** What a browser that waits with that page in it holds, GB, measured with `page-look`. */
export const KEPT_GB = 2.6;

/** What a mix holds over `PEAKS.mix`, GB a minute of film: every bus is in memory. */
export const MIX_GB_PER_MINUTE = 1.4;

export const PEAKS = {
  hyperframes: {
    memGb: 1,
    gpu: "heavy",
    source:
      "0.775 GB, the sum of each CLI process's kernel phys_footprint_peak (an upper bound that " +
      "no sampling gap can miss) for one 120-frame chunk of a drawn scene in 9:16 " +
      "(1080x1920, SVG filters) in software raster (--no-browser-gpu), HyperFrames 0.10.52 " +
      "with --workers 1 (2026-12-19); declared at 1 GB for heavier compositions",
  },
  "page-film": {
    memGb: 5,
    gpu: "heavy",
    source:
      "4.8 GB, the most seen of all of Chrome's processes together while it drew and packed a " +
      "film (1080x1350 at 60, many canvases) on the graphics chip; 2.4 GB for 6 s of it and " +
      "0.8 GB for a page of HTML, a clip and 3D (2026-12-26)",
  },
  // Seconds of work that a maker waits for, beside a clip that is filmed.
  "page-look": {
    memGb: 3.2,
    gpu: "light",
    source:
      "3.1 GB, the sum of the footprints of all of Chrome's processes, each second, while it opened " +
      "and drew a film of one minute at 1080x1920 whose page loads 523 pictures (2026-12-30); the " +
      "same film's clip took 2.8 GB beside it, and the free memory of a 16 GB Mac went from 76 to 71 %",
  },
  assemble: {
    memGb: 1,
    gpu: "none",
    source:
      "0.47 GB, ffmpeg's peak footprint encoding 90 frames of 1080x1920 testsrc2 with the output " +
      "settings (libx264 medium, crf 15) on 8 cores (2026-12-22); declared at 1 GB for longer " +
      "films and larger formats",
  },
  // Seconds of work that the user waits for: the film he watches while it is made.
  growing: {
    memGb: 1,
    gpu: "light",
    source:
      "ffmpeg took 281 MB at its peak for a scene of 12 s of 1080x1920 at 60 a second, made 720x1280 " +
      "at 30, with x264 (macOS's own count, 2027-01)",
  },
  "publish-copy": {
    memGb: 1,
    gpu: "none",
    source:
      "0.83 GB, ffmpeg's peak footprint encoding a whole film of 60 s at 1080x1920 and 60 pictures " +
      "a second (libx264 slow, crf 22) on 8 cores (2026-12-30), and 0.81 GB at 1920x1080",
  },
  "marked-copy": {
    memGb: 2,
    gpu: "heavy",
    source:
      "1.12 GB, all processes of the browser while it draws the outro on a film of 1920x1080, by the " +
      "sum of their resident memory each 0.7 s; 0.9 GB for ffmpeg with the layers over 60 s of " +
      "1080x1920 at 60 pictures a second, 0.45 GB to find the words (2026-12-30); one after the " +
      "other, declared at 2 GB for larger films",
  },
  // Seconds of work that somebody waits for on the export page: they start on a busy Mac too.
  "mark-looks": {
    memGb: 1,
    gpu: "light",
    source:
      "0.52 GB, all processes together by the sum of their resident memory each 0.7 s, for a film of " +
      "60 s at 1080x1920 and 60 pictures a second (2026-12-30): 20 s the first time, when the whole " +
      "film is looked through, and 1 s for the stills of another corner; declared at 1 GB for larger " +
      "films",
  },
  "copy-sizes": {
    memGb: 1.25,
    gpu: "none",
    source:
      "1.1 GB, ffmpeg's most memory while it encoded 2 s of that upright film into both of its " +
      "copies at once (2026-12-30)",
  },
  mix: {
    memGb: 0.3,
    gpu: "none",
    source:
      "the audio worker's peak footprint on a film with 223 effects, voice and " +
      "music: 2.05 GB at 88 s and 7.3 GB at 352 s (2026-12-23); declared as 0.3 GB and 1.4 GB a " +
      "minute (MIX_GB_PER_MINUTE)",
  },
  "voice-kokoro": {
    memGb: 4,
    gpu: "heavy",
    source:
      "the audio worker's peak footprint on an M1 Pro, 16 GB: 3.6 GB to speak its longest single " +
      "chunk and 3.9 GB to align 116 s (workers/audio/README.md); one job does the one after the other",
  },
  "voice-elevenlabs": {
    memGb: 0,
    gpu: "none",
    source: "a request from the engine's own process; it starts none, so nothing to measure",
  },
  "qwen3-tts": {
    memGb: 9.6,
    gpu: "heavy",
    source: "measured on a 16 GB M1 Pro",
  },
  "forced-aligner": {
    memGb: 3.3,
    gpu: "heavy",
    source: "measured on a 16 GB M1 Pro",
  },
  voxcpm2: { memGb: 6.9, gpu: "heavy", source: "measured on a 16 GB M1 Pro" },
  chatterbox: { memGb: 4.7, gpu: "heavy", source: "measured on a 16 GB M1 Pro" },
  "mflux-z-image": {
    memGb: 11.8,
    gpu: "heavy",
    source: "measured on a 16 GB M1 Pro",
  },
  seedvr2: { memGb: 20, gpu: "heavy", source: "about 20 GB, swaps on 16 GB" },
  "hunyuan3d-2mini": {
    memGb: 10.9,
    gpu: "heavy",
    source: "measured on a 16 GB M1 Pro",
  },
  "ace-step-1.5": {
    memGb: 22.4,
    gpu: "heavy",
    exclusive: true,
    source: "22.3-22.4 GB footprint, swaps on 16 GB, run alone",
  },
  birefnet: {
    memGb: 6.4,
    gpu: "heavy",
    source: "0.8 GB RSS, the rest is the MPS cache",
  },
  "siglip-2": { memGb: 2.6, gpu: "heavy", source: "driver allocation" },
  "depth-anything-v2-small": { memGb: 2.3, gpu: "heavy", source: "measured on a 16 GB M1 Pro" },
} as const satisfies Record<string, Peak>;

/** A peak's declaration without its source, as `Runner.resources` returns it. */
export function declared({ source: _, ...resources }: Peak): Resources {
  return resources;
}
