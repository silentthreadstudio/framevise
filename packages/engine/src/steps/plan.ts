/**
 * The film plan between the Director, the user and the makers: what of it can be read while it is
 * written, the user's own order put into the sheet, and `plan.md`, the one page that whoever makes a
 * part of the film reads.
 */
import { randomBytes } from "node:crypto";
import { lstatSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { extname } from "node:path";
import {
  addedTitle,
  FilePath,
  inSeconds,
  lengthOf,
  MOMENT_WORDS,
  MOMENTS_MAX,
  type MomentOrder,
  momentsNow,
  NewIn,
  type PlanDraft,
  type RoomDecideRequest,
  rowKind,
  type Sheet,
  SheetMoment,
  SheetRow,
  type ShownMedia,
  stamp,
  withLength,
} from "@framevise/spec";
import { filmPath } from "../film/confine.ts";
import { readFilmFile } from "../film/read.ts";
import { probe } from "../media/index.ts";
import { cutShort, oneLine } from "./sheet.ts";
import { KINDS, pictureThere, svgSize } from "./shown.ts";

const SHEET = "show/plan.json";
const PAGE = "plan.md";
/** By this line framevise knows the page as its own. */
const OURS =
  "<!-- framevise wrote this page from show/plan.json, with the user's yes. What is decided later goes below. -->";

type Json = Record<string, unknown>;

function written(dir: string): Json | undefined {
  try {
    const raw: unknown = JSON.parse(readFilmFile(dir, SHEET, 256 * 1024).toString("utf8"));
    return typeof raw === "object" && raw !== null && !Array.isArray(raw)
      ? (raw as Json)
      : undefined;
  } catch {
    // Not there yet, or half written.
    return undefined;
  }
}

function put(dir: string, path: string, text: string): void {
  const beside = filmPath(dir, `${path}.${randomBytes(4).toString("hex")}`);
  writeFileSync(beside, text, { flag: "wx" });
  renameSync(beside, filmPath(dir, path));
}

/** Whether `file` was made before `at`; not where it is not there. */
export const madeBefore = (dir: string, file: string, at: string): boolean => {
  const made = lstatSync(filmPath(dir, file), { throwIfNoEntry: false })?.mtimeMs;
  return made !== undefined && made <= Date.parse(at);
};

const list = (value: unknown): unknown[] => (Array.isArray(value) ? value : []);

const FIELDS = Object.keys(SheetMoment.shape);

/**
 * The moment that `raw` holds, the `n`th of the plan, and what is wrong with it. One with too long a
 * text or without its sketch is there all the same, so that the film never seems to lack a part.
 */
function readMoment(raw: unknown, n: number): { moment?: SheetMoment; faults: string[] } {
  if (typeof raw !== "object" || raw === null) return { faults: [] };
  const own: Json = Object.fromEntries(
    Object.entries(raw).filter(([key, value]) => FIELDS.includes(key) && value !== false),
  );
  const faults: string[] = [];
  const called = `Moment ${n}${typeof own.title === "string" ? `, "${cutShort(own.title, 40)}"` : ""}`;
  for (const [field, most] of Object.entries(MOMENT_WORDS)) {
    const text = own[field];
    if (typeof text !== "string" || !/\S/.test(text)) continue;
    const { length } = oneLine(text);
    own[field] = cutShort(text, most);
    if (length > most) {
      faults.push(`${called}: "${field}" has ${length} letters and may have ${most}.`);
    }
  }
  if (!SheetMoment.shape.newIn.safeParse(own.newIn).success) {
    delete own.newIn;
    faults.push(`${called}: "newIn" holds only ${NewIn.options.join(", ")}.`);
  }
  if (!FilePath.safeParse(own.file).success) own.file = `tried/plan-${n}.png`;
  const { data, error } = SheetMoment.safeParse(own);
  if (data) return { moment: data, faults };
  const missing = [...new Set(error.issues.map(({ path }) => `"${String(path[0])}"`))].join(", ");
  return { faults: [`${called} is not shown yet: its ${missing} is missing or wrong.`] };
}

export interface Drafts {
  /** What of the plan can be read already; undefined before its first moment. */
  read(): Promise<PlanDraft | undefined>;
  /** The moments of it, without a look at their files. */
  moments(): SheetMoment[];
  /** Its sound, as the sheet names it. */
  sound(): string | undefined;
  /** What is wrong with its moments, each in a sentence. */
  faults(): string[];
}

export function openDrafts(dir: string): Drafts {
  /** What was measured of a file, by its path and its last change. */
  const known = new Map<string, ShownMedia | undefined>();
  const measured = async (path: string): Promise<ShownMedia | undefined> => {
    const kind = KINDS[extname(path).toLowerCase()];
    if (kind !== "picture" && kind !== "sound") return undefined;
    let key: string;
    try {
      const { mtimeMs, size } = lstatSync(filmPath(dir, path));
      if (size === 0) return undefined;
      key = `${path} ${mtimeMs} ${size}`;
    } catch {
      return undefined;
    }
    if (known.has(key)) return known.get(key);
    let of: ShownMedia | undefined;
    if (extname(path).toLowerCase() === ".svg") {
      const text = readFileSync(filmPath(dir, path), "utf8");
      const size = svgSize(text);
      // Half written, it would show a hole.
      return size && text.includes("</svg>") ? { path, ...size } : undefined;
    }
    try {
      const { video, duration } = await probe(filmPath(dir, path));
      if (kind === "sound") of = duration > 0 ? { path, seconds: duration } : undefined;
      else if (video?.w && video.h) of = { path, w: video.w, h: video.h };
    } catch {
      // It may still be on its way.
      return undefined;
    }
    if (known.size > 200) known.clear();
    known.set(key, of);
    return of;
  };
  const readIn = (raw: Json | undefined) =>
    list(raw?.moments)
      .slice(0, MOMENTS_MAX)
      .map((one, i) => readMoment(one, i + 1));
  const momentsIn = (raw: Json | undefined) =>
    sketched(
      dir,
      readIn(raw).flatMap(({ moment }) => moment ?? []),
    );
  return {
    faults: () => readIn(written(dir)).flatMap(({ faults }) => faults),
    moments: () => momentsIn(written(dir)),
    sound: () => FilePath.safeParse(written(dir)?.sound).data,
    read: async () => {
      const raw = written(dir);
      const moments = momentsIn(raw);
      if (moments.length === 0) return undefined;
      const rows = list(raw?.rows)
        .flatMap((row) => SheetRow.safeParse(row).data ?? [])
        .slice(0, 6);
      const sound = FilePath.safeParse(raw?.sound).data;
      const say = typeof raw?.say === "string" && /\S/.test(raw.say) ? raw.say.trim() : undefined;
      const files = new Set([
        ...moments.map(({ file }) => file),
        ...rows.flatMap((row) => [row.file, ...(row.others ?? []).map(({ file }) => file)]),
        sound,
      ]);
      const media: ShownMedia[] = [];
      for (const file of files) {
        const one = file && (await measured(file));
        if (one) media.push(one);
      }
      return {
        ...(say ? { say: say.slice(0, 8_000) } : {}),
        ...(rows.length > 0 ? { rows } : {}),
        ...(sound ? { sound } : {}),
        moments,
        media,
      };
    },
  };
}

/** `moments` with the sketches that are there, however these were saved. */
export const sketched = (dir: string, moments: readonly SheetMoment[]): SheetMoment[] =>
  moments.map((one) => ({ ...one, file: pictureThere(dir, one.file) }));

/**
 * Puts into the Director's own sheet what the user changed of the round `shown`, so that nobody has
 * to copy it by hand. False where the sheet is not that round any more.
 */
export function applyOrder(
  dir: string,
  shown: Sheet,
  order: MomentOrder | undefined,
  changes: NonNullable<RoomDecideRequest["changes"]>,
): boolean {
  const raw = written(dir);
  const moments = list(raw?.moments) as Json[];
  const same =
    raw !== undefined &&
    moments.length === shown.moments?.length &&
    moments.every((one, i) => one?.title === shown.moments?.[i]?.title);
  if (!raw || !same) return false;
  const next: Json = { ...raw };
  const rows = (list(raw.rows) as Json[]).map((row) => ({ ...row }));
  if (order) {
    let added = 0;
    next.moments = order.map((one) => {
      if ("of" in one) {
        const own = moments[one.of - 1] ?? {};
        return one.seconds === undefined ? own : { ...own, seconds: one.seconds };
      }
      added++;
      const see = one.see ?? "The user wants a moment here, and did not say what happens in it.";
      return { title: addedTitle(one.see), seconds: one.seconds, file: free(dir, added), see };
    });
    const at = shown.rows?.findIndex((row) => rowKind(row) === "length") ?? -1;
    const length = rows[at];
    if (length) length.value = withLength(String(length.value), lengthOf(next.moments as never));
  }
  for (const { row, value } of changes) {
    const own = rows[row - 1];
    if (!own || own.value === value) continue;
    const others = list(own.others) as Json[];
    const taken = others.find((other) => other.value === value);
    const { value: before, line, file, size } = own;
    const was = {
      value: before,
      ...(line ? { line } : {}),
      ...(file ? { file } : {}),
      ...(size ? { size } : {}),
    };
    own.value = value;
    delete own.line;
    delete own.file;
    if (taken?.line) own.line = taken.line;
    if (taken?.file) own.file = taken.file;
    if (taken?.size) own.size = taken.size;
    if (taken) own.others = others.map((other) => (other === taken ? was : other));
  }
  if (rows.length > 0) next.rows = rows;
  put(dir, SHEET, `${JSON.stringify(next, null, 2)}\n`);
  return true;
}

/** A name for a sketch that nobody has drawn yet. */
function free(dir: string, n: number): string {
  for (let i = n; ; i++) {
    const path = `tried/plan-new-${i}.png`;
    if (!lstatSync(filmPath(dir, path), { throwIfNoEntry: false })) return path;
  }
}

const cell = (text: string | undefined) => (text ?? "").replace(/\s+/g, " ").replaceAll("|", "\\|");

/**
 * Writes the plan with the user's yes for the makers. A page that somebody wrote by hand is kept
 * beside it, as `plan-before.md`.
 */
export function writePage(
  dir: string,
  of: {
    title: string | undefined;
    /** The round he said yes to, and the files it was made from, where these can be told. */
    sheet: Sheet;
    order: MomentOrder | undefined;
    /** The rows as he changed them, by name. */
    rows: ReadonlyMap<string, string>;
    /** What else he said: his answer to the question, his notes. */
    said: readonly string[];
  },
): void {
  const { title, sheet, order, rows, said } = of;
  const { moments = [], weak, sound } = sheet;
  const own = written(dir);
  const now = momentsNow(moments, order ?? moments.map((_, i) => ({ of: i + 1 })));
  const length = sheet.rows?.find((row) => rowKind(row) === "length");
  const news = moments.some((one) => one.new);
  const lines = [
    OURS,
    `# ${title ?? "The film"}: the plan`,
    "",
    sheet.say,
    "",
    ...(sheet.rows ?? []).map((row) => {
      const value =
        rows.get(row.name) ??
        (row === length && order ? withLength(row.value, lengthOf(now)) : row.value);
      return `- ${row.name}: ${value}`;
    }),
    "",
    `| Seconds | Moment | We see | We hear | It becomes |${news ? " New in the picture |" : ""} Sketch |`,
    `|---|---|---|---|---|---|${news ? "---|" : ""}`,
    ...now.map(({ title: name, see, seconds, at, moment }) => {
      const words = [cell(see ?? "not said yet"), cell(moment?.hear), cell(moment?.becomes)];
      if (news) words.push(cell(moment?.new));
      const big = `${moment?.big ? " (the big moment)" : ""}${moment?.hard ? " (hard to make)" : ""}`;
      return `| ${stamp(at)} to ${stamp(at + seconds)}, ${inSeconds(seconds)} | ${cell(name)}${big} | ${words.join(" | ")} | ${moment?.file ?? "none yet"} |`;
    }),
    "",
    ...(sound
      ? [
          `Its sound: ${typeof own?.sound === "string" ? own.sound : sound}, from the film's first second.${
            order ? " **The user changed the moments since: it is not cut to them yet.**" : ""
          }`,
          "",
        ]
      : []),
    ...(weak ? [`Not sure yet: ${weak}`, ""] : []),
    ...(said.length > 0 ? ["What the user said to it:", ...said.map((one) => `- ${one}`), ""] : []),
  ];
  let there: string | undefined;
  try {
    there = readFileSync(filmPath(dir, PAGE), "utf8");
  } catch {
    // The first one.
  }
  if (there !== undefined && !there.startsWith(OURS)) put(dir, "plan-before.md", there);
  put(dir, PAGE, lines.join("\n"));
}
