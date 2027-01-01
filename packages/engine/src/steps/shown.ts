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
  renameSync,
  rmSync,
  statSync,
} from "node:fs";
import { basename, dirname, extname } from "node:path";
import { isDeepStrictEqual } from "node:util";
import {
  type Idea,
  type IdeaWritten,
  inSeconds,
  type Miss,
  type Note,
  type Sheet,
  type Shown,
  type ShownMedia,
  SoundPart,
  STEP_NAMES,
  type StepId,
} from "@framevise/spec";
import { filmPath } from "../film/confine.ts";
import { probe } from "../media/index.ts";
import { RefusalError } from "../process/refusal.ts";
import { heard } from "./heard.ts";
import { PAGES } from "./sheet.ts";

export type Kind = "picture" | "clip" | "sound" | "font" | "page";

export const KINDS: Record<string, Kind> = {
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
  /** Its place is shown without it, until it is made. */
  late?: true;
}

const LATE = { late: true } as const;

const PARTS = SoundPart.options;

/** Every file of the sheet, with what it has to be in this step. */
function pieces(sheet: Sheet, step: StepId): Piece[] {
  const only: readonly Kind[] =
    step === "moment" || sheet.alsoMoment
      ? ["clip"]
      : step === "looks" || step === "explore"
        ? ["picture", "clip"]
        : ["picture"];
  return [
    ...(sheet.answers ?? []).flatMap((a, i) =>
      a.file
        ? [
            {
              ...{ file: a.file, as: a.id, kinds: only, of: `The answer ${i + 1}, "${a.title}"` },
              ...(step === "intent" || step === "explore" ? LATE : {}),
            },
          ]
        : [],
    ),
    ...(sheet.answers ?? []).flatMap(({ id, title, letters }) =>
      letters
        ? [
            {
              ...{ file: letters, as: `${id}-letters`, kinds: ["picture"] as const },
              of: `The letters of "${title}"`,
            },
          ]
        : [],
    ),
    ...(sheet.pictures ?? []).map(({ file, title }, i) => ({
      ...{ file, as: `picture-${i + 1}`, kinds: ["picture", "clip"] as const, ...LATE },
      of: `The picture ${i + 1}, "${title}"`,
    })),
    ...(sheet.rows ?? []).flatMap((row, i) =>
      [row, ...(row.others ?? [])].flatMap(({ file, value }, n) =>
        file
          ? [
              {
                ...{ file, as: `row-${i + 1}-${n + 1}`, kinds: ["sound"] as const, ...LATE },
                of: `The row "${row.name}", ${value}`,
              },
            ]
          : [],
      ),
    ),
    ...(sheet.moments ?? []).map(({ file, title }, i) => ({
      ...{ file, as: `moment-${i + 1}`, kinds: ["picture"] as const },
      of: `The moment ${i + 1}, "${title}"`,
    })),
    ...(sheet.sound
      ? [{ file: sheet.sound, as: "sound", kinds: ["sound"] as const, of: "The song or voice" }]
      : []),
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
    ...PARTS.flatMap((part) => {
      const file = sheet.sounds?.[part];
      return file ? [{ file, as: part, kinds: ["sound"] as const, of: `The ${part} alone` }] : [];
    }),
    ...(sheet.takes ?? []).map(({ id, file, title }) => ({
      ...{ file, as: `take-${id}`, kinds: ["sound"] as const, of: `"${title}"` },
    })),
  ];
}

/** By how many seconds a sound may be longer or shorter than the film it belongs to. */
const APART = 0.2;
const tenths = (seconds: number) => Math.round(seconds * 10) / 10;

