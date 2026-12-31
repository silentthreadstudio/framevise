/**
 * film.json: the root of a film (plan § 3.2, ADR 002). A film is either a list of beats or one
 * composition with named windows, never both.
 */
import { z } from "zod";
import { StepLimits } from "../steps/clock.ts";
import { FilmSize } from "../steps/size.ts";
import {
  AssetId,
  Box,
  FilePath,
  FormatId,
  FormatRoots,
  Lang,
  ownKeys,
  Path,
  RecordKey,
  Segment,
  Slug,
  Version,
} from "./common.ts";

export const Format = z.strictObject({
  w: z.int().positive(),
  h: z.int().positive(),
  /** The camera solver keeps every zone clear, captions included. */
  safe: z.strictObject({
    title: Box,
    action: Box,
    captions: Box,
    decorationBelowY: z.number().nonnegative().optional(),
  }),
  floors: z.strictObject({
    textPx: z.number().positive(),
    labelCapPx: z.number().positive(),
    codePx: z.number().positive().optional(),
  }),
  camera: z.strictObject({ minScale: z.number().positive() }).optional(),
});
export type Format = z.infer<typeof Format>;

/** The one shared world every beat, the engine and the mixer read. */
export const World = z.strictObject({
  seed: z.int(),
  /** Palette and type tokens from the stylesheet. */
  tokens: ownKeys(z.record(RecordKey, z.string())),
  /** On-screen text by id, then by language. Compositions read text by id, never by what it says. */
  text: ownKeys(z.record(RecordKey, ownKeys(z.record(Lang, z.string())))),
  /** Owned by the film; validated by the film's own `world.schema.json` when present. */
  ext: z.unknown().optional(),
});
export type World = z.infer<typeof World>;

/** A voice's take, its aligned words and the aligner that made them. */
const voice = {
  kind: z.literal("voice"),
  take: AssetId,
  words: FilePath,
  aligner: z.strictObject({ model: z.string().min(1), stepMs: z.number().positive() }),
};

/**
 * The old `timeline.driver` form, read for films made before `sources`; a voice driver reads as one
 * source named `voice` (`filmSources`). Music and footage are types only.
 */
export const Driver = z.discriminatedUnion("kind", [
  z.strictObject(voice),
  z.strictObject({
    kind: z.literal("music"),
    track: AssetId,
    /** Fitted to the downbeats; the fit error is kept. */
    grid: z.strictObject({
      bpm: z.number().positive(),
      offset: z.number(),
      meter: z.tuple([z.int().positive(), z.int().positive()]),
      downbeats: z.array(z.number().nonnegative()),
      fitError: z.number().nonnegative(),
    }),
    /** Sung words, each with its source (aligner or hand) and the aligners' disagreement. */
    lyrics: Path.optional(),
    /** A vocal energy envelope: a continuous signal, not marks. */
    energy: Path.optional(),
  }),
  z.strictObject({
    kind: z.literal("footage"),
    sources: z.array(
      z.strictObject({
        id: z.string().min(1),
        asset: AssetId,
        /** Words with fillers included. */
        transcript: Path,
        /** Face boxes per format. */
        reframe: ownKeys(z.partialRecord(FormatId, Path)).optional(),
      }),
    ),
    /** Segments as source word ranges, with seams in measured pauses. */
    paperEdit: Path.optional(),
    /** The ASR result of the cut. */
    roundtrip: Path.optional(),
  }),
  /** Effects-only films: beats give times directly, or name data series and capture logs. */
  z.strictObject({ kind: z.literal("authored") }),
]);
export type Driver = z.infer<typeof Driver>;

/** Something that brings its own time. Its id starts its marks, such as `voice:w12.start`. */
export const FilmSource = z.discriminatedUnion("kind", [
  z.strictObject({ id: Slug, ...voice }),
  /**
   * A screen recording, driven by a capture tape. `take` is the recorded take: its manifest row
   * lists `frames.json`, `events.json` and `meta.json`, with `frames.noindex/` beside them.
   * Without one the recording cannot be placed.
   */
  z.strictObject({
    id: Slug,
    kind: z.literal("recording"),
    tape: FilePath,
    take: AssetId.optional(),
  }),
]);
export type FilmSource = z.infer<typeof FilmSource>;
export type VoiceSource = Extract<FilmSource, { kind: "voice" }>;
export type RecordingSource = Extract<FilmSource, { kind: "recording" }>;

/** The most voices, and the most recordings, one film lists: each one's files are read. */
export const SOURCES_OF_A_KIND_MAX = 10;

/** The most sources one beat plays, and the most pieces of one of them. */
export const PLAYS_MAX = 20;
export const SEGMENTS_MAX = 100;

/** One source as a beat plays it: its pieces, placed at beat-local seconds. */
export const Play = z.strictObject({
  source: Slug,
  segments: z.array(Segment).min(1).max(SEGMENTS_MAX),
});
export type Play = z.infer<typeof Play>;

/** Text that says something: not empty, not only spaces. */
const Said = z.string().regex(/\S/);
/** An element's `id`, or one of the names in its `data-k`: one word. */
const ElementName = z.string().regex(/^\S+$/);

