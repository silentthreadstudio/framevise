/**
 * The commands of the README, of docs/install.md and of CONTRIBUTING.md. Those that set a checkout up,
 * make a folder for films and remove both are run as written, in a temp HOME with stand-in hosts. Each
 * line is either run here or listed as checked by hand, so a new one cannot go untried.
 */
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, dirname, join } from "node:path";
import { stopEngine } from "../core/helpers.ts";
import { test } from "../spawning.ts";
import { script } from "./helpers.ts";

const REPO = join(import.meta.dirname, "..", "..", "..", "..");
const page = (path: string) => readFileSync(join(REPO, path), "utf8");
const PAGES = {
  "README.md": page("README.md"),
  "docs/install.md": page("docs/install.md"),
  "docs/SECURITY.md": page("docs/SECURITY.md"),
  "CONTRIBUTING.md": page("CONTRIBUTING.md"),
};
type Page = keyof typeof PAGES;

const INSTALL =
  "curl -fsSL https://github.com/silentthreadstudio/framevise/releases/latest/download/install.sh | sh";
/** `scripts/test/install-command.test.ts` and `everything.test.ts` run what these two lines do. */
const EVERYTHING = "framevise uninstall --everything";
/** For a person at a terminal: `test/start/start.test.ts` has what it opens. */
const OPENS = "framevise";

/** Not run here: they need the network, a release, the app or a person, or are the whole gate. */
const BY_HAND = [
  INSTALL,
  EVERYTHING,
  OPENS,
  "git clone https://github.com/silentthreadstudio/framevise.git",
  "cd framevise",
  "bun install",
  "claude",
  "bun run gate   # typecheck, lint, dependency rules, every test",
  "shasum -a 256 ~/Downloads/Framevise-<version>-arm64.dmg",
  "xattr -dr com.apple.quarantine /Applications/Framevise.app",
  "codesign --verify --deep --strict /Applications/Framevise.app",
];

const CHECKOUT = ["cd packages/cli", "bun link", 'export PATH="$(bun pm bin -g):$PATH"'];
/** The three places, as the tables of the install page have them: set up, updated and removed. */
const PLACES = {
  folder: {
    set: "framevise install --host claude --scope folder",
    update: "framevise update --scope folder",
    remove: "framevise uninstall --scope folder",
  },
  project: {
    set: "framevise install --host claude --scope project",
    update: "framevise update",
    remove: "framevise uninstall",
  },
  user: {
    set: "framevise install --host claude --scope user",
    update: "framevise update --scope user",
    remove: "framevise uninstall --scope user",
  },
};
const UNLINK = [
  '[ "$(readlink "$(bun pm bin -g)/fv")" = framevise ] && rm "$(bun pm bin -g)/fv"',
  "cd /path/to/framevise/packages/cli",
  "bun unlink",
];
/** A folder that was set up already is asked about again. */
const ASKED = "framevise install --host claude --no-permissions";
const ZPROFILE = `echo 'export PATH="$HOME/.local/bin:$PATH"' >> ~/.zprofile`;
const ZSHRC =
  'bun pm bin -g >/dev/null && echo "export PATH=\\"$(bun pm bin -g):\\$PATH\\"" >> ~/.zshrc';
const SECRETS = "chmod 600 ~/Library/Application\\ Support/framevise/secrets.env";

/** What of each page is run by the tests below, in the order it stands there. */
const RUN: Record<Page, string[]> = {
  "README.md": [],
  "docs/install.md": [ZPROFILE, ...CHECKOUT, ZSHRC, ...UNLINK],
  "docs/SECURITY.md": [SECRETS],
  "CONTRIBUTING.md": [],
};

/** Every line of the `sh` blocks of a page, those in a list too. */
const written = (text: string): string[] =>
  [...text.matchAll(/^( *)```sh\n([\s\S]*?)\n\1```$/gm)].flatMap(([, indent = "", lines = ""]) =>
    lines.split("\n").map((line) => line.slice(indent.length)),
  );

for (const [path, lines] of Object.entries(RUN)) {
  test(`every command in ${path} is run here or listed as checked by hand`, () => {
    const found = written(PAGES[path as Page]);
    assert.ok(found.length > 0, path);
    assert.deepEqual(
      found.filter((line) => !BY_HAND.includes(line)),
      lines,
    );
  });
}

test("the install command is the one that install.sh gives", () => {
  assert.ok(page("scripts/pack/install.sh").includes(`\n#   ${INSTALL}\n`));
});

test("every link from page to page leads to a file and a heading that are there", () => {
  const anchors = (text: string) =>
    [...text.matchAll(/^#+ (.+)$/gm)].map(([, title = ""]) =>
      title
        .toLowerCase()
        .replaceAll(/[^\w\- ]/g, "")
        .replaceAll(" ", "-"),
    );
  const pages = Object.keys(PAGES);
  for (const from of pages) {
    for (const [, to = ""] of page(from).matchAll(/\]\(([^)\s]+)\)|(?:src|srcset)="[^"]+"/g)) {
      if (to === "" || /^https?:/.test(to)) continue;
      const [path, anchor] = to.split("#");
      const file = path ? join(dirname(from), path) : from;
      assert.ok(existsSync(join(REPO, file)), `${from}: ${to}`);
      if (anchor) assert.ok(anchors(page(file)).includes(anchor), `${from}: ${to}`);
    }
  }
  for (const [, picture = ""] of PAGES["README.md"].matchAll(/(?:src|srcset)="([^"]+)"/g)) {
    assert.ok(existsSync(join(REPO, picture)), picture);
  }
});

const BUN = process.versions.bun
  ? dirname(process.execPath)
  : ((process.env.PATH ?? "")
      .split(delimiter)
      .find((dir) => dir !== "" && existsSync(join(dir, "bun"))) ?? "");

