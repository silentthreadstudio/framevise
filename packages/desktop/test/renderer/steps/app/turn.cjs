/**
 * What the Mac tells him in the built app, over the real engine: once for each round and question,
 * and a press on it opens the step without losing what he was writing.
 */
const { join } = require("node:path");
const lib = require("../../screening/app/lib.cjs");
const run = require("../../electron-films.cjs");
const notes = require("../../kept-notes.cjs");
const hand = require("./hand.cjs");

const { ROOT } = process.env;
const { shown } = notes;

module.exports = async ({ app, win }) => {
  const { js, until, go, pause } = lib({ app, win });
  const { key, type, press } = await hand(win());
  const make = (what) => run(join(__dirname, "real-films.ts"), what, ROOT);
  const told = async (count, what) => {
    console.log(`STEP told ${what}`);
    const end = Date.now() + 25_000;
    while (shown.length < count && Date.now() < end) await pause(50);
    // One too many comes at once too. A slow machine can only pass here.
    await pause(700);
    const lines = shown.map(({ title, body }) => `${title}: ${body}`);
    if (shown.length !== count) throw new Error(`${what}: ${JSON.stringify(lines)}`);
    return lines.at(-1);
  };
  const same = (seen, wanted) => {
    if (seen !== wanted) throw new Error(`told "${seen}", not "${wanted}"`);
  };
  const on = (film) =>
    `document.querySelector('.step')?.dataset.film === '${film}' && location.hash === '#gate/${film}.intent'`;

  await until("document.querySelector('[data-part=bar]')?.dataset.engine === 'offline'", "alone");
  await make("turn-first");
  const first = await told(1, "the first round");
  if (!/^\S.*: Intent is ready\. It’s your turn\.$/.test(first)) throw new Error(first);
  await make("turn-same");
  await told(1, "nothing for the same round");
  await make("turn-says");
  await told(1, "nothing for what is only said");
  await make("turn-second");
  same(await told(2, "the second round"), first);
  await make("turn-asks");
  const asked = await told(3, "a question");
  if (!asked.endsWith(": The Director has a question. It’s your turn.")) throw new Error(asked);

  // He writes on this film while the other one comes to wait.
  await go("turn.intent", on("turn"));
  await until("[...document.images].every((i) => i.complete)", "its pictures");
  await press(".box-write");
  await until("document.activeElement.matches('.bar-text')", "the field");
  await type("More of the street");
  await make("turn-other");
  await told(4, "the other film");
  await until(on("turn"), "nothing moved under his hands");
  shown[3].emit("click");
  await until(on("other"), "the press opened the other film's step");
  shown[2].emit("click");
  await until(on("turn"), "and the question's");
  const field = "document.querySelector('.bar-text')";
  if (!(await js(`!!${field}`))) await press(".box-write");
  await until(`${field}?.value === 'More of the street'`, "his words are still there");
  await key("Escape");

  // A window that opens later tells nothing of what waited before.
  await win().webContents.reload();
  await until("document.querySelector('[data-part=bar]')?.dataset.engine === 'online'", "online");
  await told(4, "nothing after a reload");
  if (notes.asked === 0) throw new Error("macOS was never made to ask");
};
