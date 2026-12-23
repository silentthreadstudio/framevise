/**
 * `framevise gate open|wait|decide`. `open` returns at once with the app's `link` to the gate and
 * the gate page's `url` (it carries the page's session token: it is for the owner); `wait` holds at most `--max` seconds (45 by
 * default, the engine's cap) and answers `pending` or the decision with its notes; `decide` is the
 * owner's terminal path, and `--pick` names the option chosen among those the stage offered. To
 * approve a gate that offers options, `decide` asks for it, printing each option with what the
 * critic said of it.
 */
import { Verdict } from "@framevise/spec";
import { findFilm, linkEngine } from "../../engine-link/index.ts";
import type { Command } from "../../main.ts";
import { EXIT, UsageError } from "../../output/index.ts";
import { choices, readGate } from "./offered.ts";

const DEFAULT_MAX_S = 45;

/** The one positional a subcommand takes, or a usage error naming its form. */
function one(positionals: string[], usage: string): string {
  const [value, ...extra] = positionals;
  if (value === undefined || extra.length > 0) throw new UsageError(`framevise gate ${usage}`);
  return value;
}

const open: Command = {
  usage: "<stage> [--film <dir>] [--json]",
  run: async ({ positionals, values }) => {
    const stage = one(positionals, "open <stage>");
    const film = findFilm(values.film as string | undefined);
    const engine = await linkEngine();
    return { body: await engine.gateOpen({ film, stage }) };
  },
};

const wait: Command = {
  usage: "<gate_id> [--max <seconds>] [--json]",
  options: { max: { type: "string" } },
  run: async ({ positionals, values }) => {
    const gateId = one(positionals, "wait <gate_id> [--max <seconds>]");
    const raw = values.max as string | undefined;
    const seconds = raw === undefined ? DEFAULT_MAX_S : Number(raw);
    if (!Number.isInteger(seconds) || seconds <= 0) {
      throw new UsageError(`--max takes whole seconds above 0, not ${JSON.stringify(raw)}`);
    }
    const engine = await linkEngine();
    return { body: await engine.gateWait({ gate_id: gateId, maxMs: seconds * 1000 }) };
  },
};

const decide: Command = {
  usage: "<gate_id> <approve|changes> [--note <text>] [--pick <option>] [--json]",
  options: { note: { type: "string" }, pick: { type: "string" } },
  run: async ({ positionals, values }) => {
    const [gateId, verdict, ...extra] = positionals;
    const parsed = Verdict.safeParse(verdict);
    if (gateId === undefined || !parsed.success || extra.length > 0) {
      throw new UsageError(
        "framevise gate decide <gate_id> <approve|changes> [--note <text>] [--pick <option>]",
      );
    }
    const note = values.note as string | undefined;
    const pick = values.pick as string | undefined;
    const engine = await linkEngine();
    if (parsed.data === "approve" && pick === undefined) {
      const found = await readGate(engine, gateId);
      if (found?.gate.status === "pending" && found.options?.length) {
        const message =
          `Pick an option to approve: framevise gate decide ${gateId} approve --pick <option>. ` +
          "Nothing was decided.";
        return {
          body: { error: "usage", message, gate_id: gateId, ...choices(gateId, found) },
          exit: EXIT.usage,
        };
      }
    }
    return {
      body: await engine.gateDecide({
        gate_id: gateId,
        verdict: parsed.data,
        ...(note === undefined ? {} : { note }),
        ...(pick === undefined ? {} : { pick }),
      }),
    };
  },
};

const gate: Command = { subcommands: { open, wait, decide } };

export default gate;
