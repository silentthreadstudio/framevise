/**
 * The owner answers new films in the built app, over the real engine, at 480 and 1200 px. What the
 * Director hears is read from `framevise wait`, word for word.
 */
const { execFile } = require("node:child_process");
const { join } = require("node:path");
const { promisify } = require("node:util");
const lib = require("../../screening/app/lib.cjs");
const run = require("../../electron-films.cjs");
const hand = require("./hand.cjs");

const { ROOT, DESKTOP, BUN } = process.env;
const HEIGHTS = { 480: 900, 1200: 800 };

/** The time of the step is another at each run: `clock.test.ts` holds its words. */
const timeless = (lines) =>
  lines.filter((line) => !/^(Time for |This round of changes has no limit)/.test(line));

module.exports = async ({ app, win }) => {
  const { js, until, expect, go, shot, pause, settled } = lib({ app, win });
  const make = (what) => run(join(__dirname, "real-films.ts"), what, ROOT);
  const same = (seen, wanted, what) => {
    if (JSON.stringify(seen) !== JSON.stringify(wanted)) {
      throw new Error(`${what}: ${JSON.stringify(seen)}, not ${JSON.stringify(wanted)}`);
    }
  };
  win().webContents.on("console-message", ({ level, message }) => {
    if (level === "error") console.log(`PAGE ${message}`);
  });
  const { key, type, selectAll, drag, press, allInReach, home } = await hand(win());
  await home();
  const size = async (width) => {
    win().setContentSize(width, HEIGHTS[width]);
    await until(`innerWidth === ${width}`, `${width} wide`);
    await settled();
  };
  const picture = (name, width) => shot(name, width, HEIGHTS[width]);
  const both = async (name) => {
    await size(480);
    const over = "document.documentElement.scrollWidth - document.documentElement.clientWidth";
    same(await js(over), 0, `${name} slides sideways at 480`);
    await allInReach(name);
    await picture(`${name}-480`, 480);
    await size(1200);
    same(await js(over), 0, `${name} slides sideways at 1200`);
    await picture(`${name}-1200`, 1200);
    await home();
    await allInReach(name);
  };
  const opened = (film, step) =>
    go(
      `${film}.${step}`,
      `document.querySelector('.step')?.dataset.film === '${film}' && document.querySelector('.step').dataset.step === '${step}' && [...document.images].every((i) => i.complete)`,
    );
  /** What `framevise wait` says to the Director, without its last lines: the time of the step and the next command. */
  const heard = async (film) => {
    const main = join(DESKTOP, "../cli/src/main.ts");
    const args = [main, "wait", "--film", join(ROOT, "work", film)];
    const { stdout } = await promisify(execFile)(BUN, args, { env: process.env, timeout: 20_000 });
    // The ids that the Director answers by are new each time.
    const lines = timeless(stdout.trim().split("\n").slice(0, -1));
    return lines.map((line) => line.replace(/ \[[nw]-[\w-]+\]/g, ""));
  };
  /** A yes ends the step; Send leaves it where it is, and his words are the team's. */
  const send = async (button) => {
    await press(button === "yes" ? ".key-yes" : ".key-send");
    await until(
      button === "yes"
        ? "!document.querySelector('.key-yes')"
        : "!document.querySelector('.key-send:not(:disabled)') && document.querySelector('.key-yes')",
      "sent",
    );
  };

  /** Letters that pile up while the page is busy all arrive: React ends a page after 50 that leave work. */
  const pileUp = async (where) => {
    const field = "document.querySelector('.bar-text').value";
    const had = await js(field);
    void js("{ const end = performance.now() + 500; while (performance.now() < end); }");
    // It is busy by now; on a slow machine perhaps not yet, and then the letters arrive too.
    await pause(100);
    for (let n = 0; n < 120; n++) win().webContents.sendInputEvent({ type: "char", keyCode: "a" });
    await until(`${field} === ${JSON.stringify(had + "a".repeat(120))}`, `120 letters ${where}`);
    await selectAll();
    await key("Backspace");
    if (had) await type(had);
  };

  await make("words");
  await until("document.querySelector('[data-part=bar]')?.dataset.engine === 'online'", "online");

  // Intent: a pick by its number, a note on another answer, and words.
  await opened("words", "intent");
  const writing = "document.activeElement.matches('.bar-text')";
  await key("3", "3");
  await press(".box-write");
  await until(writing, "the panel on his pick");
  await pileUp("on Intent");
  await type("The lit window should be in every reading, “always”.");
  await key("Enter");
  await key("Escape");
  await until("!document.querySelector('.bar-text')", "the panel has gone");
  await key("2", "2");
  await press(".box-write");
  await type("The dough, and the baker has the last word.");
  await press(".over .bar-act");
  await until(
    "document.querySelector('.over-place').textContent === 'On all of it'",
    "about it all",
  );
  await key("Enter");
  await send("yes");
  same(
    await heard("words"),
    [
      "Intent: yes, in the app.",
      "The user picked dough: The dough",
      "Note on street: The street: The lit window should be in every reading, “always”.",
      "Note: The dough, and the baker has the last word.",
    ],
    "Intent, as the Director hears it",
  );

  // The plan: the moment he presses in the app is the moment that the Director is told.
  await opened("table", "plan");
  await press(".strip-part", { nth: 1 });
  await press(".box-write");
  await until(writing, "the panel on the second moment");
  await pileUp("on the plan");
  await type("Leave the light on.");
  await key("Enter");
  await send("send");
  const told = (await heard("table")).join("\n");
  if (!told.includes("moment 2 (It sleeps): Leave the light on.") || told.includes("change this")) {
    throw new Error(`a message on a moment, as the Director hears it: ${told}`);
  }

  // Three looks as pictures: a place on one, without a second.
  await make("looks");
  await opened("looks", "looks");
  await both("looks");
  await drag(".frame", [0.25, 0.25], [0.5, 0.75]);
  await until("document.activeElement.matches('.bar-text')", "a note beside the place");
  await pileUp("on a place");
  await type("More flour in this light.");
  await key("Enter");
  await expect("!document.querySelector('.player')", "no player for pictures");
  // A place is no pick: he takes one by its number.
  await key("Escape");
  await until("!document.querySelector('.bar-text')", "the panel has gone");
  await key("1", "1");
  await send("yes");
  same(
    await heard("looks"),
    [
      "Look: yes, in the app.",
      "The user picked warm: Oven light",
      "Note on warm: Oven light, at the place 320, 180, 320 wide and 360 high, in pixels of the picture: More flour in this light.",
    ],
    "a look, as the Director hears it",
  );

  // A film, where his words are on a second.
  await make("film");
  await opened("whole", "cut");
  if (!(await js("Boolean(document.querySelector('.bar-text'))"))) await press(".box-write");
  await press(".bar-text");
  await type("a");
  await pileUp("on a film");
};