/** What of a sheet's sounds, scenes and takes does not fit the seconds of its files. */
function unfit(
  { file, answers = [], sounds, scenes = [], takes = [] }: Sheet,
  secondsOf: (file: string) => number | undefined,
): { misses: Miss[]; notes: string[] } {
  const clips = [...(file ? [file] : []), ...answers.flatMap((a) => a.file ?? [])];
  const lengths = clips.flatMap((clip) => secondsOf(clip) ?? []);
  const notes = PARTS.flatMap((part) => {
    const own = sounds?.[part];
    const long = own ? secondsOf(own) : undefined;
    if (!own || long === undefined) return [];
    const off = lengths.find((length) => Math.abs(length - long) > APART);
    return off === undefined
      ? []
      : [
          `${own} lasts ${inSeconds(tenths(long))} and the film ${inSeconds(tenths(off))}: a part of the sound is as long as the film, with silence where it has none. Have it made so.`,
        ];
  });
  for (const { title, file: own, lines = [] } of takes) {
    const long = secondsOf(own);
    const last = lines.at(-1)?.to ?? 0;
    if (long === undefined || last <= long + APART) continue;
    notes.push(
      `"${title}": its last sentence ends at second ${last}, and ${own} lasts ${inSeconds(tenths(long))}.`,
    );
  }
  const end = Math.max(...lengths, 0);
  const late = scenes.findIndex(({ to }) => to > end + APART);
  const misses =
    late < 0 || end === 0
      ? []
      : [
          {
            message: `In "scenes", number ${late + 1} ends at second ${scenes[late]?.to}, and the film at ${tenths(end)}. Write the seconds of this film.`,
          },
        ];
  return { misses, notes };
}

