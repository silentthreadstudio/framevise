/**
 * What the makers' commands share: they start one job of the film that holds the page, say how far
 * it is on stderr, and end with what was made. Stopped by Ctrl+C or by the host, the command stops
 * its job too, which then leaves nothing.
 */
import { existsSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { type EngineClient, EngineUnavailableError } from "@framevise/engine/client";
import type { MakeStarted } from "@framevise/spec";
import { escaped, quoted } from "../control/index.ts";
import { linkFilm } from "../engine-link/index.ts";
import type { Input } from "../main.ts";
import { EXIT, type Outcome, told, UsageError } from "../output/index.ts";

/** How long the engine holds one question, so that how far it is is told while it goes on. */
const ASK_MS = 3_000;
const SIGNALS = ["SIGINT", "SIGTERM", "SIGHUP"] as const;

export type Told = Outcome & { text: string[] };

/** What every request of a maker names. */
interface Place {
  film: string;
  folder: string;
}

/**
 * Runs `start` for the film that holds `file`, or the one `--film` names, and waits for its job.
 */
export async function make(
  file: string,
  values: Input["values"],
  start: (engine: EngineClient, place: Place) => Promise<MakeStarted>,
): Promise<Told> {
  const folder = process.cwd();
  const at = dirname(resolve(folder, file));
  let stopping: (() => void) | undefined;
  try {
    const flag = values.film as string | undefined;
    const { engine, film } = await linkFilm(flag, existsSync(at) ? at : folder);
    const { job } = await start(engine, { film, folder });
    let stopped = false;
    stopping = () => {
      if (stopped) return;
      stopped = true;
      engine.jobCancel({ film, id: job }).catch(() => {});
    };
    for (const signal of SIGNALS) process.on(signal, stopping);
    const say = values.json === true ? () => {} : progress();
    for (;;) {
      const now = await engine.makeWait({ film, job, maxMs: ASK_MS });
      if (now.status === "pending") say(now);
      else if (now.status === "done") return { body: now.made, text: now.lines };
      else {
        const body = { error: now.status, message: now.message };
        return { body, exit: EXIT.misses, text: [now.message] };
      }
    }
  } catch (e) {
    if (stopping && e instanceof EngineUnavailableError) {
      // Its job ended with it. In plain words, for a maker who may not know that it runs at all.
      const again = "framevise stopped while it worked, and nothing was made: run it again.";
      return told(new EngineUnavailableError(again));
    }
    return told(e);
  } finally {
    for (const signal of SIGNALS) if (stopping) process.off(signal, stopping);
  }
}

/** Says on stderr why the job waits, and each tenth of it that is done. */
export function progress() {
  let last = "";
  return ({
    progress = 0,
    reason,
  }: {
    progress?: number | undefined;
    reason?: string | undefined;
  }) => {
    const tenth = Math.floor(progress * 10) * 10;
    const why = /^paused: load/.test(reason ?? "") ? "the computer is busy" : reason;
    const line = tenth > 0 ? `${tenth} % done` : why ? `it waits: ${why}` : "working";
    if (line === last) return;
    last = line;
    process.stderr.write(`${escaped(line)}\n`);
  };
}

/** The number a word is, for a second; anything else is refused by name. */
export function secondIn(word: string): number {
  const second = /^\d*\.?\d+$|^\d+\.$/.test(word) ? Number(word) : Number.NaN;
  if (Number.isFinite(second)) return second;
  throw new UsageError(`${quoted(word)} is no second: write a number, such as 2.5`);
}
