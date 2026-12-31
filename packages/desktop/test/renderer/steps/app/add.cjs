/**
 * Comments are added first and sent with one key, in the built app over the real engine: on Explore,
 * Film Plan, Look and Film. What arrived is read from the engine's own answer.
 */
const { readFileSync } = require("node:fs");
const { join } = require("node:path");
const lib = require("../../screening/app/lib.cjs");
const run = require("../../electron-films.cjs");
const hand = require("./hand.cjs");

const { ROOT } = process.env;
const HEIGHTS = { 1440: 900, 1000: 720 };

module.exports = async ({ app, win }) => {
  const { js, until, go, shot, pause } = lib({ app, win });
  const make = (what) => run(join(__dirname, "real-films.ts"), what, ROOT);
  const { key, type, press, selectAll, home } = await hand(win(), pause);
  const same = (seen, wanted, what) => {
    if (JSON.stringify(seen) !== JSON.stringify(wanted)) {
      throw new Error(`${what}: ${JSON.stringify(seen)}, not ${JSON.stringify(wanted)}`);
    }
  };
  await home();
  const both = async (name) => {
    for (const width of [1000, 1440]) await shot(`${name}-${width}`, width, HEIGHTS[width]);
    await home();
  };
  /** What the engine has of him, with the message that each came in. */
  const arrived = async (film) => {
    const own = join(ROOT, "home");
    const { page } = JSON.parse(readFileSync(join(own, "engine.lock"), "utf8"));
    const token = readFileSync(join(own, "page.token"), "utf8").trim();
    const reply = await fetch(`http://127.0.0.1:${page}/room/v0/films/${film}?token=${token}`);
    return (await reply.json()).notes.map(({ text, message }) => ({ text, message }));
  };
  const keys = () =>
    js("[...document.querySelectorAll('.side-foot .key')].map((k) => k.textContent)");
  const waiting = "document.querySelectorAll('.side li[data-state=unsent]')";
  const field = "document.querySelector('.bar-text')";
  const write = async (text) => {
    if (!(await js(`Boolean(${field})`))) await press(".box-write");
    await press(".bar-text");
    await type(text);
  };

  const about = () => js("document.querySelector('.topic-key b')?.textContent");
  const LONG = "The words sit too far left and leave before one has read them. ".repeat(12).trim();
  /** On the film that is open: where words go that he has not begun, and what is seen of many. */
  const follows = async () => {
    await press(".topic-key");
    await press(".topic-list .about-one");
    await until(`${field}.value === '' && document.activeElement === ${field}`, "about all of it");
    same(await about(), "The whole film", "as he chose");
    await js("document.activeElement.blur()");
    await key("ArrowRight", undefined, true);
    await type("Slower");
    same(await about(), "This moment, 0:01", "his words follow him to a second");
    await selectAll();
    await type(LONG);
    await key("Enter");
    const more = "document.querySelector('.mine-more')";
    const tall = "document.querySelector('.mine-text[data-short]')?.clientHeight";
    await until(`${more}?.textContent === 'Show all'`, "many words are folded");
    const short = await js(tall);
    await press(".mine-more");
    await until(
      `${more}.textContent === 'Show less' && ${more}.previousSibling.clientHeight > ${short}`,
      "and are all there with one press",
    );
    const under =
      "((at) => at.scrollHeight - at.scrollTop - at.clientHeight)(document.querySelector('.side-thread'))";
    if (!((await js(under)) > 100)) throw new Error("the words he opened went out of sight");
    await press(".mine-more");
    await until(`${under} < 2`, "folded again, the newest is in sight");
  };

  const walk = async (film, step) => {
    const at = `document.querySelector('.step')?.dataset.film === '${film}' && document.querySelector('.step').dataset.step === '${step}' && document.querySelector('.key')`;
    await go(`${film}.${step}`, at);
    await write("The words sit too far left");
    same(await keys(), ["Add comment", "Send now"], "while he writes");
    if (step === "cut")
      same(await about(), "The whole film", "before he played or marked anything");
    await key("Enter");
    await until(`${waiting}.length === 1`, "added with Enter");
    await write("Another hat");
    await both(`${step}-writes`);
    await press(".key-add");
    await until(`${waiting}.length === 2 && document.activeElement === ${field}`, "with the key");
    await type("Too loud here");
    await key("Enter");
    await until(`${waiting}.length === 3`, "three wait");
    if (step === "looks") {
      const on = "[...document.querySelectorAll('.side .mine-where b')].map((b) => b.textContent)";
      const look = " on “Oven light”";
      same(await js(on), [`1,${look}`, `2,${look}`, `3,${look}`], "all on the look he sees");
    }
    same((await keys())[0], "Send 3 comments to the Director", "one key for all");
    same(await arrived(film), [], "nothing is sent yet");
    await both(`${step}-waits`);

    await press(".side li[data-state=unsent] .mine-keys button");
    await selectAll();
    await type("The words sit too far right");
    await key("Enter");
    await press(".side li[data-state=unsent] .mine-keys button:last-child", { nth: 1 });
    await until(`${waiting}.length === 2`, "one changed, one deleted");

    // They are said on the closed box, and are there after another page and a new start.
    await key("Escape");
    const line = "document.querySelector('.box')?.textContent.includes('2 comments not sent yet')";
    await until(line, "said on the closed box");
    await both(`${step}-closed`);
    await go("ways.intent", "document.querySelector('.step')?.dataset.step === 'intent'");
    await go(`${film}.${step}`, `${at} && ${line}`);
    await win().webContents.reload();
    await until(`${at} && (${line} || ${waiting}.length === 2)`, "kept over a new start");

    // One is sent straight, and the others go on waiting.
    await write("This one now");
    await press(".key-now");
    await until(
      `${waiting}.length === 2 && ${field}.value === '' && document.querySelector('.side li:is([data-state=sent], [data-state=onit])')`,
      "sent alone",
    );
    same(
      (await arrived(film)).map(({ text }) => text),
      ["This one now"],
      "what is in the field",
    );
    await press(".key-send");
    await until(`${waiting}.length === 0 && !document.querySelector('.key-send')`, "all sent");
    const [now, ...rest] = await arrived(film);
    same(
      rest.map(({ text }) => text).sort(),
      ["The words sit too far right", "Too loud here"],
      "those that were left",
    );
    const messages = new Set(rest.map(({ message }) => message));
    if (messages.size !== 1 || messages.has(now.message)) throw new Error("not one message");
    await both(`${step}-sent`);
  };

  for (const what of ["ways", "words", "look-wide", "next-first"]) await make(what);
  await until("document.querySelector('[data-part=bar]')?.dataset.engine === 'online'", "online");
  await walk("ways", "explore");
  await walk("table", "plan");
  await walk("look-wide", "looks");
  await walk("next", "cut");
  await follows();
};
