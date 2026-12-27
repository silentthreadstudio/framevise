/**
 * Look, the big moment and the film, judged in the built app over the real engine at 1440 and 1000
 * px. What the Director hears is read from `framevise wait`, word for word.
 */
const { execFile } = require("node:child_process");
const { join } = require("node:path");
const { promisify } = require("node:util");
const lib = require("../../screening/app/lib.cjs");
const run = require("../../electron-films.cjs");
const hand = require("./hand.cjs");

const { ROOT, DESKTOP, BUN, PART } = process.env;
const HEIGHTS = { 1440: 900, 1000: 720 };

module.exports = async ({ app, win }) => {
  const { js, until, expect, go, shot, pause } = lib({ app, win });
  /** The first film starts the engine, which the page then finds by itself. */
  const make = async (what) => {
    await run(join(__dirname, "real-films.ts"), what, ROOT);
    await until("document.querySelector('[data-part=bar]')?.dataset.engine === 'online'", "online");
  };
  const same = (seen, wanted, what) => {
    if (JSON.stringify(seen) !== JSON.stringify(wanted)) {
      throw new Error(`${what}: ${JSON.stringify(seen)}, not ${JSON.stringify(wanted)}`);
    }
  };
  win().webContents.on("console-message", ({ level, message }) => {
    if (level === "error") console.log(`PAGE ${message}`);
  });
  const { key, press } = await hand(win(), pause);
  const both = async (name) => {
    for (const width of [1000, 1440]) {
      win().setContentSize(width, HEIGHTS[width]);
      await until(`innerWidth === ${width}`, `${width} wide`);
      await pause(250);
      const over = "document.documentElement.scrollWidth - document.documentElement.clientWidth";
      same(await js(over), 0, `${name} slides sideways at ${width}`);
      await shot(`${name}-${width}`, width, HEIGHTS[width]);
    }
  };
  const opened = (film, step) =>
    go(
      `${film}.${step}`,
      `document.querySelector('.step')?.dataset.film === '${film}' && document.querySelector('.step').dataset.step === '${step}' && [...document.images].every((i) => i.complete) && document.querySelector('.track-play:not(:disabled)')`,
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
  const parts = {};

  parts.look = async () => {
    await make("look-tall");
    await opened("look-tall", "looks");
    await expect("document.querySelector('.bar-yes').disabled", "no yes before a pick");
    await both("look-tall");
    // A press on the second one takes it, and all go on playing.
    await key(" ", " ");
    await until(
      "[...document.querySelectorAll('.watch video')].every((v) => v.currentTime > 0.5)",
      "all play",
    );
    await press(...spot(await box(".looks .frame", 1), 0.5, 0.3));
    await until("document.querySelectorAll('.looks > li')[1].matches('[data-picked]')", "picked");
    await expect(
      "[...document.querySelectorAll('.watch video')].every((v) => !v.paused)",
      "they go on",
    );
    await key(" ", " ");
    await both("look-tall-picked");
    await js("document.querySelectorAll('.look-large')[1].click()");
    await until("document.querySelector('.looks[data-large]')", "one large");
    await pause(300);
    await both("look-tall-large");
    await js("document.querySelectorAll('.look-keys button')[1].click()");
    await expect(
      "document.querySelector('[data-picked]').dataset.answer === 'grey'",
      "what is large is what a yes takes",
    );
    await key("Escape");
    await key("1", "1");
    await send("yes");
    same(
      await heard("look-tall"),
      ["Look: yes, in the app.", "The user picked warm: Oven light"],
      "a look, as the Director hears it",
    );
    await both("look-tall-sent");
    await make("look-wide");
    await opened("look-wide", "looks");
    await key("2", "2");
    await both("look-wide");
    await js("document.querySelectorAll('.look-large')[1].click()");
    await pause(300);
    await both("look-wide-large");
    // Without colours and letters their places are not there.
    await make("tall");
    await opened("tall", "looks");
    await both("look-plain");
  };

  for (const [name, walk] of Object.entries(parts)) if (!PART || PART === name) await walk();
};
