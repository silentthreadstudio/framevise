/**
 * The `growing` job: the whole film while it is being made, as one small video. Each scene is a
 * piece, packed once and alike, a sketch held for its seconds or the clip that took its place, and
 * the pieces are joined with nothing packed again. So a new scene costs its own seconds and no more.
 *
 * It is light, for it takes seconds and the user waits for it: it passes a clip that waits.
 */
import { createHash, randomUUID } from "node:crypto";
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  renameSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { extname, join } from "node:path";
import { filmPath } from "../film/confine.ts";
import { packClip } from "../media/assemble.ts";
import { type Exec, run } from "../media/exec.ts";
import { probe } from "../media/measure.ts";
import { pageBase } from "./page-copy.ts";
import { discard } from "./page-engine/browser.ts";
import { drawPage } from "./page-engine/draw.ts";
import { declared, PEAKS } from "./peaks.ts";
import type { RunContext, Runner } from "./runner.ts";

export const GROWING_KIND = "growing";

/** Its folder in the film, which no page reads and no list shows. */
export const GROWING = ".fv/growing";

/** One scene of it. */
export interface GrowingPiece {
  /** The name of its file, by all that it is made of: one that is there is as good. */
  id: string;
  /** How many pictures it holds. */
  frames: number;
  /** What it shows, by its path in the film: a picture, or a clip from a second of it on. */
  shows?: { path: string; from?: number } | undefined;
}

export interface GrowingInput {
  /** The film folder. */
  dir: string;
  w: number;
  h: number;
  fps: number;
  /** The version of new pages the film pins, whose browser draws a sketch that is an SVG. */
  version: string;
  pieces: readonly GrowingPiece[];
  /** Its sound, by its path in the film, heard from the first picture on. */
  sound?: string | undefined;
  /** Where the video goes, by its path in the film. */
  path: string;
}

/** What lies behind a sketch of another shape, and where there is no sketch. */
const PAPER = "0xdcdcdc";

/** Packed quickly, for an app to play: a whole picture each second, and the same for every piece. */
const packing = (fps: number) => [
  ...["-c:v", "libx264", "-preset", "veryfast", "-crf", "20", "-pix_fmt", "yuv420p"],
  ...["-color_primaries", "bt709", "-color_trc", "bt709", "-colorspace", "bt709"],
  "-bsf:v",
  "h264_metadata=colour_primaries=1:transfer_characteristics=1:matrix_coefficients=1",
  ...["-g", String(fps), "-r", String(fps), "-video_track_timescale", String(fps * 512)],
];

const TO_VIDEO = "out_color_matrix=bt709:out_range=tv";

/** What the pictures of a piece go through: a clip at the film's small size, each at its time. */
const moving = ({ w, h, fps }: GrowingInput) =>
  [
    `setpts=PTS-STARTPTS,fps=${fps}`,
    `scale=${w}:${h}:force_original_aspect_ratio=decrease:force_divisible_by=2:${TO_VIDEO}`,
    `pad=${w}:${h}:(ow-iw)/2:(oh-ih)/2,setsar=1`,
    // One that is a picture short holds its last.
    `tpad=stop_mode=clone:stop=-1,setpts=N/(${fps}*TB)`,
  ].join(",");

const paper = ({ w, h, fps }: GrowingInput) => [
  ...["-f", "lavfi", "-i", `color=c=${PAPER}:s=${w}x${h}:r=${fps},format=gbrp,trim=end_frame=1`],
];
/** One picture, turned into video colours once, and held. */
const held = ({ fps }: GrowingInput) =>
  `scale=${TO_VIDEO},format=yuv420p,setsar=1,tpad=stop_mode=clone:stop=-1,setpts=N/(${fps}*TB)`;
/** A sketch as large as fits, on paper. */
const still = (input: GrowingInput) =>
  `[1:v]trim=end_frame=1,scale=${input.w}:${input.h}:force_original_aspect_ratio=decrease,format=gbrap[sketch];` +
  `[0:v][sketch]overlay=(W-w)/2:(H-h)/2:format=gbrp:eof_action=repeat,${held(input)}`;

/** Another number once a piece or the whole is made in another way: those of before then do not count. */
const WAY = 1;

/** A name for what is made of `of`. */
export const madeOf = (...of: unknown[]): string =>
  createHash("sha256")
    .update(JSON.stringify([WAY, of]))
    .digest("hex")
    .slice(0, 20);

/** The file in `GROWING` of the piece `id`. */
export const pieceName = (id: string): string => `piece-${id}.mp4`;

const pieceFile = ({ id }: Pick<GrowingPiece, "id">) => `${GROWING}/${pieceName(id)}`;

/** Whether the piece `id` of the film in `dir` is there. */
export const hasPiece = (dir: string, id: string): boolean =>
  existsSync(filmPath(dir, pieceFile({ id })));

const isSvg = ({ shows }: GrowingPiece) => extname(shows?.path ?? "").toLowerCase() === ".svg";
const missing = ({ dir, pieces }: GrowingInput) => pieces.filter(({ id }) => !hasPiece(dir, id));

