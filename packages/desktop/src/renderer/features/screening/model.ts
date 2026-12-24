/** The screening room's rules, apart from the screen: what is watched and what must load first. */
import type { FormatId, GateOption, RoomFile, RoomSubmission } from "@framevise/spec";
import {
  holding as boardHolding,
  readiness as boardReadiness,
  toLookAt as boardToLookAt,
  type Hold,
  type Load,
  named,
  type Readiness,
  type Size,
} from "../../shared/review/model.ts";
import type { Scene } from "./scenes.ts";

/** The gates that are watched, not read. */
export const SCREENED = ["animatic", "beat", "film"] as const;
export type Screened = (typeof SCREENED)[number];

export function screenedGate(gateId: string): Screened | undefined {
  const stage = gateId.slice(gateId.lastIndexOf(".") + 1);
  return SCREENED.find((s) => s === stage);
}

/** What the room reads of `film.json`: the rate every frame number counts in, and the formats. */
export interface Film {
  fps: number;
  formats: Partial<Record<FormatId, Size>>;
  /** Absent when film.json does not time them. */
  scenes?: Scene[];
}

export const formatsIn = (film: Film) => Object.keys(film.formats) as FormatId[];

/** Where the film gate's renders are: the engine lists no file for that stage. */
export const filmDeliverable = (film: string, format: string) =>
  `film/renders/${film}-${format}.mp4`;

/** One thing to watch, in every format it has: a beat, a voice take or a cut of the film. */
export interface Part {
  id: string;
  label: string;
  /** The option this is a take of. */
  option?: string;
  files: Partial<Record<FormatId, RoomFile>>;
}

export interface Programme {
  parts: Part[];
  /** Takes that are sound alone, by the option each belongs to. */
  sounds: { option: string; file: RoomFile }[];
  /** Offered options with nothing here to watch or hear. */
  unmatched: string[];
  /** Submitted pictures and sound that are not played here. */
  aside: RoomFile[];
  /** Why it cannot be said which file is meant: two for one place, or one with no format. */
  doubts: string[];
}

const VIDEO = /\.(mp4|mov|webm)$/i;

/** `name-9x16` or `9x16` split into the name and the format, for the film's formats. */
function formatOf(stem: string, formats: readonly FormatId[]) {
  const format = formats.find((f) => stem === f || stem.endsWith(`-${f}`));
  return format && { format, base: stem.slice(0, Math.max(0, stem.length - format.length - 1)) };
}

/**
 * The option a rough cut's file is a take of, by its name: a folder or a file named for the option,
 * or a name ending in it. The longest id wins, so `b` does not take `take-b`.
 */
function takeOf(path: string, base: string, options: readonly GateOption[]): string | undefined {
  const folders = path.split("/").slice(2, -1);
  return options
    .map((o) => o.id)
    .filter((id) => folders.includes(id) || base === id || base.endsWith(`-${id}`))
    .sort((a, b) => b.length - a.length)[0];
}

export function programme(
  gate: Screened,
  film: string,
  submission: RoomSubmission | undefined,
  formats: readonly FormatId[],
  options: readonly GateOption[] = [],
): Programme {
  const media = (submission?.files ?? []).filter((f) => f.kind === "video" || f.kind === "audio");
  const parts = new Map<string, Part>();
  const sounds: Programme["sounds"] = [];
  const aside: RoomFile[] = [];
  const doubts: string[] = [];
  const two = (what: string, a: RoomFile, b: RoomFile) =>
    doubts.push(`Two files for ${what}: ${named(a.path)} and ${named(b.path)}.`);
  const add = (id: string, label: string, format: FormatId, file: RoomFile, option?: string) => {
    const part = parts.get(id) ?? { id, label, files: {}, ...(option ? { option } : {}) };
    const held = part.files[format];
    if (held) {
      two(`${label} ${ratio(format)}`, held, file);
      aside.push(file);
    } else part.files[format] = file;
    parts.set(id, part);
  };
  for (const file of media) {
    const name = file.path.slice(file.path.lastIndexOf("/") + 1);
    const stem = name.slice(0, name.lastIndexOf("."));
    const made = VIDEO.test(name) ? formatOf(stem, formats) : undefined;
    if (gate === "film") {
      const format = formats.find((f) => file.path === filmDeliverable(film, f));
      if (format) add(film, "Film", format, file);
      else aside.push(file);
      continue;
    }
    if (gate === "beat") {
      const beat = /^beats\/([^/]+)\/renders\/[^/]+$/.exec(file.path)?.[1];
      // The beat's own name wins over any other render in its folder.
      const own = beat && media.some((f) => f.path.startsWith(`beats/${beat}/renders/${beat}-`));
      if (beat && !made && VIDEO.test(name)) {
        doubts.push(`The format of ${named(file.path)} cannot be told from its name.`);
      }
      if (!beat || !made || (own && made.base !== beat)) aside.push(file);
      else if (own) add(beat, beat, made.format, file);
      else add(`${beat}/${made.base}`, made.base || beat, made.format, file);
      continue;
    }
    if (!file.path.startsWith("film/animatic/")) {
      aside.push(file);
      continue;
    }
    const option = takeOf(file.path, made ? made.base : stem, options);
    if (made) add(option ?? `cut:${made.base}`, option ?? "Rough cut", made.format, file, option);
    else if (option && file.kind === "audio") {
      const held = sounds.find((s) => s.option === option);
      if (held) two(`the sound of ${option}`, held.file, file);
      sounds.push({ option, file });
    } else aside.push(file);
  }
  const heard = new Set([
    ...sounds.map((s) => s.option),
    ...[...parts.values()].map((p) => p.option),
  ]);
  return {
    parts: [...parts.values()].sort((a, b) => a.id.localeCompare(b.id)),
    sounds,
    unmatched: options.map((o) => o.id).filter((id) => !heard.has(id)),
    aside,
    doubts,
  };
}

