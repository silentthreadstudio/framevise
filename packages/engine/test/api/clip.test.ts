/**
 * The makers' commands on a new film, as a whole engine answers them: what they make, what the lock
 * refuses and what is left of one that was stopped. Drawing is skipped where the browser is absent.
 */
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, beforeEach } from "node:test";
import type { ClipRequest, MakeStarted, RoomFilmResponse } from "@framevise/spec";
import { frames, probe } from "../../src/media/index.ts";
import { once } from "../helpers/clock.ts";
import { test } from "../helpers/deadline.ts";
import { onChip, onGpu, page, real } from "../jobs/page-engine/helpers.ts";
import { refusal, rig } from "../steps/rig.ts";

let r: Awaited<ReturnType<typeof rig>>;
beforeEach(async () => {
  // The stand-in for the audio tools: a tone of one second, and a word for each word.
  const speaks = (argv: readonly string[]) => {
    const settings = join(r.root, "voice.json");
    if (!existsSync(settings)) writeFileSync(settings, "{}");
    return [process.execPath, WORKER, settings, ...argv.slice(argv.indexOf("--project") + 2)];
  };
  r = await rig("lio", { work: { voice: { command: speaks } } });
  await r.begin();
});
afterEach(() => r.close());

const ffmpeg = (args: string[]) => execFileSync("ffmpeg", ["-v", "error", "-y", ...args]);
const WORKER = join(import.meta.dirname, "../helpers/voice-worker.ts");

/** What the job a command started came to. */
async function ended({ job }: MakeStarted) {
  for (;;) {
    const now = await r.client.makeWait({ film: r.dir, job });
    if (now.status !== "pending") return now;
  }
}
const at = () => ({ film: r.dir, folder: r.dir });
const picture = (out: string, seconds: number[], from = "tests/a/index.html") =>
  r.client.makePicture({ ...at(), page: from, out, seconds });

const clip = (more: Partial<ClipRequest> = {}) =>
  r.client.makeClip({
    ...{ ...at(), page: "tests/a/index.html", out: "tests/a/clip.mp4", from: 1, to: 5, ...more },
  });
/** Opens the step in which the first clips are made. */
const toLooks = async () => {
  for (const step of ["intent", "explore", "plan"] as const) await r.through(step);
};
const inTests = () => readdirSync(join(r.dir, "tests/a")).sort();

/** A page that says its second, with a script that lies beside its folder. */
const PAGE = page("window.draw = (t) => { a.textContent = shown(t); };", {
  body: '<script src="../../shared/shown.js"></script>',
});
const write = () => {
  r.put("tests/a/index.html", PAGE);
  r.put("shared/shown.js", "window.shown = (t) => t.toFixed(2);");
};

test("a picture that Intent was shown without is made while it waits, and comes in", real, (t) =>
  onGpu(t, async () => {
    write();
    const pictures = [{ title: "Beginning", file: "tried/beginning.png" }];
    await r.show("intent", { answers: undefined, pictures });
    const one = await ended(await picture("tried/beginning.png", [1]));
    assert.ok(one.status === "done", JSON.stringify(one));
    // Nobody looked since, and no show was run.
    const copy = () => readFileSync(join(r.dir, "shown/intent/1/picture-1.png"));
    const first = copy();
    // Made again while he looks, it takes the place of the first; nothing else is made.
    assert.equal((await ended(await picture("tried/beginning.png", [2]))).status, "done");
    assert.ok(!copy().equals(first));
    assert.match(await refusal(picture("tried/other.png", [2])), /only these files of it are made/);
  }),
);

test("a page gives a picture, and a strip of several seconds", real, (t) =>
  onGpu(t, async () => {
    write();
    const one = await ended(await picture("tests/a/one.png", [2.5]));
    assert.ok(one.status === "done", JSON.stringify(one));
    assert.deepEqual(one.made, { path: "tests/a/one.png", w: 1080, h: 1920 });
    assert.deepEqual(one.lines, ["tests/a/one.png: second 2.5, 1080 x 1920 pixels."]);
    const strip = await ended(await picture("tests/a/strip.png", [3, 0, 1, 2]));
    assert.ok(strip.status === "done", JSON.stringify(strip));
    assert.match(strip.lines[0] ?? "", /strip of the seconds 3, 0, 1, 2/);
    const { video } = await probe(join(r.dir, "tests/a/strip.png"));
    assert.ok((video?.w ?? 0) > 1500 && (video?.w ?? 0) <= 1560, `${video?.w}`);
    assert.deepEqual(inTests(), ["index.html", "one.png", "strip.png"]);
  }),
);