export function growingRunner({
  log = (message) => console.error(`framevise engine: ${message}`),
}: {
  log?: (message: string) => void;
} = {}): Runner {
  return {
    kind: GROWING_KIND,
    // Only a browser draws an SVG, and only while its sketch is no piece yet.
    resources: (raw) =>
      declared(PEAKS[missing(raw as GrowingInput).some(isSvg) ? "page-look" : "growing"]),
    async run(raw, ctx) {
      const input = raw as GrowingInput;
      const { dir, fps, pieces, sound, path } = input;
      const scratch = mkdtempSync(join(pageBase(), "fv-growing-"));
      const temp = filmPath(dir, `${GROWING}/.${randomUUID()}.tmp.mp4`);
      mkdirSync(filmPath(dir, GROWING), { recursive: true });
      try {
        const wanted = missing(input);
        const drawn = await sketches(input, wanted.filter(isSvg), scratch, ctx).catch((e) => {
          ctx.signal.throwIfAborted();
          log(`the sketches of ${ctx.film} are left grey: ${e instanceof Error ? e.message : e}`);
          return new Map<string, string>();
        });
        for (const piece of wanted) {
          if (!hasPiece(dir, piece.id)) await pack(input, piece, drawn, temp, ctx);
        }
        const videos = pieces.map((piece) => filmPath(dir, pieceFile(piece)));
        await packClip(
          {
            ...{ videos, file: temp, fps, scratch },
            sound: sound === undefined ? undefined : { file: filmPath(dir, sound), from: 0 },
          },
          ctx.exec,
        );
        ctx.signal.throwIfAborted();
        renameSync(temp, filmPath(dir, path));
      } finally {
        rmSync(temp, { force: true });
        discard(scratch);
      }
      return { credits: 0, output: { path } };
    },
  };
}

/** Packs one piece and puts it into its place; `drawn`: the pictures of the SVGs, by their piece. */
async function pack(
  input: GrowingInput,
  piece: GrowingPiece,
  drawn: ReadonlyMap<string, string>,
  temp: string,
  { exec, signal }: RunContext,
): Promise<void> {
  const { dir, fps } = input;
  const { id, frames, shows } = piece;
  const packed = async (source: string[]) => {
    await run(exec, [
      ...["ffmpeg", "-v", "error", "-y", ...source],
      ...["-an", "-frames:v", String(frames), ...packing(fps), temp],
    ]);
    const made = (await probe(temp, exec)).video?.frames ?? 0;
    if (made !== frames) throw new Error(`a scene came out as ${made} pictures, and not ${frames}`);
  };
  if (shows?.from !== undefined) {
    const clip = ["-ss", String(shows.from), "-i", filmPath(dir, shows.path)];
    await packed([...clip, "-map", "0:v:0", "-vf", moving(input)]);
  } else {
    const picture = isSvg(piece) ? drawn.get(id) : shows && filmPath(dir, shows.path);
    const sketch = async () => {
      if (!picture) throw new Error("there is no sketch");
      await packed([...paper(input), "-i", picture, "-filter_complex", still(input)]);
    };
    await sketch().catch(() => {
      signal.throwIfAborted();
      // The film is there all the same, with a grey place for the sketch.
      return packed([...paper(input), "-vf", held(input)]);
    });
  }
  signal.throwIfAborted();
  renameSync(temp, filmPath(dir, pieceFile(piece)));
}

/**
 * The sketches that are SVGs as pictures, by their piece: a page shows one at each second. In an
 * `img` they run nothing and ask for nothing.
 */
async function sketches(
  { dir, w, h, fps, version }: GrowingInput,
  wanted: readonly GrowingPiece[],
  scratch: string,
  ctx: RunContext,
): Promise<Map<string, string>> {
  const out = new Map<string, string>();
  if (wanted.length === 0) return out;
  const root = join(scratch, "project");
  mkdirSync(root);
  for (const [i, { shows }] of wanted.entries()) {
    copyFileSync(filmPath(dir, shows?.path ?? ""), join(root, `${i}.svg`));
  }
  const images = wanted.map((_, i) => `<img src="${i}.svg" alt="">`).join("");
  writeFileSync(
    join(root, "index.html"),
    `<!doctype html><meta charset="utf-8"><title>Sketches</title><style>
body { margin: 0; background: #${PAPER.slice(2)} }
img { position: absolute; width: 100vw; height: 100vh; object-fit: contain; visibility: hidden }
</style>${images}<script>
const all = [...document.images];
window.ready = Promise.all(all.map((image) => image.decode().catch(() => {})));
window.draw = (t) => all.forEach((image, i) => {
  image.style.visibility = i === Math.floor(t) ? "visible" : "hidden";
});
</script>`,
  );
  let begin = () => {};
  const turn = new Promise<void>((come) => {
    begin = come;
  });
  const exec: Exec = (argv, spawned) => ctx.exec(argv, { ...spawned, beforeStart: () => begin() });
  const seconds = wanted.map((_, i) => i);
  const drawing = { root, page: "index.html", version, w, h, fps, seconds, scratch, turn };
  const pictures = await drawPage({ ...drawing, unpaint: "none" }, exec);
  for (const [i, { id }] of wanted.entries()) {
    const picture = pictures[i];
    if (!picture || "why" in picture) continue;
    const file = join(scratch, `sketch-${i}.png`);
    writeFileSync(file, picture.png);
    out.set(id, file);
  }
  return out;
}
