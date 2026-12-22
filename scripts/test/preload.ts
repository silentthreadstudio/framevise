/**
 * The default time limit of every test `bun test` runs, node:test's too: bunfig.toml loads this, so
 * a bare `bun test`, `bun run test` and the gate share it. Bun 1.5.0 reads no `[test] timeout`.
 * 60 s is over ten times the slowest test that states no limit of its own, and Bun's 5 s failed two
 * such tests on a loaded machine. A test that states its own limit keeps it; `--timeout` does not
 * replace this one.
 */
import { setDefaultTimeout } from "bun:test";

setDefaultTimeout(60_000);
