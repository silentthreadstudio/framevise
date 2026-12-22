/**
 * A secret exported in the shell does not reach an engine the client starts, where `ps eww` would
 * show it to every program of the same user (DEBT-96). The keys are fake; the client and its engine
 * get an environment built here, so nothing of the real one is in what `ps` prints.
 */
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { pathToFileURL } from "node:url";
import { enginePaths } from "../../src/client/index.ts";
import { ELEVENLABS_KEY, ELEVENLABS_VOICE, readSecrets } from "../../src/jobs/secrets.ts";

const FAKE = {
  ELEVENLABS_API_KEY: "sk_FAKEKEY0123456789abcdef",
  ELEVENLABS_VOICE_ID: "Vq7FakeVoiceId99XyZ",
};
/** Not a secret: finding it proves that `ps` shows this engine's environment at all. */
const MARKER = "FRAMEVISE_TEST_MARKER=seen-by-ps";

test("an autostarted engine shows no secret's name or value to ps eww", async (t) => {
  const tmp = mkdtempSync(join(tmpdir(), "fv-ps-"));
  const paths = enginePaths(join(tmp, "home"));
  let pid: number | undefined;
  t.after(async () => {
    if (pid !== undefined) await stop(pid);
    rmSync(tmp, { recursive: true, force: true });
  });

  const client = new URL("../../src/client/index.ts", import.meta.url).href;
  const script = join(tmp, "client.mjs");
  writeFileSync(
    script,
    `import { connect } from ${JSON.stringify(client)};\n` +
      `await connect({ home: ${JSON.stringify(paths.home)}, startTimeoutMs: 30000 });\n`,
  );
  const [name, value] = MARKER.split("=") as [string, string];
  execFileSync(process.execPath, [pathToFileURL(script).pathname], {
    cwd: tmp,
    env: { PATH: process.env.PATH, HOME: tmp, [name]: value, ...FAKE },
    timeout: 40_000,
  });
  pid = (JSON.parse(readFileSync(paths.lock, "utf8")) as { pid: number }).pid;

  const shown = execFileSync("ps", ["eww", "-p", String(pid)], { encoding: "utf8" });

  assert.equal(shown.includes(MARKER), true, "ps shows the engine's environment");
  for (const [secret, fake] of Object.entries(FAKE)) {
    assert.equal(shown.includes(secret), false, `${secret}: name in ps`);
    assert.equal(shown.includes(fake), false, `${secret}: value in ps`);
  }
});

test("a missing secret says to put it in secrets.env, not to export it", () => {
  const home = join(tmpdir(), "fv-no-such-home");

  assert.throws(
    () => readSecrets([ELEVENLABS_KEY], { FRAMEVISE_HOME: home }),
    (e: Error) =>
      e.message.includes(`add a ${ELEVENLABS_KEY}= line to ${join(home, "secrets.env")}`) &&
      e.message.includes("exported in the shell does not reach"),
  );
});

test("every missing value is named in one message", () => {
  const home = join(tmpdir(), "fv-no-such-home");

  assert.throws(
    () => readSecrets([ELEVENLABS_KEY, ELEVENLABS_VOICE], { FRAMEVISE_HOME: home }),
    (e: Error) =>
      e.message.includes(`${ELEVENLABS_KEY} is not set, nor is ${ELEVENLABS_VOICE}`) &&
      e.message.includes(`add a ${ELEVENLABS_KEY}= line and a ${ELEVENLABS_VOICE}= line to `),
  );
});

test("secrets.env reads lines pasted from a shell profile, export and all", (t) => {
  const home = mkdtempSync(join(tmpdir(), "fv-secrets-"));
  t.after(() => rmSync(home, { recursive: true, force: true }));
  writeFileSync(
    join(home, "secrets.env"),
    `export ${ELEVENLABS_KEY}="${FAKE.ELEVENLABS_API_KEY}"\n` +
      `  export   ${ELEVENLABS_VOICE}=${FAKE.ELEVENLABS_VOICE_ID}\n`,
    { mode: 0o600 },
  );

  const values = readSecrets([ELEVENLABS_KEY, ELEVENLABS_VOICE], { FRAMEVISE_HOME: home });

  assert.deepEqual(values, [FAKE.ELEVENLABS_API_KEY, FAKE.ELEVENLABS_VOICE_ID]);
});

/** Stops the engine this test started and waits for it to be gone. */
async function stop(pid: number): Promise<void> {
  const signal = (name: NodeJS.Signals | 0) => {
    try {
      process.kill(pid, name);
      return true;
    } catch {
      return false;
    }
  };
  signal("SIGTERM");
  for (let i = 0; i < 100 && signal(0); i++) await new Promise((r) => setTimeout(r, 50));
  signal("SIGKILL");
}
