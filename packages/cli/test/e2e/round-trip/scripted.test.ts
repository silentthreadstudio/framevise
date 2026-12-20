/** The scripted cases' setup against a fake host: the research gate a case waits on is really open. */
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { chmodSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { createSandbox, type Sandbox, stopEngine } from "./sandbox.ts";
import { openResearchGate } from "./scripted.ts";

async function withSandbox(fn: (sandbox: Sandbox) => Promise<void> | void): Promise<void> {
  const fakes = mkdtempSync(join(tmpdir(), "fv-rt-fake-"));
  const fake = join(fakes, "claude");
  writeFileSync(fake, "#!/bin/sh\necho 2.1.353\n");
  chmodSync(fake, 0o755);
  const sandbox = createSandbox({ host: "claude", hostBin: fake });
  try {
    await fn(sandbox);
  } finally {
    await stopEngine(sandbox.engineHome);
    rmSync(sandbox.root, { recursive: true, force: true });
    rmSync(fakes, { recursive: true, force: true });
  }
}

test("openResearchGate leaves the research gate pending for the owner", { timeout: 60_000 }, () =>
  withSandbox((sandbox) => {
    const gate = openResearchGate(sandbox);
    const status = JSON.parse(
      execFileSync(join(sandbox.bin, "framevise"), ["status", "--json"], {
        cwd: sandbox.film,
        env: sandbox.env,
        encoding: "utf8",
      }),
    ) as { gates: { gate_id: string; status: string }[] };
    assert.deepEqual(status.gates, [
      { ...status.gates[0], gate_id: "rt.research", status: "pending" },
    ]);
    assert.equal(gate, "rt.research");
  }),
);

test("openResearchGate throws when the engine refuses a call", { timeout: 60_000 }, () =>
  withSandbox((sandbox) => {
    openResearchGate(sandbox);
    assert.throws(() => openResearchGate(sandbox), /framevise submit research exited [1-9]/);
  }),
);