/** Every file that has to have loaded before an approval. */
export const watched = ({ parts, sounds }: Programme): RoomFile[] => [
  ...parts.flatMap((p) => Object.values(p.files)),
  ...sounds.map((s) => s.file),
];

/** What a video's own index says of it. */
export interface Facts {
  frames: number;
  /** Frames a second. */
  rate: number;
  sound: boolean;
  /** Its first frame is at zero and no edit list cuts it: frame n is at n / rate. */
  exact: boolean;
  /** Its frames do not all last the same. */
  variable: boolean;
}

export interface Seen {
  size?: Size;
  facts?: Facts;
}

/** What is watched, as the board's rules take a submission. */
const listed = (files: readonly RoomFile[], truncated: boolean): RoomSubmission => ({
  files: [...files],
  truncated,
});

/**
 * A video whose frames were not read. It is refused for exact frames (`unread`), so no look at it
 * another way can turn Approve on.
 */
const unframed = (file: RoomFile, load: Load | undefined, seen: Seen | undefined) =>
  file.kind === "video" && load === "unchecked" && !(seen?.size && seen.facts);

/** The files to be looked at another way, once everything has settled. */
export const toLookAt = (
  files: readonly RoomFile[],
  loads: ReadonlyMap<string, Load>,
  retried: ReadonlySet<string> | undefined,
  seen: ReadonlyMap<string, Seen>,
): string[] => {
  const ticked = boardToLookAt(listed(files, false), loads, retried);
  return ticked.filter(
    (path) => !files.some((f) => f.path === path && unframed(f, loads.get(path), seen.get(path))),
  );
};

export interface Material {
  online: boolean;
  film: Film | "loading" | "unreadable";
  /** The engine did not answer when film.json was read. */
  silent?: boolean;
  /** The engine did not answer the last read, so what is on screen is from the one before. */
  stale?: boolean;
  truncated: boolean;
  programme: Programme;
  loads: ReadonlyMap<string, Load>;
  seen: ReadonlyMap<string, Seen>;
  seenOutside: boolean;
  retried?: ReadonlySet<string>;
  /** Options are offered and none is picked. */
  unpicked: boolean;
}

/** The loads the board judges: a video refused for its frames is said by the room alone. */
const judged = (m: Material) =>
  new Map([
    ...m.loads,
    ...watched(m.programme)
      .filter((f) => unframed(f, m.loads.get(f.path), m.seen.get(f.path)))
      .map((f): [string, Load] => [f.path, "ready"]),
  ]);

/**
 * The files' own loads are judged by the board's rules. It reads a shape only for styleframes, which
 * the room never screens.
 */
const forBoard = (m: Material) => ({
  online: m.online,
  submission: listed(watched(m.programme), m.truncated),
  styleframes: false,
  loads: judged(m),
  shape: "unreadable" as const,
  seenOutside: m.seenOutside,
  retried: m.retried ?? new Set<string>(),
});

const UNREADABLE = "film.json could not be read, so the formats cannot be checked.";

export function readiness(m: Material): Readiness {
  if (!m.online) return { all: "The engine is not running." };
  if (m.film === "loading") return { all: "Reading film.json." };
  if (m.film === "unreadable") return { approve: UNREADABLE };
  const some = watched(m.programme).length > 0;
  const board = some ? boardReadiness(forBoard(m)) : {};
  if (board.all) return board;
  const approve =
    (m.stale
      ? "The engine did not answer the last read. Approve waits until it does."
      : undefined) ??
    // A list cut short is said first: what else is missing may only be unlisted.
    (m.truncated && some ? undefined : unfit(m.programme, m.film)) ??
    board.approve ??
    misfit(m, m.film) ??
    (m.unpicked ? "Pick a take to approve." : undefined);
  return approve ? { approve } : {};
}

