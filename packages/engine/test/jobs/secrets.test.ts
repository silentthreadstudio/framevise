/**
 * What `secrets.env` gives a runner: only names the engine keeps out of its environment, and no
 * part of a pasted line as part of a value. Every value is fake.
 */
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, type TestContext, test } from "node:test";
import { pathToFileURL } from "node:url";
import { elevenLabsRunner } from "../../src/jobs/elevenlabs.ts";
import { ELEVENLABS_KEY, readSecrets, SECRET_NAMES } from "../../src/jobs/secrets.ts";
import { runMs } from "../helpers/spawning.ts";

const SRC = join(import.meta.dirname, "..", "..", "src");
const KEY = "sk_FAKEKEY0123456789abcdef";
/**
 * Variables the engine reads that are not secrets. `PATH` is one the engine keeps: it says where
 * programs are, and `mix` looks for `uv` on it.
 */
const SETTINGS = [
  "FRAMEVISE_HOME",
  "FRAMEVISE_ENGINE",
  "PATH",
  // All that a tool's own installer is told of the owner's shell (client/fetched.ts).
  "HOME",
  // The renderer's ffmpeg and font caches, and the address of a job's font server.
  "HYPERFRAMES_FFMPEG_PATH",
  "HYPERFRAMES_FONT_CACHE_DIR",
  "HYPERFRAMES_FONT_SEED_CACHE_DIR",
  "FRAMEVISE_FONT_PROXY",
  // Where the renderer writes why it could not ask, and the hosts it asks past any proxy.
  "FRAMEVISE_FONT_WHY",
  "NO_PROXY",
  // How a test run is known, so it is refused the owner's home and keys.
  "NODE_ENV",
  "NODE_TEST_CONTEXT",
  // Where the renderer keeps its temporary files, inside the job's own folder.
  "FRAMEVISE_RENDER_TMP",
  "TMPDIR",
];

