/**
 * `framevise export [--as original|publish|send] [--to <folder>]`: one file of a film that has its
 * last yes. It waits until that file is made. With a folder it is copied there under the film's
 * name, beside what is there; without one it says where the file lies.
 */
import { constants, copyFileSync, rmSync, statSync } from "node:fs";
import { join, resolve } from "node:path";
import { type EngineClient, exportName } from "@framevise/engine/client";
import { ExportAs, type RoomFinished } from "@framevise/spec";
import { quoted } from "../../control/index.ts";
import { linkFilm } from "../../engine-link/index.ts";
import type { Command } from "../../main.ts";
import { progress } from "../../making/index.ts";
import { EXIT, told, UsageError } from "../../output/index.ts";

const USAGE = "[--as original|publish|send] [--to <folder>] [--film <dir>] [--json]";
/** How often the file is looked for while it is made. */
const LOOK_MS = 1_000;

const megabytes = (bytes: number) => `${Math.max(1, Math.round(bytes / 1e6))} MB`;

/** The folder a file is copied into, which has to be there. */
function folderIn(typed: string | undefined): string | undefined {
  if (typed === undefined) return undefined;
  const folder = resolve(typed);
  if (typed && statSync(folder, { throwIfNoEntry: false })?.isDirectory()) return folder;
  throw new UsageError(`there is no folder ${quoted(typed)}: name one that is there after --to`);
}

/** Why a copy failed, for a person. */
function why(e: unknown, folder: string, bytes: number): string {
  const { code } = e as NodeJS.ErrnoException;
  if (code === "ENOSPC") return `The disk is full: this file needs ${megabytes(bytes)}.`;
  if (code === "EACCES" || code === "EPERM" || code === "EROFS") {
    return `Nothing can be written in ${folder}. Name another folder after --to.`;
  }
  return `The file was not copied: ${e instanceof Error ? e.message : e}`;
}

/** Waits until the file is there; undefined when it could not be made. */
async function made(engine: EngineClient, film: string, as: ExportAs, quiet: boolean) {
  const say = quiet ? () => {} : progress();
  for (;;) {
    const files: RoomFinished = await engine.finished({ film });
    const file = files[as];
    if ("path" in file) return { files, ...file };
    if (file.state === "failed") return undefined;
    say({ progress: file.done });
    await new Promise((done) => setTimeout(done, LOOK_MS));
  }
}

const exporting: Command = {
  usage: USAGE,
  options: { as: { type: "string" }, to: { type: "string" } },
  run: async ({ positionals, values }) => {
    const as = ExportAs.safeParse(values.as ?? "publish").data;
    if (!as || positionals.length > 0) throw new UsageError(`framevise export ${USAGE}`);
    const to = folderIn(values.to as string | undefined);
    const { engine, film } = await linkFilm(values.film as string | undefined);
    try {
      const file = await made(engine, film, as, values.json === true);
      if (!file) {
        const message = "This file could not be made. Export the film as it is: --as original";
        return { body: { error: "failed", message }, exit: EXIT.misses, text: [message] };
      }
      const { files, path, bytes } = file;
      const from = join(film, path);
      const at = to ? join(to, exportName(files, as, to)) : from;
      if (to) {
        try {
          copyFileSync(from, at, constants.COPYFILE_FICLONE | constants.COPYFILE_EXCL);
        } catch (e) {
          if ((e as NodeJS.ErrnoException).code !== "EEXIST") rmSync(at, { force: true });
          const message = why(e, to, bytes);
          return { body: { error: "failed", message }, exit: EXIT.misses, text: [message] };
        }
      }
      // As many bytes as the film: it came out no smaller to speak of.
      const same = as === "publish" && bytes === files.original.bytes;
      return {
        body: { as, file: at, bytes, ...(same ? { same } : {}) },
        text: [
          `${to ? "Exported" : "It is here"}: ${at} (${megabytes(bytes)})`,
          ...(same ? ["It could not be made much smaller, so it is the original."] : []),
        ],
      };
    } catch (e) {
      return told(e);
    }
  },
};

export default exporting;