/** What holds the approval back once all has settled, as the board says it, and the room's own. */
export function holding(m: Material & { pending: boolean }): Hold[] {
  const { online, film, pending } = m;
  if (!online || film === "loading") return [];
  if (film === "unreadable") {
    const say = m.silent ? "The engine did not answer when film.json was read." : UNREADABLE;
    return pending ? [{ say, files: [] }] : [];
  }
  if (watched(m.programme).some((f) => (m.loads.get(f.path) ?? "loading") === "loading")) return [];
  const holds = boardHolding({ ...forBoard(m), pending });
  const rest = pending && !m.truncated && (unfit(m.programme, film) ?? misfit(m, film));
  return rest ? [...holds, { say: rest, files: [] }] : holds;
}

/** A format as people write it: 16:9. */
const ratio = (format: string) => format.replace("x", ":");

/** What is wrong with what was submitted, whatever its files load as. */
function unfit({ parts, unmatched, doubts }: Programme, film: Film): string | undefined {
  if (doubts.length) return doubts.join(" ");
  if (parts.length === 0) return "There is no film to watch for this gate.";
  const missing = parts.flatMap((part) =>
    formatsIn(film)
      .filter((f) => !part.files[f])
      .map((f) => (parts.length > 1 ? `${part.label} ${ratio(f)}` : ratio(f))),
  );
  if (missing.length) return `No file for ${missing.join(", ")}.`;
  if (unmatched.length) return `Nothing to hear or watch for ${unmatched.map(named).join(", ")}.`;
  return undefined;
}

/** A file that loaded and is not the one `film.json` declares, or was never read. */
function misfit(m: Material, film: Film): string | undefined {
  return m.programme.parts.flatMap((part) =>
    formatsIn(film).flatMap((format) => {
      const file = part.files[format];
      const seen = file && m.seen.get(file.path);
      const wrong =
        file && (mismatch(format, film, seen) ?? unread(format, m.loads.get(file.path), seen));
      return wrong ? [wrong] : [];
    }),
  )[0];
}

/** A file that is not what `film.json` declares: another shape, or another rate. */
export function mismatch(format: FormatId, film: Film, seen: Seen | undefined): string | undefined {
  const want = film.formats[format];
  const { size, facts } = seen ?? {};
  if (want && size && Math.abs(size.w / size.h / (want.w / want.h) - 1) > 0.01) {
    return `The ${ratio(format)} file is ${size.w} × ${size.h}, not the shape film.json declares.`;
  }
  if (facts && Math.abs(facts.rate - film.fps) > 0.01) {
    const rate = Math.round(facts.rate * 100) / 100;
    return `The ${ratio(format)} file runs at ${rate} fps; film.json says ${film.fps}.`;
  }
  if (facts && !facts.exact) {
    return `The ${ratio(format)} file does not start at zero, or an edit list cuts it, so it cannot be stepped exactly. Make it again with framevise.`;
  }
  return undefined;
}

/** A video that loaded and was not read: nothing about it has been checked. */
export function unread(format: FormatId, load: Load | undefined, seen: Seen | undefined) {
  if (load !== "ready" && load !== "unchecked") return undefined;
  if (seen?.size && seen.facts) return undefined;
  return `The frames of the ${ratio(format)} file could not be read, so it cannot be stepped exactly. Make it again with framevise.`;
}

/** `00:00:01:15`: hours, minutes, seconds and the frame within the second. */
export function timecode(frame: number, fps: number): string {
  const whole = Math.round(fps);
  const two = (n: number) => String(n).padStart(2, "0");
  const seconds = Math.floor(frame / whole);
  const parts = [Math.floor(seconds / 3600), Math.floor(seconds / 60) % 60, seconds % 60];
  return [...parts, frame % whole].map(two).join(":");
}

/** `0:17.00`: minutes and seconds, to `digits` of a second. Never rounded up into the next one. */
export function moment(seconds: number, digits = 2): string {
  const unit = 10 ** digits;
  const whole = Math.floor(Math.max(seconds, 0) * unit + 1e-6);
  const rest = ((whole % (60 * unit)) / unit).toFixed(digits);
  const [second = "0", part] = rest.split(".");
  const written = `${Math.floor(whole / (60 * unit))}:${second.padStart(2, "0")}`;
  return part ? `${written}.${part}` : written;
}