/** A provider's name in quotes, such as a runner would pass to `readSecrets`. */
const PROVIDER_NAME =
  /["'`]([A-Z0-9_]+_(?:API_KEY|KEY|KEY_ID|TOKEN|SECRET|PASSWORD|VOICE_ID))["'`]/g;
/** A variable read straight from an environment. */
const ENV_READ = /\benv(?:\.|\?\.|\[["'`])([A-Z][A-Z0-9_]*)/g;

/** `const { A, B: b } = process.env`, whatever object holds the `env`. */
const DESTRUCTURED = /\{([^{}]*)\}\s*(?::[^=;{}]+)?=\s*(?:[\w$]+\??\.)*env\b(?![.[])/g;

/** The names a source text reads that are neither a secret nor a setting. */
function unlisted(text: string): string[] {
  const quoted = [...text.matchAll(PROVIDER_NAME)].map(([, name = ""]) => name);
  const read = [...text.matchAll(ENV_READ)].map(([, name = ""]) => name);
  for (const [, list = ""] of text.matchAll(DESTRUCTURED)) {
    for (const part of list.split(",")) {
      const name = /^\s*["']?([A-Z][A-Z0-9_]*)\b/.exec(part)?.[1];
      if (name) read.push(name);
    }
  }
  return [
    ...quoted.filter((name) => !SECRET_NAMES.includes(name)),
    ...read.filter((name) => !SECRET_NAMES.includes(name) && !SETTINGS.includes(name)),
  ];
}

test("every provider name the engine's source reads is in SECRET_NAMES", () => {
  const files = readdirSync(SRC, { recursive: true, encoding: "utf8" }).filter((f) =>
    f.endsWith(".ts"),
  );
  const found: string[] = [];
  let quoted = 0;
  for (const file of files) {
    const text = readFileSync(join(SRC, file), "utf8");
    quoted += [...text.matchAll(PROVIDER_NAME)].length;
    found.push(...unlisted(text).map((name) => `${file}: ${name}`));
  }

  assert.ok(quoted >= SECRET_NAMES.length, "the scan finds the names that are there");
  assert.deepEqual(found, [], "add the name to SECRET_NAMES (client/autostart.ts)");
});

test("the scan finds a name destructured from an environment", () => {
  for (const source of [
    "const { GOOGLE_VOICE } = process.env;",
    'const { FRAMEVISE_HOME, GOOGLE_VOICE: voice = "a" } = options.env;',
    "const {\n  GOOGLE_VOICE,\n  ...rest\n}: NodeJS.ProcessEnv = env;",
  ]) {
    assert.deepEqual(unlisted(source), ["GOOGLE_VOICE"], source);
  }
  assert.deepEqual(unlisted(`const { ${ELEVENLABS_KEY} } = process.env;`), []);
});

test("readSecrets refuses a name that is not in SECRET_NAMES", () => {
  assert.throws(
    () => readSecrets(["OTHER_PROVIDER"], { OTHER_PROVIDER: KEY }),
    /OTHER_PROVIDER is not in SECRET_NAMES/,
  );
});

function home(t: TestContext, line: string) {
  const dir = mkdtempSync(join(tmpdir(), "fv-paste-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  writeFileSync(join(dir, "secrets.env"), `${line}\n`, { mode: 0o600 });
  return { env: { FRAMEVISE_HOME: dir }, path: join(dir, "secrets.env") };
}

describe("a pasted line", () => {
  const lines = {
    "a trailing semicolon": `export ${ELEVENLABS_KEY}=${KEY};`,
    "a semicolon after the quotes": `${ELEVENLABS_KEY}="${KEY}";`,
    "an unmatched double quote": `${ELEVENLABS_KEY}="${KEY}`,
    "a trailing single quote": `${ELEVENLABS_KEY}=${KEY}'`,
    "a comment with no space": `${ELEVENLABS_KEY}=${KEY}#mine`,
    "a comment after a space": `${ELEVENLABS_KEY}=${KEY} # mine`,
    "backticks around it": `${ELEVENLABS_KEY}=\`${KEY}\``,
    "a trailing comma": `${ELEVENLABS_KEY}=${KEY},`,
    "a trailing backslash": `${ELEVENLABS_KEY}=${KEY}\\`,
  };
  for (const [what, line] of Object.entries(lines)) {
    test(`with ${what} is refused, naming the file and no part of the key`, (t) => {
      const { env, path } = home(t, line);

      assert.throws(
        () => readSecrets([ELEVENLABS_KEY], env),
        (e: Error) =>
          e.message.startsWith(`${ELEVENLABS_KEY} in ${path} holds`) &&
          e.message.includes("no comment after the value") &&
          !e.message.includes("FAKE"),
      );
    });
  }

  test("with matched quotes is read", (t) => {
    const { env } = home(t, `${ELEVENLABS_KEY}='${KEY}'`);

    assert.deepEqual(readSecrets([ELEVENLABS_KEY], env), [KEY]);
  });
});

describe("a test that forgets its fake home", () => {
  test("cannot make a voice runner with no env at all", () => {
    for (const options of [undefined, {}]) {
      assert.throws(() => elevenLabsRunner(options as never), /needs an env/);
    }
  });

  /**
   * The runner's own marks and default home, under a stand-in `HOME`: its `secrets.env` is open to
   * others, so reading it would answer with another sentence.
   */
  test("never looks in the default home, under this test command", (t) => {
    const stand = mkdtempSync(join(tmpdir(), "fv-stand-"));
    t.after(() => rmSync(stand, { recursive: true, force: true }));
    const home = join(stand, "Library", "Application Support", "framevise");
    mkdirSync(home, { recursive: true });
    writeFileSync(join(home, "secrets.env"), "ELEVENLABS_API_KEY=sk_FAKESTANDIN\n", {
      mode: 0o644,
    });
    const secrets = pathToFileURL(join(import.meta.dirname, "../../src/jobs/secrets.ts")).href;
    writeFileSync(
      join(stand, "probe.test.mjs"),
      `import { test } from "node:test";
import { readSecrets } from ${JSON.stringify(secrets)};
test("probe", () => {
  for (const env of [{}, { FRAMEVISE_HOME: ${JSON.stringify(home)} }, process.env]) {
    try {
      readSecrets(["ELEVENLABS_API_KEY"], env);
      console.log("READ");
    } catch (e) {
      console.log("REFUSED " + e.message);
      // The mark that stopped it, by name.
      if (/because (NODE_ENV is test|NODE_TEST_CONTEXT is set);/.test(e.message)) console.log("MARK");
    }
  }
});
`,
    );
    const command = process.versions.bun
      ? ["test", "./probe.test.mjs"]
      : ["--test", "probe.test.mjs"];
    const out = execFileSync(process.execPath, command, {
      cwd: stand,
      // Neither mark: the command run here sets its own.
      env: { PATH: process.env.PATH, HOME: stand },
      encoding: "utf8",
      timeout: runMs(),
    });
    assert.equal(out.match(/REFUSED a test may not use the owner's own/g)?.length, 3, out);
    assert.doesNotMatch(out, /READ\b|STANDIN|Application Support/);
    assert.equal(out.match(/^MARK$/gm)?.length, 3, out);
  });
});
