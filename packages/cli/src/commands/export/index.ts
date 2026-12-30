/**
 * `framevise export [--as original|publish|send] [--to <folder>]`: one file of a film that has its
 * last yes. It waits until that file is made. With a folder it is copied there under the film's
 * name, beside what is there; without one it says where the file lies.
 *
 * `--watermark`, `--corner` and `--outro` put framevise's watermark on the copy and its outro after
 * it. What was chosen stays for the next film; who never chose gets neither.
 */
import { constants, copyFileSync, rmSync, statSync } from "node:fs";
import { join, resolve } from "node:path";
import { type EngineClient, exportName } from "@framevise/engine/client";
import {
  ExportAdds,
  type ExportAddsAsked,
  ExportAs,
  type RoomCopy,
  type RoomFinished,
} from "@framevise/spec";
import { quoted } from "../../control/index.ts";
import { linkFilm } from "../../engine-link/index.ts";
import type { Command } from "../../main.ts";
import { progress } from "../../making/index.ts";
import { EXIT, told, UsageError } from "../../output/index.ts";

const USAGE =
  "[--as original|publish|send] [--to <folder>] [--watermark moving|name|mark|none] " +
  "[--corner auto|top-left|top-right|bottom-left|bottom-right] [--outro | --no-outro] " +
  "[--film <dir>] [--json]";
const NOTHING: NonNullable<RoomFinished["adds"]> = {
  ...{ watermark: "none", corner: "auto", outro: false },
};
/** What leaves the film as it is. */
const WITHOUT = "--watermark none --no-outro";
const SIGNALS = ["SIGINT", "SIGTERM", "SIGHUP"] as const;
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

/** What was asked to be put on the film, as far as it was named. */
function asked(values: Record<string, unknown>, as: ExportAs): ExportAddsAsked {
  const wrong = new UsageError(`framevise export ${USAGE}`);
  if (values.outro && values["no-outro"]) throw wrong;
  const adds = ExportAdds.partial().safeParse({
    ...(values.watermark === undefined ? {} : { watermark: values.watermark }),
    ...(values.corner === undefined ? {} : { corner: values.corner }),
    ...(values.outro || values["no-outro"] ? { outro: values.outro === true } : {}),
  }).data;
  if (!adds) throw wrong;
  if (as === "original" && Object.keys(adds).length > 0) {
    throw new UsageError(
      "the original is the film as it is: a watermark and the outro go with --as publish or send",
    );
  }
  return adds;
}

/**
 * Waits until the file is there, or could not be made. Stopped by Ctrl+C or by the host, it stops a
 * copy with a watermark or an outro too; the others are made anyway.
 */
async function made(
  engine: EngineClient,
  film: string,
  as: ExportAs,
  wanted: ExportAddsAsked,
  quiet: boolean,
): Promise<{ files: RoomFinished; file: RoomCopy }> {
  const say = quiet ? () => {} : progress();
  let files = await engine.finished(
    as === "original" ? { film } : { film, adds: wanted, make: as },
  );
  // From here on just this, whatever is chosen elsewhere meanwhile.
  const { place: _, kept, ...adds } = files.adds ?? { ...NOTHING };
  const stop = () => {
    if (as !== "original") engine.finished({ film, adds, stop: as }).catch(() => {});
  };
  const stops = carries(adds) ? SIGNALS : [];
  for (const signal of stops) process.on(signal, stop);
  try {
    for (;;) {
      const file = files[as];
      if ("path" in file || file.state === "failed") {
        return {
          files: kept && files.adds ? { ...files, adds: { ...files.adds, kept } } : files,
          file,
        };
      }
      say({ progress: file.done });
      await new Promise((done) => setTimeout(done, LOOK_MS));
      files = await engine.finished(as === "original" ? { film } : { film, adds });
    }
  } finally {
    for (const signal of stops) process.off(signal, stop);
  }
}

const carries = ({ watermark, outro }: ExportAdds) => watermark !== "none" || outro;

/** What the copy carries, for a person; nothing where it is the film alone. */
function carried({ adds }: RoomFinished): string[] {
  if (!adds || !carries(adds)) return [];
  const { watermark, place, outro, kept } = adds;
  const corner = place?.corner?.replace("-", " ");
  return [
    ...(watermark === "none"
      ? []
      : [`Watermark: ${watermark}${corner ? `, ${corner}` : ""}. ${place?.why ?? ""}`.trim()]),
    ...(outro ? ["It ends with the outro of framevise."] : []),
    ...(kept ? [`As it was chosen before. Without it: ${WITHOUT}`] : []),
  ];
}

const exporting: Command = {
  usage: USAGE,
  options: {
    ...{ as: { type: "string" }, to: { type: "string" } },
    ...{ watermark: { type: "string" }, corner: { type: "string" } },
    ...{ outro: { type: "boolean" }, "no-outro": { type: "boolean" } },
  },
  run: async ({ positionals, values }) => {
    const as = ExportAs.safeParse(values.as ?? "publish").data;
    if (!as || positionals.length > 0) throw new UsageError(`framevise export ${USAGE}`);
    const adds = asked(values, as);
    const to = folderIn(values.to as string | undefined);
    const { engine, film } = await linkFilm(values.film as string | undefined);
    try {
      const { files, file } = await made(engine, film, as, adds, values.json === true);
      const lines = carried(files);
      if (!("path" in file)) {
        const message =
          lines.length > 0
            ? `This file was not made. ${file.why ?? ""} Without watermark and outro: ${WITHOUT}`
            : "This file could not be made. Export the film as it is: --as original";
        return { body: { error: "failed", message }, exit: EXIT.misses, text: [message] };
      }
      const { path, bytes } = file;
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
        body: {
          ...{ as, file: at, bytes, ...(same ? { same } : {}) },
          ...(lines.length > 0 ? { adds: files.adds } : {}),
        },
        text: [
          `${to ? "Exported" : "It is here"}: ${at} (${megabytes(bytes)})`,
          ...(same ? ["It could not be made much smaller, so it is the original."] : []),
          ...lines,
        ],
      };
    } catch (e) {
      return told(e);
    }
  },
};

export default exporting;
