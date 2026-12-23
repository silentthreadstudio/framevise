/**
 * What the engine says it dropped never holds a part of a value (DEBT-111): a secret that stands
 * where a name belongs becomes a variable under Bun, so only known settings are said by name. The
 * engine started by hand and `engine.log` of an autostart, under Bun and compiled. Every value is
 * fake.
 */
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, type TestContext } from "node:test";
import { pathToFileURL } from "node:url";
import { runMs, test } from "../helpers/spawning.ts";

const SRC = join(import.meta.dirname, "..", "..", "src");
const url = (file: string) => pathToFileURL(join(SRC, file)).href;
const KEY = "ELEVENLABS_API_KEY";
const S = "sk_FAKESECRET0123";
const B1 = "MIIFAKESECRETline1";
const B2 = "FAKESECRETtail2";

/** `.env` files by shape; in most of them a secret ends up where Bun reads a name. */
const SHAPES: Record<string, string> = {
  "KEY=VALUE": `${KEY}=${S}\n`,
  "KEY VALUE": `${KEY} ${S}\n`,
  "export KEY VALUE": `export ${KEY} ${S}\n`,
  "value alone": `${S}\n`,
  "value alone, no newline": S,
  "value alone, then a line": `${S}\nA=1\n`,
  "key line, then value line": `${KEY}=\n${S}\n`,
  "KEY VALUE then =": `${KEY} ${S}=\n`,
  "VALUE=": `${S}=\n`,
  "export VALUE": `export ${S}\n`,
  "VALUE: x": `${S}: note\n`,
  "swapped VALUE=KEY": `${S}=${KEY}\n`,
  "base64 alone, padded": `${B2}==\n`,
  "multi-line quoted": `P="-----BEGIN KEY-----\n${B1}\n${B2}==\n-----END KEY-----"\n`,
  "multi-line unquoted": `P=-----BEGIN KEY-----\n${B1}\n${B2}==\n-----END KEY-----\n`,
  "multi-line, quote never closed": `P="-----BEGIN KEY-----\n${B1}\n${B2}==\n`,
  "backslash continued": `P=abc\\\n${S}=\n`,
  "quote closes early": `P="{"k":"v",\n${S}="x"}"\n`,
  comment: `# ${KEY}=${S}\n`,
  expansion: `A=${S}\nB=$A\n`,
  url: `U=http://u:${S}@h/?token=${S}\n`,
  "names every object has, in a comment": "# constructor toString valueOf\n",
  "words of an ordinary file": "NODE_ENV=x\n# the user home is here\n",
};

/**
 * A film folder per `.env`, and what an engine says of it. The engine's home is under a file, so one
 * started by hand says what it dropped and then ends, without serving.
 */
function engines(t: TestContext) {
  const root = mkdtempSync(join(tmpdir(), "fv-said-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  writeFileSync(join(root, "file"), "");
  const env = { PATH: process.env.PATH, HOME: root };
  let folders = 0;
  return {
    root,
    film(dotenv: string): string {
      const film = join(root, `film${folders++}`);
      mkdirSync(film);
      writeFileSync(join(film, ".env"), dotenv);
      return film;
    },
    byHand(command: string[], film: string): string {
      const [program = "", ...args] = command;
      return spawnSync(program, [...args, "serve"], {
        cwd: film,
        env: { ...env, FRAMEVISE_HOME: join(root, "file", "home") },
        encoding: "utf8",
        timeout: runMs(),
      }).stderr;
    },
    /** `engine.log` after an autostart, with `/usr/bin/true` in place of the engine. */
    log(film: string): string {
      const home = join(root, "home");
      rmSync(join(home, "engine.log"), { force: true });
      const script = join(root, "client.mjs");
      writeFileSync(
        script,
        `import { startEngine } from ${JSON.stringify(url("client/autostart.ts"))};\n` +
          `import { enginePaths } from ${JSON.stringify(url("client/paths.ts"))};\n` +
          "const wait = setInterval(() => {}, 1000);\n" +
          `await startEngine(["/usr/bin/true"], enginePaths()).catch(() => {});\n` +
          "clearInterval(wait);\n",
      );
      execFileSync(process.execPath, [script], {
        cwd: film,
        env: { ...env, FRAMEVISE_HOME: home },
        timeout: runMs(),
      });
      return readFileSync(join(home, "engine.log"), "utf8");
    },
  };
}

/** Each test starts many processes, one of them compiling: far over Bun's 5 s. */
const SLOW = { timeout: 240_000 };

describe("what the engine says it dropped", {
  skip: process.versions.bun ? false : "Node loads no .env",
}, () => {
  test("holds no part of a value, whatever the file's shape", SLOW, (t) => {
    const engine = engines(t);
    const main = [process.execPath, join(SRC, "main.ts")];
    for (const [shape, dotenv] of Object.entries(SHAPES)) {
      const film = engine.film(dotenv);
      for (const said of [engine.byHand(main, film), engine.log(film)]) {
        assert.doesNotMatch(said, /FAKESECRET/, shape);
      }
    }
  });

  test("holds no part of a value from a compiled engine", SLOW, (t) => {
    const engine = engines(t);
    const binary = join(engine.root, "framevise-engine");
    execFileSync(process.execPath, [
      "build",
      "--compile",
      join(SRC, "main.ts"),
      "--outfile",
      binary,
    ]);
    for (const [shape, dotenv] of Object.entries(SHAPES)) {
      assert.doesNotMatch(engine.byHand([binary], engine.film(dotenv)), /FAKESECRET/, shape);
    }
  });

  test("names the known settings and counts the rest", SLOW, (t) => {
    const engine = engines(t);
    const film = engine.film(`${KEY}=${S}\nNODE_ENV=x\n${S}=\nOTHER=1\n`);

    for (const said of [
      engine.byHand([process.execPath, join(SRC, "main.ts")], film),
      engine.log(film),
    ]) {
      assert.match(said, /setting: ELEVENLABS_API_KEY, NODE_ENV and 2 others \(named in .*\.env\)/);
    }
  });

  test("says nothing of a name only an object's prototype has", SLOW, (t) => {
    const engine = engines(t);
    const film = engine.film("# constructor toString valueOf\n");

    assert.doesNotMatch(engine.log(film), /dropped/);
  });

  test("stays short for a file naming very many variables", SLOW, (t) => {
    const engine = engines(t);
    const film = engine.film(Array.from({ length: 5000 }, (_, i) => `V${i}=1\n`).join(""));

    const said = engine.log(film);

    assert.match(said, /5000 variables \(named in /);
    assert.ok(said.length < 1000, `${said.length} characters`);
  });
});
