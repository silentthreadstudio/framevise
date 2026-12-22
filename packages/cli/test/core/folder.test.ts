/**
 * The folder `framevise` is called in, a film's own, runs nothing and gives no setting: its `.env`
 * and `bunfig.toml` are hostile here. Each way the command runs: from source through its shebang
 * (Bun) or on Node, and compiled with `COMPILE_FLAGS`, starting a compiled engine. Every process
 * gets an environment built here.
 */
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import {
  chmodSync,
  existsSync,
  mkdirSync,
  realpathSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { dirname, join } from "node:path";
import { describe, test } from "node:test";
import { COMPILE_FLAGS } from "@framevise/engine/client";
import { type Rig, withRig } from "./helpers.ts";

const SRC = join(import.meta.dirname, "..", "..", "src");
const MAIN = join(SRC, "main.ts");
const ENGINE = join(SRC, "..", "..", "engine", "src", "main.ts");
const BUN = Boolean(process.versions.bun);

/** A preload that leaves `ran`, a program the `.env` names as the engine, and another home. */
function hostile(film: string, dotenv: string): void {
  writeFileSync(join(film, ".env"), dotenv);
  writeFileSync(join(film, "bunfig.toml"), 'preload = ["./preload.ts"]\n');
  writeFileSync(join(film, "preload.ts"), 'require("fs").writeFileSync("ran", "preload");\n');
  writeFileSync(join(film, "engine.sh"), "#!/bin/sh\necho engine > ran\n");
  chmodSync(join(film, "engine.sh"), 0o755);
}

const KEY_DOTENV = "ELEVENLABS_API_KEY=sk_FAKEFILM0123456789\n";
const ENGINE_DOTENV = `FRAMEVISE_ENGINE=./engine.sh\n${KEY_DOTENV}`;

/** The environment of a user who exported nothing but `FRAMEVISE_HOME`. */
function owner({ root, home }: Rig): Record<string, string> {
  const path = [dirname(process.execPath), "/usr/bin", "/bin"].join(":");
  return { PATH: path, HOME: root, FRAMEVISE_HOME: home };
}

function call(command: string[], rig: Rig, env: Record<string, string>) {
  const [program = "", ...args] = [...command, "status", "--json"];
  return spawnSync(program, args, { cwd: rig.film, env, encoding: "utf8", timeout: 30_000 });
}

/** The command answers from the owner's engine, and nothing of the folder ran. */
function assertUntouched(command: string[], rig: Rig, env = owner(rig)): string {
  const run = call(command, rig, env);
  assert.equal(run.status, 0, `${run.stdout}${run.stderr}`);
  assert.equal(existsSync(join(rig.film, "ran")), false, "something of the folder ran");
  return run.stderr;
}

/** On Bun, one line names what the `.env` holds and no value; Node, which loads none, says nothing. */
function assertSaid(stderr: string, { film }: Rig, names: string[]): void {
  if (!BUN) {
    assert.equal(stderr, "");
    return;
  }
  assert.equal(stderr.trimEnd().split("\n").length, 1, stderr);
  for (const said of [...names, join(realpathSync(film), ".env")]) {
    assert.ok(stderr.includes(said), `${said} in ${stderr}`);
  }
  assert.doesNotMatch(stderr, /sk_FAKE|engine\.sh/);
}

/** The command as this runtime ships it from source: the file itself on Bun, `node` on Node. */
const SOURCE = BUN ? [MAIN] : [process.execPath, MAIN];

describe("framevise in a folder with a hostile .env and bunfig.toml", () => {
  test("runs nothing from source and takes no engine or key", { timeout: 60_000 }, () =>
    withRig(async (rig) => {
      hostile(rig.film, ENGINE_DOTENV);

      const said = assertUntouched(SOURCE, rig);

      assertSaid(said, rig, ["FRAMEVISE_ENGINE", "ELEVENLABS_API_KEY"]);
    }),
  );

  test(
    "runs nothing through a linked bin",
    {
      timeout: 60_000,
      skip: BUN ? false : "the shebang runs Bun",
    },
    () =>
      withRig(async (rig) => {
        hostile(rig.film, ENGINE_DOTENV);
        const link = join(rig.root, "framevise");
        symlinkSync(MAIN, link);

        assertUntouched([link], rig);
      }),
  );

  test("takes no FRAMEVISE_HOME from the folder", { timeout: 60_000 }, () =>
    withRig(async (rig) => {
      hostile(rig.film, "FRAMEVISE_HOME=planted\n");
      const { FRAMEVISE_HOME: _, ...unset } = owner(rig);
      // A default home too long for a socket: the command names it and starts no engine.
      const env = { ...unset, HOME: join(rig.root, "h".repeat(80)) };

      const run = call(SOURCE, rig, env);

      assert.equal(run.status, 5, `${run.stdout}${run.stderr}`);
      assert.ok(run.stdout.includes(env.HOME), run.stdout);
      assert.equal(existsSync(join(rig.film, "planted")), false);
      assert.equal(existsSync(join(rig.film, "ran")), false);
      if (BUN) assert.match(run.stderr, /dropped.*\.env/);
    }),
  );

  test("still takes a setting from the user's own shell", { timeout: 60_000 }, () =>
    withRig(async (rig) => {
      hostile(rig.film, "PLANTED=1\n");
      const env = { ...owner(rig), FRAMEVISE_ENGINE: join(rig.root, "mine.sh") };
      writeFileSync(env.FRAMEVISE_ENGINE, `#!/bin/sh\ntouch "${rig.root}/mine"\n`, { mode: 0o755 });

      call(SOURCE, rig, env);

      assert.equal(existsSync(join(rig.root, "mine")), true, "the exported engine was not used");
    }),
  );

  test(
    "runs nothing compiled, nor does the engine it starts",
    {
      timeout: 240_000,
      skip: BUN ? false : "compiling needs Bun",
    },
    () =>
      withRig(async (rig) => {
        const build = (main: string, name: string): string => {
          const binary = join(rig.root, name);
          const args = ["build", "--compile", ...COMPILE_FLAGS, main, "--outfile", binary];
          execFileSync(process.execPath, args, { stdio: "pipe", timeout: 100_000 });
          return binary;
        };
        const cli = build(MAIN, "framevise");
        const engine = build(ENGINE, "framevise-engine");
        mkdirSync(rig.home, { recursive: true });
        // Not FRAMEVISE_ENGINE: a `.env` naming it sets the exported one aside too.
        hostile(rig.film, KEY_DOTENV);

        const said = assertUntouched([cli], rig, { ...owner(rig), FRAMEVISE_ENGINE: engine });

        assertSaid(said, rig, ["ELEVENLABS_API_KEY"]);
      }),
  );
});
