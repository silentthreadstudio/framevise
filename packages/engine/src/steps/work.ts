/**
 * What happens in a new film between a yes and the next thing to judge: the helpers that the
 * Director called and those that came back, what it last wrote to the user, and the newest pictures
 * and clips that the team saved. A host tells of it (`host.ts`), and the room shows it.
 */
import { lstatSync, readdirSync, type Stats } from "node:fs";
import { extname, join } from "node:path";
import {
  FilePath,
  type FindKind,
  type RoomFile,
  type RoomHelper,
  type RoomWork,
  type StepId,
  WORK_FILES_MAX,
  WORK_HELPERS_MAX,
} from "@framevise/spec";
import type { HostRow } from "../journal/index.ts";

/** How long a helper may be silent, with no end told, before nobody says that it works. */
const SILENT_MS = 30 * 60_000;
/** The folders the team works in, and those that its pictures come to from Look on. */
const FOLDERS = ["tried", "research"];
const LATER_FOLDERS = [...FOLDERS, "tests", "film"];
const EARLY = new Set<StepId>(["intent", "explore", "plan"]);
/** The most pictures shown of one folder: the rest of a film's worth of them says nothing more. */
const PER_FOLDER = 4;
/** The most names read: a folder of frames is not worth more time than that. */
const NAMES_MAX = 5_000;

export interface Helper {
  /** The first call of it, which stays when it is called again. */
  first: string;
  /** The call that started it, as the host names it. */
  call: string;
  /** Its own id, once the host has told it. */
  id?: string | undefined;
  /** The name the Director gave it, with which it can be written to again. */
  name?: string | undefined;
  agent: string;
  task: string;
  step: StepId;
  session: string;
  since: string;
  /** When it last ended. */
  until?: string | undefined;
  /** What it brings to the table of Explore, and because of which find. */
  brings?: FindKind | undefined;
  from?: string | undefined;
  question?: string | undefined;
  /** The scenes of the film that it makes, by their number in the plan. */
  scenes?: number[] | undefined;
}

/** The helpers of a film, in the order they were first called. */
export function helpersIn(rows: readonly { row: HostRow }[]): Helper[] {
  const helpers: Helper[] = [];
  /** Ends told before the host said whose they are. */
  const early = new Map<string, string>();
  for (const { row } of rows) {
    if (row.what === "called") {
      const { what: _, helper: id, at: since, handed: __, found: ___, ...call } = row;
      const known = id === undefined ? undefined : helpers.find((h) => h.id === id);
      if (!known) helpers.push({ ...call, first: call.call, id, since });
      else if (known.until !== undefined || known.step !== call.step) {
        Object.assign(known, { ...call, since, until: undefined });
      }
    } else if (row.what === "runs") {
      const found = helpers.findLast((h) => h.call === row.call);
      if (found) {
        found.id = row.helper;
        found.until ??= early.get(row.helper);
      }
    } else if (row.what === "ended") {
      const found = helpers.findLast((h) => h.call === row.call || (h.id && h.id === row.helper));
      if (found) found.until = row.at;
      else if (row.helper) early.set(row.helper, row.at);
    }
  }
  return helpers;
}

/** How `helper` stands; `seen` is when it last did something, as far as the host told. */
export function stateOf(
  { since, until }: Helper,
  seen: number | undefined,
  now = Date.now(),
): Pick<RoomHelper, "state" | "until"> {
  // It waited for work of its own, ended for the host, and went on.
  const again = until !== undefined && seen !== undefined && seen > Date.parse(until) + 1_000;
  if (until !== undefined && !again) return { state: "back", until };
  const last = Math.max(Date.parse(since), seen ?? 0);
  return { state: now - last > SILENT_MS ? "silent" : "working" };
}

