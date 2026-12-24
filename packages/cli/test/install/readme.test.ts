/**
 * The README's commands. Start and Remove are run as written in a temp HOME with stand-in hosts.
 * Each line is either run here or listed as checked by hand, so a new one cannot go untried.
 */
import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, dirname, join } from "node:path";
import { stopEngine } from "../core/helpers.ts";
import { test } from "../spawning.ts";
import { script } from "./helpers.ts";

const REPO = join(import.meta.dirname, "..", "..", "..", "..");
const README = readFileSync(join(REPO, "README.md"), "utf8");

/** Not run here: they need the network, start a host, install a tool or are the whole gate. */
const BY_HAND = [
  "git clone https://github.com/silentthreadstudio/framevise.git",
  "cd framevise",
  "bun install",
  "claude",
  "opencode",
  "brew install ffmpeg",
  "brew install uv",
  "bun run gate   # typecheck, lint, dependency rules, every test",
  "UV_OFFLINE=1 bun run gate",
  "bun run --cwd workers/capture browser",
];

/** The lines of the `sh` block under a heading. */
function block(heading: string): string[] {
  const found = new RegExp(`\\n## ${heading}\\n[\\s\\S]*?\\n\`\`\`sh\\n([\\s\\S]*?)\\n\`\`\``).exec(
    README,
  );
  assert.ok(found?.[1], `no sh block under ${heading}`);
  return found[1].split("\n");
}

const RUN = {
  Start: [
    "cd packages/cli",
    "bun link",
    'export PATH="$(bun pm bin -g):$PATH"',
    "mkdir -p ~/framevise-films",
    "cd ~/framevise-films",
    "framevise install --host claude",
  ],
  OpenCode: ["framevise install --host opencode"],
  Develop: [],
  "Desktop app": ["cd /path/to/framevise/packages/desktop", "bun run start"],
  Remove: [
    'export PATH="$(bun pm bin -g):$PATH"',
    "cd ~/framevise-films",
    "framevise uninstall",
    '[ "$(readlink "$(bun pm bin -g)/fv")" = framevise ] && rm "$(bun pm bin -g)/fv"',
    "cd /path/to/framevise/packages/cli",
    "bun unlink",
    // biome-ignore lint/suspicious/noTemplateCurlyInString: a shell's ${}, as the README writes it
    'pid="$(plutil -extract pid raw "${FRAMEVISE_HOME:-$HOME/Library/Application Support/framevise}/engine.lock")"',
    '[ -n "$pid" ] && ps -ww -p "$pid" -o command= | grep -qE \'(engine/src/main\\.ts|framevise-engine) serve$\' && kill "$pid"',
  ],
};

