/**
 * What a gate's board shows: the files the stage's `expects` name and, for styleframes, the moments
 * of its plan. All of it is read from the disk as it is now, under the media route's confinement:
 * nothing here records what was there at submit (DEBT-89). A downloaded film may be hostile and
 * every other request waits while this runs, so the walk, the plan and its moments are bounded.
 */
import { closeSync, lstatSync, readdirSync, readSync, realpathSync, statSync } from "node:fs";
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
import { RefusalError } from "../../process/index.ts";
import { filmRoot, openFilmFile } from "./media.ts";

/** The most folder entries one listing looks at, so links that fan out cannot run it away. */
const WALK_MAX = 20_000;

/**
 * How long one walk, and then one look for the stills, may take. An ordinary film's take a few
 * milliseconds; what takes longer is cut, and the answer says so.
 */
const WALK_MS = 200;

/**
 * The most moments the board takes, checked before the schema, whose id check compares every
 * moment with every other. The file list holds 500 files, so about 166 moments with their three
 * stills; this is six times that.
 */
export const MOMENTS_MAX = 1_000;

/** The longest `planError`; a schema's message can quote much of the file. */
const PLAN_ERROR_MAX = 300;

const PLAN = "styleframes/plan.json";

/** The time budget and its clock; tests set them. */
export interface Limits {
  walkMs?: number;
  now?: () => number;
}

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

export function readSubmission(dir: string, stage: Stage, limits: Limits = {}): RoomSubmission {
  const root = filmRoot(dir);
  if (!root) return { files: [], truncated: false };
  const { walkMs = WALK_MS, now = () => performance.now() } = limits;
  /** Says whether the time that starts here is up. */
  const timer = () => {
    const end = now() + walkMs;
    return () => now() > end;
  };
  const listing = {
    ...listFiles(root, stage.expects, timer()),
    ...(stage.expects.includes("concept.json") ? readCritics(root) : {}),
  };
  if (stage.id !== "styleframes") return listing;
  const plan = readPlan(root);
  if ("planError" in plan) return { ...listing, planError: plan.planError };
  if (!plan.moments) return listing;
  const late = timer();
  let cut = false;
  const moments = plan.moments.map(({ id, beat, t, why }): RoomMoment => {
    const stills = FormatId.options.flatMap((format) => {
      if (late()) {
        cut = true;
        return [];
      }
      const path = `styleframes/${id}/${format}.png`;
      const size = pngSize(root, path);
      return size ? [{ format, path, ...size }] : [];
    });
    return { id, beat, t, why, stills };
  });
  return { ...listing, truncated: listing.truncated || cut, moments };
}

/** The files at and under `expects`, sorted by path, at most `SUBMISSION_FILES_MAX` of them. */
function listFiles(
  root: string,
  expects: readonly string[],
  late: () => boolean,
): { files: RoomFile[]; truncated: boolean } {
  const found = new Map<string, RoomFile>();
  let looked = 0;
  let truncated = false;
  const full = () => found.size > SUBMISSION_FILES_MAX || looked > WALK_MAX || late();

  /** `above` holds the real folders being walked, so a link back to one of them ends there. */
  const visit = (path: string, above: ReadonlySet<string>) => {
    if (full()) {
      // Something is left unlooked at.
      truncated = true;
      return;
    }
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
    truncated: truncated || found.size > SUBMISSION_FILES_MAX,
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

/** The plan's moments, or why they cannot be shown; neither when there is no plan. */
function readPlan(root: string): { moments?: StyleframePlan["moments"] } | { planError: string } {
  const failed = (why: string) => ({
    planError: `the plan could not be read: ${why}`.slice(0, PLAN_ERROR_MAX),
  });
  let raw: unknown;
  try {
    raw = readFilmJson(root, PLAN);
  } catch (e) {
    if (noPlan(root)) return {};
    if (!(e instanceof RefusalError) || e.body.error === "not_found") {
      return failed(`${PLAN} cannot be opened; put an ordinary file there`);
    }
    // No path but the film's own reaches the room.
    return failed(e.message.replace(/, to [\s\S]*$/, "; replace the link with a copy of the file"));
  }
  const listed = (raw as { moments?: unknown } | null)?.moments;
  if (Array.isArray(listed) && listed.length > MOMENTS_MAX) {
    return failed(
      `${PLAN} has ${listed.length} moments, more than the ${MOMENTS_MAX} the board takes; cut some`,
    );
  }
  const plan = StyleframePlan.safeParse(raw);
  if (plan.success) return { moments: plan.data.moments };
  const [issue] = plan.error.issues;
  return failed(`${PLAN} ${issue?.path.join(".") ?? ""}: ${issue?.message ?? "is not valid"}`);
}

/** Whether nothing at all is where the plan goes; a link that leads nowhere is something. */
function noPlan(root: string): boolean {
  try {
    lstatSync(join(root, PLAN));
    return false;
  } catch (e) {
    return (e as { code?: unknown }).code === "ENOENT";
  }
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
