/**
 * The packed program (`scripts/pack`), used as a person without a checkout, Bun or Node would: from
 * a link, with an empty environment, an empty home and an empty engine folder.
 */
import { afterAll, beforeAll, expect, test } from "bun:test";
import { execFile } from "node:child_process";
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const REPO = join(import.meta.dirname, "../..");
const LIMIT_MS = 120_000;

// Real: macOS's own temporary folder is behind a link, and the program says where it really lies.
const root = realpathSync(mkdtempSync(join(tmpdir(), "fv-pack-")));
const folder = join(root, "My Apps", "framevise");
const home = join(root, "home");
const engine = join(root, "e");
const hosts = join(root, "hosts");
const link = join(root, "link");
const env = { HOME: home, FRAMEVISE_HOME: engine, PATH: `${hosts}:/usr/bin:/bin` };
let before: string[];

const everything = (dir: string) =>
  readdirSync(dir, { recursive: true, encoding: "utf8" }).sort() as string[];

function script(file: string, body: string): void {
  writeFileSync(file, `#!/bin/sh\n${body}\n`);
  chmodSync(file, 0o755);
}

interface Run {
  code: number;
  stdout: string;
  stderr: string;
}

function run(program: string, args: string[], cwd = root, given = env as object): Promise<Run> {
  return new Promise((resolve) => {
    execFile(
      program,
      args,
      { cwd, env: given as NodeJS.ProcessEnv, timeout: LIMIT_MS / 2 },
      (error, stdout, stderr) => {
        const code = error ? Number((error as { code?: unknown }).code ?? 1) : 0;
        resolve({ code, stdout, stderr });
      },
    );
  });
}

const pack = (to: string) =>
  run(process.execPath, [join(REPO, "scripts/pack/build.ts"), to], root, process.env);

/** What the program answers; it must have ended well. */
async function framevise(args: string[], cwd?: string) {
  const { code, stdout, stderr } = await run(link, [...args, "--json"], cwd);
  // It says so of an engine that takes over two seconds to start.
  const starting = "framevise is starting. The first time can take a minute.\n";
  expect(`${code} ${stderr.replace(starting, "")}`).toBe("0 ");
  return JSON.parse(stdout);
}

const lock = () => JSON.parse(readFileSync(join(engine, "engine.lock"), "utf8"));

beforeAll(async () => {
  for (const dir of [home, hosts]) mkdirSync(dir);
  script(join(hosts, "claude"), 'echo "2.1.353 (Claude Code)"');
  script(join(hosts, "opencode"), 'echo "v2.6.4"');
  const packed = await pack(folder);
  if (packed.code !== 0) throw new Error(packed.stderr);
  symlinkSync(join(folder, "bin", "framevise"), link);
  before = everything(folder);
}, LIMIT_MS);

afterAll(async () => {
  try {
    const { pid, binary } = lock();
    // The number is the engine's own only while it is this folder's program.
    const { stdout } = await run("/bin/ps", ["-ww", "-o", "command=", "-p", String(pid)]);
    if (binary.startsWith(folder) && stdout.startsWith(folder)) process.kill(pid, "SIGTERM");
    for (let i = 0; i < 250 && existsSync(join(engine, "engine.lock")); i++) await Bun.sleep(20);
  } catch {
    // No engine was started.
  }
  rmSync(root, { recursive: true, force: true });
});

test("the folder holds the program and what it needs, and nothing of this computer", () => {
  expect(readdirSync(folder).sort()).toEqual(["LICENSE", "NOTICES", "bin", "steps", "workers"]);
  expect(readdirSync(join(folder, "workers"))).toEqual(["audio"]);
  expect(before.filter((path) => /\.venv|__pycache__|node_modules/.test(path))).toEqual([]);
  const files = before.map((path) => join(folder, path)).filter((path) => statSync(path).isFile());
  expect(files.filter((path) => readFileSync(path).includes(REPO))).toEqual([]);
});

