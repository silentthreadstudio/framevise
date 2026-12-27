/**
 * The first steps of a new film in the built app, at 480 and 1200 px, judged by keyboard. What the
 * owner sends is read where it arrives.
 */
const { readFileSync } = require("node:fs");
const { join } = require("node:path");
const lib = require("../../screening/app/lib.cjs");

const { ROOT } = process.env;
const HEIGHTS = { 480: 900, 1200: 800 };

module.exports = async ({ app, win }) => {
  const { js, until, expect, go, shot, pause } = lib({ app, win });
  const sent = () =>
    readFileSync(join(ROOT, "sent.jsonl"), "utf8")
      .trim()
      .split("\n")
      .filter(Boolean)
      .map((line) => JSON.parse(line));
  const same = (seen, wanted, what) => {
    if (JSON.stringify(seen) !== JSON.stringify(wanted)) {
      throw new Error(`${what}: ${JSON.stringify(seen)}, not ${JSON.stringify(wanted)}`);
    }
  };
  const size = async (width) => {
    win().setContentSize(width, HEIGHTS[width]);
    await until(`innerWidth === ${width}`, `${width} wide`);
    await pause(200);
  };
  // A page that breaks goes black and says why only here.
  win().webContents.on("console-message", ({ level, message }) => {
    if (level === "error") console.log(`PAGE ${message}`);
  });
  const { debugger: tools } = win().webContents;
  tools.attach();
  await tools.sendCommand("Emulation.setFocusEmulationEnabled", { enabled: true });
  /** A key as the keyboard sends it, so that Tab, Enter and the ring of focus are the browser's. */
  const key = async (name, text) => {
    const codes = { Tab: 9, Enter: 13, Escape: 27 };
    const said = text ?? (name === "Enter" ? "\r" : undefined);
    const event = {
      key: name,
      code: name,
      windowsVirtualKeyCode: codes[name] ?? name.toUpperCase().charCodeAt(0),
      ...(said ? { text: said } : {}),
    };
    await tools.sendCommand("Input.dispatchKeyEvent", { ...event, type: "keyDown" });
    await tools.sendCommand("Input.dispatchKeyEvent", { ...event, type: "keyUp", text: undefined });
    await pause(30);
  };
  const type = (text) => tools.sendCommand("Input.insertText", { text });
  const focused = () =>
    js(`(() => {
      const e = document.activeElement;
      return e.id || e.getAttribute('aria-label') || e.textContent.trim();
    })()`);
  /** Tabs until `wanted` has the keyboard; what it passes is in view and has a ring. */
  const tabTo = async (wanted, most = 40) => {
    const passed = [];
    for (let i = 0; i < most; i++) {
      await key("Tab");
      const at = await focused();
      passed.push(at);
      const hidden = await js(`(() => {
        const e = document.activeElement;
        if (e === document.body || e.closest('.reply, .bar')) return false;
        const { top, bottom } = e.getBoundingClientRect();
        const reply = document.querySelector('.reply')?.getBoundingClientRect().top ?? innerHeight;
        const ring = getComputedStyle(e).outlineStyle;
        return bottom < 48 || top > reply || ring === 'none';
      })()`);
      if (hidden) throw new Error(`the keyboard is out of sight on "${at}"`);
      if (at === wanted) return passed;
    }
    throw new Error(`Tab never came to "${wanted}": ${passed.join(" | ")}`);
  };
  const shows = "document.querySelector('.step h1')";
  const ready = `${shows} && [...document.images].every((i) => i.complete) && !document.querySelector('.letters[data-state=loading]') && document.fonts.status === 'loaded'`;
  const opened = (film, step) =>
    go(
      `${film}.${step}`,
      `document.querySelector('.step')?.dataset.film === '${film}' && document.querySelector('.step').dataset.step === '${step}' && ${ready}`,
    );

  await until("document.querySelector('[data-part=bar]')?.dataset.engine === 'online'", "online");
  await until("document.querySelectorAll('.film-row').length > 5", "the films listed");

  const pages = [
    ["three", "intent"],
    ["three-tall", "intent"],
    ["words", "intent"],
    ["ways", "explore"],
    ["plan", "plan"],
    ["again", "plan"],
    ["again", "intent"],
    ["asked", "plan"],
    ["plan", "intent"],
    ["plan", "explore"],
    ["long", "intent"],
    ["long", "explore"],
    ["long", "plan"],
  ];
  for (const width of [480, 1200]) {
    await size(width);
    await shot(`films-${width}`, width, HEIGHTS[width]);
    for (const [film, step] of pages) {
      await opened(film, step);
      await pause(120);
      const over = await js(
        "document.documentElement.scrollWidth - document.documentElement.clientWidth",
      );
      same(over, 0, `${film} ${step} slides sideways at ${width}`);
      const failed = await js("document.querySelector('.file-mark')?.textContent ?? null");
      same(failed, null, `${film} ${step}: a file`);
      await shot(`${film}-${step}-${width}`, width, HEIGHTS[width]);
      const tall = await js("document.documentElement.scrollHeight");
      if (process.env.SHOTS && tall > HEIGHTS[width] + 40) {
        await shot(`${film}-${step}-${width}-whole`, width, Math.min(tall, 6000));
      }
      await size(width);
    }
    await js("document.querySelector('.films-button').click()");
    await until("document.querySelector('.film-row')", "all films again");
  }

  // Intent by keyboard: 2 picks, a note on the third, words, and yes.
  await size(1200);
  await opened("three", "intent");
  const yes = "document.querySelector('.reply-yes')";
  await expect(`${yes}.disabled`, "no yes without a pick or words");
  await key("2", "2");
  await until("document.querySelector('#pick-dough[aria-pressed=true]')", "picked by its number");
  await expect(`!${yes}.disabled`, "a pick can be sent");
  await tabTo("note-street");
  await shot("keyboard-1200", 1200, 800);
  await key("Enter");
  await until("document.activeElement.matches('.pencil-note textarea')", "the pencil in the hand");
  await type("The lit window should be in every reading.");
  await tabTo("reply-words");
  await type("The dough, and the baker has the last word.");
  await pause(100);
  await shot("written-1200", 1200, 800);
  await size(480);
  await shot("written-480", 480, 900);
  await size(1200);
  await tabTo("Yes, this one");
  await key("Enter");
  await until("document.activeElement.id === 'said'", "what was sent, with the keyboard on it");
  same(
    sent(),
    [
      {
        path: "notes",
        body: {
          film: "three",
          text: "The lit window should be in every reading.",
          at: { step: "intent", answer: "street" },
        },
      },
      {
        path: "gates/three.intent/decide",
        body: {
          verdict: "approve",
          note: "The dough, and the baker has the last word.",
          pick: "dough",
        },
      },
    ],
    "what the Director gets",
  );
  await expect(
    `['You said yes in the app', 'You picked: The dough', 'The dough, and the baker has the last word.', 'The lit window should be in every reading.'].every((words) => document.querySelector('.reply').textContent.includes(words))`,
    "what was sent stays to be read",
  );
  await shot("sent-1200", 1200, 800);
  await size(480);
  await shot("sent-480", 480, 900);

  // The plan with a pencil: a note on a row, kept over a visit elsewhere, and Change this.
  await size(1200);
  await opened("plan", "plan");
  const change = "document.querySelector('.reply-change')";
  await js(`${change}.click()`);
  await until(
    "document.activeElement.id === 'reply-words' && document.querySelector('.reply-why').textContent.startsWith('Write what to change')",
    "asked for words before a change",
  );
  await js("document.querySelector('#row-7 .plan-cell p').click()");
  await until("document.activeElement.id === 'note-7'", "a press on the row takes the pencil");
  await type("One second less.");
  await opened("ways", "explore");
  await opened("plan", "plan");
  await expect("document.querySelector('#note-7').value === 'One second less.'", "the note kept");
  await js("document.querySelector('#note-7').scrollIntoView({ block: 'center' })");
  await shot("plan-note-1200", 1200, 800);
  await size(480);
  await js("document.querySelector('#note-7').scrollIntoView({ block: 'center' })");
  await shot("plan-note-480", 480, 900);
  await size(1200);
  await js(`${change}.click()`);
  await until("document.querySelector('#said')", "the change sent");
  same(
    sent().slice(2),
    [
      {
        path: "notes",
        body: { film: "plan", text: "One second less.", at: { step: "plan", row: 7 } },
      },
      { path: "gates/plan.plan/decide", body: { verdict: "changes" } },
    ],
    "a change with a note on a row",
  );
  await shot("changed-1200", 1200, 800);
  await expect(
    "document.querySelector('#row-7 .pencil-said').textContent.includes('One second less.')",
    "the note stays on its row",
  );

  // Songs one at a time, letters in their own font, and a source that leaves for the browser.
  await opened("ways", "explore");
  const songs = "[...document.querySelectorAll('.song audio')]";
  await js("document.querySelectorAll('.song-key')[0].click()");
  await until(`${songs}[0].currentTime > 0.2`, "the first song plays");
  await js("document.querySelectorAll('.song-key')[1].click()");
  await until(`${songs}[1].currentTime > 0.2 && ${songs}[0].paused`, "the second song alone");
  await js("document.querySelectorAll('.song-key')[1].click()");
  await until(`${songs}[1].paused`, "it stops");
  const faces = await js(
    "[...document.querySelectorAll('.letters')].map((e) => getComputedStyle(e).fontFamily)",
  );
  same(new Set(faces).size, 2, "each sample is in its own font");
  const links = await js(
    "[...document.querySelectorAll('.found-from')].map((p) => [p.querySelector('a')?.href, p.querySelector('a')?.target, p.lastChild.textContent])",
  );
  same(
    links.slice(0, 2),
    [
      ["https://songs.example.org/night-shift", "_blank", "CC BY 4.0"],
      ["https://www.example.com/music/first-tram", "_blank", "No licence named"],
    ],
    "sources and licences",
  );
};
