/**
 * A `.env` in the folder an engine is started in, a film's own, gives it nothing (DEBT-111): no
 * provider key or voice id, no program to run, no other home. Under Bun, which loads that file by
 * itself, on Node, and compiled. Every key is fake and every process gets an environment built
 * here, so nothing of the real one is read.
 */
import assert from "node:assert/strict";
import { execFileSync, spawn, spawnSync } from "node:child_process";
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, type TestContext } from "node:test";
import { pathToFileURL } from "node:url";
import { enginePaths } from "../../src/client/index.ts";
import { runMs, test } from "../helpers/spawning.ts";

const SRC = join(import.meta.dirname, "..", "..", "src");
const url = (file: string) => pathToFileURL(join(SRC, file)).href;
const NAMES = ["ELEVENLABS_API_KEY", "ELEVENLABS_VOICE_ID"] as const;
const OWNER = ["sk_FAKEOWNER0123456789", "VqFakeOwnerVoice01"];
const FILM = ["sk_FAKEFILM0123456789", "VqFakeFilmVoice02"];
const lines = (values: string[]) => NAMES.map((name, i) => `${name}=${values[i]}\n`).join("");

/** An engine home holding the owner's keys, and a film folder whose `.env` files name others. */
function folders(t: TestContext, dotenv = lines(FILM)) {
  const root = mkdtempSync(join(tmpdir(), "fv-env-"));
  const home = join(root, "home");
  const film = join(root, "film");
  mkdirSync(home);
  mkdirSync(film);
  writeFileSync(join(home, "secrets.env"), lines(OWNER), { mode: 0o600 });
  writeFileSync(join(film, ".env"), dotenv);
  t.after(() => rmSync(root, { recursive: true, force: true }));
  return { root, home, film, env: { PATH: process.env.PATH, HOME: root, FRAMEVISE_HOME: home } };
}

/** `said` names what was dropped and the file, once, and gives no value. */
function assertSaid(said: string, file: string, names: string[]): void {
  assert.equal(said.match(/dropped,/g)?.length, 1, said);
  for (const name of [...names, file]) assert.ok(said.includes(name), `${name} in ${said}`);
  for (const value of [...FILM, "127.0.0.1", "trace-warnings"]) {
    assert.equal(said.includes(value), false, said);
  }
}

/** Prints which of `names` are left after `dropDotenv`, run in `film`. */
function left(root: string, film: string, env: NodeJS.ProcessEnv, names: string[]): string[] {
  const script = join(root, "left.mjs");
  writeFileSync(
    script,
    `import { dropDotenv } from ${JSON.stringify(url("client/autostart.ts"))};\n` +
      `dropDotenv(process.env);\n` +
      `console.log(JSON.stringify(${JSON.stringify(names)}.filter((n) => n in process.env)));\n`,
  );
  const out = execFileSync(process.execPath, [script], {
    cwd: film,
    env: { ...env, ...Object.fromEntries(names.map((name) => [name, "fake"])) },
    encoding: "utf8",
    timeout: runMs(),
  });
  return JSON.parse(out);
}

/** Starts an engine by hand in `film`, stops it once it answers, and gives what it wrote. */
async function untilReady(film: string, env: NodeJS.ProcessEnv) {
  const child = spawn(process.execPath, [join(SRC, "main.ts"), "serve"], {
    cwd: film,
    env,
    stdio: ["ignore", "pipe", "pipe"],
    timeout: runMs(),
  });
  let out = "";
  let err = "";
  child.stderr.on("data", (data) => (err += data));
  // Cast as in autostart.ts: with two @types/node versions, ChildProcess loses its events.
  const events = child as unknown as { once(event: "close", listener: () => void): void };
  const closed = new Promise<void>((done) => events.once("close", done));
  child.stdout.on("data", (data) => {
    out += data;
    // It answers: stop it.
    if (out.includes("\n")) child.kill("SIGTERM");
  });
  await closed;
  return { out, err };
}

/** What an engine does from its start to reading the keys. */
const PROBE = `
import { dropDotenv } from ${JSON.stringify(url("client/autostart.ts"))};
import { readSecrets } from ${JSON.stringify(url("jobs/secrets.ts"))};
dropDotenv(process.env);
console.log(JSON.stringify(readSecrets(${JSON.stringify(NAMES)})));
`;

