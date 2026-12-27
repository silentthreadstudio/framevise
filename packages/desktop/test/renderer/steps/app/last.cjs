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
/** The blocks along a clip's foot that say its picture's number (clips.ts). */
const BITS = 12;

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
  const { key, type, drag, press, tabTo, allInReach, home } = await hand(win(), pause);
  await home();
  const both = async (name) => {
    for (const width of [1000, 1440]) {
      win().setContentSize(width, HEIGHTS[width]);
      await until(`innerWidth === ${width}`, `${width} wide`);
      await pause(250);
      const over = "document.documentElement.scrollWidth - document.documentElement.clientWidth";
      same(await js(over), 0, `${name} slides sideways at ${width}`);
      await allInReach(name);
      await shot(`${name}-${width}`, width, HEIGHTS[width]);
    }
    await home();
    await allInReach(name);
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
  const text = (selector) =>
    js(`document.querySelector(${JSON.stringify(selector)}).textContent.trim()`);
  const send = async (button) => {
    await press(`.bar-${button}`);
    await until("document.querySelector('#said')", "the answer sent");
  };
  /** The numbers of the pictures that are on screen, read from the pictures themselves. */
  const numbers = () =>
    js(`[...document.querySelectorAll('.frame video')].map((video) => {
      const canvas = document.createElement('canvas');
      canvas.width = video.videoWidth;
      canvas.height = video.videoHeight;
      const context = canvas.getContext('2d');
      context.drawImage(video, 0, 0);
      const block = Math.floor(canvas.width / 2 / ${BITS}) * 2;
      let n = 0;
      for (let bit = 0; bit < ${BITS}; bit++) {
        const at = context.getImageData(block * (bit + 0.5), canvas.height - 5, 1, 1).data;
        if (at[0] > 128) n += 2 ** bit;
      }
      return n;
    })`);
  /** How far apart the first and the last clip are while they play, in ms: at most, and in the middle. */
  const apart = async (what, times = 60) => {
    const seen = [];
    for (let i = 0; i < times; i++) {
      seen.push(
        await js(
          "(() => { const all = [...document.querySelectorAll('.watch video')].map((v) => v.currentTime); return Math.max(...all) - Math.min(...all); })()",
        ),
      );
      await pause(25);
    }
    seen.sort((a, b) => a - b);
    const ms = (n) => Math.round(n * 1000);
    console.log(`APART ${what}: ${ms(seen.at(-1))} ms at most, ${ms(seen[times / 2])} ms mostly`);
    if (seen.at(-1) > 0.05) throw new Error(`${what}: ${ms(seen.at(-1))} ms apart`);
  };
  const stopped = () =>
    until(
      "document.querySelector('.track-now')?.dataset.frame && [...document.querySelectorAll('.watch video')].every((v) => v.paused && !v.seeking)",
      "all stopped",
    );
  const frame = (n) =>
    until(`document.querySelector('.track-now').dataset.frame === '${n}'`, `on picture ${n}`);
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
    await press(".looks .frame", { nth: 1, at: [0.5, 0.3] });
    await until("document.querySelectorAll('.looks > li')[1].matches('[data-picked]')", "picked");
    await expect(
      "[...document.querySelectorAll('.watch video')].every((v) => !v.paused)",
      "they go on",
    );
    await key(" ", " ");
    await both("look-tall-picked");
    await press(".look-large", { nth: 1 });
    await until("document.querySelector('.looks[data-large]')", "one large");
    await pause(300);
    await both("look-tall-large");
    await press(".look-keys button", { nth: 1 });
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
    await press(".look-large", { nth: 1 });
    await pause(300);
    await both("look-wide-large");
    // Without colours and letters their places are not there.
    await make("tall");
    await opened("tall", "looks");
    await both("look-plain");
  };

  parts.moment = async () => {
    // Two clips of 30 and 60 pictures a second, played as one.
    await make("moment");
    await opened("hours", "moment");
    await both("moment");
    const sound = "[...document.querySelectorAll('.watch video')].map((v) => !v.muted)";
    same(await js(sound), [true, false], "one is heard");
    await key(" ", " ");
    await until(
      "[...document.querySelectorAll('.watch video')].every((v) => v.currentTime > 0.3)",
      "both play",
    );
    await apart("two clips from the start");
    await press(".hear", { nth: 1 });
    same(await js(sound), [false, true], "the other is heard");
    await expect("!document.querySelector('.version[aria-pressed=true]')", "to hear is no pick");
    // The one he picks is the one he hears, by a key, on the picture and in the list.
    await key("1", "1");
    same(await js(sound), [true, false], "a key picks, and is heard");
    await press(".frame", { nth: 1, at: [0.5, 0.2] });
    same(await js(sound), [false, true], "a press on the picture picks, and is heard");
    await press(".hear");
    same(await js(sound), [true, false], "the other is heard alone");
    await expect(
      "document.querySelectorAll('.version')[1].getAttribute('aria-pressed') === 'true'",
      "the pick stays",
    );
    await press(".version", { nth: 1 });
    same(await js(sound), [false, true], "his pick again, and it is heard");
    // A press on the line of time jumps to its second.
    const now = "Number(document.querySelector('.track-now').dataset.frame)";
    await drag(".track .tl-lane .tl-track", [0.8, 0.5], [0.8, 0.5]);
    await until(`${now} > 0`, "a press on the line jumps");
    const there = Number(await js(now));
    await drag(".track .tl-lane .tl-track", [0.3, 0.5], [0.3, 0.5]);
    await until(`${now} > 0 && ${now} < ${there}`, "and back");
    // A jump holds them all on its picture; from there they go on together.
    await key("Home");
    await key("ArrowRight", undefined, true);
    await frame(60);
    await key(" ", " ");
    await until(
      "[...document.querySelectorAll('.watch video')].every((v) => !v.paused && !v.seeking && v.currentTime > 1.1)",
      "both play again",
    );
    await apart("two clips after a jump");
    await key(" ", " ");
    await stopped();
    await pause(200);
    const at = Number(await js("document.querySelector('.track-now').dataset.frame"));
    same(await numbers(), [Math.floor(at / 2), at], "both on the same second");
    // To an exact picture, by keys: the start, and 2 seconds and 6 pictures on.
    await key("Home");
    await key("ArrowRight", undefined, true);
    await key("ArrowRight", undefined, true);
    for (let i = 0; i < 6; i++) await key("ArrowRight");
    await frame(126);
    same(await numbers(), [63, 126], "the pictures themselves");
    // A drag marks the place, on the picture he saw.
    await drag(".frame", [0.25, 0.25], [0.5, 0.5], { nth: 1 });
    await until("document.activeElement.matches('.bar-text')", "a note beside the place");
    await type("The light should start lower, here.");
    await both("moment-mark");
    await key("Enter");
    await until("document.activeElement.matches('.watch')", "the keys are the player's again");
    await key("1", "1");
    await key("Home");
    await key("ArrowRight", undefined, true);
    await key("T", "T");
    await type("oo still.");
    // Without the mouse: a place, moved to the right by an arrow key.
    await tabTo(".bar-place");
    await key("Enter");
    await key("ArrowRight");
    await tabTo(".bar-text", true);
    await key("Enter");
    await until("document.activeElement.matches('.watch')", "the keys are the player's again");
    await both("moment-noted");
    await send("yes");
    same(
      await heard("hours"),
      [
        "Big moment: yes, in the app.",
        "The user picked cut: At once",
        "Note on slow: Like a sunrise, at second 2.1, at the place 320, 180, 320 wide and 180 high, in pixels of the picture: The light should start lower, here.",
        "Note on cut: At once, at second 1, at the place 480, 252, 384 wide and 216 high, in pixels of the picture: Too still.",
      ],
      "the big moment, as the Director hears it",
    );
    // One version, upright: nothing to pick, and a press plays it.
    await make("moment-one");
    await opened("moment-one", "moment");
    await both("moment-one");
    await press(".frame", { at: [0.5, 0.2] });
    await until("!document.querySelector('.watch video').paused", "a press plays it");
    await press(".frame", { at: [0.5, 0.2] });
    await until("document.querySelector('.watch video').paused", "a press stops it");
    await send("yes");
    same((await heard("moment-one"))[0], "Big moment: yes, in the app.", "one version, and yes");
  };

  /** The film's small pictures fill the line of time from end to end, one beside the other. */
  const filled = async () => {
    await until("document.querySelector('.film-strip')?.hasAttribute('data-drawn')", "its strip");
    const gaps = `(() => {
      const c = document.querySelector('.film-strip canvas');
      const { data } = c.getContext('2d').getImageData(0, Math.floor(c.height / 2), c.width, 1);
      return Array.from({ length: c.width }, (_, x) => x).filter((x) => data[x * 4 + 3] < 250).length;
    })()`;
    same(await js(gaps), 0, "no gap in the strip");
  };

  parts.film = async () => {
    await make("versions");
    await opened("post", "cut");
    await filled();
    await both("film-first");
    // With a note, even a half-written one, the film cannot be ended by accident.
    await key("ArrowRight", undefined, true);
    await drag(".frame", [0.25, 0.25], [0.75, 0.5]);
    await until("document.activeElement.matches('.bar-text')", "a note on the film");
    await type("Too dark.");
    await expect("!document.querySelector('.bar-yes')", "no yes while he writes");
    await key("Enter");
    same(await text(".bar-change"), "Make this change", "one note, one button");
    await key("ArrowRight", undefined, true);
    await key("T", "T");
    await type("oo still.");
    await key("Enter");
    same(await text(".bar-change"), "Make these 2 changes", "two notes, one button");
    await expect("!document.querySelector('.bar-yes')", "no yes with notes");
    await both("film-noted");
    await send("change");
    same((await heard("post"))[0], "Film: change this, in the app.", "the changes of the film");
    // While it is made again he sees the round he wrote on.
    await until(
      "document.body.innerText.includes('Your film is being made')",
      "his answer is there",
    );
    await until("document.querySelector('.track-play:not(:disabled)')", "his last round");
    await make("called-back");
    const busy =
      "document.querySelector('.side-work')?.textContent.includes('Lighter, and quieter')";
    await until(busy, "the helper that was called back");
    await both("film-again");
    // Once it is sure that nobody works, the page and the bar say so together.
    await make("helper-stops");
    await until(
      "document.body.innerText.includes('Nobody works on your film now') && document.querySelector('.bar-title').textContent.includes('Go on in the chat')",
      "nobody works, in both places",
    );

    await make("film-square");
    await opened("square-post", "cut");
    await filled();
    await both("film-square");

    // Two rounds: a thing he asked for plays at its second in both.
    await make("film");
    await opened("whole", "cut");
    await filled();
    await both("film-second");
    await press(".asked button", { nth: 1 });
    await until(
      "document.querySelectorAll('.watch video').length === 2 && [...document.querySelectorAll('.watch video')].every((v) => !v.paused && !v.seeking && v.currentTime >= 8.1)",
      "both rounds play from there",
    );
    await apart("two rounds, asked for", 50);
    await key(" ", " ");
    await stopped();
    await pause(200);
    const at = Number(await js("document.querySelector('.track-now').dataset.frame"));
    same(await numbers(), [at, at], "both rounds on the same picture");
    await both("film-both");
    await key("0", "0");
    await until("document.querySelectorAll('.looks > li:not([hidden])').length === 1", "one round");
    await expect(
      `document.querySelector('.track-now').dataset.frame === '${at}'`,
      "the same second",
    );
    await both("film-round");
    await drag(".looks > li:not([hidden]) .frame", [0.5, 0.25], [0.75, 0.5]);
    await until("document.activeElement.matches('.bar-text')", "a note on this round");
    await type("Warmer, less white.");
    await key("Enter");
    await send("change");
    same((await heard("whole"))[0], "Film: change this, in the app.", "a change of round 2");

    // The third round has its yes: the files stand beside the film.
    await make("film-last");
    await until("document.querySelector('.bar-yes:not(:disabled)')", "round 3");
    await send("yes");
    const files = "document.querySelectorAll('.card .card-key').length === 3";
    await until(files, "both files and the line of the song");
    await opened("whole", "cut");
    await until(files, "they stay");
    await filled();
    await both("film-done-wide");
    await make("finish");
    await opened("post", "cut");
    await send("yes");
    await until("document.querySelector('.film-room > .phone-copy .card-key')", "the phone copy");
    await until("document.querySelector('.phone-copy video').readyState >= 2", "its picture");
    await both("film-done");
    // He may still write: then only the change can be sent.
    await key("T", "T");
    await type("oo dark here.");
    await key("Enter");
    same(await text(".bar-change"), "Make this change", "one more change");
    await expect("!document.querySelector('.bar-yes')", "no second yes");

    await make("wait");
    await go(
      "wait.cut",
      "document.querySelector('.step')?.dataset.film === 'wait' && document.querySelector('progress')?.value > 0 && document.querySelector('.track-play:not(:disabled)')",
    );
    await both("film-wait");
    if (process.env.SHOTS) {
      // Known only once the speed was steady for a while.
      await pause(30_000);
      await until("document.body.innerText.includes(' left')", "the time that is left");
      await both("film-wait-left");
    }
  };

  for (const [name, walk] of Object.entries(parts)) if (!PART || PART === name) await walk();
};
