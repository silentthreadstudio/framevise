/**
 * What a gate's board shows: the files the stage's `expects` name and, for styleframes, the moments
 * of its plan. All of it is read from the disk as it is now, under the media route's confinement:
 * nothing here records what was there at submit (DEBT-89).
 */
import { closeSync, readdirSync, readSync, realpathSync, statSync } from "node:fs";
import { extname, join } from "node:path";
import {
  Concept,
  FormatId,
  type RoomFile,
  type RoomMoment,
  type RoomSubmission,
  type Stage,
  StyleframePlan,
  SUBMISSION_FILES_MAX,
} from "@framevise/spec";
import { inside } from "../../film/confine.ts";
import { readFilmJson } from "../../film/index.ts";
import { filmRoot, openFilmFile } from "./media.ts";

/** The most folder entries one listing looks at, so links that fan out cannot run it away. */
const WALK_MAX = 20_000;

const KINDS: Record<string, RoomFile["kind"]> = {
  ".md": "document",
  ".txt": "document",
  ".json": "document",
  ".png": "image",
  ".jpg": "image",
  ".jpeg": "image",
  ".webp": "image",
  ".gif": "image",
  ".svg": "image",
  ".wav": "audio",
  ".mp3": "audio",
  ".m4a": "audio",
  ".mp4": "video",
  ".mov": "video",
  ".webm": "video",
};

export function readSubmission(dir: string, stage: Stage): RoomSubmission {
  const root = filmRoot(dir);
  if (!root) return { files: [], truncated: false };
  const listing = listFiles(root, stage.expects);
  const moments = stage.id === "styleframes" ? readMoments(root) : undefined;
  const critics = stage.expects.includes("concept.json") ? readCritics(root) : {};
  return { ...listing, ...(moments ? { moments } : {}), ...critics };
}

/** The files at and under `expects`, sorted by path, at most `SUBMISSION_FILES_MAX` of them. */
function listFiles(
  root: string,
  expects: readonly string[],
): { files: RoomFile[]; truncated: boolean } {
  const found = new Map<string, RoomFile>();
  let looked = 0;
  let truncated = false;
  const full = () => found.size > SUBMISSION_FILES_MAX || looked > WALK_MAX;

  /** `above` holds the real folders being walked, so a link back to one of them ends there. */
  const visit = (path: string, above: ReadonlySet<string>) => {
    if (full()) return;
    looked++;
    let real: string;
    let folder: boolean;
    try {
      real = realpathSync.native(join(root, path));
      folder = statSync(real).isDirectory();
    } catch {
      return;
    }
    if (folder) {
      if (above.has(real) || !(real === root || inside(root, real))) return;
      const within = new Set(above).add(real);
      // A folder sorts as its name with the `/` its files' paths carry.
      const names = readdirSync(real, { withFileTypes: true })
        .map((entry) => (entry.isDirectory() ? `${entry.name}/` : entry.name))
        .sort();
      for (const name of names) visit(join(path, name.replace(/\/$/, "")), within);
      return;
    }
    // The media route's own open: what it would not serve is not listed.
    const file = openFilmFile(root, path);
    if (!file) return;
    closeSync(file.fd);
    const kind = KINDS[extname(path).toLowerCase()] ?? "other";
    found.set(path, { path, kind, bytes: file.size });
  };

  for (const path of expects.map((p) => p.replace(/\/$/, "")).sort()) {
    try {
      visit(path, new Set());
    } catch {
      // A folder that cannot be listed leaves the listing incomplete.
      truncated = true;
    }
  }
  const files = [...found.values()].sort((a, b) => (a.path < b.path ? -1 : 1));
  return {
    files: files.slice(0, SUBMISSION_FILES_MAX),
    truncated: truncated || full(),
  };
}

/**
 * What `concept.json` says a critic said of each option: nothing for one that names no critic, and
 * `criticsUnreadable` when the file does not parse.
 */
function readCritics(root: string): Pick<RoomSubmission, "critics" | "criticsUnreadable"> {
  let raw: unknown;
  try {
    raw = readFilmJson(root, "concept.json");
  } catch {
    return { criticsUnreadable: true };
  }
  const concept = Concept.safeParse(raw);
  if (!concept.success) return { criticsUnreadable: true };
  const critics = concept.data.options.flatMap(({ id, critic }) =>
    critic ? [{ id, ...critic }] : [],
  );
  return critics.length > 0 ? { critics } : {};
}

/** The plan's moments with their stills, or undefined when there is no plan that reads. */
function readMoments(root: string): RoomMoment[] | undefined {
  let raw: unknown;
  try {
    raw = readFilmJson(root, "styleframes/plan.json");
  } catch {
    return undefined;
  }
  const plan = StyleframePlan.safeParse(raw);
  if (!plan.success) return undefined;
  return plan.data.moments.map(({ id, beat, t, why }) => ({
    id,
    beat,
    t,
    why,
    stills: FormatId.options.flatMap((format) => {
      const path = `styleframes/${id}/${format}.png`;
      const size = pngSize(root, path);
      return size ? [{ format, path, ...size }] : [];
    }),
  }));
}

/** A still's size in pixels from its PNG header, or undefined when there is no such PNG. */
function pngSize(root: string, path: string): { width: number; height: number } | undefined {
  const file = openFilmFile(root, path);
  if (!file) return undefined;
  try {
    const head = Buffer.alloc(24);
    if (readSync(file.fd, head, 0, head.length, 0) < head.length) return undefined;
    if (head.toString("latin1", 12, 16) !== "IHDR") return undefined;
    const width = head.readUInt32BE(16);
    const height = head.readUInt32BE(20);
    return width > 0 && height > 0 ? { width, height } : undefined;
  } finally {
    closeSync(file.fd);
  }
}
