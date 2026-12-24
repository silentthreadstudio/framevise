/**
 * The README's Start and Remove commands, run as written in a temp HOME with a stand-in `claude`.
 * Each line is either run here or listed as checked by hand, so a new one cannot go untried.
 */
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, dirname, join } from "node:path";
import { test } from "../spawning.ts";
import { script } from "./helpers.ts";

const REPO = join(import.meta.dirname, "..", "..", "..", "..");
const README = readFileSync(join(REPO, "README.md"), "utf8");

/** Checked by hand: they need the network, or start the host. */
const BY_HAND = [
  "git clone https://github.com/silentthreadstudio/framevise.git",
  "cd framevise",
  "bun install",
  "claude",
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
  Remove: [
    "cd ~/framevise-films",
    "framevise uninstall",
    '[ "$(readlink "$(bun pm bin -g)/fv")" = framevise ] && rm "$(bun pm bin -g)/fv"',
    "cd /path/to/framevise/packages/cli",
    "bun unlink",
  ],
};

for (const [heading, run] of Object.entries(RUN)) {
  test(`every command under ${heading} is run here or listed as checked by hand`, () => {
    assert.deepEqual(
      block(heading).filter((line) => !BY_HAND.includes(line)),
      run,
    );
  });
}

const BUN = process.versions.bun
  ? dirname(process.execPath)
  : ((process.env.PATH ?? "")
      .split(delimiter)
      .find((dir) => dir !== "" && existsSync(join(dir, "bun"))) ?? "");

test("the README's commands set framevise up, and remove it", () => {
  const root = mkdtempSync(join(tmpdir(), "fv-readme-"));
  try {
    const home = join(root, "home");
    const fake = join(root, "fake");
    for (const dir of [home, fake]) mkdirSync(dir);
    script(join(fake, "claude"), 'echo "2.1.353 (Claude Code)"');
    // Bun's folders are in the temp HOME: the real ones are never written.
    const env = {
      HOME: home,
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

    const said = sh([...RUN.Start, "framevise status --json || true"]);
    assert.ok(existsSync(join(films, ".claude", "skills", "fv-directing", "SKILL.md")));
    assert.ok(existsSync(join(bin, "framevise")));
    assert.ok(!said.includes("not on the PATH"), said);
    assert.match(said, /framevise new <slug>/);

    sh([
      'export PATH="$(bun pm bin -g):$PATH"',
      ...RUN.Remove.map((line) => line.replace("/path/to/framevise", REPO)),
    ]);
    assert.ok(!existsSync(join(films, ".claude")));
    assert.ok(!existsSync(join(bin, "framevise")));
    assert.ok(!existsSync(join(bin, "fv")));
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
