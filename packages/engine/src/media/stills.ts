/**
 * A styleframe still: one rendered frame copied to `styleframes/<moment>/<format>.png`, given a
 * manifest row and held to the format's text floor. The film folder is written by agents, so
 * nothing is written or deleted through a link in it (`filmPath`).
 */
import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import type { Film, FormatId } from "@framevise/spec";
import { checkFloors, PAGE_UNSEEN } from "../checks/floors.ts";
import { filmPath } from "../film/confine.ts";
import type { PageCopies } from "../jobs/hyperframes.ts";
import { appendAssets, MANIFEST, readManifest } from "../manifest/index.ts";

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
  /** The page it was drawn from, asked about anything under the floor. */
  page?: PageCopies;
}

export interface SavedStill {
  /** The still, relative to the film folder. */
  path: string;
  /** Whether its text holds the floor. */
  ok: boolean;
  /** What the floor check found. */
  message: string;
  /** What could not be told from text, for the owner to look at. */
  doubt?: string;
}

export async function saveStill(input: StillInput): Promise<SavedStill> {
  const { dir, moment, format } = input;
  const path = `styleframes/${moment}/${format}.png`;
  const temp = `${path}.tmp`;
  const bytes = readFileSync(input.frame);
  mkdirSync(dirname(filmPath(dir, path)), { recursive: true });
  // Written beside and renamed over, so the still is never half written.
  rmSync(filmPath(dir, temp, { linkItself: true }), { force: true });
  writeFileSync(filmPath(dir, temp), bytes, { flag: "wx" });
  renameSync(filmPath(dir, temp), filmPath(dir, path));
  record(input, path, createHash("sha256").update(bytes).digest("hex"));
  const files = { [format]: filmPath(dir, path) };
  const pages = input.page ? { pages: { [format]: input.page } } : {};
  const floors = await checkFloors({ film: input.film, files, every: 1, ...pages });
  const said = floors.findings.map((f) => f.message).join("; ");
  const doubt = floors.findings.flatMap((f) => (f.ok === null ? [f.message] : [])).join("; ");
  // A page that was not seen says nothing for the line: the still stays as its pixels judge it.
  const ok = !floors.findings.some((f) => f.ok === false || f.note === PAGE_UNSEEN);
  return { path, ok, message: said, ...(doubt ? { doubt } : {}) };
}

/** A manifest row for the still, unless its latest row already holds these bytes. */
function record(input: StillInput, path: string, sha256: string): void {
  const { dir, moment, format } = input;
  // Before it is read, and again before the row is added to it.
  filmPath(dir, MANIFEST);
  const rows = readManifest(dir);
  const own = rows.filter((r) => r.files.some((f) => f.path === path));
  if (own.at(-1)?.files.some((f) => f.path === path && f.sha256 === sha256)) return;
  const taken = new Set(rows.map((r) => r.id));
  let n = own.length + 1;
  while (taken.has(`styleframe-${moment}-${format}-${n}`)) n++;
  filmPath(dir, MANIFEST);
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
