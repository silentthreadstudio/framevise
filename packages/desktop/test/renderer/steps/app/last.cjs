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

/** The time of the step is another at each run: `clock.test.ts` holds its words. */
const timeless = (lines) =>
  lines.filter((line) => !/^(Time for |This round of changes has no limit)/.test(line));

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
      `document.querySelector('.step')?.dataset.film === '${film}' && document.querySelector('.step').dataset.step === '${step}' && [...document.images].every((i) => i.complete) && document.querySelector(':is(.player .play, .done-play button):not(:disabled)')`,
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
  /** A message is told as one, with all its words, and answers no step. */
  const wrote = (lines, words) => {
    const all = lines.join("\n");
    if (all.includes("in the app.\nThe user picked") || /: (yes|change this)/.test(all)) {
      throw new Error(`a message is no answer: ${all}`);
    }
    for (const one of words) if (!all.includes(one)) throw new Error(`${one} is not in: ${all}`);
  };
  /** What is watched has its panel open by itself where there is room; else he opens it. */
  const talking = async () => {
    if (!(await js("Boolean(document.querySelector('.side'))"))) await press(".box-write");
    await until("document.querySelector('.bar-text')", "the field");
  };
  const keys = () => js("[...document.querySelectorAll('.key')].map((k) => k.textContent)");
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
  /**
   * How far apart the first and the last clip are while they play, in ms. A busy Mac holds one back
   * for a moment, and the player brings it in step again: so one look in ten may find them further
   * apart, but never by what anybody would see as two different moments.
   */
  const apart = async (what, times = 60) => {
    const seen = [];
    for (let i = 0; i < times; i++) {
      seen.push(
        await js(
          "(() => { const all = [...document.querySelectorAll('.see-card video:not(.rest-frame)')].map((v) => v.currentTime); return Math.max(...all) - Math.min(...all); })()",
        ),
      );
      await pause(25);
    }
    seen.sort((a, b) => a - b);
    const ms = (n) => Math.round(n * 1000);
    console.log(`APART ${what}: ${ms(seen.at(-1))} ms at most, ${ms(seen[times / 2])} ms mostly`);
    const usual = seen[Math.floor(times * 0.9)];
    // Two pictures of a film with 30 in a second.
    if (usual > 0.067) throw new Error(`${what}: ${ms(usual)} ms apart`);
    if (seen.at(-1) > 0.2) throw new Error(`${what}: ${ms(seen.at(-1))} ms apart for a moment`);
  };
  const stopped = () =>
    until(
      "document.querySelector('.readout')?.dataset.frame && [...document.querySelectorAll('.see-card video:not(.rest-frame)')].every((v) => v.paused && !v.seeking)",
      "all stopped",
    );
  const frame = (n) =>
    until(`document.querySelector('.readout').dataset.frame === '${n}'`, `on picture ${n}`);
  const parts = {};

  parts.look = async () => {
    await make("look-tall");
    await opened("look-tall", "looks");
    // It plays once by itself, unheard, and is then at its start again.
    const plays = "document.documentElement.dataset.playing !== undefined";
    await until(plays, "it plays by itself");
    await expect(
      "[...document.querySelectorAll('.see-card video')].every((v) => v.muted)",
      "without a sound",
    );
    await until(
      `!(${plays}) && document.querySelector('.readout').dataset.wanted === '0'`,
      "once, and back at its start",
    );
    // The button names the one that is large; a yes takes that one.
    await expect(
      "document.querySelector('.key-yes').textContent === 'This look, A'",
      "it says which",
    );
    await both("look-tall");
    // A press on a picture stops them all and takes none; he chooses by its button or number.
    await key(" ", " ");
    await until(
      "[...document.querySelectorAll('.see-card .frame video')].every((v) => v.currentTime > 0.5)",
      "all play",
    );
    await press(".see-one[data-on] .frame", { at: [0.5, 0.3] });
    await until(
      "[...document.querySelectorAll('.see-card .frame video')].every((v) => v.paused)",
      "all stopped",
    );
    await expect(
      "document.querySelector('.key-yes').textContent === 'This look, A'",
      "a press on a video picks none",
    );
    await press(".strip-part", { nth: 1 });
    await until("document.querySelector('.key-yes').textContent === 'This look, B'", "picked");
    await both("look-tall-picked");
    await talking();
    await press('.over [aria-label^="Mix"]');
    await press('[data-mix="movement"][data-of="warm"]');
    await until("document.querySelector('.key-yes').textContent.includes('movement')", "mixed");
    await both("look-tall-mix");
    // Of the one he chose now it is no mix.
    await key("1", "1");
    await until("document.querySelector('.key-yes').textContent === 'This look, A'", "no mix");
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
    await make("tall");
    await opened("tall", "looks");
    await both("look-plain");
  };

  parts.moment = async () => {
    // Two clips of 30 and 60 pictures a second, played as one.
    await make("moment");
    await opened("hours", "moment");
    await both("moment");
    const sound =
      "[...document.querySelectorAll('.see-card video:not(.rest-frame)')].map((v) => !v.muted)";
    same(await js(sound), [true, false], "one is heard");
    await key(" ", " ");
    await until(
      "[...document.querySelectorAll('.see-card video:not(.rest-frame)')].every((v) => v.currentTime > 0.3)",
      "both play",
    );
    await apart("two clips from the start");
    // The one he takes is the one he hears: by its place in the list, and by its key.
    await press(".version-one", { nth: 1 });
    same(await js(sound), [false, true], "the other is taken, and heard");
    await key("1", "1");
    same(await js(sound), [true, false], "a key picks, and is heard");
    await expect(
      "document.querySelectorAll('.version-one')[0].getAttribute('aria-pressed') === 'true'",
      "the pick is said",
    );
    await press(".version-one", { nth: 1 });
    same(await js(sound), [false, true], "his pick again, and it is heard");
    // A press on the line of time jumps to its second.
    const now = "Number(document.querySelector('.readout').dataset.frame)";
    await drag(".tl-ruler .scrubber", [0.8, 0.5], [0.8, 0.5]);
    await until(`${now} > 0`, "a press on the line jumps");
    const there = Number(await js(now));
    await drag(".tl-ruler .scrubber", [0.3, 0.5], [0.3, 0.5]);
    await until(`${now} > 0 && ${now} < ${there}`, "and back");
    // A jump holds them all on its picture; from there they go on together.
    await key("Home");
    await key("ArrowRight", undefined, true);
    await frame(60);
    await key(" ", " ");
    await until(
      "[...document.querySelectorAll('.see-card video:not(.rest-frame)')].every((v) => !v.paused && !v.seeking && v.currentTime > 1.1)",
      "both play again",
    );
    await apart("two clips after a jump");
    await key(" ", " ");
    await stopped();
    await pause(200);
    const at = Number(await js("document.querySelector('.readout').dataset.frame"));
    same(await numbers(), [Math.floor(at / 2), at], "both on the same second");
    // To an exact picture, by keys: the start, and 2 seconds and 6 pictures on.
    await key("Home");
    await key("ArrowRight", undefined, true);
    await key("ArrowRight", undefined, true);
    for (let i = 0; i < 6; i++) await key("ArrowRight");
    await frame(126);
    same(await numbers(), [63, 126], "the pictures themselves");
    // A drag marks the place, on the picture he saw.
    await drag(".see-one[data-on] .frame", [0.25, 0.25], [0.5, 0.5]);
    await until("document.activeElement.matches('.bar-text')", "a note beside the place");
    await type("The light should start lower, here.");
    await both("moment-mark");
    await key("Enter");
    await key("Escape");
    await until("!document.querySelector('.bar-text')", "the panel has gone");
    await key("1", "1");
    await key("Home");
    await key("ArrowRight", undefined, true);
    await key("T", "T");
    await type("oo still.");
    // Without the mouse: a place, moved to the right by an arrow key.
    await tabTo(".topic-key", true);
    await key("Enter");
    await until("document.querySelector('.about-one[aria-checked=true]')", "what it is about");
    await key("ArrowDown");
    await key("Enter");
    await until("document.activeElement.matches('.frame-asks')", "the picture is next");
    await key("Enter");
    await until("document.querySelector('.mark-move')", "a place on the picture");
    await until("document.activeElement.matches('.mark-move')", "the keyboard on it");
    await key("ArrowRight");
    await tabTo(".bar-text");
    await key("Enter");
    await key("Escape");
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
    await press(".see-one[data-on] .frame", { at: [0.5, 0.2] });
    await until(
      "!document.querySelector('.see-card video:not(.rest-frame)').paused",
      "a press plays it",
    );
    await press(".see-one[data-on] .frame", { at: [0.5, 0.2] });
    await until(
      "document.querySelector('.see-card video:not(.rest-frame)').paused",
      "a press stops it",
    );
    await send("yes");
    same((await heard("moment-one"))[0], "Big moment: yes, in the app.", "one version, and yes");
  };

  parts.film = async () => {
    await make("versions");
    await opened("post", "cut");
    await both("film-first");
    // With a note, even a half-written one, the film cannot be ended by accident.
    await key("ArrowRight", undefined, true);
    await drag(".see-one[data-on] .frame", [0.25, 0.25], [0.75, 0.5]);
    await until("document.activeElement.matches('.bar-text')", "a note on the film");
    await type("Too dark.");
    await key("Enter");
    same(await keys(), ["Send 1 comment to the Director", "The film is done"], "one note");
    await key("ArrowRight", undefined, true);
    await key("T", "T");
    await type("oo still.");
    await key("Enter");
    same(await keys(), ["Send 2 comments to the Director", "The film is done"], "two notes");
    await both("film-noted");
    await send("send");
    wrote(await heard("post"), ["Too dark.", "Too still."]);
    // Nothing was answered: the round he wrote on stays, and can be watched.
    await until("document.querySelector('.player .play:not(:disabled)')", "his last round");
    await make("called-back");
    const busy = "document.querySelector('.who')?.textContent.includes('Lighter, and quieter')";
    await until(busy, "the helper that was called back");
    await both("film-again");
    // Once it is sure that nobody works, the page and the bar say so together.
    await make("helper-stops");
    await until(
      "document.querySelector('.who').textContent.includes('Nobody works on it now')",
      "nobody works",
    );

    await make("film-square");
    await opened("square-post", "cut");
    await both("film-square");

    // Two rounds: a thing he asked for plays at its second, and then in both.
    await make("film");
    await opened("whole", "cut");
    await both("film-second");
    await talking();
    await press(".see-it[aria-label^='See it at']");
    await press(".side-close");
    // It plays what is around that second and stands; from there he plays both.
    await stopped();
    await press(".rounds button:last-child");
    await until(
      "document.querySelectorAll('.see-card video:not(.rest-frame)').length === 2 && !document.querySelector('.player .play').disabled",
      "both rounds can play",
    );
    await key(" ", " ");
    await until(
      "document.querySelectorAll('.see-card video:not(.rest-frame)').length === 2 && [...document.querySelectorAll('.see-card video:not(.rest-frame)')].every((v) => !v.paused && !v.seeking && v.currentTime >= 6)",
      "both rounds play from there",
    );
    await apart("two rounds, asked for", 50);
    await press(".player .play");
    await stopped();
    await pause(200);
    const at = Number(await js("document.querySelector('.readout').dataset.frame"));
    same(await numbers(), [at, at], "both rounds on the same picture");
    await both("film-both");
    await key("0", "0");
    await until(
      "document.querySelectorAll('.see-card .see-one[data-on]').length === 1",
      "one round",
    );
    await expect(`document.querySelector('.readout').dataset.frame === '${at}'`, "the same second");
    await both("film-round");
    await drag(".see-one[data-on] .frame", [0.5, 0.25], [0.75, 0.5]);
    await until("document.activeElement.matches('.bar-text')", "a note on this round");
    await type("Warmer, less white.");
    await key("Enter");
    await send("send");
    wrote(await heard("whole"), ["Warmer, less white."]);

    // The third round has its yes: its three files stand beside the film, each with its size.
    await make("film-last");
    // It comes by itself once his hands are off the page.
    await until(
      "[...document.querySelectorAll('.rounds button')].some((b) => b.textContent === 'Round 3') && document.querySelector('.key-yes:not(:disabled)')",
      "round 3",
    );
    await send("yes");
    const files =
      "document.querySelectorAll('.export-file').length === 3 && !document.querySelector('.export-line') && document.querySelector('.export-credit')";
    await until(files, "the three files and the line of the song");
    await opened("whole", "cut");
    await until(files, "they stay");
    await both("film-done-wide");
    await make("finish");
    await opened("post", "cut");
    await send("yes");
    await until(files.split(" && ").slice(0, 2).join(" && "), "its files");
    // He can look back at what was said, and one press leads to the files again.
    await press(".box-write");
    await press(".done-export");
    await until("document.querySelector('.export-go')", "the files again");
    await both("film-done");
    // He may still write: then only the change can be sent.
    await key("T", "T");
    await type("oo dark here.");
    await key("Enter");
    same(await keys(), ["Send 1 comment to the Director"], "one more change, no second yes");

    // A film that is being made. A virtual Mac has no video chip that makes one.
    const { stdout } = await promisify(execFile)("sysctl", ["-n", "kern.hv_vmm_present"]);
    if (stdout.trim() === "1") return;
    await make("wait");
    await go(
      "wait.cut",
      "document.querySelector('.step')?.dataset.film === 'wait' && document.querySelector('progress')?.value > 0 && document.querySelector('.crew-stage .crew')",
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
