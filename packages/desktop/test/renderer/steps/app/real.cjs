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

module.exports = async ({ app, win }) => {
  const { js, until, expect, go, shot, pause } = lib({ app, win });
  const make = (what) => run(join(__dirname, "real-films.ts"), what, ROOT);
  const same = (seen, wanted, what) => {
    if (JSON.stringify(seen) !== JSON.stringify(wanted)) {
      throw new Error(`${what}: ${JSON.stringify(seen)}, not ${JSON.stringify(wanted)}`);
    }
  };
  win().webContents.on("console-message", ({ level, message }) => {
    if (level === "error") console.log(`PAGE ${message}`);
  });
  const { key, type, drag } = await hand(win(), pause);
  const size = async (width) => {
    win().setContentSize(width, HEIGHTS[width]);
    await until(`innerWidth === ${width}`, `${width} wide`);
    await pause(250);
  };
  const picture = (name, width) => shot(name, width, HEIGHTS[width]);
  const both = async (name) => {
    await size(480);
    const over = "document.documentElement.scrollWidth - document.documentElement.clientWidth";
    same(await js(over), 0, `${name} slides sideways at 480`);
    await picture(`${name}-480`, 480);
    await size(1200);
    same(await js(over), 0, `${name} slides sideways at 1200`);
    await picture(`${name}-1200`, 1200);
  };
  const opened = (film, step) =>
    go(
      `${film}.${step}`,
      `document.querySelector('.step')?.dataset.film === '${film}' && document.querySelector('.step').dataset.step === '${step}' && [...document.images].every((i) => i.complete)`,
    );
  /** What `framevise wait` says to the Director, without the line that names the next command. */
  const heard = async (film) => {
    const main = join(DESKTOP, "../cli/src/main.ts");
    const args = [main, "wait", "--film", join(ROOT, "work", film)];
    const { stdout } = await promisify(execFile)(BUN, args, { env: process.env, timeout: 20_000 });
    return stdout.trim().split("\n").slice(0, -1);
  };
  const box = (selector, i = 0) =>
    js(`(() => {
      const r = document.querySelectorAll(${JSON.stringify(selector)})[${i}].getBoundingClientRect();
      return { x: r.x, y: r.y, w: r.width, h: r.height };
    })()`);
  const spot = (at, x, y) => [at.x + at.w * x, at.y + at.h * y];
  const send = async (button) => {
    await js(`document.querySelector('.bar-${button}').click()`);
    await until("document.querySelector('#said')", "the answer sent");
  };

  await make("words");
  await until("document.querySelector('[data-part=bar]')?.dataset.engine === 'online'", "online");

  // Intent: a pick by its number, a note on another answer, and words.
  await opened("words", "intent");
  const writing = "document.activeElement.matches('.bar-text')";
  await key("3", "3");
  await js("document.querySelector('.bar-write').click()");
  await until(writing, "the bar on his pick");
  await type("The lit window should be in every reading, “always”.");
  await key("Enter");
  await key("2", "2");
  await js("document.querySelector('.bar-write').click()");
  await js("document.querySelector('button.bar-on').click()");
  await type("The dough, and the baker has the last word.");
  await key("Escape");
  await send("yes");
  same(
    await heard("words"),
    [
      "Intent: yes, in the app.",
      "The user picked dough: The dough",
      "The user's words: The dough, and the baker has the last word.",
      "Note on street: The street: The lit window should be in every reading, “always”.",
    ],
    "Intent, as the Director hears it",
  );

  // The plan: the row he presses in the app is the row that the Director is told.
  await opened("table", "plan");
  await js("document.querySelector('#row-4 .plan-cell p').click()");
  await until(writing, "the bar on row 4");
  await type("Leave the light on.");
  await key("Enter");
  same(
    await js("document.querySelector('#row-4').textContent.includes('It sleeps')"),
    true,
    "row 4",
  );
  await send("change");
  same(
    await heard("table"),
    ["Film Plan: change this, in the app.", "Note on row 4 (It sleeps): Leave the light on."],
    "a note on a row, as the Director hears it",
  );
  // The words of a row do not come through the head of the table when it scrolls.
  for (const top of [340, 372, 430]) {
    await js(`scrollTo(0, ${top})`);
    const through = await js(`(() => {
      const { left, right, top, bottom } = document.querySelector('.plan-head').getBoundingClientRect();
      const under = [];
      for (let x = left + 4; x < right - 4; x += 40) {
        for (const y of [top + 2, (top + bottom) / 2, bottom - 2]) {
          if (!document.elementFromPoint(x, y)?.closest('.plan-head')) under.push([x, y]);
        }
      }
      return under;
    })()`);
    same(through, [], "what is seen through the head of the plan");
  }
  await picture("plan-scrolled-1200", 1200);

  // Three looks as pictures: a place on one, without a second.
  await make("looks");
  await opened("looks", "looks");
  await both("looks");
  const still = await box(".frame");
  await drag(spot(still, 0.25, 0.25), spot(still, 0.5, 0.75));
  await until("document.activeElement.matches('.bar-text')", "a note beside the place");
  await type("More flour in this light.");
  await key("Enter");
  await expect("!document.querySelector('.track-play')", "no player for pictures");
  // A place is no pick: he takes one by its number.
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
};
