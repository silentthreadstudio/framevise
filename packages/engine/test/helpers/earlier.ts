/**
 * An engine whose new films go through the order before the six steps, for the walk of the CLI:
 * `earlier.ts serve`, with `FRAMEVISE_HOME` set. It stops on SIGTERM, as the engine does.
 */
import { mkdirSync } from "node:fs";
import { serve } from "../../src/api/index.ts";
import { engineHome } from "../../src/client/paths.ts";

const home = engineHome();
mkdirSync(home, { recursive: true, mode: 0o700 });
process.chdir(home);
const engine = await serve({ home, earlierFilms: true });
console.log("ready");
process.once("SIGTERM", () => {
  void engine.stop().then(() => process.exit(0));
});
