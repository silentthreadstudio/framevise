/**
 * `framevise` alone, or `framevise start [--with claude|opencode] [first message]`: opens Claude Code
 * or OpenCode with the Director. In a folder that is set up it opens there; where the user has the
 * Director in all his projects, in the folder it is typed in; else in framevise's own folder.
 *
 * With two programs to choose from it asks once and remembers the answer; `--with` changes it. It is
 * for a person at a terminal: anybody else gets the help, as an agent or a script would hang here.
 */
import { spawn } from "node:child_process";
import { homedir } from "node:os";
import { createInterface } from "node:readline/promises";
import { engineHome } from "@framevise/engine/client";
import type { Host } from "@framevise/spec";
import { escaped } from "../../control/index.ts";
import type { Answer, Command } from "../../main.ts";
import { EXIT, UsageError } from "../../output/index.ts";
import { choose, chosen } from "../install/folders.ts";
import { NAMES } from "../install/host.ts";
import { parseHost, refusing } from "../install/index.ts";
import { Refusal } from "../install/scope.ts";
import { type Opening, opening, options } from "./opening.ts";

/** Whether a person types and reads here. */
export const atTerminal = () => Boolean(process.stdin.isTTY && process.stdout.isTTY);

const say = (line: string) => process.stderr.write(`framevise: ${escaped(line)}\n`);

/** Asks which of the two is to open; undefined where he leaves without an answer. */
async function whichOne(hosts: readonly Host[]): Promise<Host | undefined> {
  const rl = createInterface({ input: process.stdin, output: process.stderr });
  const list = hosts.map((host, i) => `${i + 1} ${NAMES[host]}`).join(", ");
  // Ctrl-C closes it, and the question would then never end.
  const events = rl as unknown as { once(event: "close", listener: () => void): void };
  const closed = new Promise<undefined>((done) => events.once("close", () => done(undefined)));
  try {
    for (;;) {
      const typed = await Promise.race([rl.question(`Open with: ${list}? `), closed]);
      if (typed === undefined) return undefined;
      const word = typed.trim().toLowerCase();
      const host = hosts.find((one, i) => word === one || word === String(i + 1));
      if (host) return host;
    }
  } finally {
    rl.close();
  }
}

/** The child's events; with two @types/node versions installed, ChildProcess loses them. */
interface ChildEvents {
  once(event: "error", listener: (error: Error) => void): void;
  once(event: "exit", listener: (code: number | null) => void): void;
}

/** Hands the terminal over until the program ends. */
function run({ program, args, cwd, env }: Opening): Promise<Answer> {
  const child = spawn(program, args, { cwd, env, stdio: "inherit" });
  // Ctrl-C at the terminal is the program's own: it means "stop this answer" there, not "end".
  process.on("SIGINT", () => {});
  for (const signal of ["SIGTERM", "SIGHUP"] as const) process.on(signal, () => child.kill(signal));
  const events = child as unknown as ChildEvents;
  return new Promise((done, failed) => {
    events.once("error", failed);
    events.once("exit", (code) => done({ body: null, quiet: true, exit: code ?? EXIT.internal }));
  });
}

const start: Command = {
  usage: "[--with claude|opencode] [<your first message>]",
  options: { with: { type: "string" } },
  quotes: true,
  run: ({ positionals, values }) =>
    refusing(async () => {
      if (values.film !== undefined)
        throw new UsageError("start takes no --film: go to the folder");
      const asked = parseHost(values.with, "--with");
      const message = positionals.join(" ").trim();
      if (values.json === true || !atTerminal()) {
        throw new Refusal(
          "framevise opens Claude Code or OpenCode for a person at a terminal only",
        );
      }
      const engine = engineHome();
      const from = { cwd: process.cwd(), home: homedir(), env: process.env, engine };
      const able = options(from, asked);
      const last = chosen(engine).with;
      let host =
        asked ?? able.find((one) => one === last) ?? (able.length === 1 ? able[0] : undefined);
      host ??= await whichOne(able);
      if (host === undefined) return { body: null, quiet: true };
      if (asked || (able.length > 1 && last !== host)) choose(engine, { with: host });
      if (last !== undefined && last !== host && !asked) {
        say(`${NAMES[last]} is not set up here, so ${NAMES[host]} opens`);
      }
      return run(opening(from, host, message));
    }),
};

export default start;
