/**
 * What `secrets.env` gives a runner: only names the engine keeps out of its environment, and no
 * part of a pasted line as part of a value (DEBT-111). Every value is fake.
 */
import assert from "node:assert/strict";
import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, type TestContext, test } from "node:test";
import { ELEVENLABS_KEY, readSecrets, SECRET_NAMES } from "../../src/jobs/secrets.ts";

const SRC = join(import.meta.dirname, "..", "..", "src");
const KEY = "sk_FAKEKEY0123456789abcdef";
/** Variables the engine reads that are not secrets. */
const SETTINGS = ["FRAMEVISE_HOME", "FRAMEVISE_ENGINE"];

/** A provider's name in quotes, such as a runner would pass to `readSecrets`. */
const PROVIDER_NAME =
  /["'`]([A-Z0-9_]+_(?:API_KEY|KEY|KEY_ID|TOKEN|SECRET|PASSWORD|VOICE_ID))["'`]/g;
/** A variable read straight from an environment. */
const ENV_READ = /\benv(?:\.|\?\.|\[["'`])([A-Z][A-Z0-9_]*)/g;

test("every provider name the engine's source reads is in SECRET_NAMES", () => {
  const files = readdirSync(SRC, { recursive: true, encoding: "utf8" }).filter((f) =>
    f.endsWith(".ts"),
  );
  const unlisted: string[] = [];
  let quoted = 0;
  for (const file of files) {
    const text = readFileSync(join(SRC, file), "utf8");
    for (const [, name = ""] of text.matchAll(PROVIDER_NAME)) {
      quoted++;
      if (!SECRET_NAMES.includes(name)) unlisted.push(`${file}: ${name}`);
    }
    for (const [, name = ""] of text.matchAll(ENV_READ)) {
      if (!SECRET_NAMES.includes(name) && !SETTINGS.includes(name))
        unlisted.push(`${file}: ${name}`);
    }
  }

  assert.ok(quoted >= SECRET_NAMES.length, "the scan finds the names that are there");
  assert.deepEqual(unlisted, [], "add the name to SECRET_NAMES (client/autostart.ts)");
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
