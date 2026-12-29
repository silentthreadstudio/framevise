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
        if (e === document.body || e.closest('.note-bar, .one-bar, .bar')) return false;
        const { top, bottom } = e.getBoundingClientRect();
        const bar = document.querySelector('.note-bar, .step-dock')?.getBoundingClientRect().top ?? innerHeight;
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
    "document.querySelectorAll('.home[data-home=films] .strip-part').length > 5",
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
    await until("document.querySelector('.home[data-home=films] .strip-part')", "all films again");
  }

  // Intent by keyboard: 3 picks, the first letter opens the bar on it, and the pick then changes.
  await size(WIDE);
  await opened("three", "intent");
  const yes = "document.querySelector('.bar-yes')";
  const field = "document.querySelector('.bar-text')";
  const writing = `document.activeElement === ${field} && ${field} !== null`;
  await expect(`${yes}.disabled`, "no yes without a pick or words");
  const about = "document.querySelector('.bar-sel b').textContent";
  await key("3", "3");
  await until(
    "document.querySelector('.strip-part[data-key=street][aria-selected=true]')",
    "picked by its number",
  );
  await expect(`${yes}.textContent === 'Yes, this one'`, "a pick can be sent");
  await key("T", "T");
  await until(writing, "a letter opens the bar");
  await expect(`${field}.value === 'T'`, "and is the first one in it");
  await expect(
    `!${yes} && ${about} === 'The street'`,
    "about his pick, and no yes over open words",
  );
  await type("he lit window should be in every reading.");
  await key("Enter");
  await until(
    "document.querySelector('.bar-change')?.textContent === 'Make this 1 change'",
    "the note waits",
  );
  await key("Escape");
  await key("2", "2");
  await key("T", "T");
  await type("he dough, and the baker has the last word.");
  await press("button.bar-sel");
  await until(`${writing} && ${about} === 'The film'`, "made to be about all of it");
  await shot("written-wide", WIDE, HIGH);
  await size(480);
  await shot("written-480", 480, 900);
  await size(WIDE);
  // Put away in the middle, and still there after a reload.
  await press(".bar-write");
  await key("Escape");
  await until(`document.activeElement !== ${field}`, "the field is left");
  win().webContents.reload();
  await until(
    `${field}?.value.startsWith('The dough, and') && document.querySelector('.bar-waiting b')?.textContent === '1'`,
    "kept over a reload",
  );
  await press(".bar-write");
  await key("Enter");
  await until("document.querySelector('.bar-waiting b')?.textContent === '2'", "both wait");
  // The yes all the same is at the foot of what waits, by the keyboard too.
  await key("Escape");
  await tabTo("2 wait to be sent. See them");
  await key("Enter");
  await user.tabTo(".waits-later");
  await shot("keyboard-wide", WIDE, HIGH);
  await key("Enter");
  await until("document.querySelector('.one-said')?.textContent === 'Sent'", "sent");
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
        path: "gates/three.intent/decide",
        body: {
          verdict: "approve",
          note: "The dough, and the baker has the last word.",
          pick: "dough",
          round: 1,
        },
      },
    ],
    "what the Director gets",
  );
  // The bar knows of it first; the words come with the next reading of the film.
  await until(
    `['You said yes in the app', 'You picked: The dough', 'The dough, and the baker has the last word.', 'The lit window should be in every reading.'].every((words) => document.querySelector('#said').textContent.includes(words))`,
    "what was sent stays to be read",
  );
  await shot("sent-wide", WIDE, HIGH);
  await size(480);
  await shot("sent-480", 480, 900);

  // The plan: a note on a row, kept over a visit elsewhere, changed in the list, and Change this.
  await size(WIDE);
  await opened("plan", "plan");
  await press("#row-7 .plan-cell p");
  await until(writing, "a press on the row opens the bar");
  await type("Shorter.");
  await opened("ways", "explore");
  await opened("plan", "plan");
  await press(".bar-write");
  await until(`${writing} && ${field}.value === 'Shorter.'`, "the open words kept");
  // Six lines, and what he writes on is still in view over the bar.
  for (let i = 0; i < 6; i++) {
    await key("Enter", "\r", true);
    await type("And another line.");
  }
  await pause(200);
  await expect(
    `(() => {
      const row = document.querySelector('#row-7').getBoundingClientRect();
      const { top, height } = document.querySelector('.note-bar').getBoundingClientRect();
      return row.bottom <= top && row.top >= 48 && height < 190;
    })()`,
    "the row over the bar, which stops growing",
  );
  await shot("plan-lines-wide", WIDE, HIGH);
  await key("Enter");
  const notes = "document.querySelectorAll('.your-notes li').length";
  await until(`${notes} === 1`, "the note in his list");
  await press(".your-notes [aria-label^=Change]");
  await until(writing, "opened again from the list");
  await selectAll();
  await type("One second less.");
  await key("Enter");
  await press("#note-9");
  await type("Gone again.");
  await key("Enter");
  await until(`${notes} === 2`, "two in his list");
  await shot("plan-note-wide", WIDE, HIGH);
  await size(480);
  await shot("plan-note-480", 480, 900);
  await size(WIDE);
  await press(".your-notes li:last-child [aria-label^=Delete]");
  await until(`${notes} === 1`, "one deleted");
  await press(".bar-change");
  await until("document.querySelector('#said')", "the change sent");
  same(
    sent().slice(2),
    [
      {
        path: "notes",
        body: { film: "plan", text: "One second less.", at: { step: "plan", row: 7, round: 1 } },
      },
      { path: "gates/plan.plan/decide", body: { verdict: "changes", round: 1 } },
    ],
    "a change with a note on a row",
  );
  await shot("changed-wide", WIDE, HIGH);
  await expect(
    "document.querySelector('#row-7 .pencil-said').textContent.includes('One second less.')",
    "the note stays on its row",
  );

  // The team works: a note waits for his send as well, and is said to be read only when it is.
  const news = () => js("document.querySelector('.one-said').textContent");
  const waits = "document.querySelector('.bar-waiting b')?.textContent";
  await opened("making", "plan");
  await expect(
    "document.querySelector('.bar-write').placeholder === 'Write to the team about the plan'",
    "team",
  );
  await key("r", "r");
  await type("efuse this");
  await key("Enter");
  await press(".bar-change");
  await until(
    `document.querySelector('.bar-note')?.textContent === 'Not sent. Nobody took this.' && ${waits} === '1'`,
    "his words stay with the reason",
  );
  await press(".bar-waiting");
  await press(".your-notes [aria-label^=Change]");
  await selectAll();
  await type("Quiet at the end.");
  await key("Enter");
  await press(".bar-change");
  await until("document.querySelector('.one-said p')", "taken");
  same(await news(), "Sent", "not read yet");
  await until("document.querySelector('.one-said')?.textContent === 'The team has it'", "read");
  same(sent().at(-1).body, { film: "making", text: "Quiet at the end." }, "a note to the team");
  // With the conversation closed it says that nobody has it, and what makes them read it.
  await opened("asked", "plan");
  await key("S", "S");
  await type("horter.");
  await key("Enter");
  await press(".bar-change");
  await until(
    "document.querySelector('.bar-said')?.textContent.startsWith('Sent. Nobody is listening')",
    "nobody listens",
  );
  await opened("making", "plan");
  // The step becomes ready while he writes: nothing moves, and his note waits for his answer.
  await until("document.querySelector('.bar-write')", "small again");
  await key("L", "L");
  await type("ike a kitchen at night");
  const { page } = JSON.parse(
    readFileSync(join(process.env.FRAMEVISE_HOME, "engine.lock"), "utf8"),
  );
  await fetch(`http://127.0.0.1:${page}/room/v0/show/making`, { method: "POST", body: "{}" });
  await until(
    "document.querySelector('.bar-note')?.textContent.startsWith('Film Plan is ready')",
    "said",
  );
  await expect(`!document.querySelector('.plan-row') && ${writing}`, "nothing moved");
  await shot("ready-writing-wide", WIDE, HIGH);
  await key("Enter");
  await until(
    `document.querySelector('.plan-row') && ${yes}?.textContent === 'Yes, with my notes'`,
    "in",
  );
  await opened("making", "intent");
  await until("document.querySelector('.bar-main[data-tone=light]')", "a look back");
  await press(".bar-main");
  await until("document.querySelector('.plan-row')", "there");

  // The table of Explore by keyboard: a thing opens and goes back to its place, and a like is sent.
  await opened("looking", "explore");
  // It opens on a question; the table of everything is the first place of the strip.
  await press('.strip-part[data-key="all"]');
  await until("document.querySelector('.world .find')", "the table");
  await pause(600);
  const place = "document.querySelector('.world').style.transform";
  const lay = await js(place);
  const card = '[data-thing="window"] .card-open';
  // Like and no stand under the picture of every find, without opening it.
  await expect(
    `[...document.querySelectorAll('.find:not([data-row])')].every((find) => {
      const picture = find.querySelector('.card-picture').getBoundingClientRect();
      const keys = find.querySelector('.like-no');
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
  await press(".bar-act");
  await press(".bar-like");
  await until(
    "document.querySelector('#thing-window') && !document.querySelector('.thing-page')",
    "back by itself",
  );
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

  // The films it could be: one is large and the button names it; what was found waits behind them.
  // Words that need more than the window scroll, and end above the dock.
  await opened("ways-tall", "explore");
  await js("document.querySelector('.page-words').scrollTo(0, 1e6)");
  const air = await js(
    "document.querySelector('.step-dock').getBoundingClientRect().top - document.querySelector('.page-words > :last-child').getBoundingClientRect().bottom",
  );
  if (air < 20) throw new Error(`${air} px between the last words and the dock`);
  await opened("ways", "explore");
  await expect(`${yes}.textContent.startsWith('Yes')`, "the yes names the film that is large");
  await press('.strip-part[data-key="finds"]');
  await until("document.querySelector('.tile, .world .find')", "what was found again");
  await expect(`!${yes}`, "no yes to what he does not see");

  // The settings are one sentence: a word is changed by keyboard, and goes with the yes.
  await opened("clear", "intent");
  const word = (name) => `.word-key[aria-label^="${name}:"]`;
  await user.tabTo(word("Shape"));
  await key("Enter");
  await until("document.activeElement.textContent === 'Wide'", "it opens on what it is now");
  await key("Escape");
  await until(
    `document.activeElement.matches('${word("Shape")}')`,
    "closed, with the keyboard on its word",
  );
  await key("Enter");
  await until("document.activeElement.textContent === 'Wide'", "open again");
  await key("ArrowDown");
  await key("Enter");
  await until("document.querySelector('.cut-why')", "the picture is cut to it");
  await until("document.querySelector('.bar-change')", "the change waits");
  await press(".bar-waiting");
  await press(".waits-later");
  await until("document.querySelector('.said-block')", "answered");
  same(
    sent().at(-1).body,
    { verdict: "approve", pick: "crumbs", changes: [{ row: 2, value: "Tall" }], round: 1 },
    "his change and the suggested answer",
  );
};
