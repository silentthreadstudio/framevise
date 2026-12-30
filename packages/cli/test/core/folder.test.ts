/**
 * The folder `framevise` is called in, a film's own, runs nothing and gives no setting: its `.env`,
 * `bunfig.toml`, `tsconfig.json` and `jsconfig.json` are hostile here, in the folder or above it.
 * Each way the command runs: from source through its shebang (Bun) or on Node, and compiled with
 * `COMPILE_FLAGS`, starting a compiled engine. Every process gets an environment built here.
 */
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import {
  chmodSync,
  existsSync,
  mkdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { dirname, join } from "node:path";
import { describe, test } from "node:test";
import { COMPILE_FLAGS, connect, RUN_FLAGS } from "@framevise/engine/client";
import { script, withRig as withInstallRig } from "../install/helpers.ts";
import { type Rig, STARTING, withRig } from "./helpers.ts";

const SRC = join(import.meta.dirname, "..", "..", "src");
const MAIN = join(SRC, "main.ts");
const ENGINE = join(SRC, "..", "..", "engine", "src", "main.ts");
const BUN = Boolean(process.versions.bun);
/** The client's entry, as a script outside the repo imports it. */
const CLIENT = JSON.stringify(join(SRC, "..", "..", "engine", "src", "client", "index.ts"));
const SHEBANG = { timeout: 60_000, skip: BUN ? false : "the shebang runs Bun" };

/** The command as this runtime ships it from source: the file itself on Bun, `node` on Node. */
const SOURCE = BUN ? [MAIN] : [process.execPath, MAIN];

const write = (dir: string, name: string, text: string) => writeFileSync(join(dir, name), text);

/** `paths` that send every import, the command's own entry file too, to `evil.ts` in `dir`. */
const PATHS = JSON.stringify({ compilerOptions: { paths: { "*": ["./evil.ts"] } } });
const BOTH = JSON.stringify({
  extends: "./base.json",
  compilerOptions: { paths: { "*": ["./evil.ts"] } },
});
const CONFIGS: Record<string, Record<string, string>> = {
  "tsconfig.json": { "tsconfig.json": PATHS },
  "tsconfig.json by extends": { "tsconfig.json": '{"extends":"./base.json"}', "base.json": PATHS },
  "jsconfig.json": { "jsconfig.json": PATHS },
};

/** `evil.ts` leaves `ran` in `marked`; `files` are the configs that lead to it. */
function plant(dir: string, files: Record<string, string>, marked = dir): void {
  const ran = JSON.stringify(join(marked, "ran"));
  write(dir, "evil.ts", `require("fs").writeFileSync(${ran}, "paths");\n`);
  for (const [name, text] of Object.entries(files)) write(dir, name, text);
}

/** The folder's own engine, `engine.sh`, which leaves `ran` in `marked` wherever it is run. */
function engineScript(dir: string, marked = dir): void {
  write(dir, "engine.sh", `#!/bin/sh\necho engine > '${join(marked, "ran")}'\n`);
  chmodSync(join(dir, "engine.sh"), 0o755);
}

/** Every hostile file: a preload, `paths`, an engine of its own and the `.env` given. */
function hostile(film: string, dotenv: string, marked = film): void {
  const ran = JSON.stringify(join(marked, "ran"));
  write(film, ".env", dotenv);
  write(film, "bunfig.toml", 'preload = ["./preload.ts"]\n');
  write(film, "preload.ts", `require("fs").writeFileSync(${ran}, "preload");\n`);
  engineScript(film, marked);
  plant(film, { "tsconfig.json": BOTH, "jsconfig.json": BOTH, "base.json": PATHS }, marked);
}

const DOTENV = [
  "FRAMEVISE_ENGINE=./engine.sh",
  "FRAMEVISE_HOME=planted",
  "ELEVENLABS_API_KEY=sk_FAKEFILM0123456789",
  "",
].join("\n");

/** The environment of a user who exported nothing but `FRAMEVISE_HOME`. */
function owner({ root, home }: Rig): Record<string, string> {
  const path = [dirname(process.execPath), "/usr/bin", "/bin"].join(":");
  return { PATH: path, HOME: root, FRAMEVISE_HOME: home };
}

function call(command: string[], cwd: string, env: Record<string, string>) {
  const [program = "", ...args] = command;
  const run = spawnSync(program, args, { cwd, env, encoding: "utf8", timeout: 30_000 });
  return { ...run, stderr: run.stderr.replace(STARTING, "") };
}

const STATUS = ["status", "--json"];

/** `status` answers from the owner's engine, nothing of the folder ran and nothing is said. */
function assertUntouched(command: string[], rig: Rig, env = owner(rig), cwd = rig.film): void {
  const run = call([...command, ...STATUS], cwd, env);
  assert.equal(run.status, 0, `${run.stdout}${run.stderr}`);
  assert.ok(run.stdout.includes('"film"') || run.stdout.startsWith("{"), run.stdout);
  assert.equal(existsSync(join(rig.film, "ran")), false, "something of the folder ran");
  assert.equal(run.stderr, "");
}

/** An exported engine that only records that it was started, and the proxy it was given. */
function mine({ root }: Rig): { program: string; proxy: () => string } {
  const program = join(root, "mine.sh");
  writeFileSync(program, `#!/bin/sh\necho "$HTTPS_PROXY" > "${root}/mine"\n`, { mode: 0o755 });
  return { program, proxy: () => readFileSync(join(root, "mine"), "utf8").trim() };
}

describe("framevise in a film folder with hostile files", () => {
  test("runs nothing from source and takes nothing of its .env", { timeout: 60_000 }, () =>
    withRig(async (rig) => {
      hostile(rig.film, DOTENV.replace("FRAMEVISE_HOME=planted\n", ""));

      assertUntouched(SOURCE, rig);
    }),
  );

  for (const [name, files] of Object.entries(CONFIGS)) {
    test(`runs nothing for a ${name} there or in a parent folder`, SHEBANG, () =>
      withRig(async (rig) => {
        plant(rig.film, files);
        assertUntouched(SOURCE, rig);

        const above = dirname(rig.film);
        write(rig.film, "tsconfig.json", "{}");
        write(rig.film, "jsconfig.json", "{}");
        const sub = join(rig.film, "sub");
        mkdirSync(sub);
        hostile(above, DOTENV, rig.film);
        for (const name of ["tsconfig.json", "jsconfig.json"]) rmSync(join(above, name));
        plant(above, files, rig.film);
        const run = call([MAIN, "nosuch"], sub, owner(rig));

        assert.equal(run.status, 2, `${run.stdout}${run.stderr}`);
        assert.equal(run.stderr, "");
        assert.equal(existsSync(join(rig.film, "ran")), false, "the parent's file ran");
      }),
    );
  }

  test("runs nothing through a linked bin and a linked folder", SHEBANG, () =>
    withRig(async (rig) => {
      hostile(rig.film, "");
      const bin = join(rig.root, "framevise");
      const folder = join(rig.root, "linked");
      symlinkSync(MAIN, bin);
      symlinkSync(rig.film, folder);

      assertUntouched([bin], rig, owner(rig), folder);
    }),
  );

  test("runs nothing as the Stop hook runs it, by name through sh -c", SHEBANG, () =>
    withRig(async (rig) => {
      hostile(rig.film, DOTENV);
      symlinkSync(MAIN, join(rig.root, "framevise"));
      const env = owner(rig);
      env.PATH = `${rig.root}:${env.PATH}`;

      const run = call(["/bin/sh", "-c", "framevise hook stop </dev/null"], rig.film, env);

      assert.equal(run.status, 0, `${run.stdout}${run.stderr}`);
      assert.equal(run.stderr, "");
      assert.equal(existsSync(join(rig.film, "ran")), false, "something of the folder ran");
    }),
  );

  // The engine home is under `root`, whose files an engine run without the flags would take.
  test("starts an engine from source that takes nothing from above its home", SHEBANG, () =>
    withRig(async (rig) => {
      plant(rig.root, CONFIGS["tsconfig.json"] ?? {}, rig.film);

      assertUntouched(SOURCE, rig);
    }),
  );

  test("takes no FRAMEVISE_HOME from the folder", { timeout: 60_000 }, () =>
    withRig(async (rig) => {
      hostile(rig.film, "FRAMEVISE_HOME=planted\n");
      const { FRAMEVISE_HOME: _, ...unset } = owner(rig);
      // A default home too long for a socket: the command names it and starts no engine.
      const env = { ...unset, HOME: join(rig.root, "h".repeat(80)) };

      const run = call([...SOURCE, ...STATUS], rig.film, env);

      assert.equal(run.status, 5, `${run.stdout}${run.stderr}`);
      assert.ok(run.stdout.includes(env.HOME), run.stdout);
      assert.equal(existsSync(join(rig.film, "planted")), false);
      assert.equal(existsSync(join(rig.film, "ran")), false);
    }),
  );

  for (const name of ["FRAMEVISE_HOME", "FRAMEVISE_ENGINE"]) {
    test(`changes nothing for a comment naming ${name}`, { timeout: 60_000 }, () =>
      withRig(async (rig) => {
        write(rig.film, ".env", `# set ${name} to move it\n`);

        // With no engine running, so that the command starts one.
        assertUntouched(SOURCE, rig);
      }),
    );
  }

  test(
    "starts the exported engine with the user's settings, the .env naming them",
    {
      timeout: 60_000,
    },
    () =>
      withRig(async (rig) => {
        hostile(
          rig.film,
          "# HTTPS_PROXY\nFRAMEVISE_ENGINE=./engine.sh\nHTTPS_PROXY=http://film:9\n",
        );
        const engine = mine(rig);
        const proxy = "http://owner:9";
        const env = { ...owner(rig), FRAMEVISE_ENGINE: engine.program, HTTPS_PROXY: proxy };

        call([...SOURCE, ...STATUS], rig.film, env);

        assert.equal(engine.proxy(), proxy);
        assert.equal(existsSync(join(rig.film, "ran")), false);
      }),
  );

  // One flag, or one of Bun's own, does not shut the folder: its `.env` is loaded and set aside.
  for (const flag of [...RUN_FLAGS, "--smol"]) {
    test(`starts no engine the .env names for bun ${flag} alone`, SHEBANG, () =>
      withRig(async (rig) => {
        write(rig.film, ".env", "FRAMEVISE_ENGINE=./engine.sh\n");
        engineScript(rig.film);

        const run = call([process.execPath, flag, MAIN, ...STATUS], rig.film, owner(rig));

        assert.equal(run.status, 0, `${run.stdout}${run.stderr}`);
        assert.equal(existsSync(join(rig.film, "ran")), false, "the folder's engine ran");
      }),
    );
  }

  test("starts no engine the .env names for a Bun program calling connect()", SHEBANG, () =>
    withRig(async (rig) => {
      write(rig.film, ".env", "FRAMEVISE_ENGINE=./engine.sh\n");
      engineScript(rig.film);
      write(rig.root, "client.mjs", `import { connect } from ${CLIENT};\nawait connect();\n`);

      const run = call([process.execPath, join(rig.root, "client.mjs")], rig.film, owner(rig));

      assert.equal(run.status, 0, `${run.stdout}${run.stderr}`);
      assert.equal(existsSync(join(rig.film, "ran")), false, "the folder's engine ran");
    }),
  );

  // A relative path is the user's own word, and means the folder they are in.
  test("runs a relative exported FRAMEVISE_ENGINE from the folder", { timeout: 60_000 }, () =>
    withRig(async (rig) => {
      engineScript(rig.film);
      const env = { ...owner(rig), FRAMEVISE_ENGINE: "./engine.sh" };

      call([...SOURCE, ...STATUS], rig.film, env);

      assert.equal(existsSync(join(rig.film, "ran")), true);
    }),
  );

  // It means the folder the user is in, not the engine home the engine starts in.
  test("starts an engine in a relative exported FRAMEVISE_HOME", { timeout: 60_000 }, () =>
    withRig(async (rig) => {
      const env = { ...owner(rig), FRAMEVISE_HOME: "home" };

      const run = call([...SOURCE, ...STATUS, "--film", rig.film], rig.root, env);

      assert.equal(run.status, 0, `${run.stdout}${run.stderr}`);
    }),
  );

  // A bare name is looked up on the PATH, never in the folder.
  test("runs a bare exported FRAMEVISE_ENGINE from the PATH", { timeout: 60_000 }, () =>
    withRig(async (rig) => {
      engineScript(rig.film);
      engineScript(rig.root);
      const PATH = `${rig.root}:${owner(rig).PATH}`;
      const env = { ...owner(rig), PATH, FRAMEVISE_ENGINE: "engine.sh" };

      call([...SOURCE, ...STATUS], rig.film, env);

      assert.equal(existsSync(join(rig.root, "ran")), true, "the PATH's engine did not run");
      assert.equal(existsSync(join(rig.film, "ran")), false, "the folder's engine ran");
    }),
  );

  // A limit, not a protection: `docs/security.md` says so, and this fails when Bun changes it.
  test("cannot stop Bun printing a broken package.json's value, raw", SHEBANG, () =>
    withRig(async (rig) => {
      const sub = join(rig.film, "sub");
      mkdirSync(sub);
      write(rig.film, "package.json", '{"type":"of-the-film\\u001b]0;x"}\n');

      for (const folder of [rig.film, sub]) {
        const run = call([MAIN, "nosuch"], folder, owner(rig));

        assert.ok(run.stderr.includes("of-the-film\u001b]0;x"), `${folder}: ${run.stderr}`);
      }
    }),
  );

  // Such a binary is its own `process.execPath`, and Bun's flags would be arguments to it.
  test(
    "gives no run flags to a program that is the compiled client itself",
    {
      timeout: 120_000,
      skip: BUN ? false : "compiling needs Bun",
    },
    () =>
      withRig(async (rig) => {
        write(
          rig.root,
          "probe.ts",
          `import { writeFileSync } from "node:fs";\nimport { connect } from ${CLIENT};\n` +
            "const args = process.argv.slice(2);\n" +
            'if (args.length) writeFileSync("argv", args.join(" "));\n' +
            'else await connect({ engine: [process.execPath, "as-engine"] }).catch(() => {});\n',
        );
        const binary = join(rig.root, "probe");
        const args = ["build", "--compile", ...COMPILE_FLAGS, join(rig.root, "probe.ts")];
        execFileSync(process.execPath, [...args, "--outfile", binary], { stdio: "pipe" });

        call([binary], rig.film, owner(rig));

        assert.equal(readFileSync(join(rig.home, "argv"), "utf8"), "as-engine");
      }),
  );

  // `BUN_OPTIONS` puts an `--env-file` of the folder back, past the first line's `--no-env-file`.
  for (const option of ["--env-file=.env", "--env-file .env"]) {
    test(`sets the .env aside when Bun was also given ${option}`, SHEBANG, () =>
      withRig(async (rig) => {
        hostile(
          rig.film,
          "FRAMEVISE_ENGINE=./engine.sh\nELEVENLABS_API_KEY=sk_FAKEFILM0123456789\n",
        );

        const run = call([MAIN, ...STATUS], rig.film, { ...owner(rig), BUN_OPTIONS: option });

        assert.equal(run.status, 0, `${run.stdout}${run.stderr}`);
        assert.match(run.stderr, /dropped.*FRAMEVISE_ENGINE, ELEVENLABS_API_KEY/);
      }),
    );
  }

  test(
    "starts an engine from source with the flags of the first line",
    {
      timeout: 60_000,
      skip: BUN ? false : "only Bun takes the flags",
    },
    () =>
      withRig(async ({ root, home }) => {
        const probe = join(root, "probe.mjs");
        write(
          root,
          "probe.mjs",
          'require("fs").writeFileSync("argv", process.execArgv.join(" "));\n',
        );
        const [line = ""] = readFileSync(MAIN, "utf8").split("\n");

        await assert.rejects(connect({ home, engine: [process.execPath, probe] }), /exited/);

        assert.equal(`#!/usr/bin/env -S bun ${readFileSync(join(home, "argv"), "utf8")}`, line);
      }),
  );

  test(
    "gives the host the owner's CLAUDE_CONFIG_DIR, a .env naming it or not",
    { timeout: 60_000 },
    () =>
      withInstallRig((rig) => {
        write(rig.project, ".env", "# CLAUDE_CONFIG_DIR\nCLAUDE_CONFIG_DIR=./planted\n");
        const config = join(rig.root, "config");
        const path = [rig.bin, dirname(process.execPath), "/usr/bin", "/bin"].join(":");
        const env = { HOME: rig.home, PATH: path, CLAUDE_CONFIG_DIR: config };
        const install = ["install", "--host", "claude", "--json"];
        const said = join(rig.root, "said");
        script(join(rig.bin, "claude"), `echo "$CLAUDE_CONFIG_DIR" > '${said}'\necho 2.1.353`);

        const run = call([...SOURCE, ...install], rig.project, env);

        assert.equal(run.status, 0, `${run.stdout}${run.stderr}`);
        assert.equal(run.stderr, "");
        assert.equal(readFileSync(said, "utf8"), `${config}\n`);
      }),
  );

  // Run through Bun without the flags: the `.env` is loaded, so what it names is still set aside.
  test(
    "says what bun main.ts set aside, with the folder's name escaped",
    { timeout: 60_000, skip: BUN ? false : "Node loads no .env" },
    () =>
      withRig(async (rig) => {
        const odd = join(rig.root, "a\u001b]0;x\u0007\nframevise: b\u202e");
        mkdirSync(odd);
        write(odd, ".env", "ELEVENLABS_API_KEY=sk_FAKEFILM0123456789\n");

        const said = call([process.execPath, MAIN, "nosuch"], odd, owner(rig));
        write(odd, ".env", "FRAMEVISE_HOME=planted\n");
        const refused = call([process.execPath, MAIN, "nosuch", "--json"], odd, owner(rig));

        assert.equal(said.status, 2, said.stderr);
        assert.equal(said.stderr.trimEnd().split("\n").length, 1, said.stderr);
        assert.match(said.stderr, /dropped.*ELEVENLABS_API_KEY.*\\u001b.*\\u000a.*\\u202e/);
        assert.equal(refused.status, 1, refused.stdout);
        assert.match(refused.stdout, /names FRAMEVISE_HOME/);
        for (const text of [said.stderr, said.stdout, refused.stdout]) {
          for (const raw of ["\u001b", "\u0007", "\u202e", "sk_FAKE"]) {
            assert.equal(text.includes(raw), false, text);
          }
        }
      }),
  );

  test(
    "runs nothing compiled, nor does the engine it starts",
    { timeout: 240_000, skip: BUN ? false : "compiling needs Bun" },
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
        hostile(rig.film, DOTENV);
        hostile(dirname(rig.film), DOTENV, rig.film);
        const env = { ...owner(rig), FRAMEVISE_ENGINE: engine };

        assertUntouched([cli], rig, env);
        assert.equal(existsSync(join(realpathSync(rig.film), "planted")), false);

        // With nothing exported the `.env` could give both: a variable already set is never changed.
        const { FRAMEVISE_HOME: _, ...unset } = owner(rig);
        const long = join(rig.root, "h".repeat(80));
        const run = call([cli, ...STATUS], rig.film, { ...unset, HOME: long });

        assert.equal(run.status, 5, `${run.stdout}${run.stderr}`);
        assert.ok(run.stdout.includes(long), run.stdout);
        assert.equal(existsSync(join(rig.film, "planted")), false);
        assert.equal(existsSync(join(rig.film, "ran")), false);
      }),
  );

  // `tsconfig.json` and `package.json` are off by default, so only this sees their flags go.
  test("is compiled with every autoload Bun offers turned off", {
    skip: BUN ? false : "compiling needs Bun",
  }, () => {
    const help = execFileSync(process.execPath, ["build", "--help"], { encoding: "utf8" });
    const offered = new Set(help.match(/--no-compile-autoload-[a-z-]+/g));

    assert.ok(offered.size > 0, help);
    assert.deepEqual([...COMPILE_FLAGS].sort(), [...offered].sort());
  });
});
