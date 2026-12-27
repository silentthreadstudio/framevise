/**
 * `framevise open [gate <id>|film]`: takes the owner to an approval, the named gate or the one
 * waiting on the film. The link is handed to the system's `open`, which fails when no app takes
 * `framevise://` links; then the gate page's url is printed instead. `FRAMEVISE_OPEN` names another
 * program to hand the link to, which is how tests stand in for the system's. Without it only macOS,
 * where the app is, is asked.
 */
import { execFile } from "node:child_process";
import { findFilm, linkEngine } from "../../engine-link/index.ts";
import type { Command } from "../../main.ts";
import { UsageError } from "../../output/index.ts";

const USAGE = "framevise open [gate <id>|film]";

/** Whether an app took the link. */
function handOver(link: string): Promise<boolean> {
  const program =
    process.env.FRAMEVISE_OPEN || (process.platform === "darwin" ? "/usr/bin/open" : undefined);
  if (!program) return Promise.resolve(false);
  // `open` reads an argument as a path when a file there matches it: `-u` says it is a URL, and `/`
  // keeps a film's own folder, which may hold anything, out of the reading.
  // `execFile`, not `spawn`: on Node, a `spawn` that never starts waits out its own timeout.
  return new Promise((resolve) => {
    execFile(program, ["-u", link], { cwd: "/", timeout: 10_000 }, (error) =>
      resolve(error === null),
    );
  });
}

const open: Command = {
  usage: "[gate <id>|film] [--film <dir>] [--json]",
  run: async ({ positionals, values }) => {
    const [what = "film", id, ...extra] = positionals;
    const named = what === "gate" && id !== undefined;
    if (extra.length > 0 || !(named || (what === "film" && id === undefined))) {
      throw new UsageError(USAGE);
    }
    const request = named ? { gate_id: id } : { film: findFilm(values.film as string | undefined) };
    const engine = await linkEngine();
    const { gate_id, link, url } = await engine.gateLink(request);
    if (await handOver(link)) return { body: { gate_id, opened: "app", link } };
    if (url === undefined) {
      const message = "No app took the link. Open the framevise app: this film is judged there.";
      return { body: { gate_id, opened: "nothing", link, message } };
    }
    return {
      body: {
        gate_id,
        opened: "nothing",
        url,
        message: "No app took the link. The owner opens url in a browser; it is for them only.",
      },
    };
  },
};

export default open;
