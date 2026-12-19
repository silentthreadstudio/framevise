/**
 * `framevise engine serve`: the engine process. Clients start it on demand (autostart); the CLI
 * runs it as `framevise engine serve`, and the desktop app starts the compiled binary:
 *
 *   bun build --compile packages/engine/src/main.ts --outfile dist/framevise-engine
 *
 * Prints the engine's info as one JSON line once it answers, and stops cleanly on SIGTERM or
 * SIGINT. Exits 1 when another engine already holds the engine home, and 2 on a usage error.
 */
import { JournalBusyError, serve } from "./api/index.ts";

const [command] = process.argv.slice(2);
if (command !== "serve") {
  console.error("usage: framevise engine serve");
  process.exit(2);
}

try {
  const engine = await serve();
  console.log(JSON.stringify({ ...engine.info, page: engine.pagePort }));
  const stop = () => {
    void engine.stop().then(() => process.exit(0));
  };
  process.once("SIGTERM", stop);
  process.once("SIGINT", stop);
} catch (e) {
  if (!(e instanceof JournalBusyError)) throw e;
  console.error(`framevise engine: another engine is already running (${e.message})`);
  process.exit(1);
}