/** The commands written in the running text of `part`: those in backticks that start as one does. */
function inline(part: string): string[] {
  const text = part.replaceAll(/```[\s\S]*?```/g, "");
  return [...text.matchAll(/`([^`]+)`/g)]
    .map((found) => (found[1] ?? "").replaceAll(/\s+/g, " "))
    .filter((code) => /^(framevise install|opencode$|brew |bun |UV_OFFLINE=)/.test(code));
}

test("the line that keeps framevise in new terminals does so", () => {
  const line = /\n {2}```sh\n {2}(bun pm bin -g [^\n]*)\n/.exec(section("Start"))?.[1];
  assert.ok(line, "no echo line under Start");
  // Real: bun answers with the real path, and macOS's own temporary folder is behind a link.
  const root = realpathSync(mkdtempSync(join(tmpdir(), "fv-profile-")));
  try {
    const env = {
      HOME: root,
      BUN_INSTALL: join(root, ".bun"),
      PATH: [BUN, "/usr/bin", "/bin"].join(delimiter),
    };
    const bin = join(root, ".bun", "bin");
    mkdirSync(bin, { recursive: true });
    script(join(bin, "framevise"), "exit 0");
    execFileSync("/bin/sh", ["-e", "-c", line], { env });
    // `ls` too: the line adds to PATH and takes nothing from it.
    const then = '. "$HOME/.zshrc"; command -v framevise; command -v ls >/dev/null';
    const found = execFileSync("/bin/sh", ["-e", "-c", then], { env, encoding: "utf8" });
    assert.equal(found.trim(), join(bin, "framevise"));

    // Where bun is not found, the line writes nothing.
    rmSync(join(root, ".zshrc"));
    const without = { ...env, PATH: "/usr/bin:/bin" };
    assert.throws(() => execFileSync("/bin/sh", ["-c", line], { env: without, stdio: "pipe" }));
    assert.ok(!existsSync(join(root, ".zshrc")));
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

/** The README from a heading to the next, or the one sentence that gives the OpenCode lines. */
const section = (heading: string) => README.split(`\n## ${heading}\n`)[1]?.split("\n## ")[0] ?? "";
const openCode = /For OpenCode,[^\n]*\n/.exec(README)?.[0] ?? "";

const WRITTEN: Record<keyof typeof RUN, () => string[]> = {
  Start: () => block("Start"),
  OpenCode: () => inline(openCode),
  Remove: () => block("Remove"),
  Develop: () => [...block("Develop"), ...inline(section("Develop"))],
  "Desktop app": () => block("Desktop app"),
};

for (const [heading, run] of Object.entries(RUN)) {
  test(`every command under ${heading} is run here or listed as checked by hand`, () => {
    const written = WRITTEN[heading as keyof typeof RUN]();
    assert.ok(written.length > 0, heading);
    assert.deepEqual(
      written.filter((line) => !BY_HAND.includes(line)),
      run,
    );
  });
}

test("every command named in What you need is listed as checked by hand", () => {
  const named = inline(section("What you need"));
  assert.deepEqual(named, ["brew install uv", "brew install ffmpeg"]);
  for (const command of named) assert.ok(BY_HAND.includes(command), command);
});

/** Waits for the engine to have removed its lock, at most 5 s. */
async function stopped(lock: string): Promise<void> {
  const deadline = Date.now() + 5_000;
  while (existsSync(lock) && Date.now() < deadline) {
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
  assert.ok(!existsSync(lock), "the kill line stopped the engine");
}

const BUN = process.versions.bun
  ? dirname(process.execPath)
  : ((process.env.PATH ?? "")
      .split(delimiter)
      .find((dir) => dir !== "" && existsSync(join(dir, "bun"))) ?? "");

test("the README's commands set framevise up, and remove it", async () => {
  const root = mkdtempSync(join(tmpdir(), "fv-readme-"));
  try {
    const home = join(root, "home");
    const fake = join(root, "fake");
    for (const dir of [home, fake]) mkdirSync(dir);
    script(join(fake, "claude"), 'echo "2.1.353 (Claude Code)"');
    script(join(fake, "opencode"), 'echo "v2.6.4"');
    // Bun's folders are in the temp HOME: the real ones are never written.
    // A short engine home: the temp HOME's own is too long a socket path.
    const engine = join(root, "e");
    const env = {
      HOME: home,
      FRAMEVISE_HOME: engine,
      BUN_INSTALL: join(home, ".bun"),
      PATH: [fake, BUN, "/usr/bin", "/bin"].join(delimiter),
    };
    const sh = (lines: string[]) =>
      execFileSync("/bin/sh", ["-e", "-c", lines.join("\n")], {
        cwd: REPO,
        env,
        encoding: "utf8",
        stdio: ["ignore", "pipe", "pipe"],
      });
    const films = join(home, "framevise-films");
    const bin = join(home, ".bun", "bin");

    const said = sh([
      ...RUN.Start,
      ...RUN.OpenCode,
      "framevise status --json || true",
      "framevise new a-film",
    ]);
    assert.ok(existsSync(join(films, ".opencode")));
    assert.ok(existsSync(join(films, ".claude", "skills", "fv-directing", "SKILL.md")));
    assert.ok(existsSync(join(bin, "framevise")));
    assert.ok(!said.includes("not on the PATH"), said);
    assert.match(said, /framevise new <slug>/);

    assert.ok(existsSync(join(engine, "engine.lock")), "new started an engine");
    // `plutil` is macOS's own.
    const lines = RUN.Remove.filter(
      (line) => process.platform === "darwin" || !line.includes("plutil"),
    );
    sh(lines.map((line) => line.replace("/path/to/framevise", REPO)));
    assert.ok(!existsSync(join(films, ".claude")));
    assert.ok(!existsSync(join(bin, "framevise")));
    assert.ok(!existsSync(join(bin, "fv")));
    if (process.platform === "darwin") {
      await stopped(join(engine, "engine.lock"));
    }
  } finally {
    await stopEngine(join(root, "e"));
    rmSync(root, { recursive: true, force: true });
  }
});

/** The child's end (the ChildProcess typings miss its events under this setup). */
interface ChildEvents {
  once(event: "exit", listener: (code: number | null, signal: string | null) => void): void;
}

/** The lines that stop the engine, as the README prints them: all after `bun unlink`. */
const STOP = () => block("Remove").slice(block("Remove").indexOf("bun unlink") + 1);

// `plutil` is macOS's own.
if (process.platform === "darwin") {
  for (const where of ["FRAMEVISE_HOME", "the default engine folder"]) {
    test(`a lock left behind in ${where} stops no other program`, async () => {
      const root = mkdtempSync(join(tmpdir(), "fv-stale-"));
      // Stands for whatever took the dead engine's number.
      const other = spawn("/bin/sleep", ["60"], { stdio: "ignore" });
      const ended = new Promise<string | null>((resolve) => {
        (other as unknown as ChildEvents).once("exit", (_, signal) => resolve(signal));
      });
      try {
        const standard = join(root, "Library", "Application Support", "framevise");
        const engine = where === "FRAMEVISE_HOME" ? join(root, "e") : standard;
        mkdirSync(engine, { recursive: true });
        writeFileSync(join(engine, "engine.lock"), JSON.stringify({ pid: other.pid }));
        const env = {
          HOME: root,
          PATH: "/usr/bin:/bin",
          ...(engine === standard ? {} : { FRAMEVISE_HOME: engine }),
        };
        for (const shell of ["/bin/bash", "/bin/zsh"]) {
          try {
            execFileSync(shell, ["-c", STOP().join("\n")], { env, stdio: "pipe" });
          } catch {
            // Nothing to stop: the lines fail, and that is all.
          }
        }
      } finally {
        // A SIGTERM sent by the lines would have ended it first.
        other.kill("SIGKILL");
        assert.equal(await ended, "SIGKILL");
        rmSync(root, { recursive: true, force: true });
      }
    });
  }
}
