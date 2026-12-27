/**
 * Copies what a sheet names into `shown/<step>/<n>/` and measures it there, so that the user judges
 * exactly what was shown while the makers write on.
 */
import {
  chmodSync,
  constants,
  copyFileSync,
  mkdirSync,
  readFileSync,
  rmSync,
  statSync,
} from "node:fs";
import { dirname, extname } from "node:path";
import {
  type Miss,
  type Sheet,
  type Shown,
  type ShownMedia,
  STEP_NAMES,
  type StepId,
} from "@framevise/spec";
import { filmPath } from "../film/confine.ts";
import { probe } from "../media/index.ts";
import { RefusalError } from "../process/refusal.ts";
import { PAGES, planFaults } from "./sheet.ts";

type Kind = "picture" | "clip" | "sound" | "font" | "page";

const KINDS: Record<string, Kind> = {
  ".png": "picture",
  ".jpg": "picture",
  ".jpeg": "picture",
  ".webp": "picture",
  ".gif": "picture",
  ".svg": "picture",
  ".mp4": "clip",
  ".mov": "clip",
  ".webm": "clip",
  ".wav": "sound",
  ".mp3": "sound",
  ".m4a": "sound",
  ".ttf": "font",
  ".otf": "font",
  ".woff": "font",
  ".woff2": "font",
  ".md": "page",
  ".txt": "page",
};
const ENDINGS: Record<Kind, string> = {
  picture: "a picture (.png, .jpg, .webp, .gif or .svg)",
  clip: "a clip (.mp4)",
  sound: "a sound (.wav, .mp3 or .m4a)",
  font: "a font (.ttf, .otf, .woff or .woff2)",
  page: "a page (.md)",
};

/** The first bytes of a font file. */
const FONTS = ["\0\u0001\0\0", "OTTO", "true", "ttcf", "wOFF", "wOF2"];

interface Piece {
  /** The file as the sheet names it, and the name of its copy without its ending. */
  file: string;
  as: string;
  kinds: readonly Kind[];
  /** Where the sheet names it, for a refusal. */
  of: string;
}

/** Every file of the sheet, with what it has to be in this step. */
function pieces(sheet: Sheet, step: StepId): Piece[] {
  const only: readonly Kind[] =
    step === "moment" || sheet.alsoMoment
      ? ["clip"]
      : step === "looks"
        ? ["picture", "clip"]
        : ["picture"];
  return [
    ...(sheet.answers ?? []).flatMap((a, i) =>
      a.file
        ? [{ file: a.file, as: a.id, kinds: only, of: `The answer ${i + 1}, "${a.title}"` }]
        : [],
    ),
    ...(sheet.found ?? []).flatMap((f, i) =>
      f.file
        ? [
            {
              file: f.file,
              as: `found-${i + 1}`,
              kinds: Object.keys(ENDINGS) as Kind[],
              of: `What was found, "${f.title}"`,
            },
          ]
        : [],
    ),
    ...(sheet.page
      ? [{ file: sheet.page, as: step, kinds: ["page"] as const, of: "The page" }]
      : []),
    ...(sheet.file
      ? [{ file: sheet.file, as: "film", kinds: ["clip"] as const, of: "The film" }]
      : []),
  ];
}

const messageOf = (e: unknown) => (e instanceof Error ? e.message : String(e));