/** The work in `step` of the film in `dir`. */
export function workOf(
  rows: readonly { row: HostRow }[],
  step: StepId,
  dir: string,
  seen: ReadonlyMap<string, number>,
): Omit<RoomWork, "director"> {
  const helpers = helpersIn(rows)
    .filter((h) => h.step === step)
    .map((h) => ({
      ...{ id: h.first, agent: h.agent, task: h.task, since: h.since },
      ...stateOf(h, h.id === undefined ? undefined : seen.get(h.id)),
      ...(h.brings ? { brings: h.brings } : {}),
      ...(h.from ? { from: h.from } : {}),
      ...(h.question ? { question: h.question } : {}),
    }))
    // Reversed first, so that of two calls in one moment the later one leads.
    .reverse()
    .sort((a, b) => Date.parse(b.since) - Date.parse(a.since))
    .slice(0, WORK_HELPERS_MAX);
  const told = rows.findLast(({ row }) => row.what === "told")?.row;
  return {
    helpers,
    ...(told?.what === "told" ? { told: { text: told.text, at: told.at } } : {}),
    files: filesIn(dir, EARLY.has(step) ? FOLDERS : LATER_FOLDERS),
  };
}

const KINDS: Record<string, RoomFile["kind"]> = {
  ...{ ".png": "image", ".jpg": "image", ".jpeg": "image", ".webp": "image", ".gif": "image" },
  ...{ ".mp4": "video", ".mov": "video", ".webm": "video" },
};

/** The files in `within`, folders of the film, and in the folders in them: folder by folder. */
export function* foldersIn(
  dir: string,
  within: readonly string[],
): Generator<{ path: string; stat: Stats }[]> {
  const folders = [...within];
  let names = 0;
  for (let folder = folders.shift(); folder !== undefined; folder = folders.shift()) {
    let entries: string[];
    try {
      // A link may lead out of the film.
      if (!lstatSync(join(dir, folder)).isDirectory()) continue;
      entries = readdirSync(join(dir, folder));
    } catch {
      continue;
    }
    const here: { path: string; stat: Stats }[] = [];
    for (const name of entries) {
      if (++names > NAMES_MAX) break;
      if (name.startsWith(".") || name === "node_modules") continue;
      const path = `${folder}/${name}`;
      const stat = lstatSync(join(dir, path), { throwIfNoEntry: false });
      if (stat?.isDirectory()) folders.push(path);
      else if (stat?.isFile() && stat.size > 0 && FilePath.safeParse(path).success) {
        here.push({ path, stat });
      }
    }
    yield here;
  }
}

/** The newest pictures and clips in `within`, folders of the film. */
function filesIn(dir: string, within: readonly string[]): RoomWork["files"] {
  const found: RoomWork["files"] = [];
  for (const files of foldersIn(dir, within)) {
    const here = files.flatMap(({ path, stat }) => {
      const kind = KINDS[extname(path).toLowerCase()];
      return kind ? [{ path, kind, bytes: stat.size, at: stat.mtime.toISOString() }] : [];
    });
    here.sort(newest);
    const pictures = here.filter((f) => f.kind === "image").slice(0, PER_FOLDER);
    found.push(...pictures, ...here.filter((f) => f.kind === "video"));
  }
  return found.sort(newest).slice(0, WORK_FILES_MAX);
}

/** Whether `path` is a picture or a clip in one of the team's folders. */
export function isWorkFile(dir: string, path: string): boolean {
  const [folder = "", ...rest] = path.split("/");
  if (rest.length === 0 || !LATER_FOLDERS.includes(folder)) return false;
  if (!KINDS[extname(path).toLowerCase()]) return false;
  return lstatSync(join(dir, path), { throwIfNoEntry: false })?.isFile() ?? false;
}

/** The clips in `tried/`, the newest first. */
export const triedClips = (dir: string): string[] =>
  filesIn(dir, ["tried"]).flatMap(({ kind, path }) => (kind === "video" ? [path] : []));

const newest = (a: { at: string }, b: { at: string }) => Date.parse(b.at) - Date.parse(a.at);
