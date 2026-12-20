/**
 * `framevise hook stop`: the opt-in Claude Code Stop hook (D6). Claude reads exit 2 from a Stop
 * hook as "keep working" with stderr as the instruction, so the hook exits 2 only while a gate of
 * the film is pending: the main session opened it and must go back to `gate wait`. Everything else
 * lets the stop through with exit 0, so the hook never blocks a stop by accident: no film, no
 * engine, an engine refusal, unreadable input, or `stop_hook_active` (Claude is already continuing
 * because of this hook, which keeps it from looping).
 */
import type { Gate } from "@framevise/spec";
import { findFilm, linkEngine } from "../../engine-link/index.ts";
import type { Command } from "../../main.ts";
import type { Outcome } from "../../output/index.ts";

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

/** The film's pending gates; none when the film or the engine cannot be reached. */
async function pendingGates(film: string | undefined): Promise<Gate[]> {
  try {
    const dir = findFilm(film);
    const { gates } = await (await linkEngine()).status({ film: dir });
    return gates.filter((gate) => gate.status === "pending");
  } catch {
    return [];
  }
}

const stop: Command = {
  usage: "[--film <dir>]",
  run: async ({ values }) => {
    const input = await readInput().catch(() => undefined);
    if ((input as { stop_hook_active?: unknown } | null)?.stop_hook_active === true) return PASS;
    const pending = await pendingGates(values.film as string | undefined);
    if (pending.length === 0) return PASS;
    const reason = pending
      .map(
        (gate) =>
          `The ${gate.stage} gate is still pending: run framevise gate wait ${gate.gate_id} ` +
          "--json until it is decided.",
      )
      .join(" ");
    process.stderr.write(`${reason}\n`);
    return { body: { decision: "block", reason }, exit: BLOCK };
  },
};

const hook: Command = { subcommands: { stop } };

export default hook;
