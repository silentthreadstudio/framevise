/**
 * An engine to kill in the middle of a voice request: `<journal> <api> <dir> [takes]`, with fake keys
 * only. It prints the job's charge each time the journal's changes, so the test knows what was
 * written before it kills the process.
 */
import { join } from "node:path";
import { createScheduler, ELEVENLABS_KIND, elevenLabsRunner } from "../../../src/jobs/index.ts";
import { openJournal } from "../../../src/journal/index.ts";

const [path, api, dir, takes] = process.argv.slice(2) as [string, string, string, string?];
const journal = openJournal(path);
const env = {
  FRAMEVISE_HOME: join(dir, "home"),
  ELEVENLABS_API_KEY: "sk_FAKEKEY0123456789abcdef",
  ELEVENLABS_VOICE_ID: "Vq7FakeVoiceId99XyZ",
};
const scheduler = createScheduler({
  journal,
  runners: [elevenLabsRunner({ api, env, timeoutMs: 20_000 })],
  creditCaps: () => ({ elevenlabs: 100_000 }),
  machine: { memBudgetGb: 11 },
});
const film = join(dir, "film");
/** `takes` of them, one unless the test asks for more, each to a folder of its own. */
for (let n = 0; n < Number(takes ?? 1); n++) {
  scheduler.submit({
    film: "screencast",
    kind: ELEVENLABS_KIND,
    input: {
      lines: ["Debounce your search box.", "It waits, then asks once."],
      model: "eleven_v4",
      film,
      out: join(film, n ? `t${n}` : "t"),
    },
  });
}
let said = "";
setInterval(() => {
  const job = journal.jobs("screencast")[0];
  const now = `charged ${job?.credits} ${job?.estimated ?? false}`;
  if (now !== said) console.log(now);
  said = now;
}, 10);
