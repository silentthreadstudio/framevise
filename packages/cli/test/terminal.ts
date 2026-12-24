/** `framevise` with its standard output taken for a terminal, which a child's pipe is not. */
import { main } from "../src/main.ts";

process.stdout.isTTY = true;
process.exitCode = await main(process.argv.slice(2));
