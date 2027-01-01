/**
 * One small film from its idea to its finished files, in the built app over the real engine. The
 * Director is this script: it runs the same commands, draws with the same makers and hears each
 * answer from `framevise wait`. The user is the hand in the app.
 */
const { execFile } = require("node:child_process");
const { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } = require("node:fs");
const { dirname, join } = require("node:path");
const { promisify } = require("node:util");
const lib = require("../../screening/app/lib.cjs");
const hand = require("./hand.cjs");

const { ROOT, DESKTOP, BUN } = process.env;
const WORK = join(ROOT, "work");
const DIR = join(WORK, "rain");
/** Awaited: this script runs in the app's main process, which draws nothing while it waits. */
const run = promisify(execFile);
const probed = async (path, entries, more = []) => {
  const args = ["-v", "error", ...more, "-show_entries", entries, "-of", "csv=p=0", path];
  return (await run("ffprobe", args)).stdout.trim();
};

/** The time of the step is another at each run: `clock.test.ts` holds its words. */
const timeless = (lines) =>
  lines.filter((line) => !/^(Time for |This round of changes has no limit)/.test(line));

module.exports = async ({ app, win }) => {
  const { js, until, expect, go, shot, pause, settled } = lib({ app, win });
  const { key, type, press, hover, tabTo, allInReach, home, size } = await hand(win());
  await home();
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
    const command = `framevise ${args.map((a) => (/ /.test(a) ? `'${a}'` : a)).join(" ")}`;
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
  /** After his yes the page goes on by itself, and the top line says what the team does there. */
  const led = async (step, words) => {
    await until(at(step), `led on to ${step}`);
    await until(
      `document.querySelector('.who').textContent.includes('${words}')`,
      `the top line says: ${words}`,
    );
  };
  /** The comments the Director has heard and not yet answered, by their ids. */
  const owed = new Set();
  const show = async (step, sheet) => {
    // What is shown next says what became of each, or the engine refuses it.
    const came = [...owed].map((note) => ({
      ...{ note, done: true, what: "The sky is lighter now.", at: { time: 0 } },
    }));
    owed.clear();
    put(`show/${step}.json`, JSON.stringify(came.length > 0 ? { ...sheet, came } : sheet));
    await director("show", step);
    // Nobody leads him there: the page went on after his last yes, and fills in.
    if (step === "intent") await go("rain.intent", "document.querySelector('.step')");
    // He is on the canvas: the ways are said to be ready, and he goes there himself.
    if (step === "explore") {
      const told = `document.querySelector('.spots-place[data-spot="ways"] em')?.textContent`;
      await until(`${told} === 'Your turn'`, "the ways are ready");
      await expect("!document.querySelector('.ways')", "the page stays where he is");
      await shot("six-explore-canvas", ...size);
      await press('.spots-place[data-spot="ways"]');
    }
    await until(`${at(step)} && document.querySelector('.key-yes')`, `${step} is ready`);
    await settled();
    await allInReach(step);
    await shot(`six-${step}`, ...size);
  };
  /** What the Director hears, without its last lines: the time of the step and the next command and the ids. */
  const heard = async () =>
    timeless((await director("wait")).slice(0, -1)).map((line) =>
      line.replace(/ \[([nw]-[\w-]+)\]/g, (_, id) => {
        owed.add(id);
        return "";
      }),
    );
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
    await until("document.querySelector('.key-yes:not(:disabled)')", "a yes can be given");
    await press(".key-yes");
  };
  /** The words of both answers, as the box and the panel say them. */
  const keys = () => js("[...document.querySelectorAll('.key')].map((k) => k.textContent)");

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
  await led("explore", "Looks for ideas and facts");
  await until("document.querySelector('[data-thing=\"lamp\"] button')", "the find on the table");
  await press('[data-thing="lamp"] .card-open');
  await until("document.querySelector('.thing-page')", "the find open");
  // The helper's own notes are there for who asks.
  await expect("!document.querySelector('.thing-text').checkVisibility()", "notes put away");
  // Nothing takes the mouse while the table turns into the find.
  await settled();
  await press(".thing-more");
  await until("document.querySelector('.thing-text').checkVisibility()", "the notes");
  await key("Escape");
  await until("document.activeElement.matches('[data-thing=\"lamp\"] .card-open')", "back at it");
  // Its heart is under its picture: he need not open it.
  await press('[data-thing="lamp"] [data-says="like"]');
  await until(
    "document.querySelector('.spots-likes')?.textContent === '1 like. The Director has it.'",
    "what his like does",
  );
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
  await run("ffmpeg", [
    ...["-v", "error", "-f", "lavfi", "-i", "sine=f=220:d=3", "-ar", "48000", tone],
  ]);
  await led("plan", "Draws the film plan");
  await shot("six-plan-drawn", ...size);
  // He looks back at Explore; the plan becomes ready, and he is taken there.
  await press(".steps-strip button[title=Explore]");
  await until(at("explore"), "back at Explore");
  // A slow machine can only pass here: nothing tells that something did not happen.
  await pause(1500);
  await expect(at("explore"), "he stays where he went by himself");
  await expect(
    "document.querySelector('.key-back').textContent === 'Back to Film Plan' && document.body.textContent.includes('Nothing changes here')",
    "a look back, and the way on",
  );
  // One way is his, and its find is inside it: it opens large, with one way back.
  await press('[data-spot="ways"]');
  await press(".inside button");
  await until(
    "document.querySelector('.thing-page h1').textContent === 'A yellow lamp in the rain'",
    "large",
  );
  await key("Escape");
  await until("document.activeElement.matches('.inside button')", "back in the way");
  await shot("six-looked-back", ...size);
  await show("plan", plan);
  // He pointed at nothing yet: his words are on all of the plan, and then on the part he presses.
  await type("Hm");
  const on = "document.querySelector('.over-place')?.textContent";
  await until(`${on} === 'On all of it'`, "on the whole plan");
  await key("Backspace");
  await key("Backspace");
  await press(".strip-part", { nth: 1 });
  await until(`${on}?.startsWith('At ')`, "on the part he pressed");
  await key("Escape");
  await until("!document.querySelector('.side')", "closed again");
  // The song has the last place of the strip; while it plays, the drawing it has reached is lit.
  const sound = "document.querySelector('.songs audio')";
  await until(`${sound}?.readyState >= 1`, "the sound");
  await press(".strip-part[data-place]");
  await press(".songs .play");
  await until(`!${sound}.paused && ${sound}.currentTime > 1.1`, "the sound is heard");
  same(
    await js("document.querySelector('.strip-part[data-lit]').ariaLabel.split(', ')[1]"),
    "The fall",
    "what is lit",
  );
  await press(".songs .play");
  await until(`${sound}.paused`, "the sound stops");
  // He chooses the big moment and writes on it, and then takes the street before the drop.
  await press(".strip-part", { nth: 1 });
  await type("Slower here.");
  await key("Enter");
  // Enter keeps it in the panel, said in words; Escape closes, and the keyboard goes back.
  await expect(
    "document.querySelector('.side li[data-state=unsent]').textContent.includes('Not sent yet')",
    "kept, and said not to be sent",
  );
  await key("Escape");
  await until(
    "!document.querySelector('.side') && document.activeElement.matches('.box-write')",
    "closed, with the keyboard on the box",
  );
  await press(".strip-part", { nth: 1 });
  await key("ArrowRight");
  await until("document.activeElement.ariaLabel?.includes('The street')", "the next part");
  await key("ArrowLeft", undefined, true);
  await key("ArrowLeft", undefined, true);
  await until("document.querySelector('.strip-part').ariaLabel.includes('The street')", "moved");
  await settled();
  await shot("six-plan-moved", ...size);
  // While he writes the keys are about his words; once they are added, yes takes both comments along.
  await type("Rain on it.");
  await until("document.querySelector('.key-add')", "its keys");
  same(await keys(), ["Add comment", "Send now"], "the two keys of what he writes");
  await shot("six-plan-typed", ...size);
  await press(".key-add");
  await until("document.querySelector('.key-send')", "the answers");
  same(
    await keys(),
    ["Send 2 comments and 1 change", "Yes, go on, with my comments"],
    "the two answers",
  );
  await press(".key-yes");
  same(
    await heard(),
    [
      "Film Plan: yes, in the app.",
      "The user changed the moments, and it counts from now on:",
      "- The street: moment 1, at 0:00 (it was moment 3, at 0:02)",
      "show/plan.json has them so already. Its sound is not cut to them yet.",
      "Note on moment 2 (The fall): Slower here.",
      "Note on moment 3 (The street): Rain on it.",
    ],
    "the plan",
  );
  const written = readFileSync(join(DIR, "plan.md"), "utf8");
  if (!written.includes("| 0:02 to 0:03, 1 second | The fall (the big moment) |")) {
    throw new Error(`the plan for the makers: ${written}`);
  }

  await until(
    "document.querySelector('.see-kept img')?.naturalWidth > 0",
    "his plan stays, at Look",
  );
  await shot("six-plan-stays", ...size);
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
  await until("document.querySelector('.see-kept video')?.readyState >= 2", "his look stays");
  await settled();
  await shot("six-look-stays", ...size);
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
  await shot("six-being-made", ...size);
  await making;
  const cut = { file: "film/film.mp4", credit: "One Tone, by nobody, CC0" };
  await show("cut", { say: "The whole film.", ...cut });
  await key("T", "T");
  await type("oo dark.");
  await key("Enter");
  // While a comment is not sent the film cannot be ended by accident.
  same(await keys(), ["Send 1 comment to the Director", "The film is done"], "yes and Send");
  await expect("document.querySelector('.key-yes').disabled", "no yes over a comment");
  await type("And quieter.");
  await shot("six-film-note", ...size);
  await press(".key-add");
  await press(".key-send");
  await until(
    "document.querySelector('.side li[data-state=sent], .side li[data-state=onit]')",
    "said to be sent",
  );
  await shot("six-film-sent", ...size);
  await expect("document.querySelector('.see-card video')", "the film stays while they work");
  // The hook on his next command tells the Director at once; he need not wait for it.
  const before = told.length;
  await director("next");
  const changed = told.slice(before).join("\n");
  for (const [, id] of changed.matchAll(/ \[([nw]-[\w-]+)\]/g)) owed.add(id);
  for (const words of ["Too dark.", "And quieter."]) {
    if (!changed.includes(words)) throw new Error(changed);
  }
  if (changed.includes("change this")) throw new Error(`a message is no answer: ${changed}`);
  // He answers one of them with a promise, and it grows in below while the film stays.
  await director("answer", [...owed][0], "It gets a lighter sky.", "--now");
  await until(
    "document.querySelector('.side')?.textContent.includes('It gets a lighter sky.')",
    "his answer is in the app",
  );
  await expect("document.querySelector('.see-card video')", "and the film is still there");
  await settled();
  await shot("six-film-promised", ...size);
  page("film/index.html", "#4a6aa5");
  await clip("film/index.html", "film/film.mp4");
  const asked = [{ time: 0, what: "Too dark", done: true }];
  await show("cut", { say: "The sky is lighter.", ...cut, asked });
  // It comes by itself: nothing of his is in the field, and his hands are off the page.
  // His comment has its answer under it, in the panel and in words.
  await until(
    "document.querySelector('.talk-result[data-state=done]')?.textContent.includes('The sky is lighter now.')",
    "what came of the comment",
  );
  await shot("six-film-answered", ...size);
  // The one that shows it before and after, beside the one that goes to its second.
  await press(".see-it[aria-label^='Before and after']");
  await until("document.querySelectorAll('.board video').length === 2", "both rounds");
  await press(".side-close");
  await yes();
  same(await heard(), ["Film: yes, in the app."], "the last yes");
  await until("document.querySelector('.export-go')", "the page of his files");
  const names = ["One Drop.mp4", "One Drop, to publish.mp4", "One Drop, small.mp4"];
  const files = names.map((name) => join(DIR, "finished", name));
  for (let i = 0; !files.every((file) => existsSync(file)); i++) {
    if (i > 240) throw new Error(`the three files: ${readdirSync(dirname(files[0]))}`);
    await pause(500);
  }
  // The first time both are on, and nothing has to be chosen.
  await until(
    "document.querySelectorAll('.export-adds .switch[aria-checked=true]').length === 2 && document.querySelector('.worn-still[data-on]')",
    "his film with the watermark",
  );
  await settled();
  await shot("six-done", ...size);

  // The steps in the bar lead back, by the keyboard and by the mouse, in a narrow window too.
  await tabTo(".steps-strip button[title=Look]");
  await key("Enter");
  await until("document.querySelector('.step').dataset.step === 'looks'", "Look again");
  for (const [width, height] of [
    [1440, 900],
    [1000, 720],
    [480, 720],
  ]) {
    win().setContentSize(width, height);
    await until(`innerWidth === ${width}`, `${width} wide`);
    await hover(".steps-strip button[title=Explore]");
    await settled();
    await shot(`six-bar-${width}`, width, height);
    if (width !== 480) continue;
    await press(".steps-strip button[title=Explore]");
    await until("document.querySelector('.step').dataset.step === 'explore'", "Explore again");
  }

  // The files themselves.
  const [film, publish, small] = files;
  const video = ["-select_streams", "v"];
  same(
    await probed(film, "stream=codec_name,width,height", video),
    "h264,1920,1080",
    "the finished film",
  );
  same(
    await probed(publish, "stream=codec_name,width,height", video),
    "h264,1920,1080",
    "the file to publish",
  );
  same(
    await probed(small, "stream=codec_name,profile,width,height,pix_fmt", video),
    "h264,Main,1280,720,yuv420p",
    "the file to send",
  );
  for (const file of [film, publish, small]) {
    const seconds = Number(await probed(file, "format=duration"));
    if (Math.abs(seconds - 3) > 0.1) throw new Error(`${file} is ${seconds} s long`);
    same(
      await probed(file, "stream=codec_type", ["-select_streams", "a"]),
      "audio",
      `${file} is heard`,
    );
  }
};
