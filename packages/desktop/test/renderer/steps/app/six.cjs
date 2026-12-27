/**
 * One small film from its idea to its finished files, in the built app over the real engine. The
 * Director is this script: it runs the same commands, draws with the same makers and hears each
 * answer from `framevise wait`. The user is the hand in the app.
 */
const { execFile, execFileSync } = require("node:child_process");
const { existsSync, mkdirSync, readFileSync, writeFileSync } = require("node:fs");
const { dirname, join } = require("node:path");
const lib = require("../../screening/app/lib.cjs");
const hand = require("./hand.cjs");

const { ROOT, DESKTOP, BUN } = process.env;
const WORK = join(ROOT, "work");
const DIR = join(WORK, "rain");
const probed = (path, entries, more = []) =>
  execFileSync(
    "ffprobe",
    ["-v", "error", ...more, "-show_entries", entries, "-of", "csv=p=0", path],
    { encoding: "utf8" },
  ).trim();

module.exports = async ({ app, win }) => {
  const { js, until, expect, go, shot, pause } = lib({ app, win });
  const { key, type, press, mouse } = await hand(win(), pause);
  win().setContentSize(1440, 900);
  const same = (seen, wanted, what) => {
    if (JSON.stringify(seen) !== JSON.stringify(wanted)) {
      throw new Error(`${what}: ${JSON.stringify(seen)}, not ${JSON.stringify(wanted)}`);
    }
  };

  const cli = (args, input) =>
    new Promise((done, failed) => {
      const main = join(DESKTOP, "../cli/src/main.ts");
      const cwd = existsSync(DIR) ? DIR : WORK;
      const options = { cwd, env: process.env, timeout: 120_000 };
      const run = execFile(BUN, [main, ...args], options, (error, out, err) =>
        error ? failed(new Error(`framevise ${args.join(" ")}: ${out}${err}`)) : done(out.trim()),
      );
      run.stdin.end(input ?? "");
    });
  /** Everything the hooks told the Director. */
  const told = [];
  /** Claude Code's hook on what the Director does; a note of the user holds it back once. */
  const hook = async (event, tool, input) => {
    const said = await cli(
      ["hook", "guard"],
      JSON.stringify({
        ...{ hook_event_name: event, session_id: "six", cwd: WORK },
        ...{ tool_name: tool, tool_input: input },
      }),
    );
    const out = said ? JSON.parse(said).hookSpecificOutput : undefined;
    told.push(out?.additionalContext ?? out?.permissionDecisionReason ?? "");
    return out?.permissionDecision === "deny" ? out.permissionDecisionReason : undefined;
  };
  /** One command of the Director, with its hook. */
  const director = async (...args) => {
    console.log(`STEP framevise ${args.join(" ")}`);
    const command = `framevise ${args.join(" ")}`;
    if ((await hook("PreToolUse", "Bash", { command })) !== undefined) {
      const again = await hook("PreToolUse", "Bash", { command });
      if (again !== undefined) throw new Error(`${command} is refused: ${again}`);
    }
    const lines = (await cli(args)).split("\n");
    await hook("PostToolUse", "Bash", { command });
    return lines;
  };
  /** Opens the skill that `framevise next` names. */
  const step = async () => {
    const [, skill] = (await director("next")).join("\n").match(/Open the skill (\S+) now/) ?? [];
    if (!skill) throw new Error("no skill is named");
    await hook("PostToolUse", "Skill", { skill });
  };
  /** One command of a maker of the team. */
  const maker = (...args) => {
    console.log(`STEP framevise ${args.join(" ")}`);
    return cli(args);
  };
  const put = (path, text) => {
    mkdirSync(dirname(join(DIR, path)), { recursive: true });
    writeFileSync(join(DIR, path), text);
  };
  const page = (path, sky, more = "") =>
    put(
      path,
      `<!doctype html><body style="margin:0;height:100vh;overflow:hidden;background:${sky}">` +
        '<div id="drop" style="position:absolute;left:44%;width:12%;aspect-ratio:1;border-radius:50%;background:#e8c65a"></div>' +
        `<script>window.ready = true; window.draw = (t) => { drop.style.top = 8 + 24 * t + "%"; ${more} };</script></body>`,
    );
  const at = (step) => `document.querySelector('.step')?.dataset.step === '${step}'`;
  /** A press as the mouse does it, which has to reach what is there. */
  const hit = async (selector) => {
    const [x, y, there] = await js(`(() => {
      const one = document.querySelector(${JSON.stringify(selector)});
      const { x, y, width, height } = one.getBoundingClientRect();
      const to = [x + width / 2, y + height / 2];
      return [...to, document.elementFromPoint(...to)?.closest(${JSON.stringify(selector)}) === one];
    })()`);
    if (!there) throw new Error(`${selector} takes no mouse`);
    await press(x, y);
  };
  /** After his yes the page goes on by itself, and the bar says what the team does there. */
  const led = async (step, words) => {
    await until(at(step), `led on to ${step}`);
    await until(
      `document.querySelector('.bar-title').textContent.includes('${words}')`,
      `the bar says: ${words}`,
    );
  };
  const show = async (step, sheet) => {
    put(`show/${step}.json`, JSON.stringify(sheet));
    await director("show", step);
    // Nobody leads him there: the page went on after his last yes, and fills in.
    if (step === "intent") await go("rain.intent", "document.querySelector('.step')");
    await until(`${at(step)} && document.querySelector('.bar-yes')`, `${step} is ready`);
    await pause(500);
    await shot(`six-${step}`, 1440, 900);
  };
  /** What the Director hears, without the line that names the next command. */
  const heard = async () => (await director("wait")).slice(0, -1);
  const answers = (ids, file) =>
    ids.map((id, i) => ({
      ...{
        id,
        title: ["The yellow drop", "The blue hour"][i],
        line: "It falls, and one looks up.",
      },
      ...(file ? { file: file(id) } : {}),
    }));
  const pick = (n) => key(String(n), String(n));
  const yes = async () => {
    await until("document.querySelector('.bar-yes:not(:disabled)')", "a yes can be given");
    await hit(".bar-yes");
  };

  mkdirSync(WORK, { recursive: true });
  await director("new", "rain");
  await until("document.querySelector('[data-part=bar]')?.dataset.engine === 'online'", "online");

  await step();
  // Intent: two ways, each with the picture of a page.
  for (const [id, sky] of [
    ["a", "#1b2a3a"],
    ["b", "#28406b"],
  ]) {
    page(`tried/${id}.html`, sky);
    await maker("picture", `tried/${id}.html`, `tried/${id}.png`, "1");
  }
  const ways = answers(["a", "b"], (id) => `tried/${id}.png`);
  await show("intent", { say: "Two ways.", title: "One Drop", format: "16x9", answers: ways });
  await pick(1);
  await yes();
  same(
    await heard(),
    ["Intent: yes, in the app.", "The user picked a: The yellow drop"],
    "Intent, as the Director hears it",
  );

  await step();
  // Explore: a find lies on the table without a show; he likes it, and a film grows from it.
  const kettle = {
    ...{ kind: "inspiration", title: "A yellow lamp in the rain", file: "tried/b.png" },
    text: "Watched: it goes out once.",
  };
  put("explore.md", "# We look for: what one drop can do\n");
  put("finds/lamp.json", JSON.stringify(kettle));
  await led("explore", "The team is looking");
  await until("document.querySelector('[data-thing=\"lamp\"] button')", "the find on the table");
  await js("document.querySelector('[data-thing=\"lamp\"] button').click()");
  await until("document.querySelector('.bar-like')", "the find open");
  // The helper's own notes are there for who asks.
  await expect("!document.querySelector('.thing-text').checkVisibility()", "notes put away");
  // Nothing takes the mouse while the table turns into the find.
  await pause(600);
  await hit(".thing-more");
  await until("document.querySelector('.thing-text').checkVisibility()", "the notes");
  await js("document.querySelector('.bar-like').click()");
  await until("document.querySelector('[data-thing=\"lamp\"]')", "the table again");
  const grown = answers(["a", "b"]).map((one, i) => (i === 0 ? { ...one, from: ["lamp"] } : one));
  await show("explore", { say: "Two films.", answers: grown });
  await pick(1);
  await yes();
  same(
    await heard(),
    ["Explore: yes, in the app.", "The user picked a: The yellow drop"],
    "Explore, as the Director hears it",
  );
  const likes = told.filter((one) => one.includes("The user likes lamp")).length;
  same(likes, 1, "the like, as the Director hears it");

  await step();
  // The plan is on the film's page while it is written; its sketches and its song come one by one.
  const tone = join(DIR, "sound/tone.wav");
  const moments = [
    { title: "The drop", see: "One drop hangs in the dark.", becomes: "It is heavy, so it falls." },
    { title: "The fall", see: "The drop falls past the sky.", hear: "The tone.", big: true },
    { title: "The street", see: "The drop lies alone on the street." },
  ].map((one, i) => ({ ...one, seconds: 1, file: `tried/plan-${i + 1}.svg` }));
  const plan = {
    say: "A drop falls, and one looks up.",
    rows: [{ name: "Length", value: "3 seconds" }],
    ...{ moments, sound: "sound/tone.wav" },
  };
  put("show/plan.json", JSON.stringify(plan));
  for (const [i, { file }] of moments.entries()) {
    put(
      file,
      `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 160 90"><rect width="160" height="90" fill="#ccc"/><circle cx="80" cy="${20 + 25 * i}" r="10" fill="#444"/></svg>`,
    );
  }
  mkdirSync(dirname(tone), { recursive: true });
  execFileSync("ffmpeg", [
    ...["-v", "error", "-f", "lavfi", "-i", "sine=f=220:d=3", "-ar", "48000", tone],
  ]);
  await led("plan", "The plan is being drawn");
  await shot("six-plan-drawn", 1440, 900);
  // He looks back at Explore; the plan becomes ready, and he is taken there.
  await hit(".approvals button[title=Explore]");
  await until(at("explore"), "back at Explore");
  await pause(1500);
  await expect(at("explore"), "he stays where he went by himself");
  await show("plan", plan);
  // The sketches play with the song, and the sketch on screen is the one of that second.
  const sound = "document.querySelector('.film-plan audio')";
  await until(`${sound}?.readyState >= 2`, "the song");
  await js("document.querySelector('.strip-key').click()");
  await until(`!${sound}.paused && ${sound}.currentTime > 1.1`, "the song is heard");
  same(
    await js("document.querySelector('.playing-one[data-now]').textContent"),
    "The fall",
    "what plays",
  );
  await js("document.querySelector('.strip-key').click()");
  await until(`${sound}.paused`, "the song stops");
  await key("Escape");
  await key("Escape");
  await until("document.querySelectorAll('.moment-key').length === 3", "the whole film again");
  // He writes on the big moment, and then takes the street before the drop.
  await js("document.querySelectorAll('.moment-key')[1].click()");
  await until("document.activeElement.matches('.bar-text')", "the bar on the moment");
  await type("Slower here.");
  await key("Enter");
  await js("document.querySelectorAll('.moment-key')[2].focus()");
  await key("ArrowLeft", undefined, true);
  await key("ArrowLeft", undefined, true);
  await until("document.querySelector('.moment-key').textContent.includes('The street')", "moved");
  await pause(400);
  await shot("six-plan-moved", 1440, 900);
  same(
    await js("document.querySelector('.bar-yes').textContent"),
    "Yes, with 1 change and 1 note",
    "the yes",
  );
  await yes();
  same(
    await heard(),
    [
      "Film Plan: yes, in the app.",
      "The user changed the moments, and it counts from now on:",
      "- The street: moment 1, at 0:00 (it was moment 3, at 0:02)",
      "show/plan.json has them so already. Its sound is not cut to them yet.",
      "Note on moment 2 (The fall): Slower here.",
    ],
    "the plan",
  );
  const written = readFileSync(join(DIR, "plan.md"), "utf8");
  if (!written.includes("| 0:02 to 0:03, 1 second | The fall (the big moment) |")) {
    throw new Error(`the plan for the makers: ${written}`);
  }

  await until("document.querySelector('.planned')?.naturalWidth > 0", "his big moment, at Look");
  await step();
  // Look and big moment: clips of pages, with a sound.
  const clip = (from, out, ...more) =>
    maker("clip", from, out, "--from", "0", "--to", "3", "--sound", "sound/tone.wav", ...more);
  for (const id of ["a", "b"]) await clip(`tried/${id}.html`, `tests/${id}.mp4`, "--draft");
  const clips = answers(["a", "b"], (id) => `tests/${id}.mp4`);
  await show("looks", {
    ...{ say: "Two lights." },
    answers: clips.map((one) => ({ ...one, colours: ["#1b2a3a", "#e8c65a"] })),
  });
  await pick(2);
  await yes();
  same((await heard())[1], "The user picked b: The blue hour", "the look");
  await until("document.querySelector('.planned')?.naturalWidth > 0", "his big moment again");
  await step();
  await show("moment", { say: "One should look up.", title: "It falls", answers: clips });
  await pick(1);
  await yes();
  same(
    await heard(),
    ["Big moment: yes, in the app.", "The user picked a: The yellow drop"],
    "the big moment",
  );

  await step();
  // The film: its seconds are counted while a page is drawn, a note, a second round, and the yes.
  const slow = "const from = performance.now(); while (performance.now() - from < 60);";
  page("film/index.html", "#28406b", slow);
  const making = clip("film/index.html", "film/film.mp4");
  await go("rain.cut", "document.querySelector('.seconds-ready')");
  await shot("six-being-made", 1440, 900);
  await making;
  const cut = { file: "film/film.mp4", credit: "One Tone, by nobody, CC0" };
  await show("cut", { say: "The whole film.", ...cut });
  await key("T", "T");
  await type("oo dark.");
  await key("Enter");
  await expect("!document.querySelector('.bar-yes')", "no yes with a note");
  await js("document.querySelector('.bar-change').click()");
  await until("document.querySelector('#said')", "the change sent");
  const changed = await heard();
  same(changed[0], "Film: change this, in the app.", "the change");
  if (!changed.join("\n").includes("Too dark.")) throw new Error(changed.join("\n"));
  page("film/index.html", "#4a6aa5");
  await clip("film/index.html", "film/film.mp4");
  const asked = [{ time: 0, what: "Too dark", done: true }];
  await show("cut", { say: "The sky is lighter.", ...cut, asked });
  await js("document.querySelector('.asked button').click()");
  await until("document.querySelectorAll('.watch video').length === 2", "both rounds");
  await yes();
  same(await heard(), ["Film: yes, in the app."], "the last yes");
  await until("document.querySelector('.phone-copy video')?.readyState >= 2", "the phone copy");
  await pause(300);
  await shot("six-done", 1440, 900);

  // The steps in the bar lead back, by the keyboard and by the mouse, in a narrow window too.
  await js("document.querySelector('.approvals button[title=Look]').focus()");
  await key("Enter");
  await until("document.querySelector('.step').dataset.step === 'looks'", "Look again");
  for (const [width, height] of [
    [1440, 900],
    [1000, 720],
    [480, 720],
  ]) {
    win().setContentSize(width, height);
    await until(`innerWidth === ${width}`, `${width} wide`);
    const { x, y } = await js(`(() => {
      const r = document.querySelector('.approvals button[title=Explore]').closest('li').getBoundingClientRect();
      return { x: r.x + r.width / 2, y: r.y + r.height / 2 };
    })()`);
    await mouse("mouseMoved", x, y);
    await pause(250);
    await shot(`six-bar-${width}`, width, height);
    if (width !== 480) continue;
    await press(x, y);
    await until("document.querySelector('.step').dataset.step === 'explore'", "Explore again");
  }

  // The files themselves.
  const [film, phone] = ["One Drop.mp4", "One Drop, small.mp4"].map((f) =>
    join(DIR, "finished", f),
  );
  const video = ["-select_streams", "v"];
  same(
    probed(film, "stream=codec_name,width,height", video),
    "h264,1920,1080",
    "the finished film",
  );
  same(
    probed(phone, "stream=codec_name,profile,width,height,pix_fmt", video),
    "h264,Main,1280,720,yuv420p",
    "the phone copy",
  );
  for (const file of [film, phone]) {
    const seconds = Number(probed(file, "format=duration"));
    if (Math.abs(seconds - 3) > 0.1) throw new Error(`${file} is ${seconds} s long`);
    same(probed(file, "stream=codec_type", ["-select_streams", "a"]), "audio", `${file} is heard`);
  }
};