test("the notices name the parts of the Bun that is packed", () => {
  const notices = readFileSync(join(REPO, "NOTICES.md"), "utf8");
  const { bun, webkit, tinycc } = process.versions as Record<string, string>;
  expect(notices).toContain(`Bun ${bun} `);
  expect(notices).toContain(`/WebKit/tree/${webkit}`);
  expect(notices).toContain(`/tinycc/tree/${tinycc}`);
});

test("it is made anew only where one was, never over a checkout", async () => {
  const other = join(root, "checkout");
  mkdirSync(join(other, "steps"), { recursive: true });
  const refused = await pack(other);
  expect(refused.code).toBe(1);
  expect(refused.stderr).toContain("holds something else");
  expect(existsSync(join(other, "steps"))).toBe(true);
});

test("it says its version with nothing in its environment", async () => {
  const said = await run(link, ["--version"], root, {});
  expect(JSON.parse(said.stdout)).toEqual({ version: "0.1.0" });
});

test(
  "it sets an empty folder up for each host, and update finds nothing to do",
  async () => {
    for (const [host, own] of [
      ["claude", ".claude"],
      ["opencode", ".opencode"],
    ] as const) {
      const films = join(root, `films ${host}`);
      mkdirSync(films);
      const installed = await framevise(["install", "--host", host], films);
      expect(installed.path_fix).toContain(join(folder, "bin", "framevise"));
      for (const path of ["agents/fv-director.md", "skills/fv-intent/SKILL.md"]) {
        expect(existsSync(join(films, own, path))).toBe(true);
      }
      expect((await framevise(["update"], films)).changes).toEqual([]);
      expect(await framevise(["install", "--check"], films)).toEqual({ ok: true, drift: [] });
    }
  },
  LIMIT_MS,
);

test(
  "the PATH command it advises makes framevise run in that terminal",
  async () => {
    const films = join(root, "films advice");
    mkdirSync(films);
    const { path_fix: fix } = await framevise(["install", "--host", "claude"], films);
    const said = await run("/bin/sh", ["-e", "-c", `${fix}\nframevise --version`], films);
    expect(JSON.parse(said.stdout)).toEqual({ version: "0.1.0" });
  },
  LIMIT_MS,
);

test(
  "it starts itself as its engine, and keeps the audio tools in the engine's folder",
  async () => {
    const films = join(root, "films engine");
    mkdirSync(films);

    await framevise(["new", "a-film"], films);

    expect(lock().binary).toBe(join(folder, "bin", "framevise"));
    writeFileSync(join(films, "a-film", "tone.py"), "");
    const python = () => run(link, ["python", "tone.py", "one"], join(films, "a-film"));
    const missing = await python();
    expect(missing.code).toBe(4);
    expect(missing.stdout).toContain("framevise tools install uv");

    // Stands for the uv that framevise fetches, and the packages it installs, in the versions of
    // the lock file that was laid out.
    const audio = join(engine, "audio");
    const venv = join(audio, ".venv");
    const locked = readFileSync(join(audio, "uv.lock"), "utf8");
    for (const name of ["numpy", "scipy"]) {
      const version = new RegExp(`^name = "${name}"\\nversion = "(.+)"$`, "m").exec(locked)?.[1];
      const info = `${name}-${version}.dist-info`;
      mkdirSync(join(venv, "lib/python3.12/site-packages", info), { recursive: true });
    }
    mkdirSync(join(venv, "bin"));
    script(join(venv, "bin", "python"), "exit 1");
    mkdirSync(join(engine, "tools", "uv"), { recursive: true });
    script(join(engine, "tools", "uv", "uv"), 'echo "$*"');
    const ran = await python();
    expect(ran.stdout).toContain(`--project ${audio} python `);
    expect(ran.stdout).toContain("tone.py one");

    expect(everything(folder)).toEqual(before);
  },
  LIMIT_MS,
);
