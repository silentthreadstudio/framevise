/**
 * AC4 with a fake host: the engine and the host are killed while a `gate wait` holds, the owner
 * decides in the terminal, and the restarted loop gets the decision once (the scripted half of the
 * kill test that proof 2 runs live in each host).
 */
import assert from "node:assert/strict";
import { execFile, spawn } from "node:child_process";
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  renameSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { createServer, request } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { clientOn, enginePaths } from "@framevise/engine/client";
import {
  createSandbox,
  enginePid,
  killAll,
  readJournal,
  type Sandbox,
  stopEngine,
} from "./sandbox.ts";

function framevise(sandbox: Sandbox, ...args: string[]) {
  return new Promise<{ code: number; json: Record<string, unknown> | undefined }>((resolve) => {
    execFile(
      join(sandbox.bin, "framevise"),
      [...args, "--json"],
      { cwd: sandbox.film, env: sandbox.env },
      (error, stdout) => {
        const code = error ? Number((error as { code?: unknown }).code ?? 1) : 0;
        let json: Record<string, unknown> | undefined;
        try {
          json = JSON.parse(stdout);
        } catch {}
        resolve({ code, json });
      },
    );
  });
}

const until = async (ready: () => boolean) => {
  const deadline = Date.now() + 10_000;
  while (!ready()) {
    if (Date.now() > deadline) throw new Error("timed out");
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
};

/** The relayed request's events; with two @types/node versions installed, ClientRequest loses them. */
interface UpstreamEvents {
  once(event: "error" | "finish", listener: () => void): void;
}

/**
 * Takes the engine socket's place and passes every request on to the engine, so the test sees a
 * `gate wait` arrive: `held` resolves once the engine has that request and has answered one sent
 * after it. `remove` puts the engine's own socket back where it was.
 */
async function relay(engineHome: string) {
  const paths = enginePaths(engineHome);
  const real = join(engineHome, "real.sock");
  renameSync(paths.socket, real);
  let arrived = () => {};
  const held = new Promise<void>((resolve) => {
    arrived = resolve;
  });
  const server = createServer((req, res) => {
    const { method, url: path, headers } = req;
    const upstream = request({ socketPath: real, method, path, headers }, (reply) => {
      res.writeHead(reply.statusCode ?? 502, reply.headers);
      reply.pipe(res);
    });
    const events = upstream as unknown as UpstreamEvents;
    // The engine died: the caller's connection is cut, as on the engine's own socket.
    events.once("error", () => res.destroy());
    if (path === "/v0/gate/wait") {
      events.once("finish", () =>
        clientOn({ ...paths, socket: real })
          .info()
          .then(arrived),
      );
    }
    req.pipe(upstream);
  });
  await new Promise<void>((resolve) => server.listen(paths.socket, resolve));
  let removed = false;
  const remove = () => {
    if (removed) return;
    removed = true;
    server.closeAllConnections();
    server.close();
    renameSync(real, paths.socket);
  };
  return { held, remove };
}

test("a decision made while the engine and the host are dead comes back once", {
  timeout: 90_000,
}, async () => {
  const fakes = mkdtempSync(join(tmpdir(), "fv-rt-fake-"));
  const fake = join(fakes, "claude");
  writeFileSync(
    fake,
    '#!/bin/sh\n[ "$1" = --version ] && { echo "2.1.353 (Claude Code)"; exit 0; }\nexec sleep 60\n',
  );
  chmodSync(fake, 0o755);
  const sandbox = createSandbox({ host: "claude", hostBin: fake });
  let between: Awaited<ReturnType<typeof relay>> | undefined;
  try {
    // The host runs as a terminal job does: in a process group of its own.
    const host = spawn(sandbox.session, [], {
      detached: true,
      stdio: "ignore",
      env: { ...process.env, CLAUDE_CODE_OAUTH_TOKEN: "fake-token" },
    });
    // With two @types/node versions installed, ChildProcess loses its events (see autostart).
    const events = host as unknown as {
      once(event: "exit", listener: (code: number | null, signal: string | null) => void): void;
    };
    const hostEnded = new Promise<string | null>((resolve) =>
      events.once("exit", (_code, signal) => resolve(signal)),
    );
    await until(() => existsSync(sandbox.hostPid));

    // The step's output, which the fake host does not write.
    mkdirSync(join(sandbox.film, "research"), { recursive: true });
    writeFileSync(join(sandbox.film, "research", "subject.md"), "the subject");
    assert.equal((await framevise(sandbox, "submit", "research")).code, 0);
    assert.equal((await framevise(sandbox, "gate", "open", "research")).code, 0);
    between = await relay(sandbox.engineHome);
    const holding = framevise(sandbox, "gate", "wait", "rt.research", "--max", "30");
    const ended = holding.then((run) => {
      throw new Error(`the wait ended before the engine held it: ${JSON.stringify(run)}`);
    });
    await Promise.race([between.held, ended]);

    const killed = killAll(sandbox);
    assert.equal(killed.host, host.pid);
    assert.equal(typeof killed.engine, "number");
    assert.equal(await hostEnded, "SIGKILL");
    const cut = await holding;
    assert.notEqual(cut.code, 0, "the held wait ends with its engine");
    between.remove(); // the dead engine's socket is left behind, as the kill left it

    const decide = await framevise(
      sandbox,
      "gate",
      "decide",
      "rt.research",
      "approve",
      "--note",
      "go",
    );
    assert.equal(decide.code, 0, JSON.stringify(decide.json));
    assert.notEqual(enginePid(sandbox), killed.engine, "a new engine answered");

    const first = await framevise(sandbox, "gate", "wait", "rt.research");
    const again = await framevise(sandbox, "gate", "wait", "rt.research");
    assert.equal(first.json?.status, "decided");
    assert.deepEqual(again.json, first.json, "asking again returns the same decision");
    assert.equal((first.json?.decision as { note?: string } | undefined)?.note, "go");
    assert.equal((await framevise(sandbox, "next")).json?.step, "concept");

    const journal = await readJournal(sandbox);
    assert.equal(journal.decisions.filter((d) => d.gate_id === "rt.research").length, 1);
  } finally {
    between?.remove();
    await stopEngine(sandbox.engineHome);
    rmSync(sandbox.root, { recursive: true, force: true });
    rmSync(fakes, { recursive: true, force: true });
  }
});
