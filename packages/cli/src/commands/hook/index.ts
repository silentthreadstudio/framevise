/**
 * `framevise hook stop`: the opt-in Claude Code Stop hook (D6). Claude reads exit 2 from a Stop
 * hook as "keep working" with stderr as the instruction, so the hook exits 2 only while a gate of
 * the film is pending: the main session opened it and must go back to `gate wait`, or, when no
 * decision can come of it now, do what the engine's refusal of that wait says. Everything else
 * lets the stop through with exit 0, so the hook never blocks a stop by accident: no film, no
 * engine, an engine refusal, unreadable input, or `stop_hook_active` (Claude is already continuing
 * because of this hook, which keeps it from looping).
 *
 * `framevise hook guard` (`guard.ts`) holds the steps of a new film, and `framevise hook listen`
 * (`listen.ts`) wakes its Director when the user writes to the team.
 */

import { type EngineClient, EngineError } from "@framevise/engine/client";
import type { Gate } from "@framevise/spec";
import { findFilm, HOOK_WAIT_MS, linkEngine } from "../../engine-link/index.ts";
import type { Command } from "../../main.ts";
import type { Outcome } from "../../output/index.ts";
import { guard } from "./guard.ts";
import { listen } from "./listen.ts";

/** The exit code Claude Code reads as a blocked stop. */
const BLOCK = 2;

/** What `framevise hook stop` answers when the stop goes through: an empty hook output. */
const PASS: Outcome = { body: {} };

/** The hook's JSON on stdin, or undefined when there is none (a terminal) or it is not JSON. */
async function readInput(): Promise<unknown> {
  if (process.stdin.isTTY) return undefined;
  process.stdin.setEncoding("utf8");
  let text = "";
  for await (const chunk of process.stdin) text += chunk;
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
}

/** What to do about one pending gate: go back to its wait, or what a wait on it would refuse. */
async function told(engine: EngineClient, gate: Gate): Promise<string> {
  try {
    await engine.gateWait({ gate_id: gate.gate_id, maxMs: 1 });
  } catch (e) {
    if (e instanceof EngineError && e.body.message) return e.body.message;
  }
  return (
    `The ${gate.stage} gate is still pending: run framevise gate wait ${gate.gate_id} ` +
    "--json until it is decided."
  );
}

/** What to do about the film's pending gates; nothing when film or engine cannot be reached. */
async function pendingWork(film: string | undefined): Promise<string[]> {
  try {
    const dir = findFilm(film);
    const engine = await linkEngine(true, HOOK_WAIT_MS);
    const { gates } = await engine.status({ film: dir });
    const pending = gates.filter((gate) => gate.status === "pending");
    // Gates held back by one step are told with its one sentence.
    return [...new Set(await Promise.all(pending.map((gate) => told(engine, gate))))];
  } catch {
    return [];
  }
}

const stop: Command = {
  usage: "[--film <dir>]",
  run: async ({ values }) => {
    const input = await readInput().catch(() => undefined);
    if ((input as { stop_hook_active?: unknown } | null)?.stop_hook_active === true) return PASS;
    const work = await pendingWork(values.film as string | undefined);
    if (work.length === 0) return PASS;
    const reason = work.join(" ");
    process.stderr.write(`${reason}\n`);
    return { body: { decision: "block", reason }, exit: BLOCK };
  },
};

const hook: Command = {
  subcommands: { guard: guard(readInput), listen: listen(readInput), stop },
};

export default hook;