/** What is wrong with the copy, or what was measured of it. */
async function measured(path: string, copy: string, kind: Kind): Promise<ShownMedia | string> {
  const bytes = statSync(copy).size;
  if (bytes === 0) return "is empty";
  if (kind === "font") {
    const start = readFileSync(copy).subarray(0, 4).toString("latin1");
    return FONTS.includes(start) ? { path } : "is no font that opens";
  }
  if (kind === "page") return { path };
  if (extname(copy).toLowerCase() === ".svg") {
    return readFileSync(copy, "utf8").includes("<svg") ? { path } : "is no picture that opens";
  }
  let of: Awaited<ReturnType<typeof probe>>;
  try {
    of = await probe(copy);
  } catch (e) {
    if (/ENOENT|not found/i.test(messageOf(e))) {
      throw new RefusalError({
        error: "validation",
        message:
          "ffprobe is missing, so framevise cannot look at the files. Install ffmpeg, then show it again.",
      });
    }
    return `does not open as ${ENDINGS[kind]}`;
  }
  const { video, audio, duration } = of;
  const seconds = duration > 0 ? { seconds: duration } : {};
  if (kind === "sound") return audio && duration > 0 ? { path, ...seconds } : "holds no sound";
  if (!video?.w || !video.h) return "holds no picture";
  const size = { path, w: video.w, h: video.h };
  if (kind === "picture") return size;
  return duration > 0 ? { ...size, ...seconds, sound: audio !== undefined } : "has no length";
}

/** Copies and measures the files of `sheet` for its `round`; a refusal leaves no copy. */
export async function copyShown(
  dir: string,
  step: StepId,
  round: number,
  sheet: Sheet,
  options: { brought?: boolean } = {},
): Promise<Shown> {
  const folder = `shown/${step}/${round}`;
  const misses: Miss[] = [];
  const media: ShownMedia[] = [];
  const copies = new Map<string, string>();
  // What an engine that stopped half way left there was never shown.
  rmSync(filmPath(dir, folder), { recursive: true, force: true });
  try {
    for (const piece of pieces(sheet, step)) {
      const { file, as, kinds, of } = piece;
      const ending = extname(file).toLowerCase();
      const kind = KINDS[ending];
      if (!kind || !kinds.includes(kind)) {
        const wanted =
          kinds.length > 3 ? "" : `: it has to be ${kinds.map((k) => ENDINGS[k]).join(" or ")}`;
        misses.push({ message: `${of}: ${file} cannot be shown here${wanted}.` });
        continue;
      }
      const from = filmPath(dir, file);
      if (!statSync(from, { throwIfNoEntry: false })?.isFile()) {
        misses.push({ message: `${of}: ${file} is not there. Make it, or write its right name.` });
        continue;
      }
      const path = `${folder}/${as}${ending}`;
      const to = filmPath(dir, path);
      mkdirSync(dirname(to), { recursive: true });
      copyFileSync(from, to, constants.COPYFILE_FICLONE);
      const found = await measured(path, to, kind);
      if (typeof found === "string") {
        misses.push({ message: `${of}: ${file} ${found}. Make it again.` });
        continue;
      }
      if (kind === "page") {
        const text = readFileSync(to, "utf8");
        if (!/\S/.test(text)) misses.push({ message: `${file} is empty. Write it first.` });
        else if (step === "plan" && !options.brought) misses.push(...planFaults(text));
      }
      chmodSync(to, 0o444);
      copies.set(file, path);
      media.push(found);
    }
    if (misses.length > 0) {
      throw new RefusalError({
        error: "validation",
        message: `${STEP_NAMES[step]} cannot be shown yet.`,
        misses,
      });
    }
  } catch (e) {
    rmSync(filmPath(dir, folder), { recursive: true, force: true });
    throw e;
  }
  const copied = <T extends { file?: string | undefined }>(item: T): T =>
    item.file === undefined ? item : { ...item, file: copies.get(item.file) ?? item.file };
  const kept: Sheet = {
    ...copied(sheet),
    ...(sheet.answers ? { answers: sheet.answers.map(copied) } : {}),
    ...(sheet.found ? { found: sheet.found.map(copied) } : {}),
    ...(sheet.page ? { page: copies.get(sheet.page) ?? sheet.page } : {}),
  };
  return { round, sheet: kept, media };
}

/** The sheet of a step that the user brought along: his page alone. */
export function broughtSheet(step: StepId): Sheet | undefined {
  const page = PAGES[step];
  return page === undefined ? undefined : { say: "You brought this.", page };
}