test(
  "a page that shows what it drew before is drawn anew, and one of chance is refused",
  real,
  (t) =>
    onGpu(t, async () => {
      const drawn = (what: string) =>
        page(
          `const g = c.getContext("2d"); window.draw = (t) => { g.fillStyle = "#fff"; ${what} };`,
          {
            body: '<canvas id="c" width="1000" height="1000"></canvas>',
          },
        );
      // It never clears its canvas, and does not say that it remembers.
      r.put("tests/a/index.html", drawn("g.fillRect(t * 200, 100, 100, 100);"));
      for (const [name, second] of [
        ["a", 1],
        ["b", 3],
        ["c", 1],
      ] as const) {
        const made = await ended(await picture(`tests/a/${name}.png`, [second]));
        assert.ok(made.status === "done", JSON.stringify(made));
      }
      const bytes = (name: string) => readFileSync(join(r.dir, `tests/a/${name}.png`));
      assert.ok(bytes("a").equals(bytes("c")) && !bytes("a").equals(bytes("b")));
      r.put("tests/a/index.html", drawn("g.fillRect(Math.random() * 900, 100, 100, 100);"));
      const made = await ended(await picture("tests/a/d.png", [1]));
      assert.ok(made.status === "failed");
      assert.match(made.message, /at second 1 the picture came out different .* no chance in it/);
    }),
);

test("a page that fails names its second, and leaves no file", real, (t) =>
  onGpu(t, async () => {
    r.put("tests/a/index.html", page("window.draw = (t) => { if (t > 1.2) nothing.here(); };"));
    const made = await ended(await picture("tests/a/one.png", [1, 2]));
    assert.ok(made.status === "failed");
    assert.match(made.message, /^tests\/a\/index\.html: .* at second 2 .*nothing is not defined/);
    assert.ok(!existsSync(join(r.dir, "tests/a/one.png")));
  }),
);

test("files outside the video or of others are refused in a sentence", async () => {
  write();
  assert.match(await refusal(picture("../x.png", [0])), /not in the folder of the video/);
  assert.match(await refusal(picture("shown/x.png", [0])), /what the user was shown/);
  assert.match(
    await refusal(picture("tests/x.jpg", [0])),
    /has to end in \.png: write tests\/x\.png/,
  );
  assert.match(
    await refusal(picture("x.png", [0], "tests/b.html")),
    /There is no page tests\/b\.html/,
  );
});

/** The seconds of `file` at which a sound begins. */
function hits(file: string): number[] {
  const raw = ffmpeg(["-i", file, "-ac", "1", "-ar", "8000", "-f", "f32le", "-"]);
  const heard = new Float32Array(raw.buffer.slice(raw.byteOffset, raw.byteOffset + raw.length));
  const out: number[] = [];
  heard.forEach((v, i) => {
    if (Math.abs(v) > 0.2 && i / 8000 > (out.at(-1) ?? -1) + 0.5) out.push(i / 8000);
  });
  return out;
}

