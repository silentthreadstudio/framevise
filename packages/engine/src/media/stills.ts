/**
 * A styleframe still: one rendered frame copied to `styleframes/<moment>/<format>.png`, given a
 * manifest row and held to the format's text floor. The film folder is written by agents, so
 * nothing is written through a symlink that leads out of it.
 */
import { createHash } from "node:crypto";
import { lstatSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import type { Film, FormatId } from "@framevise/spec";
import { checkFloors } from "../checks/floors.ts";
import { inside, realTarget } from "../film/confine.ts";
import { appendAssets, MANIFEST, readManifest } from "../manifest/index.ts";
import { RefusalError } from "../process/index.ts";

/** The absolute path of `path` in the film folder `dir`, refused when it really lies outside. */
export function filmTarget(dir: string, path: string): string {
  const root = realTarget(dir);
  const real = realTarget(join(root, path));
  if (!inside(root, real)) {
    throw new RefusalError({
      error: "validation",
      message: `${path} leads outside the film folder, to ${real}`,
    });
  }
  return real;
}

export interface StillInput {
  /** The film folder. */
  dir: string;
  film: Pick<Film, "formats">;
  moment: string;
  beat: string;
  /** Seconds from the start of the beat or window. */
  t: number;
  format: FormatId;
  /** The rendered frame, a PNG. */
  frame: string;
  /** The job that rendered it. */
  job: string;
}

export interface SavedStill {
  /** The still, relative to the film folder. */
  path: string;
  /** Whether its text holds the floor. */
  ok: boolean;
  /** What the floor check found. */
  message: string;
}

export async function saveStill(input: StillInput): Promise<SavedStill> {
  const { dir, moment, format } = input;
  const path = `styleframes/${moment}/${format}.png`;
  const to = filmTarget(dir, path);
  const bytes = readFileSync(input.frame);
  mkdirSync(dirname(to), { recursive: true });
  // Written beside and renamed over, so a symlink at the still's name is replaced, not followed.
  const temp = `${to}.tmp`;
  rmSync(temp, { force: true });
  writeFileSync(temp, bytes, { flag: "wx" });
  renameSync(temp, to);
  record(input, path, createHash("sha256").update(bytes).digest("hex"));
  const floors = await checkFloors({ film: input.film, files: { [format]: to }, every: 1 });
  return { path, ok: floors.ok, message: floors.findings.map((f) => f.message).join("; ") };
}

/** A manifest row for the still, unless its latest row already holds these bytes. */
function record(input: StillInput, path: string, sha256: string): void {
  const { dir, moment, format } = input;
  if (lstatSync(join(dir, MANIFEST), { throwIfNoEntry: false })?.isSymbolicLink()) {
    throw new RefusalError({
      error: "validation",
      message: `${MANIFEST} is a symlink, and the engine writes through none`,
    });
  }
  const rows = readManifest(dir);
  const own = rows.filter((r) => r.files.some((f) => f.path === path));
  if (own.at(-1)?.files.some((f) => f.path === path && f.sha256 === sha256)) return;
  const taken = new Set(rows.map((r) => r.id));
  let n = own.length + 1;
  while (taken.has(`styleframe-${moment}-${format}-${n}`)) n++;
  appendAssets(dir, [
    {
      id: `styleframe-${moment}-${format}-${n}`,
      kind: "image",
      files: [{ path, sha256 }],
      tool: "hyperframes",
      capability: "render",
      provider: "hyperframes",
      params: { beat: input.beat, t: input.t },
      cost: { credits: 0 },
      licence: { id: "unknown", commercial: "unknown" },
      made: { step: "styleframes", job: input.job, at: new Date().toISOString() },
    },
  ]);
}
