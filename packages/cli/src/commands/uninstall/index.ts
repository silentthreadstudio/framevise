/**
 * `framevise uninstall [--host claude|opencode] [--scope folder|project|user]` (plan § 5.5): removes exactly the
 * files and config elements `.fv/install.json` records, for one host or every one. A file edited by
 * hand goes too, as the host would still read it, and its text is kept in `.fv/kept/`. The `fv`
 * link stays: every project on the machine shares it.
 *
 * `--everything` takes all of framevise off this computer (`everything.ts`): it says what goes, asks
 * once and leaves the films. It is for a person at a terminal alone; `--yes` skips the question there.
 */
import { homedir } from "node:os";
import { join } from "node:path";
import { engineHome } from "@framevise/engine/client";
import { escaped } from "../../control/index.ts";
import type { Command } from "../../main.ts";
import { UsageError } from "../../output/index.ts";
import { context, parseHost, placed, refusing } from "../install/index.ts";
import { uninstall } from "../install/run.ts";
import { appPlaces, everything } from "./everything.ts";

const USAGE =
  "[--host claude|opencode] [--scope folder|project|user] [--film <dir>] [--everything [--yes]] [--json]";

const uninstallCommand: Command = {
  usage: USAGE,
  options: {
    host: { type: "string" },
    scope: { type: "string" },
    everything: { type: "boolean" },
    yes: { type: "boolean" },
  },
  run: ({ positionals, values }) =>
    refusing(async () => {
      if (positionals.length > 0) throw new UsageError(`framevise uninstall ${USAGE}`);
      if (values.everything === true) {
        const one = ["host", "scope", "film"].find((name) => values[name] !== undefined);
        if (one) throw new UsageError(`--everything takes no --${one}: it is for all of framevise`);
        const place = {
          ctx: context(values),
          home: engineHome(),
          person: Boolean(process.stdin.isTTY && process.stdout.isTTY),
          apps: appPlaces(homedir()),
          print: (line: string) => {
            // With --json stdout holds the answer alone.
            if (values.json !== true) process.stdout.write(`${escaped(line)}\n`);
          },
        };
        return everything(place, { yes: values.yes === true });
      }
      if (values.yes === true) throw new UsageError("--yes goes with --everything");
      const host = parseHost(values.host);
      const { ctx, scope, way } = placed(values);
      const body = await uninstall(ctx, scope, host);
      const base = scope === "user" ? ctx.home : ctx.project;
      const lines = body.kept.map(
        ({ path, copy }) =>
          `framevise: you had edited ${path}: your text is in ${join(base, copy ?? path)}`,
      );
      return { body: { ...body, scope: way }, said: { lines } };
    }),
};

export default uninstallCommand;