/** The size an SVG says it has; undefined where it is none. */
export function svgSize(
  text: string,
): { w: number; h: number } | Record<string, never> | undefined {
  const head = /<svg\b[^>]*>/.exec(text)?.[0];
  if (!head) return undefined;
  const box = /viewBox\s*=\s*["']\s*[\d.+-]+[\s,]+[\d.+-]+[\s,]+([\d.]+)[\s,]+([\d.]+)/.exec(head);
  const [w = 0, h = 0] = box
    ? box.slice(1).map(Number)
    : ["width", "height"].map((side) =>
        Number(new RegExp(`\\s${side}\\s*=\\s*["']([\\d.]+)(?:px)?["']`).exec(head)?.[1]),
      );
  return w > 0 && h > 0 ? { w: Math.ceil(w), h: Math.ceil(h) } : {};
}

/** `file`, or the picture beside it with the same name and another ending, where only that is there. */
export function pictureThere(dir: string, file: string): string {
  const is = (path: string) => statSync(filmPath(dir, path), { throwIfNoEntry: false })?.isFile();
  if (is(file)) return file;
  const bare = file.slice(0, file.length - extname(file).length);
  const pictures = Object.keys(KINDS).filter((ending) => KINDS[ending] === "picture");
  return pictures.map((ending) => `${bare}${ending}`).find(is) ?? file;
}

const messageOf = (e: unknown) => (e instanceof Error ? e.message : String(e));

/** What is wrong with the copy, or what was measured of it; `tell` hears what refuses nothing. */
async function measured(
  path: string,
  copy: string,
  kind: Kind,
  tell: (line: string) => void,
): Promise<ShownMedia | string> {
  const bytes = statSync(copy).size;
  if (bytes === 0) return "is empty";
  if (kind === "font") {
    const start = readFileSync(copy).subarray(0, 4).toString("latin1");
    return FONTS.includes(start) ? { path } : "is no font that opens";
  }
  if (kind === "page") return { path };
  if (extname(copy).toLowerCase() === ".svg") {
    const size = svgSize(readFileSync(copy, "utf8"));
    return size ? { path, ...size } : "is no picture that opens";
  }
  let of: Awaited<ReturnType<typeof probe>>;
  try {
    of = await probe(copy);
  } catch (e) {
    if (/ENOENT|executable not found/i.test(messageOf(e))) {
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
  if (!(duration > 0)) return "has no length";
  // A track in which nothing is heard is no sound.
  const { silent, lines } = audio ? await heard(copy, duration) : { silent: true, lines: [] };
  if (audio && silent) tell("its sound is silent from start to end");
  for (const line of lines) tell(line);
  return { ...size, ...seconds, sound: !silent };
}

/** What came of copying one piece: its copy, what is wrong with it, or that it is not there yet. */
type Copied = { path: string } & (
  | { found: ShownMedia; to: string; kind: Kind }
  | { miss: string }
  | { absent: true }
);

/** Copies `piece` into `folder` and measures the copy; `tell` hears what refuses nothing. */
async function copyPiece(
  dir: string,
  folder: string,
  { file, as, kinds, of }: Piece,
  tell: (line: string) => void,
): Promise<Copied> {
  const ending = extname(file).toLowerCase();
  const path = `${folder}/${as}${ending}`;
  const kind = KINDS[ending];
  if (!kind || !kinds.includes(kind)) {
    const wanted =
      kinds.length > 3 ? "" : `: it has to be ${kinds.map((k) => ENDINGS[k]).join(" or ")}`;
    return { path, miss: `${of}: ${file} cannot be shown here${wanted}.` };
  }
  const from = filmPath(dir, file);
  if (!statSync(from, { throwIfNoEntry: false })?.isFile()) return { path, absent: true };
  const to = filmPath(dir, path);
  mkdirSync(dirname(to), { recursive: true });
  copyFileSync(from, to, constants.COPYFILE_FICLONE);
  const found = await measured(path, to, kind, (line) => tell(`${file}: ${line}`));
  if (typeof found === "string") return { path, miss: `${of}: ${file} ${found}. Make it again.` };
  chmodSync(to, 0o444);
  return { path, found, to, kind };
}

const notThere = ({ file, of }: Piece) => ({
  message: `${of}: ${file} is not there. Make it, or write its right name.`,
});

/** Copies the ideas of the answer `id` into a folder of their own; a refusal leaves no copy. */
export async function copyIdeas(
  dir: string,
  step: StepId,
  id: string,
  ideas: readonly IdeaWritten[],
): Promise<Idea[]> {
  const folder = `shown/${step}/${id}`;
  const misses: Miss[] = [];
  const kept: Idea[] = [];
  try {
    for (const [i, idea] of ideas.entries()) {
      const { file, title } = idea;
      const piece: Piece = {
        ...{ file, as: idea.id, kinds: ["picture", "clip"] },
        of: `The idea ${i + 1}, "${title}"`,
      };
      const copy = await copyPiece(dir, folder, piece, () => {});
      if ("miss" in copy) misses.push({ message: copy.miss });
      else if ("absent" in copy) misses.push(notThere(piece));
      else {
        const { path, again: _, ...measures } = copy.found;
        kept.push({ ...idea, ...measures, id: `${id}-${idea.id}`, file: path });
      }
    }
    if (misses.length === 0) return kept;
    throw new RefusalError({ error: "validation", message: "Nothing was sent yet.", misses });
  } catch (e) {
    rmSync(filmPath(dir, folder), { recursive: true, force: true });
    throw e;
  }
}

/** Copies and measures the files of `sheet` for its `round`, with what is worth telling of them; a refusal leaves no copy. */
export async function copyShown(
  dir: string,
  step: StepId,
  round: number,
  sheet: Sheet,
  options: { brought?: boolean } = {},
): Promise<{ shown: Shown; notes: string[] }> {
  const folder = `shown/${step}/${round}`;
  const misses: Miss[] = [];
  const media: ShownMedia[] = [];
  const notes: string[] = [];
  const copies = new Map<string, string>();
  const late: NonNullable<Shown["late"]> = [];
  // What an engine that stopped half way left there was never shown.
  rmSync(filmPath(dir, folder), { recursive: true, force: true });
  try {
    for (const piece of pieces(sheet, step)) {
      const { file } = piece;
      const copy = await copyPiece(dir, folder, piece, (line) => notes.push(line));
      const { path } = copy;
      if ("miss" in copy) {
        misses.push({ message: copy.miss });
        continue;
      }
      if ("absent" in copy) {
        if (piece.late) {
          copies.set(file, path);
          late.push({ file, path });
        } else misses.push(notThere(piece));
        continue;
      }
      if (step === "intent" && !options.brought) late.push({ file, path });
      const { found, to, kind } = copy;
      if (step === "moment" && found.sound === false)
        notes.push(`${file}: there is nothing to hear`);
      if (kind === "page") {
        const text = readFileSync(to, "utf8");
        if (!/\S/.test(text)) misses.push({ message: `${file} is empty. Write it first.` });
      }
      copies.set(file, path);
      media.push(found);
    }
    const fits = unfit(
      sheet,
      (file) => media.find(({ path }) => path === copies.get(file))?.seconds,
    );
    misses.push(...fits.misses);
    notes.push(...fits.notes);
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
  // A file named twice is shown from the last of its copies.
  const places = late.filter(({ file, path }) => copies.get(file) === path);
  return {
    shown: {
      ...{ round, sheet: named(sheet, copies), media },
      ...(places.length > 0 ? { late: places } : {}),
    },
    notes,
  };
}

/** What `shown` still misses. */
export const missingOf = ({ late = [], media }: Shown): NonNullable<Shown["late"]> =>
  late.filter(({ path }) => !media.some((m) => m.path === path));

/** `sheet` with the copies in place of the files it names. */
function named(sheet: Sheet, copies: ReadonlyMap<string, string>): Sheet {
  const copied = <T extends { file?: string | undefined }>(item: T): T =>
    item.file === undefined ? item : { ...item, file: copies.get(item.file) ?? item.file };
  return {
    ...copied(sheet),
    ...(sheet.answers
      ? {
          answers: sheet.answers.map((a) => ({
            ...copied(a),
            ...(a.letters ? { letters: copies.get(a.letters) ?? a.letters } : {}),
          })),
        }
      : {}),
    ...(sheet.found ? { found: sheet.found.map(copied) } : {}),
    ...(sheet.pictures ? { pictures: sheet.pictures.map(copied) } : {}),
    ...(sheet.moments ? { moments: sheet.moments.map(copied) } : {}),
    ...(sheet.sound ? { sound: copies.get(sheet.sound) ?? sheet.sound } : {}),
    ...(sheet.rows
      ? {
          rows: sheet.rows.map((row) => ({
            ...copied(row),
            ...(row.others ? { others: row.others.map(copied) } : {}),
          })),
        }
      : {}),
    ...(sheet.page ? { page: copies.get(sheet.page) ?? sheet.page } : {}),
    ...(sheet.takes ? { takes: sheet.takes.map(copied) } : {}),
    ...(sheet.sounds
      ? {
          sounds: Object.fromEntries(
            PARTS.flatMap((part) => {
              const file = sheet.sounds?.[part];
              return file ? [[part, copies.get(file) ?? file]] : [];
            }),
          ),
        }
      : {}),
  };
}

/** Whether `sheet` and its files are what `last` showed, with nothing in it that is new. */
export function sameShown(dir: string, step: StepId, last: Shown, sheet: Sheet): boolean {
  const folder = `shown/${step}/${last.round}`;
  const all = pieces(sheet, step).map(({ file, as }) => ({
    file,
    path: `${folder}/${as}${extname(file).toLowerCase()}`,
  }));
  const same = named(sheet, new Map(all.map(({ file, path }) => [file, path])));
  if (!isDeepStrictEqual(same, last.sheet)) return false;
  const bytes = (path: string) => {
    const at = filmPath(dir, path);
    return statSync(at, { throwIfNoEntry: false })?.isFile() ? readFileSync(at) : undefined;
  };
  return last.media.every(({ path }) => {
    const now = bytes(all.findLast((one) => one.path === path)?.file ?? path);
    return now !== undefined && bytes(path)?.equals(now);
  });
}

type Seen = { file?: string | undefined };
/** What a comment is about, where that is one thing with a file of its own. */
function seenAt(sheet: Sheet, { at, time, range }: Note["where"]): Seen | undefined {
  if (at?.picture) return sheet.pictures?.[at.picture - 1];
  if (at?.moment) return sheet.moments?.[at.moment - 1];
  if (at?.answer) return sheet.answers?.find(({ id }) => id === at.answer);
  if (time !== undefined || range !== undefined) return { file: sheet.file };
  return undefined;
}

/**
 * Whether `sheet` shows what a comment is about just as he saw it in `last`: the same words, and a
 * file with the same bytes. What came into its place on screen since he wrote is no longer that.
 */
export function asItWas(dir: string, last: Shown, sheet: Sheet, { where, sent }: Note): boolean {
  const { file: then, ...was } = seenAt(last.sheet, where) ?? {};
  const { file: now, ...is } = seenAt(sheet, where) ?? {};
  if (!then || !now || !sent || !isDeepStrictEqual(was, is)) return false;
  const [old, made] = [then, now].map((file) => filmPath(dir, file)) as [string, string];
  const copy = statSync(old, { throwIfNoEntry: false });
  if (!copy?.isFile() || !statSync(made, { throwIfNoEntry: false })?.isFile()) return false;
  return copy.ctimeMs <= Date.parse(sent) && readFileSync(old).equals(readFileSync(made));
}

/** Whether `file` is there and is another than its copy, which was made before it. */
function isNewer(file: string, copy: string): boolean {
  const [now, then] = [file, copy].map((at) => statSync(at, { throwIfNoEntry: false }));
  if (!now?.isFile() || !then) return now?.isFile() ?? false;
  return now.ctimeMs > then.ctimeMs && !readFileSync(file).equals(readFileSync(copy));
}

/**
 * The files of the round on screen that were made since, each beside the copy it goes in for: `take`
 * puts them there and gives the round with them, `leave` forgets them. One that does not open is told
 * and changes nothing: it may still be on its way. `places` are those looked at, all of them by itself.
 */
export async function madeSince(
  dir: string,
  last: Shown,
  places: NonNullable<Shown["late"]> = last.late ?? [],
): Promise<{ take(): Shown; leave(): void; notes: string[] } | undefined> {
  const media: ShownMedia[] = [];
  const notes: string[] = [];
  const beside = (path: string) => filmPath(dir, `${dirname(path)}/next-${basename(path)}`);
  for (const { file, path } of places) {
    const kind = KINDS[extname(path)];
    const from = filmPath(dir, file);
    if (!kind || !isNewer(from, filmPath(dir, path))) continue;
    const to = beside(path);
    mkdirSync(dirname(to), { recursive: true });
    rmSync(to, { force: true });
    copyFileSync(from, to, constants.COPYFILE_FICLONE);
    const told: string[] = [];
    const found = await measured(path, to, kind, (line) => told.push(`${file}: ${line}`));
    if (typeof found === "string") {
      rmSync(to, { force: true });
      notes.push(`${file} ${found}. Make it again.`);
      continue;
    }
    chmodSync(to, 0o444);
    notes.push(...told);
    media.push(found);
  }
  if (media.length === 0) return notes.length === 0 ? undefined : { ...nothing(last), notes };
  const take = () => {
    for (const { path } of media) renameSync(beside(path), filmPath(dir, path));
    const kept = last.media.map((was) => {
      const one = media.find(({ path }) => path === was.path);
      return one ? { ...one, again: (was.again ?? 0) + 1 } : was;
    });
    const first = media.filter(({ path }) => !kept.some((one) => one.path === path));
    return { ...last, media: [...kept, ...first] };
  };
  const leave = () => {
    for (const { path } of media) rmSync(beside(path), { force: true });
  };
  return { take, leave, notes };
}

const nothing = (last: Shown) => ({ take: () => last, leave() {} });

/** The sheet of a step that the user brought along: his page alone. */
export function broughtSheet(step: StepId): Sheet | undefined {
  const page = PAGES[step];
  return page === undefined ? undefined : { say: "You brought this.", page };
}
