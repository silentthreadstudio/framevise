/**
 * Exports a finished film: asks where with the system's save window, has the chosen file made with
 * the watermark and the outro that are on, waits for it, and writes it there. The app writes it, not
 * the engine: macOS gives the place that was chosen in the window to this app alone. The file is
 * read over the room, as the page reads it. It goes on when the page goes to another film, and each
 * film has one export at a time.
 */
import { existsSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { open, statfs } from "node:fs/promises";
import { homedir } from "node:os";
import { basename, dirname, join } from "node:path";
import { exportName } from "@framevise/engine/client";
import {
  type ExportAdds,
  ExportAs,
  RoomExport,
  type RoomExportRequest,
  RoomFinished,
} from "@framevise/spec";
import type { IpcMainInvokeEvent, WebContents } from "electron";
import type { ExportAsk, ExportState, RoomHandover } from "../preload/bridge.ts";

export interface ExportOptions {
  room(): RoomHandover | null;
  /** The save window with this place in it; undefined when it was closed without one. */
  choose(suggested: string): Promise<string | undefined>;
  /** Where the last folder is kept, and the one before there is any. */
  kept: string;
  first: string;
  tell(state: ExportState): void;
  /** Shows a file in the Finder. */
  reveal(file: string): void;
  fetch?: typeof fetch;
  /** The bytes that are free where a folder lies. */
  free?(folder: string): Promise<number>;
  lookMs?: number;
}

/** What goes wrong, in the words the page shows. */
class Trouble extends Error {}

/** The number stays with its unit at the end of a line. */
const megabytes = (bytes: number) => `${Math.max(1, Math.round(bytes / 1e6))}\u00a0MB`;
const CHANGED = "The film is being changed again, so nothing was exported.";
const NOT_MADE = "This file could not be made. Export the original instead.";
const UNMADE = "The film with these on could not be made. Export again, or switch them off.";
const GONE = "The file is not there any more. Open the film again, and it is made anew.";
const SILENT = "framevise stopped before the file was there. Start it, and export again.";
/** The page is told no more often than it can draw. */
const TELL_MS = 80;

const freeIn = async (folder: string) => {
  const { bavail, bsize } = await statfs(folder);
  return bavail * bsize;
};

export function createExporter(options: ExportOptions) {
  const { room, choose, kept, first, tell, reveal } = options;
  const get = options.fetch ?? fetch;
  const free = options.free ?? freeIn;
  const states = new Map<string, ExportState>();
  const running = new Map<string, { stop: AbortController; file?: string }>();

  const say = (state: ExportState) => {
    states.set(state.film, state);
    tell(state);
  };

  const lastFolder = (): string => {
    try {
      const { folder } = JSON.parse(readFileSync(kept, "utf8")) as { folder?: unknown };
      if (typeof folder === "string" && existsSync(folder)) return folder;
    } catch {}
    return first;
  };

  const ask = async (path: string, signal?: AbortSignal, body?: unknown): Promise<Response> => {
    const at = room();
    if (!at) throw new Trouble(SILENT);
    const url = `${at.origin}/room/v0/${path}?token=${encodeURIComponent(at.token)}`;
    try {
      return await get(url, {
        ...(signal ? { signal } : {}),
        ...(body === undefined
          ? {}
          : {
              method: "POST",
              headers: { "content-type": "application/json" },
              body: JSON.stringify(body),
            }),
      });
    } catch (e) {
      if (signal?.aborted) throw e;
      throw new Trouble(SILENT);
    }
  };
  const filesOf = async (film: string, signal?: AbortSignal): Promise<RoomFinished> => {
    const reply = await ask(`films/${encodeURIComponent(film)}`, signal);
    if (!reply.ok) throw new Trouble(GONE);
    const { finished } = (await reply.json()) as { finished?: unknown };
    if (finished === undefined) throw new Trouble(CHANGED);
    return RoomFinished.parse(finished);
  };

  const exportOf = async (film: string, body?: RoomExportRequest, signal?: AbortSignal) => {
    const reply = await ask(`films/${encodeURIComponent(film)}/export`, signal, body);
    if (!reply.ok) throw new Trouble(CHANGED);
    return RoomExport.parse(await reply.json());
  };

  /** The chosen file once it is made. What it carries is what was on when he pressed Export. */
  const ready = async (
    { film, as, of }: { film: string; as: ExportAs; of: ExportAdds | undefined },
    at: string,
    signal: AbortSignal,
  ) => {
    if (as === "original" || !of) return (await filesOf(film, signal)).original;
    const carries = of.watermark !== "none" || of.outro;
    let file = (await exportOf(film, { of, make: as }, signal))[as];
    try {
      for (;;) {
        if ("path" in file) return file;
        if (file.state === "failed") throw new Trouble(carries ? UNMADE : NOT_MADE);
        const { done } = file;
        say({ film, as, state: "waiting", file: at, ...(done === undefined ? {} : { done }) });
        await new Promise((next) => setTimeout(next, options.lookMs ?? 500));
        signal.throwIfAborted();
        file = (await exportOf(film, { of }, signal))[as];
      }
    } catch (e) {
      // The plain files are made anyway.
      if (signal.aborted && carries) await exportOf(film, { of, stop: as }).catch(() => {});
      throw e;
    }
  };

  const write = async (
    { film, as }: { film: string; as: ExportAs },
    { path, bytes }: { path: string; bytes: number },
    at: string,
    signal: AbortSignal,
  ) => {
    const room = await free(dirname(at)).catch(() => Number.POSITIVE_INFINITY);
    if (room < bytes) {
      throw new Trouble(
        `The disk is full. This file needs ${megabytes(bytes)}, and ${megabytes(room)} are free.`,
      );
    }
    const parts = [film, ...path.split("/")].map(encodeURIComponent).join("/");
    const reply = await ask(`media/${parts}`, signal);
    if (!reply.ok || !reply.body) throw new Trouble(GONE);
    const out = await open(at, "w");
    const one = running.get(film);
    if (one) one.file = at;
    try {
      let done = 0;
      let told = 0;
      for await (const chunk of reply.body as unknown as AsyncIterable<Uint8Array>) {
        signal.throwIfAborted();
        for (let from = 0; from < chunk.length; ) {
          from += (await out.write(chunk, from)).bytesWritten;
        }
        done += chunk.length;
        if (Date.now() - told < TELL_MS) continue;
        told = Date.now();
        say({ film, as, state: "copying", file: at, done: Math.min(1, done / bytes) });
      }
      if (done !== bytes) throw new Trouble(GONE);
    } finally {
      await out.close().catch(() => {});
    }
  };

  const start = async (film: string, as: ExportAs): Promise<void> => {
    if (running.has(film)) return;
    const stop = new AbortController();
    const own: { stop: AbortController; file?: string } = { stop };
    running.set(film, own);
    let at: string | undefined;
    try {
      const files = await filesOf(film, stop.signal);
      const of =
        as === "original" ? undefined : (await exportOf(film, undefined, stop.signal)).chosen;
      const folder = lastFolder();
      at = await choose(join(folder, exportName(files, as, folder)));
      if (!at) return say({ film, as, state: "cancelled" });
      // Over the file it is read from, it would be written empty.
      if (real(dirname(at)) === real(files.folder.replace(/^~(?=\/)/, homedir()))) {
        throw new Trouble("This is the film's own folder. Choose another one.");
      }
      const file = await ready({ film, as, of }, at, stop.signal);
      await write({ film, as }, file, at, stop.signal);
      // The next one is offered beside it.
      try {
        writeFileSync(kept, JSON.stringify({ folder: dirname(at) }));
      } catch {}
      say({ film, as, state: "done", file: at });
    } catch (e) {
      // Half a film is no film.
      if (own.file) rmSync(own.file, { force: true });
      if (stop.signal.aborted) return say({ film, as, state: "cancelled" });
      say({ film, as, state: "failed", why: whyOf(e, at) });
    } finally {
      running.delete(film);
    }
  };

  return {
    /** One message of the page, answered with how the film's export stands. */
    async asked({ film, act, as }: ExportAsk): Promise<ExportState | null> {
      if (act === "start" && as) await start(film, as);
      else if (act === "stop") running.get(film)?.stop.abort();
      else if (act === "again" && !running.has(film)) states.delete(film);
      else if (act === "show") {
        const { file } = states.get(film) ?? {};
        if (file && existsSync(file)) reveal(file);
        else if (file) {
          const why = "The file is not where you put it any more. Export it again.";
          say({ film, as: states.get(film)?.as ?? "publish", state: "failed", why });
        }
      }
      return states.get(film) ?? null;
    },
    /** Whether a file is being made or written. */
    busy: () => running.size > 0,
    /** The app ends: what is half written is taken away. */
    close() {
      for (const { stop, file } of running.values()) {
        stop.abort();
        if (file) rmSync(file, { force: true });
      }
    },
  };
}

const real = (path: string) => {
  try {
    return realpathSync(path);
  } catch {
    return path;
  }
};

function whyOf(e: unknown, at: string | undefined): string {
  if (e instanceof Trouble) return e.message;
  const folder = at ? basename(dirname(at)) : "that folder";
  const { code } = e as NodeJS.ErrnoException;
  if (code === "ENOSPC" || code === "EDQUOT") return "The disk is full. Free some space on it.";
  if (code === "EACCES" || code === "EPERM" || code === "EROFS") {
    return `framevise may not write in ${folder}. Choose another folder.`;
  }
  if (code === "ENOENT" || code === "ENXIO" || code === "EIO") {
    return `${folder} is not there any more. Choose another folder.`;
  }
  return "The file could not be written. Export it again, or choose another folder.";
}

const ACTS = new Set(["start", "stop", "again", "show", "state"]);

/** Answers the window's own main frame, and nothing that is not one of the five messages. */
export function exportHandler(
  contents: Pick<WebContents, "mainFrame">,
  asked: (ask: ExportAsk) => Promise<ExportState | null>,
) {
  return (event: Pick<IpcMainInvokeEvent, "senderFrame">, ask: unknown) => {
    const { film, act, as } = (ask ?? {}) as Record<string, unknown>;
    if (event.senderFrame !== contents.mainFrame) return null;
    if (typeof film !== "string" || typeof act !== "string" || !ACTS.has(act)) return null;
    const chosen = ExportAs.safeParse(as).data;
    return asked({ film, act: act as ExportAsk["act"], ...(chosen ? { as: chosen } : {}) });
  };
}
