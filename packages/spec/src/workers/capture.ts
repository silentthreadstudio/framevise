/**
 * The capture worker's task: a tape (a list of steps, never a script) recorded over a film's `app/`
 * folder as numbered frames and a log. Times are milliseconds in the tape and seconds in the output;
 * lines and columns count from 1; paths in `CaptureInput` resolve against the job file's folder.
 */
import { z } from "zod";
import { FilePath } from "../film/common.ts";

const Line = z.int().positive();
const Ms = z.int().positive().max(60_000);

/** A place in the editor: a column (the line's end when absent) or, for a box, a run of lines. */
const EditorTarget = z.strictObject({
  editor: z.strictObject({
    line: Line,
    column: z.int().positive().optional(),
    toLine: Line.optional(),
  }),
});

/** The first element of the page that matches a CSS selector. */
const PageTarget = z.strictObject({ page: z.string().min(1) });

export const TapeTarget = z.union([EditorTarget, PageTarget]);
export type TapeTarget = z.infer<typeof TapeTarget>;

export const TapeStep = z.discriminatedUnion("do", [
  /** Moves the mouse to the middle of a target's line or element. */
  z.strictObject({ do: z.literal("move"), to: TapeTarget, ms: Ms.optional() }),
  z.strictObject({ do: z.literal("click") }),
  /** Types one key per character; `\n` is Enter. */
  z.strictObject({ do: z.literal("type"), text: z.string().min(1) }),
  /** One key or chord, as Playwright names it: `Backspace`, `ControlOrMeta+s` (saves). */
  z.strictObject({ do: z.literal("press"), key: z.string().min(1) }),
  z.strictObject({ do: z.literal("hold"), ms: Ms }),
  /** Scrolls the editor until `line` is its first line. */
  z.strictObject({ do: z.literal("scroll"), line: Line, ms: Ms.optional() }),
  /** Names this moment, and a box when it has a target. */
  z.strictObject({
    do: z.literal("mark"),
    name: z.string().regex(/^[a-z0-9]+(?:[-_][a-z0-9]+)*$/),
    target: TapeTarget.optional(),
  }),
]);
export type TapeStep = z.infer<typeof TapeStep>;

export const Tape = z.strictObject({
  fps: z.int().min(1).max(60),
  /** Seeds the typing rhythm and the page's `Math.random`. */
  seed: z.int().nonnegative(),
  /** The recorded screen in CSS pixels: the editor above, the page below. Taller than wide. */
  viewport: z
    .strictObject({ width: z.int().min(240).max(2160), height: z.int().min(320).max(3840) })
    .refine((v) => v.height > v.width, "a take is portrait: taller than wide"),
  /** Device pixels per CSS pixel: a frame is the viewport times this. */
  scale: z.number().min(1).max(4),
  editor: z.strictObject({
    /** The file shown in the editor and written by a save, inside `app/`. */
    file: FilePath,
    /** CSS pixels. The worker refuses capitals under 40 px on a frame 1080 wide. */
    fontSize: z.number().min(8).max(200),
  }),
  /** Real time one step may take before the take fails; 300 000 when absent. */
  limitMs: z.int().positive().optional(),
  /**
   * The film time the answer to a request takes, by its path and query as `events.json` writes it.
   * A request that is not named is answered at once.
   */
  answerMs: z.record(z.string().regex(/^\//), Ms).optional(),
  /**
   * How the page's CSS animations and transitions run: `film`, on the film's clock as a browser
   * shows them, or `instant`, each ended on the frame after it starts. `film` when absent.
   */
  motion: z.enum(["film", "instant"]).optional(),
  steps: z.array(TapeStep).min(1),
});
export type Tape = z.infer<typeof Tape>;

export const CaptureInput = z.strictObject({
  tape: Tape,
  /** The film's `app/` folder: static files, and `server.mjs` when the page needs a server. */
  app: z.string().min(1),
  outDir: z.string().min(1),
});
export type CaptureInput = z.infer<typeof CaptureInput>;

export const CaptureOutput = z.strictObject({
  /** The frame folder, ending in `.noindex`, holding `f00000.jpg` onward. */
  frames: z.string().min(1),
  frameCount: z.int().positive(),
  fps: z.int().positive(),
  /** A frame's size in pixels. */
  width: z.int().positive(),
  height: z.int().positive(),
  /** `frames.json`, `events.json`, `marks.json` and `meta.json`, as absolute paths. */
  framesLog: z.string().min(1),
  events: z.string().min(1),
  marks: z.string().min(1),
  meta: z.string().min(1),
  /** The editor's file as last saved, or `null` when the tape never saves. */
  saved: z.string().min(1).nullable(),
});
export type CaptureOutput = z.infer<typeof CaptureOutput>;
