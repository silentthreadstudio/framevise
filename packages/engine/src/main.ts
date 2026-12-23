/**
 * The engine process. Clients start it on demand (autostart). Its one argument is `serve`, given to
 * this file or to the compiled binary, which loads no `.env` or `bunfig.toml` of the folder it
 * starts in when built with:
 *
 *   bun build --compile --no-compile-autoload-dotenv --no-compile-autoload-bunfig \
 *     packages/engine/src/main.ts --outfile dist/framevise-engine
 *
 * Takes nothing that a `.env` in the folder it is started in names (`dropDotenv`), and works from
 * the engine home, so that no program it starts loads one either. Prints the engine's info as one
 * JSON line once it answers, and stops cleanly on SIGTERM or SIGINT. Exits 1 when another engine
 * already holds the engine home, the home's path is too long for its socket, or that `.env` names
 * `FRAMEVISE_HOME` or cannot be read, and 2 on a usage error.
 */
import { mkdirSync } from "node:fs";
import { resolve } from "node:path";
import { JournalBusyError, SocketPathError, serve } from "./api/index.ts";
import { dropDotenv } from "./client/autostart.ts";
import { engineHome } from "./client/paths.ts";

const [command] = process.argv.slice(2);
if (command !== "serve") {
  console.error("usage: framevise-engine serve");
  process.exit(2);
}

try {
  const dropped = dropDotenv(process.env);
  if (dropped) console.error(`framevise engine: ${dropped}`);
} catch (e) {
  console.error(`framevise engine: ${(e as Error).message}`);
  process.exit(1);
}
const home = resolve(engineHome());
mkdirSync(home, { recursive: true, mode: 0o700 });
if (process.env.FRAMEVISE_HOME) process.env.FRAMEVISE_HOME = home;
process.chdir(home);

try {
  const engine = await serve();
  console.log(JSON.stringify({ ...engine.info, page: engine.pagePort }));
  const stop = () => {
    void engine.stop().then(() => process.exit(0));
  };
  process.once("SIGTERM", stop);
  process.once("SIGINT", stop);
} catch (e) {
  if (e instanceof SocketPathError) {
    console.error(`framevise engine: ${e.message}`);
    process.exit(1);
  }
  if (!(e instanceof JournalBusyError)) throw e;
  console.error(`framevise engine: another engine is already running (${e.message})`);
  process.exit(1);
}
