/**
 * A new round of the film arrives while the one before is open, in the built app over the real
 * engine: it comes by itself where he rests, waits where he plays or writes, and is found where the
 * engine's word of it was missed. The strip at the top keeps its height all the while.
 */
const { join } = require("node:path");
const lib = require("../../screening/app/lib.cjs");
const run = require("../../electron-films.cjs");
const hand = require("./hand.cjs");

const { ROOT } = process.env;
/** Longer than he has his hands on the page after a press (use-pen.ts). */
const REST_MS = 6_500;

/** The page's stream of events, which stays open and is not heard while `deaf` is set. */
const DEAF = `(() => {
  const Own = window.EventSource;
  window.EventSource = class extends Own {
    set onmessage(hear) { super.onmessage = (event) => { if (!window.deaf) hear(event); }; }
  };
})()`;

module.exports = async ({ app, win }) => {
  const { js, until, expect, go, shot, pause } = lib({ app, win });
  const make = (what) => run(join(__dirname, "real-films.ts"), what, ROOT);
  const { type, press, selectAll, key, home } = await hand(win(), pause);
  const tools = win().webContents.debugger;
  await tools.sendCommand("Page.enable");
  await tools.sendCommand("Page.addScriptToEvaluateOnNewDocument", { source: DEAF });
  await win().webContents.reload();
  await home();

  // The engine's `rev` ends with the round.
  const shows = (round) =>
    `/rev=[\\d.]+\\.${round}$/.test(document.querySelector('.see-one[data-on] video')?.src) && document.querySelector('.player .play:not(:disabled)')`;
  const at = (second) => `document.querySelector('.readout')?.textContent.startsWith('${second}')`;
  const line =
    "document.querySelector('.box-arrived')?.textContent === 'The new version is here.See it'";
  const strip = () =>
    js(
      "JSON.stringify(['.bar', '.steps-strip', '.steps-strip [data-here] .step-face'].map((one) => document.querySelector(one).getBoundingClientRect().height))",
    );

  await make("next-first");
  await until("document.querySelector('[data-part=bar]')?.dataset.engine === 'online'", "online");
  await go("next.cut", shows(1));

  // At rest it comes by itself, on the second that he had asked about.
  await make("next-note");
  await pause(REST_MS);
  await make("next");
  await until(`${shows(2)} && ${at("0:08.1")}`, "the second round, on the second that changed");

  // While he plays, it is said, and the picture is his.
  const rests = await strip();
  await press(".player .play");
  await until("document.documentElement.dataset.playing !== undefined", "it plays");
  await make("next");
  await until(line, "said while it plays");
  await expect(`${shows(2)} && document.documentElement.dataset.playing !== undefined`, "his film");
  await expect("document.querySelector('.key-yes').disabled", "no yes to an older round");
  const plays = await strip();
  if (plays !== rests) throw new Error(`the strip is ${plays} while it plays, not ${rests}`);
  await shot("again-playing", 1440, 900);
  await until(shows(3), "the third round, once he is done");

  // With words in the field it waits for his press, and they stay.
  await press(".bar-text");
  await type("Slower here");
  await make("next");
  await until(line, "said while he writes");
  await pause(REST_MS);
  await expect(shows(3), "nothing moved under his words");
  await shot("again-words", 1440, 900);
  await press(".box-arrived .box-see");
  await until(shows(4), "the fourth round, on his press");
  await expect("document.querySelector('.bar-text').value.endsWith('Slower here')", "his words");
  await press(".bar-text");
  await selectAll();
  await key("Backspace");

  // Nobody heard of the next one: it is found all the same.
  await pause(REST_MS);
  await js("window.deaf = true");
  await make("next");
  await until(shows(5), "the fifth round, though its event was missed");
  // He sends it back, and looks at the round before while the next one is made.
  await make("next-back");
  await until("document.querySelector('.seconds-ready, .see-title')", "it is being made");
  await make("next");
  await until(shows(6), "the sixth round, in the place of the wait");

  // The same on the other two that are watched: at rest it comes, and never over his words.
  for (const [first, again, gate] of [
    ["look-wide", "look-next", "look-wide.looks"],
    ["moment", "moment-next", "hours.moment"],
  ]) {
    await make(first);
    await go(gate, shows(1));
    await pause(REST_MS);
    await make(again);
    await until(shows(2), `${gate}, its second round`);
    await press(".bar-text");
    await type("Slower here");
    await make(again);
    await until(line, `${gate}, said while he writes`);
    await pause(REST_MS);
    await expect(shows(2), "nothing moved under his words");
    await press(".box-arrived .box-see");
    await until(shows(3), `${gate}, on his press`);
    await expect("document.querySelector('.bar-text').value.endsWith('Slower here')", "his words");
  }
};
