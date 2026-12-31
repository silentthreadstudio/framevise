/**
 * The first steps of a new film in the built app, at 480 px and in the window of the walks, judged by keyboard. What the
 * owner sends is read where it arrives.
 */
const { readFileSync } = require("node:fs");
const { join } = require("node:path");
const lib = require("../../screening/app/lib.cjs");
const hand = require("./hand.cjs");

const { ROOT } = process.env;

module.exports = async ({ app, win }) => {
  const { js, until, expect, go, shot, pause } = lib({ app, win });
  const user = await hand(win(), pause);
  const { key, type, selectAll, press, allInReach } = user;
  const [WIDE, HIGH] = user.size;
  const HEIGHTS = { 480: 900, [WIDE]: HIGH };
  const sent = () =>
    readFileSync(join(ROOT, "sent.jsonl"), "utf8")
      .trim()
      .split("\n")
      .filter(Boolean)
      .map((line) => JSON.parse(line));
  const same = (seen, wanted, what) => {
    if (JSON.stringify(seen) !== JSON.stringify(wanted)) {
      throw new Error(`${what}: ${JSON.stringify(seen)}, not ${JSON.stringify(wanted)}`);
    }
  };
  const size = async (width) => {
    win().setContentSize(width, HEIGHTS[width]);
    await until(`innerWidth === ${width}`, `${width} wide`);
    await pause(200);
  };
  // A page that breaks goes black and says why only here.
  win().webContents.on("console-message", ({ level, message }) => {
    if (level === "error") console.log(`PAGE ${message}`);
  });
  const focused = () =>
    js(`(() => {
      const e = document.activeElement;
      return e.id || e.getAttribute('aria-label') || e.textContent.trim();
    })()`);
  /** Tabs until `wanted` has the keyboard; what it passes is in view and has a ring. */
  const tabTo = async (wanted, most = 40) => {
    const passed = [];
    for (let i = 0; i < most; i++) {
      await key("Tab");
      const at = await focused();
      passed.push(at);
      const hidden = await js(`(() => {
        const e = document.activeElement;
        if (e === document.body || e.closest('.box, .side, .bar')) return false;
        const { top, bottom } = e.getBoundingClientRect();
        const bar = document.querySelector('.step-dock')?.getBoundingClientRect().top ?? innerHeight;
        // Where all of a row is pressed, the ring is around the row.
        const card = e.closest('.card');
        const bare = [[e], [e, '::after'], ...(card ? [[card]] : [])].every(([one, p]) => getComputedStyle(one, p).outlineStyle === 'none');
        return bottom < 48 || top > bar || bare;
      })()`);
      if (hidden) throw new Error(`the keyboard is out of sight on "${at}"`);
      if (at === wanted) return passed;
    }
    throw new Error(`Tab never came to "${wanted}": ${passed.join(" | ")}`);
  };
  const shows = "document.querySelector('.step h1')";
  const ready = `${shows} && [...document.images].every((i) => i.complete) && !document.querySelector('.letters[data-state=loading]') && document.fonts.status === 'loaded'`;
  const opened = (film, step) =>
    go(
      `${film}.${step}`,
      `document.querySelector('.step')?.dataset.film === '${film}' && document.querySelector('.step').dataset.step === '${step}' && ${ready}`,
    );

  await until("document.querySelector('[data-part=bar]')?.dataset.engine === 'online'", "online");
  await until(
    "document.querySelectorAll('.home[data-home=films] :is(.strip-part, button.film)').length > 5",
    "the films listed",
  );

  const pages = [
    ["three", "intent"],
    ["three-tall", "intent"],
    ["clear", "intent"],
    ["clear-gaps", "intent"],
    ["begun-drawn", "intent"],
    ["words", "intent"],
    ["ways", "explore"],
    ["ways-tall", "explore"],
    ["looking", "explore"],
    ["plan", "plan"],
    ["again", "plan"],
    ["again", "intent"],
    ["asked", "plan"],
    ["plan", "intent"],
    ["plan", "explore"],
    ["long", "intent"],
    ["long", "explore"],
    ["long", "plan"],
  ];
  for (const width of [480, WIDE]) {
    await size(width);
    await shot(`films-${width}`, width, HEIGHTS[width]);
    for (const [film, step] of pages) {
      await opened(film, step);
      await pause(120);
      const over = await js(
        "document.documentElement.scrollWidth - document.documentElement.clientWidth",
      );
      same(over, 0, `${film} ${step} slides sideways at ${width}`);
      const failed = await js("document.querySelector('.file-mark')?.textContent ?? null");
      same(failed, null, `${film} ${step}: a file`);
      await allInReach(`${film} ${step}`);
      await shot(`${film}-${step}-${width}`, width, HEIGHTS[width]);
      const tall = await js("document.documentElement.scrollHeight");
      if (process.env.SHOTS && tall > HEIGHTS[width] + 40) {
        await shot(`${film}-${step}-${width}-whole`, width, Math.min(tall, 6000));
      }
      await size(width);
    }
    await press(".film-name");
    await until(
      "document.querySelector('.home[data-home=films] :is(.strip-part, button.film)')",
      "all films again",
    );
  }

  // Intent by keyboard: 3 picks, a letter opens the panel on it, and the pick then changes.
  await size(WIDE);
  await opened("three", "intent");
  const field = "document.querySelector('.bar-text')";
  const writing = `document.activeElement === ${field} && ${field} !== null`;
  const about = "document.querySelector('.over-place').textContent";
  const unsent = "document.querySelectorAll('.side li[data-state=unsent]').length";
  const yes = "document.querySelector('.key-yes')";
  await expect(`${yes}.disabled`, "no yes without a pick or words");
  await key("3", "3");
  await until(
    "document.querySelector('.strip-part[data-key=street][aria-selected=true]')",
    "picked by its number",
  );
  await expect(`${yes}.textContent === 'Yes, this one'`, "a pick can be sent");
  await key("T", "T");
  await until(writing, "a letter opens the panel");
  await expect(`${field}.value === 'T'`, "and is the first one in it");
  await expect(`${about} === 'On “The street”'`, "about his pick");
  await type("he lit window should be in every reading.");
  await key("Enter");
  await until(`${unsent} === 1`, "the comment waits");
  await key("Escape");
  await until("document.activeElement.matches('.box-write')", "a digit is a pick again");
  await key("2", "2");
  await key("T", "T");
  await type("he dough, and the baker has the last word.");
  await press('.over [aria-label="All of it"]');
  await until(`${writing} && ${about} === 'On all of it'`, "made to be about all of it");
  await shot("written-wide", WIDE, HIGH);
  await size(480);
  await shot("written-480", 480, 900);
  await size(WIDE);
  // Put away in the middle, and still there after a reload.
  await key("Escape");
  await until("document.activeElement.matches('.box-write')", "the keyboard on the box");
  win().webContents.reload();
  await until(
    "document.querySelector('.box-write')?.textContent.startsWith('The dough, and') && document.querySelector('.box').textContent.includes('2 comments not sent yet')",
    "kept over a reload",
  );
  await user.tabTo(".key-yes");
  await expect(`${yes}.textContent === 'Yes, this one, with my comments'`, "both go with his yes");
  await shot("keyboard-wide", WIDE, HIGH);
  await key("Enter");
  await until("!document.querySelector('.key-yes')", "sent");
  same(
    sent(),
    [
      {
        path: "notes",
        body: {
          film: "three",
          text: "The lit window should be in every reading.",
          at: { step: "intent", answer: "street", round: 1 },
        },
      },
      {
        path: "notes",
        body: {
          film: "three",
          text: "The dough, and the baker has the last word.",
          at: { step: "intent", round: 1 },
        },
      },
      {
        path: "gates/three.intent/decide",
        body: { verdict: "approve", pick: "dough", round: 1 },
      },
    ],
    "what the Director gets",
  );
  await shot("sent-wide", WIDE, HIGH);
  await size(480);
  await shot("sent-480", 480, 900);

  // The plan as a sheet: a note on a row, kept over a visit elsewhere, changed, and another deleted.
  await size(WIDE);
  await opened("plan", "plan");
  await press("#row-7 .plan-cell p");
  await until(writing, "a press on the row opens the panel");
  await type("Shorter.");
  await opened("ways", "explore");
  await opened("plan", "plan");
  await press(":is(.box-write, .bar-text)");
  await until(`${field}.value === 'Shorter.'`, "the open words kept");
  await key("Enter");
  await until(`${unsent} === 1`, "the note in the panel");
  await press(".side li[data-state=unsent] .mine-keys button");
  await until(writing, "taken up again");
  await selectAll();
  await type("One second less.");
  await key("Enter");
  await press("#note-9");
  await type("Gone again.");
  await key("Enter");
  await until(`${unsent} === 2`, "two in the panel");
  await shot("plan-note-wide", WIDE, HIGH);
  await size(480);
  await shot("plan-note-480", 480, 900);
  await size(WIDE);
  await press(".side li[data-state=unsent]:last-child .mine-keys button:last-child");
  await until(`${unsent} === 1`, "one deleted");
  await press(".key-send");
  await until(`${unsent} === 0 && ${yes}`, "sent, and the step still waits for his yes");
  const { path, body } = sent().at(-1);
  same(
    { path, film: body.film, notes: body.notes },
    {
      path: "messages",
      film: "plan",
      notes: [{ text: "One second less.", at: { step: "plan", row: 7, round: 1 } }],
    },
    "a message with a note on a row",
  );
  await shot("changed-wide", WIDE, HIGH);

  // The team works: what it does not take stays with him and the reason, and goes the next time.
  await opened("making", "plan");
  await key("r", "r");
  await type("efuse this");
  await key("Enter");
  await press(".key-send");
  await until(
    `document.querySelector('.box-trouble')?.textContent === 'Not sent. Nobody took this.' && ${unsent} === 1`,
    "his words stay with the reason",
  );
  await press(".side li[data-state=unsent] .mine-keys button");
  await selectAll();
  await type("Quiet at the end.");
  await key("Enter");
  await press(".key-send");
  await until(`${unsent} === 0`, "taken");
  same(sent().at(-1).body.notes[0].text, "Quiet at the end.", "a message to the team");
  // The step becomes ready while he writes: nothing moves, and his comment waits for his answer.
  await key("L", "L");
  await type("ike a kitchen at night");
  const { page } = JSON.parse(
    readFileSync(join(process.env.FRAMEVISE_HOME, "engine.lock"), "utf8"),
  );
  await fetch(`http://127.0.0.1:${page}/room/v0/show/making`, { method: "POST", body: "{}" });
  await until(
    "document.querySelector('.box-arrived')?.textContent.startsWith('Film Plan is here')",
    "said",
  );
  await expect(`!document.querySelector('.plan-row') && ${writing}`, "nothing moved");
  await shot("ready-writing-wide", WIDE, HIGH);
  // It comes when he brings it, and his words are still in the field.
  await press(".box-arrived .box-see");
  await until(
    `document.querySelector('.plan-row') && ${field}?.value === 'Like a kitchen at night'`,
    "in, with his words",
  );
  await key("Enter");
  await until(`${yes}?.textContent === 'Yes, go on, with my comment'`, "kept");
  await opened("making", "intent");
  await until("document.querySelector('.key-back')", "a look back");
  await press(".key-back");
  await until("document.querySelector('.plan-row')", "there");

  // The table of Explore by keyboard: a thing opens and goes back to its place, and a like is sent.
  await opened("looking", "explore");
  await until("document.querySelector('.world .find')", "the table");
  await pause(600);
  const place = "document.querySelector('.world').style.transform";
  const lay = await js(place);
  const card = '[data-thing="window"] .card-open';
  // Like and no stand under the picture of every find, without opening it.
  await expect(
    `[...document.querySelectorAll('.find:not([data-row])')].every((find) => {
      const picture = find.querySelector('.card-picture').getBoundingClientRect();
      const keys = find.querySelector('.says');
      return !keys || keys.getBoundingClientRect().top >= picture.bottom;
    })`,
    "no key lies on a picture",
  );
  await tabTo("One lit window");
  await key("Enter");
  await until("document.querySelector('.thing-page h1')?.textContent === 'One lit window'", "open");
  await shot("looking-opened-wide", WIDE, HIGH);
  same(await js(place), lay, "where the table lies under what is open");
  await key("Escape");
  await until(`document.activeElement.matches('${card}')`, "back, with the keyboard on it");
  same(await js(place), lay, "where the table lies");
  await key("Enter");
  await until("document.querySelector('.thing-page')", "open again");
  await press('.thing-page [data-says="like"]');
  await until(
    "document.querySelector('.spots-likes')?.textContent === '1 like. The Director has it.'",
    "said, and nothing moves",
  );
  await expect("document.querySelector('.thing-page')", "it stays open");
  await key("Escape");
  await until("!document.querySelector('.thing-page')", "back");
  // In a small window the list is closed until he opens it.
  if (await js("Boolean(document.querySelector('.side-key[aria-label=\"Show the list\"]'))")) {
    await press(".side-key");
  }
  await until(
    "document.querySelector('.side-lines [data-mark=like] .line-end').textContent === '1'",
    "counted",
  );
  same(sent().at(-1).body.at, { step: "explore", find: "window", mark: "like" }, "the like");
  // One song at a time, whichever key plays it.
  const songs = "[...document.querySelectorAll('.world audio')]";
  await press(".world .play-key");
  await until(`${songs}.some((song) => song.currentTime > 0.2)`, "the first song plays");
  await press(".world .play-key", { nth: 1 });
  await until(
    `${songs}.filter((song) => !song.paused).length === 1 && ${songs}[1].currentTime > 0.2`,
    "the second song alone",
  );
  await press(".world .play-key", { nth: 1 });
  await until(`${songs}.every((song) => song.paused)`, "it stops");

  // Words that need more than the window scroll, and end above the dock.
  await opened("ways-tall", "explore");
  await js("document.querySelector('.spot').scrollTo(0, 1e6)");
  const air = await js(
    "document.querySelector('.step-dock').getBoundingClientRect().top - document.querySelector('.ways-row').getBoundingClientRect().bottom",
  );
  if (air < 20) throw new Error(`${air} px between the last words and the dock`);
  await opened("ways", "explore");
  await until(`${yes}?.textContent === 'Yes, A'`, "the yes names the way that is large");
  await press('.spots-place[data-spot="canvas"]');
  await until("document.querySelector('.tile, .world .find')", "what was found again");
  await expect(`!${yes}`, "no yes to what he does not see");
  await press(".key-ways");
  await until(yes, "and to the ways again");

  // The settings are rows: one is changed by keyboard, and goes with the yes.
  await opened("clear", "intent");
  const row = (name) => `.setting-key[aria-label^="${name}:"]`;
  const wide = "document.activeElement.textContent === '16:9, wide'";
  await user.tabTo(row("Shape"));
  await key("Enter");
  await until(wide, "it opens on what it is now");
  await key("Escape");
  await until(
    `document.activeElement.matches('${row("Shape")}') && !document.querySelector('.options')`,
    "closed, with the keyboard on its row",
  );
  await key("Enter");
  await until(wide, "open again");
  await key("ArrowDown");
  await key("Enter");
  await until("document.querySelector('.cut-why')", "the picture is cut to it");
  await until(`${yes}.textContent.includes('with 1 change')`, "the change goes with his yes");
  await press(".key-yes");
  await until(`!${yes}`, "answered");
  same(
    sent().at(-1).body,
    { verdict: "approve", pick: "crumbs", changes: [{ row: 2, value: "Tall" }], round: 1 },
    "his change and the suggested answer",
  );
};