export const BeatRef = z.strictObject({
  id: Slug,
  title: z.string().optional(),
  /** Exact length in seconds; the beat's window follows from the order of `beats`. */
  dur: z.number().positive(),
  dir: Path,
  /** What the beat plays of the film's sources, one entry each. */
  plays: z.array(Play).min(1).max(PLAYS_MAX).optional(),
  /** The older form of one `plays` entry: a slice of the source `voice`, at a beat-local time. */
  voice: z
    .strictObject({
      slice: z.tuple([z.number().nonnegative(), z.number().nonnegative()]),
      at: z.number().nonnegative(),
    })
    .optional(),
  transitionIn: z
    .discriminatedUnion("kind", [
      z.strictObject({ kind: z.literal("cut") }),
      z.strictObject({
        kind: z.literal("device"),
        device: z.string().min(1),
        dur: z.number().positive(),
        params: z.unknown().optional(),
      }),
      /** Declared: nothing carries in (D64). */
      z.strictObject({ kind: z.literal("hard-cut"), reason: Said }),
    ])
    .optional(),
  /**
   * What this beat hands to the next (D64): an element of its page, the name it has on the next
   * page when that differs, and how it transforms.
   */
  carries: z
    .array(z.strictObject({ element: ElementName, becomes: ElementName.optional(), how: Said }))
    .optional(),
  /** The techniques this beat uses and why. The engine holds no list of names. */
  techniques: z
    .array(z.strictObject({ id: Slug, why: Said }))
    .max(2)
    .optional(),
  edges: z
    .strictObject({ first: z.enum(["join", "free"]), last: z.enum(["join", "free"]) })
    .optional(),
});
export type BeatRef = z.infer<typeof BeatRef>;

/** A named span of a one-composition film, in film seconds. The beat gate judges one window. */
export const Window = z.strictObject({
  id: Slug,
  from: z.number().nonnegative(),
  to: z.number().positive(),
});
export type Window = z.infer<typeof Window>;

export const Composition = z.strictObject({
  roots: FormatRoots,
  windows: z.array(Window).min(1),
});
export type Composition = z.infer<typeof Composition>;

/** The voice compressor, inside the ranges ffmpeg's acompressor accepts; it refuses anything else. */
export const VoiceBus = z.strictObject({
  ratio: z.number().min(1).max(20),
  attackMs: z.number().min(0.01).max(2000),
  releaseMs: z.number().min(0.01).max(9000),
});
export type VoiceBus = z.infer<typeof VoiceBus>;

/** How many dB the music dips under the voice, and its ramps down and back up, in ms. */
export const Duck = z.strictObject({
  db: z.number().nonnegative(),
  downMs: z.number().nonnegative(),
  upMs: z.number().nonnegative(),
});
export type Duck = z.infer<typeof Duck>;

/** A deliberate silence, in film seconds: voice and music are zero there. */
export const Hold = z
  .strictObject({ from: z.number().nonnegative(), to: z.number().nonnegative() })
  .refine((h) => h.to >= h.from, { message: "ends before it starts" });
export type Hold = z.infer<typeof Hold>;

export const Sound = z.strictObject({
  music: z
    .strictObject({
      asset: AssetId,
      stems: z.array(AssetId).optional(),
      gate: z.literal("per-beat-layer").optional(),
    })
    .optional(),
  mix: z.strictObject({
    /** Loudness per deliverable, so no lane picks its own. */
    targetLufs: z.strictObject({ film: z.number(), share: z.number(), short: z.number() }),
    maxDbtp: z.number(),
    voiceBus: VoiceBus.optional(),
    duck: Duck.optional(),
    /** No ambience bed. */
    bed: z.literal(false),
  }),
  /** Deliberate silences, in film seconds. */
  holds: z.array(Hold).optional(),
});
export type Sound = z.infer<typeof Sound>;

/** SRT and VTT sidecars per language come from the cue table; `burnIn` lists burned-in copies. */
export const CaptionStyle = z.strictObject({
  langs: z.array(Lang).min(1),
  burnIn: z.array(FormatId).optional(),
});
export type CaptionStyle = z.infer<typeof CaptionStyle>;

/** The pin of a film whose pages HyperFrames draws. */
export const HyperframesRunners = z.strictObject({ hyperframes: Version });
export type HyperframesRunners = z.infer<typeof HyperframesRunners>;

/** The pin of a film whose pages framevise draws: each sets `window.ready` and `window.draw`. */
export const PageRunners = z.strictObject({ page: Version });
export type PageRunners = z.infer<typeof PageRunners>;

/**
 * What draws a film's pages, all of them, at the version the film pins, so it renders the same on
 * every machine (plan R6). The default in release.json only seeds new films.
 */
export const Runners = z.union([HyperframesRunners, PageRunners], {
  error: 'pin what draws the pages, one of "hyperframes" and "page", at a version such as "1.0.0"',
});
export type Runners = z.infer<typeof Runners>;

/** Which of the two a film pins, and at which version. */
export function runnerOf(runners: Runners): { kind: "hyperframes" | "page"; version: string } {
  return "page" in runners
    ? { kind: "page", version: runners.page }
    : { kind: "hyperframes", version: runners.hyperframes };
}

