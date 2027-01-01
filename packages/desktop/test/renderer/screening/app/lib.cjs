/** What the scenarios share: waiting, reading the page, pictures and the fixtures' steps. */
const { mkdirSync, readFileSync, writeFileSync } = require("node:fs");
const { join } = require("node:path");
const run = require("../../electron-films.cjs");
const settle = require("../../settle.cjs");

const { ROOT, SHOTS } = process.env;

module.exports = ({ app, win }, films = "films.ts") => {
  const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
  const js = (code) => win().webContents.executeJavaScript(code);
  const { settled, drawn, reload } = settle(win);
  /** Said before each step: app.test.ts names the last one when a scenario hangs. */
  const say = (what) => console.log(`STEP ${what.replace(/\s+/g, " ")}`);
  const until = async (code, what) => {
    say(`until ${what}`);
    const end = Date.now() + 25_000;
    let last;
    while (Date.now() < end) {
      try {
        if (await js(`!!(${code})`)) return;
      } catch (error) {
        last = error;
      }
      await pause(50);
    }
    const page = await js("document.body.innerText").catch(() => "(no page)");
    await shot("failure").catch(() => {});
    throw new Error(`never ${what}${last ? ` (${last.message})` : ""}\n${page}`);
  };
  const expect = async (code, what) => {
    say(`expect ${what}`);
    if (!(await js(`!!(${code})`))) {
      throw new Error(`not so: ${what}\n${await js("document.body.innerText")}`);
    }
  };
  const step = (name) => run(join(__dirname, films), name, ROOT);
  const journal = (film, stage) =>
    JSON.parse(readFileSync(join(ROOT, "films", film, "decisions", `${stage}.json`), "utf8"))
      .decisions;

  const shot = async (name, width = 1280, height = 860) => {
    if (!SHOTS) return;
    say(`picture ${name}`);
    mkdirSync(SHOTS, { recursive: true });
    win().setContentSize(width, height);
    await settled();
    // A hidden window answers the first capture with what it painted last.
    await win().webContents.capturePage();
    await drawn();
    const image = await win().webContents.capturePage();
    writeFileSync(join(SHOTS, `${name}.png`), image.toPNG());
  };
  const both = async (name) => {
    await shot(`${name}-wide`);
    await shot(`${name}-narrow`, 720, 900);
    win().setContentSize(1280, 860);
    await settled();
  };

  const approve = "document.querySelector('.verdicts .primary')";
  const changes = "document.querySelector('.verdicts .secondary')";
  const click = (code) => {
    say(`click ${code}`);
    return js(`(${code}).click()`);
  };
  const type = (selector, text) =>
    js(`(() => {
      const e = document.querySelector(${JSON.stringify(selector)});
      const proto = e.tagName === 'TEXTAREA' ? HTMLTextAreaElement : HTMLInputElement;
      Object.getOwnPropertyDescriptor(proto.prototype, 'value').set.call(e, ${JSON.stringify(text)});
      e.dispatchEvent(new Event('input', { bubbles: true }));
    })()`);
  const press = (key, shift = false) =>
    js(`(document.activeElement ?? document.body).dispatchEvent(new KeyboardEvent('keydown',
      { key: ${JSON.stringify(key)}, shiftKey: ${shift}, bubbles: true, cancelable: true }))`);
  const go = async (gate, ready) => {
    say(`open ${gate}`);
    app.emit("open-url", { preventDefault() {} }, `framevise://gate/${gate}`);
    await until(`location.hash === '#gate/${gate}' && (${ready})`, `opened ${gate}`);
  };
  const loaded =
    "document.getElementById('why-not') && !/^(Loading|Reading)/.test(document.getElementById('why-not').textContent)";
  const readout = "document.querySelector('.readout')";
  const atFrame = (n) => until(`${readout}?.dataset.frame === '${n}'`, `on frame ${n}`);

  return {
    pause,
    settled,
    drawn,
    reload,
    js,
    until,
    expect,
    step,
    journal,
    shot,
    both,
    approve,
    changes,
    click,
    type,
    press,
    go,
    loaded,
    readout,
    atFrame,
  };
};