test("a clip shows and sounds its seconds, at the end as at the start", onChip, (t) =>
  onGpu(t, async () => {
    await toLooks();
    // White and a hit at the seconds 1.5 and 4.5 of the page's clock.
    r.put(
      "tests/a/index.html",
      page(
        "window.draw = (t) => { b.style.opacity = [1.5, 4.5].some((h) => t >= h - 1e-6 && t < h + 0.1) ? 1 : 0; };",
        {
          css: "#b { position: fixed; inset: 0; background: #fff }",
          body: '<div id="b"></div>',
        },
      ),
    );
    const hit = "between(t,1.5,1.6)+between(t,4.5,4.6)";
    const wav = join(r.dir, "tests/a/mix.wav");
    ffmpeg(["-f", "lavfi", "-i", `aevalsrc='0.8*sin(2*PI*440*t)*(${hit})':d=4.8:s=48000`, wav]);

    for (const draft of [false, true]) {
      const made = await ended(
        await clip({ sound: "tests/a/mix.wav", ...(draft ? { draft } : {}) }),
      );
      assert.ok(made.status === "done", JSON.stringify(made));
      const file = join(r.dir, "tests/a/clip.mp4");
      const size = draft ? [540, 540] : [1080, 1080];
      const { video, duration } = await probe(file);
      assert.deepEqual([video?.w, video?.h, video?.frames], [...size, 120]);
      assert.ok(Math.abs(duration - 4) < 0.05, `${duration}`);
      const said = made.lines.join("\n");
      assert.match(said, /clip\.mp4: 4 s, second 1 to 5 of tests\/a\/index\.html/);
      assert.match(said, /Sound: loudness -[\d.]+ LUFS/);
      assert.match(said, /Sound: silent from second 0\.6 to 3\.5/);
      assert.match(said, /mix\.wav ends at second 4\.8: the rest of the clip is silent/);
      const [first = 0, last = 0, ...more] = hits(file);
      assert.equal(more.length, 0);
      const pictures = await frames(file, [14, 15, 104, 105]);
      const light = [14, 15, 104, 105].map((n) => (pictures.read(n)[0] ?? 0) > 200);
      pictures.close();
      assert.deepEqual(light, [false, true, false, true]);
      assert.ok(Math.abs(first - 0.5) < 0.02 && Math.abs(last - 3.5) < 0.02, `${first} ${last}`);
    }

    // Asked for once more, with one thing in it changed.
    const said = async (more: Partial<ClipRequest> = {}) => {
      const made = await ended(await clip({ sound: "tests/a/mix.wav", ...more }));
      assert.ok(made.status === "done", JSON.stringify(made));
      return made.lines[1];
    };
    assert.equal(await said(), "No picture was filmed: they are all as they were.");
    const path = join(r.dir, "tests/a/index.html");
    writeFileSync(path, `${readFileSync(path, "utf8")}<!-- nothing that is seen -->`);
    assert.match((await said()) ?? "", /its pictures look the same, so none was filmed: .*--anew/);
    writeFileSync(path, readFileSync(path, "utf8").replace("[1.5, 4.5]", "[1.5, 4.4]"));
    assert.equal(await said(), "Filmed 4 to 5 again, the rest is as it was.");
    assert.equal(await said({ anew: true }), "Filmed all of it again.");
  }),
);

test("a clip that is cancelled leaves nothing", onChip, (t) =>
  onGpu(t, async () => {
    await toLooks();
    // It stops near the end, and is still at it whenever it is cancelled.
    const held = "window.draw = (t) => (t < 4 ? undefined : new Promise(() => {}));";
    r.put("tests/a/index.html", page(held));
    const { job } = await clip();
    for (;;) {
      const now = await r.client.makeWait({ film: r.dir, job, maxMs: 50 });
      assert.equal(now.status, "pending");
      if (now.status === "pending" && (now.progress ?? 0) > 0) break;
    }
    await r.client.jobCancel({ film: r.dir, id: job });
    const { status } = await ended({ job });
    assert.equal(status, "cancelled");
    assert.deepEqual(inTests(), ["index.html"]);
  }),
);

test("work begins only in a step that has it, and while no answer is awaited", async () => {
  write();
  assert.match(await refusal(clip()), /In Intent no clip is made yet, only: picture/);
  await r.show("intent");
  assert.match(
    await refusal(picture("x.png", [0])),
    /Intent was shown and waits for the user's answer/,
  );
  await r.decide("intent", { verdict: "approve", pick: "a" });
  await r.through("explore");
  assert.match(await refusal(clip()), /In Film Plan no clip is made yet, only: picture, say/);
});

test("a text is spoken into the file that was asked for, and nothing else is left", async () => {
  await toLooks();
  const say = (out: string) => r.client.makeSay({ ...at(), text: "It rains again.", out });
  const made = await ended(await say("tests/a/voice.wav"));
  assert.ok(made.status === "done", JSON.stringify(made));
  assert.deepEqual(made.made, { path: "tests/a/voice.wav", seconds: 1 });
  assert.match(made.lines[1] ?? "", /It 0, rains 0\.33, again\. 0\.67/);
  assert.ok(!existsSync(join(r.dir, "voice")));
  assert.match(await refusal(say("tests/a/voice.mp3")), /has to end in \.wav/);
});

