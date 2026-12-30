/**
 * The built app's data folder and first screens in a real Electron, hidden, with a throwaway
 * Application Support. It needs macOS and ffmpeg, and is skipped without them.
 * FRAMEVISE_SHOTS=<folder> keeps a picture of each first screen.
 */
import { afterAll, expect, test } from "bun:test";
import { spawnSync } from "node:child_process";
import {
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { electronWithoutDockIcon, removeElectronCopy } from "./electron-app.ts";
import { runScenario } from "./electron-run.ts";

const DESKTOP = join(import.meta.dirname, "../..");
const runnable = process.platform === "darwin" && spawnSync("ffmpeg", ["-version"]).status === 0;

/** Short, so that the engine's socket path fits. */
const root = mkdtempSync(join(tmpdir(), "fv-d-"));

afterAll(() => {
  for (const at of ["note", "first", "source", "itself"]) {
    try {
      const lock = readFileSync(join(root, at, "s/framevise/engine.lock"), "utf8");
      process.kill((JSON.parse(lock) as { pid: number }).pid, "SIGTERM");
    } catch {}
  }
  removeElectronCopy(root);
  rmSync(root, { recursive: true, force: true });
});

/**
 * A throwaway Application Support under `root/<name>`. The engine's folder in it is, on a Mac
 * disk, also where the app of the old kind kept its data.
 */
function place(name: string) {
  const at = join(root, name);
  const appData = join(at, "s");
  const home = join(appData, "framevise");
  mkdirSync(join(at, "tmp"), { recursive: true });
  mkdirSync(home, { recursive: true });
  // The fixtures write to `<root>/home`.
  symlinkSync(home, join(at, "home"));
  return { at, appData, home, own: join(appData, "Framevise App") };
}

function run(where: ReturnType<typeof place>, scenario: string, more: NodeJS.ProcessEnv = {}) {
  const env = {
    ...process.env,
    // The first steps look for his films and his chat in it.
    HOME: where.at,
    ROOT: where.at,
    APP_DATA: where.appData,
    SCENARIO: scenario,
    DESKTOP,
    BUN: process.execPath,
    TMPDIR: join(where.at, "tmp"),
    FRAMEVISE_HOME: where.home,
    FRAMEVISE_SRGB_RELAUNCHED: "1",
    ...(process.env.FRAMEVISE_SHOTS ? { SHOTS: process.env.FRAMEVISE_SHOTS } : {}),
    ...more,
  };
  const runner = join(import.meta.dirname, "data/runner.cjs");
  return runScenario(electronWithoutDockIcon(root), runner, env, scenario, { limitMs: 120_000 });
}

async function passed(...args: Parameters<typeof run>): Promise<string> {
  const { output, stopped } = await run(...args);
  if (stopped !== undefined) throw new Error(`${args[1]}: ${stopped}\n${output}`);
  expect(output).toContain("SCENARIO done");
  return output;
}

const build = () => expect(spawnSync("bun", ["run", "build"], { cwd: DESKTOP }).status).toBe(0);

test.skipIf(!runnable)(
  "an unsent note written in the old folder is read in the app's own (needs macOS and ffmpeg)",
  async () => {
    build();
    const where = place("note");
    writeFileSync(join(where.home, "secrets.env"), "# throwaway\n");
    const release = join(where.at, "release");

    // The app of the old kind writes the note and stays open.
    const old = run(where, "note.cjs", { OLD: "1", NOTE: "write", HOLD: release });
    try {
      // The note is in the store once the old app holds it open.
      for (let i = 0; i < 900 && !existsSync(`${release}.held`); i++) {
        await new Promise((resolve) => setTimeout(resolve, 100));
      }
      expect(readdirSync(where.home)).toContain("SingletonLock");
      // A new app started beside it hands over to it and makes nothing.
      const beside = await run(where, "note.cjs", { NOTE: "read" });
      expect(beside.output).not.toContain("SCENARIO");
      expect(existsSync(where.own)).toBe(false);
    } finally {
      writeFileSync(release, "");
    }
    const first = await old;
    expect(first.output).toContain("SCENARIO done");

    const engines = ["films.json", "page.token", "engine.lock", "secrets.env"];
    const held = () => engines.map((name) => readFileSync(join(where.home, name), "utf8"));
    const before = { files: held(), names: readdirSync(where.home).sort() };
    const output = await passed(where, "note.cjs", { NOTE: "read" });
    expect(output).toContain(`DATA ${where.own}`);
    expect(held()).toEqual(before.files);
    expect(readdirSync(where.home).sort()).toEqual(before.names);
  },
  300_000,
);

test.skipIf(!runnable)(
  "a built app with no engine offers no button and finds one that a command starts",
  async () => {
    build();
    const where = place("first");
    // A built app: its own folder, with no engine beside it.
    const alone = join(where.at, "app/desktop");
    cpSync(join(DESKTOP, "dist"), join(alone, "dist"), { recursive: true });
    await passed(where, "first.cjs", { DESKTOP: alone });
  },
  180_000,
);

test.skipIf(!runnable)(
  "a built app starts the program it holds by itself, and says why when that fails",
  async () => {
    build();
    const where = place("itself");
    const resources = join(where.at, "resources");
    const program = join(resources, "framevise/bin/framevise");
    mkdirSync(join(program, ".."), { recursive: true });
    writeFileSync(program, "#!/bin/sh\nexit 1\n", { mode: 0o755 });
    const main = join(DESKTOP, "../engine/src/main.ts");
    const WORKING = `#!/bin/sh\nsleep 3\nexec "${process.execPath}" "${main}" serve\n`;
    await passed(where, "itself.cjs", { RESOURCES: resources, PROGRAM: program, WORKING });
  },
  180_000,
);

test.skipIf(!runnable)(
  "from a source checkout the button is offered, and a failed start says what to do",
  async () => {
    build();
    await passed(place("source"), "source.cjs");
  },
  180_000,
);