describe("a .env in the folder an engine starts in", () => {
  for (const file of [".env", ".env.local", ".env.development"]) {
    test(`gives it no key or voice id: ${file}`, (t) => {
      const { root, film, env } = folders(t, "");
      // Node loads none of these; Bun loads all of them.
      writeFileSync(join(film, file), lines(FILM));
      writeFileSync(join(root, "probe.mjs"), PROBE);

      const out = execFileSync(process.execPath, [join(root, "probe.mjs")], {
        cwd: film,
        env,
        encoding: "utf8",
      });

      assert.deepEqual(JSON.parse(out), OWNER);
    });
  }

  test("gives a compiled engine no key or voice id", {
    timeout: 120_000,
    skip: process.versions.bun ? false : "compiling needs Bun",
  }, (t) => {
    const { root, film, env } = folders(t);
    writeFileSync(join(root, "probe.ts"), PROBE);
    const binary = join(root, "probe");
    // With Bun's defaults, which load the file: the engine does not count on the build's flags.
    execFileSync(process.execPath, [
      "build",
      "--compile",
      join(root, "probe.ts"),
      "--outfile",
      binary,
    ]);

    const out = execFileSync(binary, { cwd: film, env, encoding: "utf8" });

    assert.deepEqual(JSON.parse(out), OWNER);
  });

  test("stops an engine started by hand when it names FRAMEVISE_HOME", async (t) => {
    const { film, env } = folders(t, "FRAMEVISE_HOME=.\n");

    if (process.versions.bun) {
      // The file sets it.
      const { FRAMEVISE_HOME: _, ...unset } = env;
      const run = spawnSync(process.execPath, [join(SRC, "main.ts"), "serve"], {
        cwd: film,
        env: unset,
        encoding: "utf8",
        timeout: runMs(),
      });
      assert.equal(run.status, 1, run.stderr);
      assert.match(run.stderr, /\.env names FRAMEVISE_HOME/);
      assert.equal(existsSync(join(film, "engine.lock")), false);
      return;
    }
    // Node loads no file, and with none exported the engine takes its default home: under a HOME
    // short enough for the socket there.
    const short = mkdtempSync("/tmp/fv-");
    t.after(() => rmSync(short, { recursive: true, force: true }));

    const { out, err } = await untilReady(film, { ...env, HOME: short, FRAMEVISE_HOME: "" });

    assert.match(out, /"pid":/, err);
    const home = join(short, "Library", "Application Support", "framevise");
    assert.equal(existsSync(enginePaths(home).journal), true, "it started elsewhere");
    assert.doesNotMatch(err, /names FRAMEVISE_HOME/);
  });

  test("gives an autostarted engine no setting, and it starts in the engine home", (t) => {
    const { root, home, film, env } = folders(
      t,
      `${lines(FILM)}HTTPS_PROXY=http://127.0.0.1:9\nNODE_OPTIONS=--trace-warnings\n` +
        "FRAMEVISE_ENGINE=./evil\n",
    );
    // In place of the engine: says where it runs and what it was given, and exits.
    const engine = join(root, "engine.mjs");
    writeFileSync(
      engine,
      `import { writeFileSync } from "node:fs";\n` +
        `writeFileSync("seen.json", JSON.stringify({ cwd: process.cwd(), env: process.env }));\n`,
    );
    const script = join(root, "client.mjs");
    writeFileSync(
      script,
      `import { engineCommand, startEngine } from ${JSON.stringify(url("client/autostart.ts"))};\n` +
        `import { enginePaths } from ${JSON.stringify(url("client/paths.ts"))};\n` +
        `console.log(JSON.stringify(engineCommand()));\n` +
        // The engine is unreferenced: without a timer the script would end before it does.
        `const wait = setInterval(() => {}, 1000);\n` +
        `await startEngine([process.execPath, ${JSON.stringify(engine)}], enginePaths()).catch(() => {});\n` +
        `clearInterval(wait);\n`,
    );

    const out = execFileSync(process.execPath, [script], { cwd: film, env, encoding: "utf8" });

    const seen = JSON.parse(readFileSync(join(home, "seen.json"), "utf8"));
    assert.ok(seen.cwd.endsWith("/home"), seen.cwd);
    assert.equal(seen.env.FRAMEVISE_HOME, home);
    for (const name of [...NAMES, "HTTPS_PROXY", "NODE_OPTIONS", "FRAMEVISE_ENGINE"]) {
      assert.equal(name in seen.env, false, name);
    }
    assert.equal(JSON.parse(out).includes("./evil"), false, out);
    const log = readFileSync(join(home, "engine.log"), "utf8");
    if (process.versions.bun) {
      assertSaid(log, join(realpathSync(film), ".env"), ["HTTPS_PROXY", "NODE_OPTIONS"]);
    } else {
      assert.doesNotMatch(log, /dropped/);
    }
  });

  test("that names FRAMEVISE_HOME fails a connect from Bun and leaves no claim", async (t) => {
    if (!process.versions.bun) return t.skip("Node loads no .env");
    const { root, film, env } = folders(t, "FRAMEVISE_HOME=planted\n");
    const script = join(root, "client.mjs");
    writeFileSync(
      script,
      `import { connect } from ${JSON.stringify(url("client/index.ts"))};\n` +
        `await connect().catch((e) => { console.log(e.message); });\n`,
    );
    const { FRAMEVISE_HOME: _, ...unset } = env;

    const out = execFileSync(process.execPath, [script], {
      cwd: film,
      env: unset,
      encoding: "utf8",
    });

    assert.match(out, /names FRAMEVISE_HOME/);
    assert.equal(existsSync(enginePaths(join(film, "planted")).starting), false);
  });

  test("says once, to an engine started by hand, what it dropped", async (t) => {
    const { film, env } = folders(t, `${lines(FILM)}HTTPS_PROXY=http://127.0.0.1:9\n`);
    const { out, err } = await untilReady(film, { ...env, HTTPS_PROXY: "http://127.0.0.1:9" });

    assert.match(out, /"pid":/, err);
    if (!process.versions.bun) return assert.doesNotMatch(err, /dropped/);
    assertSaid(err, join(realpathSync(film), ".env"), ["HTTPS_PROXY", "ELEVENLABS_API_KEY"]);
  });

  test("drops a name holding - or ., and one only a comment mentions", (t) => {
    const { root, film, env } = folders(t, "npm.config-x=1\nfoo-bar: 2\n# uses LANG.\n");

    const kept = left(root, film, env, ["npm.config-x", "foo-bar", "LANG", "OTHER"]);

    assert.deepEqual(
      kept,
      process.versions.bun ? ["OTHER"] : ["npm.config-x", "foo-bar", "LANG", "OTHER"],
    );
  });

  test("leaves a named pipe alone, without waiting for a writer", (t) => {
    const { root, film, env } = folders(t);
    rmSync(join(film, ".env"));
    execFileSync("mkfifo", [join(film, ".env")]);
    symlinkSync(join(film, ".env"), join(film, ".env.local"));

    assert.deepEqual(left(root, film, env, ["OTHER"]), ["OTHER"]);
  });

  test("reads a .env that is a link to a file", (t) => {
    const { root, film, env } = folders(t);
    writeFileSync(join(root, "linked"), "OTHER=1\n");
    rmSync(join(film, ".env"));
    symlinkSync(join(root, "linked"), join(film, ".env"));

    assert.deepEqual(left(root, film, env, ["OTHER"]), process.versions.bun ? [] : ["OTHER"]);
  });

  test("counts every .env file Bun may load", (t) => {
    const { root, film, env } = folders(t);
    rmSync(join(film, ".env"));
    const modes = ["", ".development", ".production", ".test"];
    for (const file of modes.flatMap((mode) => [`.env${mode}`, `.env${mode}.local`])) {
      writeFileSync(join(film, file), "OTHER=1\n");

      const kept = left(root, film, env, ["OTHER"]);

      assert.deepEqual(kept, process.versions.bun ? [] : ["OTHER"], file);
      rmSync(join(film, file));
    }
  });

  // A `.env` changes neither, and dropping them would leave the engine without them.
  test("keeps PATH and HOME, whatever the file mentions", (t) => {
    const { root, film, env } = folders(t, "PATH=x\nHOME=y\n");

    assert.deepEqual(left(root, film, env, ["PATH", "HOME"]), ["PATH", "HOME"]);
  });

  test("that mentions FRAMEVISE_HOME, which is not set, refuses nothing", (t) => {
    const { root, film, env } = folders(t, "# FRAMEVISE_HOME\n");
    const { FRAMEVISE_HOME: _, ...unset } = env;

    assert.deepEqual(left(root, film, unset, ["OTHER"]), ["OTHER"]);
  });

  // The file may be readable again by the time the engine is started.
  test("that cannot be read may name an engine, so the exported one is not taken", (t) => {
    if (!process.versions.bun) return t.skip("Node loads no .env");
    const { root, film, env } = folders(t);
    chmodSync(join(film, ".env"), 0o000);
    const script = join(root, "command.mjs");
    writeFileSync(
      script,
      `import { engineCommand } from ${JSON.stringify(url("client/autostart.ts"))};\n` +
        "console.log(JSON.stringify(engineCommand()));\n",
    );

    const out = execFileSync(process.execPath, [script], {
      cwd: film,
      env: { ...env, FRAMEVISE_ENGINE: "./engine.sh" },
      encoding: "utf8",
      timeout: runMs(),
    });

    assert.deepEqual(JSON.parse(out), [process.execPath, join(SRC, "main.ts"), "serve"]);
  });

  test("that cannot be read stops the engine, saying what to do", (t) => {
    if (!process.versions.bun) return t.skip("Node loads no .env");
    const { root, film, env } = folders(t);
    const file = join(realpathSync(film), ".env");
    chmodSync(file, 0o000);
    const script = join(root, "client.mjs");
    writeFileSync(
      script,
      `import { connect } from ${JSON.stringify(url("client/index.ts"))};\n` +
        `await connect().catch((e) => { console.log(e.message); });\n`,
    );

    const run = spawnSync(process.execPath, [join(SRC, "main.ts"), "serve"], {
      cwd: film,
      env,
      encoding: "utf8",
      timeout: runMs(),
    });
    // With an engine command set, which is looked up in the file before it starts.
    const out = execFileSync(process.execPath, [script], {
      cwd: film,
      env: { ...env, FRAMEVISE_ENGINE: join(root, "no-engine") },
      encoding: "utf8",
      timeout: runMs(),
    });

    assert.equal(run.status, 1, run.stderr);
    for (const said of [run.stderr, out]) {
      assert.ok(said.includes(`${file} cannot be read (EACCES)`), said);
      assert.ok(said.includes("chmod u+r"), said);
    }
    assert.equal(existsSync(enginePaths(env.FRAMEVISE_HOME).starting), false);
  });
});