/**
 * Who voices the film; `none` means the film has no voice. The user's own recording is never a
 * setting: it comes in through `asset add`.
 */
export const VoiceProvider = z.enum(["elevenlabs", "kokoro", "none"]);
export type VoiceProvider = z.infer<typeof VoiceProvider>;

/**
 * Who makes the film's music; `none` means the film has no music. The user's own track is never a
 * setting: it comes in through `asset add`.
 */
export const MusicProvider = z.enum(["elevenlabs", "none"]);
export type MusicProvider = z.infer<typeof MusicProvider>;

/**
 * This film's choice per configured capability, over the profile default. A key left out uses the
 * profile. A closed list: a capability joins it once it can be configured.
 */
export const FilmCapabilities = z.strictObject({
  voice: VoiceProvider.optional(),
  music: MusicProvider.optional(),
});
export type FilmCapabilities = z.infer<typeof FilmCapabilities>;

/**
 * A span of film seconds `[from, to)` where the picture is meant to be black: a fade through
 * black, a hold on black. A pure-black frame outside every span fails the render check.
 */
export const BlackSpan = z.strictObject({
  from: z.number().nonnegative(),
  to: z.number().positive(),
});
export type BlackSpan = z.infer<typeof BlackSpan>;

/**
 * A span of film seconds `[from, to)` where the picture is meant to hold nearly still (an opening
 * title hold, a long fade), with why. The motion check reports a nearly still stretch inside one
 * as passing; outside every span, one over a second fails.
 */
export const StillSpan = z.strictObject({
  from: z.number().nonnegative(),
  to: z.number().positive(),
  reason: z.string().regex(/\S/),
});
export type StillSpan = z.infer<typeof StillSpan>;

const FilmBase = z.strictObject({
  $schema: z.string(),
  specVersion: z.literal(0),
  id: Slug,
  title: z.string().min(1),
  /** The film this one is a new version of. */
  after: Slug.optional(),
  idea: z.string().optional(),
  /** Every time lands on 1/fps. */
  fps: z.literal([24, 25, 30, 60]),
  runners: Runners,
  formats: ownKeys(z.partialRecord(FormatId, Format)),
  world: World,
  /** The old form of `sources`; a film has one of the two, or neither. */
  timeline: z.strictObject({ driver: Driver }).optional(),
  /** Absent or empty: the film is timed by its own beats. */
  sources: z.array(FilmSource).optional(),
  sound: Sound,
  deliverables: z
    .strictObject({
      share: z.strictObject({ crf: z.int().nonnegative() }).optional(),
      captions: CaptionStyle.optional(),
    })
    .optional(),
  /**
   * Credit caps per provider, such as `{ "comfy-cloud": 200 }`. A film's `budget.credits` caps what
   * a provider may be charged, but up to two takes already sent can pass it, by whatever the
   * provider charges for them.
   */
  budget: z
    .strictObject({
      credits: ownKeys(z.record(RecordKey, z.number().nonnegative())).optional(),
      note: z.string().optional(),
    })
    .optional(),
  /** Absent: every capability uses the profile default. */
  capabilities: FilmCapabilities.optional(),
  /** How big it is meant to be; small where nobody said it. */
  size: FilmSize.optional(),
  /** How many minutes the team has for a step, where the user wants others than framevise. */
  limits: StepLimits.optional(),
  /** Where a black picture is intended; absent, no black frame is. */
  intendedBlack: z.array(BlackSpan).optional(),
  /** Where the picture is meant to hold nearly still, in film order; absent, nowhere is. */
  intendedStill: z.array(StillSpan).optional(),
});

/** A film cut from beats: the order of `beats` is the film order. */
export const BeatFilm = FilmBase.extend({ beats: z.array(BeatRef).min(1) });
export type BeatFilm = z.infer<typeof BeatFilm>;

/** A film rendered as one composition, judged window by window. */
export const WindowedFilm = FilmBase.extend({ composition: Composition });
export type WindowedFilm = z.infer<typeof WindowedFilm>;

export const Film = z.union([BeatFilm, WindowedFilm]);
export type Film = z.infer<typeof Film>;

/** The film's sources, an old voice driver read as one named `voice`. */
export function filmSources({
  timeline,
  sources,
}: Pick<Film, "timeline" | "sources">): FilmSource[] {
  if (timeline?.driver.kind === "voice") return [{ id: "voice", ...timeline.driver }];
  return sources ?? [];
}

/** The film's voice, when it has one. */
export function voiceSource(film: Pick<Film, "timeline" | "sources">): VoiceSource | undefined {
  return filmSources(film).find((s): s is VoiceSource => s.kind === "voice");
}

/** Everything a beat plays, its `voice` slice read as one entry of the source `voice`. */
export function beatPlays({ voice, plays }: Pick<BeatRef, "voice" | "plays">): Play[] {
  if (!voice) return plays ?? [];
  const [from, to] = voice.slice;
  return [{ source: "voice", segments: [{ from, to, at: voice.at }] }, ...(plays ?? [])];
}