/** Runs `line`, which writes to `profile`, and gives where a new shell then finds framevise. */
function foundAfter(line: string, profile: string, bin: string[]) {
  // Real: bun answers with the real path, and macOS's own temporary folder is behind a link.
  const root = realpathSync(mkdtempSync(join(tmpdir(), "fv-profile-")));
  try {
    const env = {
      HOME: root,
      BUN_INSTALL: join(root, ".bun"),
      PATH: [BUN, "/usr/bin", "/bin"].join(delimiter),
    };
    const folder = join(root, ...bin);
    mkdirSync(folder, { recursive: true });
    script(join(folder, "framevise"), "exit 0");
    execFileSync("/bin/sh", ["-e", "-c", line], { env });
    // `ls` too: the line adds to PATH and takes nothing from it.
    const then = `. "$HOME/${profile}"; command -v framevise; command -v ls >/dev/null`;
    const found = execFileSync("/bin/sh", ["-e", "-c", then], { env, encoding: "utf8" });
    assert.equal(found.trim(), join(folder, "framevise"));

    // Where bun is not found, the line that asks it writes nothing.
    if (!line.startsWith("bun ")) return;
    rmSync(join(root, profile));
    const without = { ...env, PATH: "/usr/bin:/bin" };
    assert.throws(() => execFileSync("/bin/sh", ["-c", line], { env: without, stdio: "pipe" }));
    assert.ok(!existsSync(join(root, profile)));
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}

test("the lines that keep framevise in new terminals do so", () => {
  foundAfter(ZPROFILE, ".zprofile", [".local", "bin"]);
  foundAfter(ZSHRC, ".zshrc", [".bun", "bin"]);
});

test("the line for the keys closes the file to others", () => {
  const root = mkdtempSync(join(tmpdir(), "fv-keys-"));
  try {
    const folder = join(root, "Library", "Application Support", "framevise");
    mkdirSync(folder, { recursive: true });
    const file = join(folder, "secrets.env");
    writeFileSync(file, "", { mode: 0o644 });
    execFileSync("/bin/sh", ["-e", "-c", SECRETS], { env: { HOME: root, PATH: "/usr/bin:/bin" } });
    assert.equal(statSync(file).mode & 0o777, 0o600);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("the pages' commands set framevise up from a checkout, and remove it", async () => {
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
      execFileSync("/bin/sh", ["-e", "-c", lines.join("\n").replace("/path/to/framevise", REPO)], {
        cwd: REPO,
        env,
        encoding: "utf8",
        stdio: ["ignore", "pipe", "pipe"],
      });
    const films = join(home, "Framevise");
    const bin = join(home, ".bun", "bin");

    // These stand in the text of a page and in no block of it.
    const { folder, project, user } = PLACES;
    const inTables = [folder, project, user].flatMap((place) => Object.values(place));
    for (const line of [...inTables, "framevise install --ways"]) {
      assert.ok(PAGES["docs/install.md"].includes(`\`${line}\``), line);
    }
    assert.ok(PAGES["docs/SECURITY.md"].includes(`\`${ASKED}\``));
    const other = folder.set.replace("claude", "opencode");
    const said = sh([
      ...[...CHECKOUT, folder.set, other, folder.update],
      ...["cd ~/Framevise", "framevise new a-film"],
    ]);
    assert.ok(existsSync(join(films, ".opencode")));
    assert.ok(existsSync(join(films, ".claude", "skills", "fv-directing", "SKILL.md")));
    assert.ok(existsSync(join(bin, "framevise")));
    assert.ok(!said.includes("not on the PATH"), said);
    assert.ok(existsSync(join(engine, "engine.lock")), "new started an engine");

    const work = join(home, "work");
    mkdirSync(work);
    const own = join(home, ".claude", "settings.json");
    const inWork = (lines: string[]) => sh([CHECKOUT[2] ?? "", "cd ~/work", ...lines]);
    inWork([project.set, project.update, user.set, user.update]);
    assert.ok(existsSync(join(work, ".claude", "rules", "fv-loop.md")));
    assert.ok(existsSync(join(home, ".claude", "agents", "fv-director.md")));
    assert.ok(!existsSync(own), "the user's settings are left alone");
    const ways = JSON.parse(inWork(["framevise install --ways"])) as {
      ways: { hosts: string[] }[];
    };
    assert.deepEqual(
      ways.ways.map(({ hosts }) => hosts),
      [["claude", "opencode"], ["claude"], ["claude"]],
    );
    inWork([user.remove, project.remove]);
    assert.ok(!existsSync(join(work, ".claude")) && !existsSync(join(home, ".claude")));

    const settings = () => readFileSync(join(films, ".claude", "settings.json"), "utf8");
    assert.match(settings(), /Bash\(framevise/);
    sh([CHECKOUT[2] ?? "", "cd ~/Framevise", ASKED]);
    assert.doesNotMatch(settings(), /Bash\(framevise/);

    // Nobody is at a terminal here, so all of framevise stays.
    assert.throws(() => sh([CHECKOUT[2] ?? "", EVERYTHING]), { stdout: /only by a person/ });
    assert.ok(existsSync(join(films, ".claude")) && existsSync(join(bin, "framevise")));

    sh([CHECKOUT[2] ?? "", folder.remove, ...UNLINK]);
    assert.ok(!existsSync(join(films, ".claude")));
    assert.ok(existsSync(join(films, "a-film", "film.json")), "the film stays");
    assert.ok(!existsSync(join(bin, "framevise")));
    assert.ok(!existsSync(join(bin, "fv")));
  } finally {
    await stopEngine(join(root, "e"));
    rmSync(root, { recursive: true, force: true });
  }
});
