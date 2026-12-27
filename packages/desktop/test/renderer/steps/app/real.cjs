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
/** The blocks along a clip's foot that say its picture's number (clips.ts). */
const BITS = 12;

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
  const { key, type, drag, press } = await hand(win(), pause);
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
      `document.querySelector('.step')?.dataset.film === '${film}' && document.querySelector('.step').dataset.step === '${step}' && [...document.images].every((i) => i.complete) && (!document.querySelector('.watch video') || document.querySelector('.deck .play:not(:disabled)'))`,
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
  await key("1", "1");
  const still = await box(".frame");
  await drag(spot(still, 0.25, 0.25), spot(still, 0.5, 0.75));
  await until("document.activeElement.matches('.bar-text')", "a note beside the place");
  await type("More flour in this light.");
  await key("Enter");
  await expect("!document.querySelector('.deck')", "no player for pictures");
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

  // The big moment: two clips of 30 and 60 pictures a second, played as one.
  await make("moment");
  await opened("hours", "moment");
  await both("moment");
  const sound = "[...document.querySelectorAll('.watch video')].map((v) => !v.muted)";
  same(await js(sound), [true, false], "one is heard");
  await press(...spot(await box(".frame"), 0.5, 0.2));
  await until(
    "[...document.querySelectorAll('.watch video')].every((v) => v.currentTime > 1)",
    "both play",
  );
  const apart = [];
  for (let i = 0; i < 20; i++) {
    apart.push(
      await js(
        "(() => { const [a, b] = document.querySelectorAll('.watch video'); return Math.abs(a.currentTime - b.currentTime); })()",
      ),
    );
    await pause(40);
  }
  const worst = Math.round(Math.max(...apart) * 1000);
  console.log(`APART ${worst} ms at most while both play`);
  if (worst > 40) throw new Error(`the clips run ${worst} ms apart`);
  await js("document.querySelectorAll('.clip-sound')[1].click()");
  same(await js(sound), [false, true], "the other is heard");
  await key(" ", " ");
  const still2 =
    "(() => { const r = document.querySelector('.readout'); return r?.dataset.frame && [...document.querySelectorAll('.watch video')].every((v) => v.paused && !v.seeking); })()";
  await until(still2, "both stopped");
  await pause(200);
  const at = Number(await js("document.querySelector('.readout').dataset.frame"));
  same(await numbers(), [Math.floor(at / 2), at], "both on the same second");
  // To an exact picture, by keys: the start, and 2 seconds and 6 pictures on.
  await key("Home");
  await key("ArrowRight", undefined, true);
  await key("ArrowRight", undefined, true);
  for (let i = 0; i < 6; i++) await key("ArrowRight");
  await until("document.querySelector('.readout').dataset.frame === '126'", "on picture 126");
  same(await numbers(), [63, 126], "the pictures themselves");

  // Pressing on a playing clip holds the picture he saw; the drag from there marks the place.
  const clip = await box(".frame", 1);
  await drag(spot(clip, 0.25, 0.25), spot(clip, 0.5, 0.5));
  await until("document.activeElement.matches('.bar-text')", "a note beside the place");
  await type("The light should start lower, here.");
  await picture("moment-mark-1200", 1200);
  await key("Enter");
  await until("document.activeElement.matches('.watch')", "the keys are the player's again");
  await key("1", "1");
  await key("Home");
  await key("ArrowRight", undefined, true);
  await key("T", "T");
  await type("oo still.");
  // Without the mouse: a place, moved to the right by an arrow key.
  await js("document.querySelector('.bar-place').focus()");
  await key("Enter");
  await key("ArrowRight");
  await picture("moment-keyboard-1200", 1200);
  await js("document.querySelector('.bar-text').focus()");
  await key("Enter");
  await until("document.activeElement.matches('.watch')", "the keys are the player's again");
  await both("moment-noted");
  await key("0", "0");
  await until("document.querySelectorAll('.choice[data-now]').length === 1", "one alone");
  await both("moment-large");
  await key("Escape");
  await js("document.querySelector('.bar-write').click()");
  await js("document.querySelector('button.bar-on').click()");
  await js("document.querySelector('button.bar-on').click()");
  await type("The first one, with the light of the second.");
  await key("Enter");
  await send("yes");
  await both("moment-sent");
  same(
    await heard("hours"),
    [
      "Big moment: yes, in the app.",
      "The user picked cut: At once",
      "The user's words: The first one, with the light of the second.",
      "Note on slow: Like a sunrise, at second 2.1, at the place 320, 180, 320 wide and 180 high, in pixels of the picture: The light should start lower, here.",
      "Note on cut: At once, at second 1, at the place 480, 252, 384 wide and 216 high, in pixels of the picture: Too still.",
    ],
    "the big moment, as the Director hears it",
  );

  // Upright and square clips; a yes to the first settles the look and the big moment.
  await make("tall");
  await make("square");
  await opened("square", "looks");
  await both("square");
  await opened("tall", "looks");
  await both("tall");
  await key("2", "2");
  await expect(
    "document.querySelector('.bar-yes').title === 'Yes settles the look and the big moment. The film comes next.'",
    "what a yes does",
  );
  await key("0", "0");
  await until("document.querySelectorAll('.choice[data-now]').length === 1", "one alone");
  await both("tall-large");
  await send("yes");
  await until(
    "[...document.querySelectorAll('.approvals [aria-label], .bar *')].length > 0",
    "the steps in the bar",
  );
  same((await heard("tall"))[1], "The user picked cold: Four in the morning", "the look picked");

  // The film: round 1 in the place of round 2 on the same picture, a note on it, and yes.
  await make("film");
  await opened("whole", "cut");
  await until("document.querySelector('.film-strip')?.hasAttribute('data-drawn')", "its pictures");
  await both("film");
  await key("Home");
  for (let i = 0; i < 8; i++) await key("ArrowRight", undefined, true);
  await key("ArrowRight");
  await key("ArrowRight");
  await until("document.querySelector('.readout').dataset.frame === '242'", "on picture 242");
  await key("0", "0");
  await until("document.querySelectorAll('.watch video').length === 2", "round 1 beside it");
  await until("document.querySelector('.deck .play:not(:disabled)')", "round 1 read");
  await until("document.querySelector('.readout').dataset.frame === '242'", "still on picture 242");
  await pause(300);
  same(await numbers(), [242, 242], "both rounds on the same picture");
  // Round 1 is lit at once and round 2 slowly: at this picture the glass says which one is seen.
  const glass = async () => {
    const { x, y, w, h } = await box(".film-frame[data-now] .frame");
    const rect = { x: Math.round(x + w * 0.34), y: Math.round(y + h * 0.35), width: 8, height: 8 };
    await win().webContents.capturePage();
    await pause(200);
    return (await win().webContents.capturePage(rect)).toBitmap()[2] > 120 ? "lit" : "dark";
  };
  same(await glass(), "lit", "round 1 is what is seen");
  await both("film-round-1");
  await key("0", "0");
  await pause(200);
  same(await glass(), "dark", "round 2 is what is seen again");
  const film = await box(".film-frame[data-now] .frame");
  await drag(spot(film, 0.5, 0.25), spot(film, 0.75, 0.5));
  await until("document.activeElement.matches('.bar-text')", "a note on the film");
  await type("Warmer, less white.");
  await both("film-mark");
  await key("Enter");
  await both("film-noted");
  await send("change");
  same(
    // "Note on at second": a note on the film itself names no part of it.
    (await heard("whole")).map((line) => line.replace("Note on at", "Note at")),
    [
      "Film: change this, in the app.",
      "Note at second 8.067, at the place 960, 270, 480 wide and 270 high, in pixels of the picture: Warmer, less white.",
    ],
    "the film, as the Director hears it",
  );
  await both("film-sent");

  // A second version, in the list beside the first.
  await make("versions");
  await opened("post", "cut");
  await both("film-tall");
  await send("yes");
  same(await heard("post"), ["Film: yes, in the app."], "the last yes");
  await both("film-finished");

  // After the last yes he still marks a place, and only a change can be sent.
  await until(
    "!document.querySelector('.bar-yes') && document.querySelector('.bar-write')",
    "a change, and no second yes",
  );
  const finished = await box(".film-frame[data-now] .frame");
  await key("ArrowRight", undefined, true);
  await drag(spot(finished, 0.25, 0.25), spot(finished, 0.75, 0.5));
  await until("document.activeElement.matches('.bar-text')", "a note after the yes");
  await type("One more thing: this is too dark.");
  await key("Enter");
  await expect("!document.querySelector('.bar-yes')", "still no second yes");
  await both("film-reopen");
  await js("document.querySelector('.bar-change').click()");
  await until(
    "document.querySelector('#said')?.textContent.includes('You asked for a change')",
    "the change sent",
  );
  same(
    (await heard("post")).map((line) => line.replace("Note on at", "Note at")),
    [
      "Film: change this, in the app.",
      "Note at second 1, at the place 270, 480, 540 wide and 480 high, in pixels of the picture: One more thing: this is too dark.",
    ],
    "a change to a finished film, as the Director hears it",
  );
  await make("finish");
  await until("document.querySelector('.bar-yes')", "the new round can have its yes");
  await send("yes");
  await make("second-version");
  await js("document.querySelector('.films-button').click()");
  await until("document.body.innerText.includes('Version 2 of Bread, the post')", "the version");
  same(
    await js(
      "(() => { const names = [...document.querySelectorAll('.film-row h2')].map((e) => e.textContent); const i = names.indexOf('Bread, the post'); return names.slice(i, i + 2); })()",
    ),
    ["Bread, the post", "Version 2 of Bread, the post"],
    "the second version right after the first",
  );
  await both("versions");
};