test("a word the voice cannot say is refused with the command that gives its sound", async () => {
  await toLooks();
  const say = (spoken?: Record<string, string>) =>
    r.client.makeSay({
      ...{ ...at(), text: "A zorblax's hum.", out: "tests/a/voice.wav" },
      ...(spoken ? { spoken } : {}),
    });
  const settings = join(r.root, "voice.json");
  const error =
    'the word "zorblax\'s" would be silent or only partly said: give its spoken form in input.spoken, or write it in the script as it is said';
  writeFileSync(settings, JSON.stringify({ fail: { task: "speak", error } }));
  const refused = await ended(await say());
  assert.ok(refused.status === "failed", JSON.stringify(refused));
  assert.ok(
    refused.message.includes(
      `framevise say "<the same text>" 'tests/a/voice.wav' --voice af_heart --as 'zorblax'\\''s=<how it sounds>'`,
    ),
    refused.message,
  );
  assert.doesNotMatch(refused.message, /input\.spoken/);
  assert.match(await refusal(say({ zorblak: "zor blacks" })), /does not hold "zorblak"/);
  const unread =
    "the spoken form 'zor blax' of \"zorblax's\" cannot be said (the word 'zor' would be silent or only partly said)";
  writeFileSync(settings, JSON.stringify({ fail: { task: "speak", error: unread } }));
  const again = await ended(await say({ "zorblax's": "zor blax" }));
  assert.ok(again.status === "failed" && /common English words, as in --as/.test(again.message));

  writeFileSync(settings, "{}");
  const spoken = { "zorblax's": "zor blaxes" };
  const made = await ended(await say(spoken));
  assert.ok(made.status === "done", JSON.stringify(made));
  assert.match(made.lines[1] ?? "", /zorblax's 0\.33/);
  const jobs = readFileSync(`${settings}.jobs`, "utf8").trim().split("\n").slice(-2);
  for (const job of jobs) assert.deepEqual(JSON.parse(job).input.spoken, spoken);
});

test("the big moment and the film are shown with what was measured, or refused", async () => {
  await toLooks();
  await r.through("looks");
  r.sheet("moment");
  const show = (step: "moment" | "cut") => r.client.stepShow({ film: r.dir, step });
  r.put("tests/moment-a.mp4", "no clip");
  assert.match(await refusal(show("moment")), /moment-a\.mp4 does not open as a clip/);
  r.clip("tests/moment-a.mp4", false);
  const { notes } = await show("moment");
  assert.match(notes[0] ?? "", /moment-a\.mp4: there is nothing to hear/);
  assert.match(notes[1] ?? "", /moment-b\.mp4: loudness -[\d.]+ LUFS/);
  await r.decide("moment", { verdict: "approve", pick: "a" });

  r.put("show/cut.json", JSON.stringify({ say: "The film.", file: "film/film.mp4" }));
  assert.match(await refusal(show("cut")), /film\/film\.mp4 is not there/);
  r.put("film/x", "");
  const film = join(r.dir, "film/film.mp4");
  const red = ["-f", "lavfi", "-i", "color=c=red:s=1080x1080:r=30:d=6"];
  ffmpeg([...red, "-f", "lavfi", "-i", "anullsrc=d=6", "-c:a", "aac", film]);
  assert.match(await refusal(show("cut")), /has no sound to hear/);
  const tone = "aevalsrc='0.3*sin(2*PI*440*t)*(lt(t,1)+gt(t,4))':d=6";
  ffmpeg([...red, "-f", "lavfi", "-i", tone, "-c:a", "aac", film]);
  const said = (await show("cut")).notes.join("\n");
  assert.match(said, /film\.mp4: silent from second 1 to 4/);
});

test("a clip of a scene says whether the film that grows takes it, and why not", onChip, (t) =>
  onGpu(t, async () => {
    write();
    await toLooks();
    await r.through("looks");
    await r.through("moment");
    const scene = { page: "tests/a/index.html", out: "film/scenes/1.mp4", from: 0, draft: true };
    const short = await ended(await clip({ ...scene, to: 1 }));
    assert.ok(short.status === "done", JSON.stringify(short));
    assert.match(
      short.lines.join("\n"),
      /is not taken .* lasts 1 s.* scene 1, "The rain", lasts 2 s/,
    );
    const grown = async () =>
      ((await r.app("films/lio")).body as unknown as RoomFilmResponse).work?.growing;
    const fits = await ended(await clip({ ...scene, to: 2 }));
    assert.ok(fits.status === "done", JSON.stringify(fits));
    assert.match(fits.lines.join("\n"), /in the place of scene 1, "The rain"/);
    await once(grown, (now) => now?.scenes[0]?.state === "ready", "the scene in the film");
  }),
);
