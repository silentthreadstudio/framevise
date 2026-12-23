/** `EngineClient.import` against a real engine on its socket, on the made-up lab. */
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe } from "node:test";
import { serve } from "../../src/api/index.ts";
import { clientOn, EngineError, enginePaths } from "../../src/client/index.ts";
import { writeMiniLab } from "../film/mini-lab.ts";
import { test } from "../helpers/spawning.ts";

/** Runs `fn` with a made-up lab and a client on a running engine, then stops and removes both. */
async function withEngine(
  fn: (lab: string, tmp: string, client: ReturnType<typeof clientOn>) => Promise<void>,
) {
  const tmp = mkdtempSync(join(tmpdir(), "fv-client-import-"));
  const home = join(tmp, "home");
  const engine = await serve({ home, log: () => {} });
  try {
    await fn(writeMiniLab(join(tmp, "repo")).lab, tmp, clientOn(enginePaths(home)));
  } finally {
    await engine.stop();
    rmSync(tmp, { recursive: true, force: true });
  }
}

describe("EngineClient.import", () => {
  test("answers the engine's import, parsed", () =>
    withEngine(async (lab, tmp, client) => {
      const answer = await client.import({ from: lab, to: join(tmp, "films", "hashmap") });
      assert.equal(answer.film, "hashmap");
      assert.equal(answer.gates.filter((g) => g.status === "decided").length, 3);
    }));

  test("throws the engine's refusal as an EngineError", () =>
    withEngine(async (lab, _tmp, client) => {
      await assert.rejects(client.import({ from: lab, to: lab }), (e) => {
        assert.ok(e instanceof EngineError, `expected an EngineError, got ${e}`);
        assert.equal(e.body.error, "validation");
        return true;
      });
    }));
});
