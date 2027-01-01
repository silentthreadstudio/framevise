/** What only a laid out page shows. Each check throws with what it saw. */
const { join } = require("node:path");
const run = require("../../electron-films.cjs");
const settle = require("../../settle.cjs");

module.exports = async ({ app, win }) => {
  const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
  const js = (code) => win().webContents.executeJavaScript(code);
  const { settled } = settle(win);
  const until = async (code, what) => {
    console.log(`STEP until ${what}`);
    const end = Date.now() + 20_000;
    while (Date.now() < end) {
      if (await js(`!!(${code})`).catch(() => false)) return;
      await pause(50);
    }
    throw new Error(`never ${what}\n${await js("document.body.innerText").catch(() => "")}`);
  };
  const same = (seen, wanted, what) => {
    if (JSON.stringify(seen) !== JSON.stringify(wanted)) {
      throw new Error(`${what}: ${JSON.stringify(seen)}, not ${JSON.stringify(wanted)}`);
    }
  };
  const size = async (width) => {
    win().setContentSize(width, 800);
    await until(`innerWidth === ${width}`, `${width} wide`);
    await settled();
  };
  const go = async (gate, ready) => {
    app.emit("open-url", { preventDefault() {} }, `framevise://gate/${gate}`);
    const film = gate.split(".")[0];
    await until(
      `document.querySelector('.board')?.dataset.film === '${film}' && (${ready})`,
      `opened ${gate}`,
    );
  };
  const loaded =
    "!/^(Loading|Reading)/.test(document.getElementById('why-not')?.textContent ?? '')";

  await until("document.querySelector('[data-part=bar]')", "drawn");
  await run(join(__dirname, "layout-films.ts"), process.env.ROOT);
  await until("document.querySelector('[data-part=bar]').dataset.engine === 'online'", "online");

  /** How many cards stand in each row. */
  const rows = () =>
    js(`Object.values([...document.querySelectorAll('.idea')].reduce((all, card) => {
      const { top } = card.getBoundingClientRect();
      all[Math.round(top)] = (all[Math.round(top)] ?? 0) + 1;
      return all;
    }, {}))`);
  /** The share of the pane that the last row of cards covers: 1 when it leaves no hole. */
  const lastRow = () =>
    js(`(() => {
      const cards = [...document.querySelectorAll('.idea')].map((c) => c.getBoundingClientRect());
      const top = Math.max(...cards.map((c) => c.top));
      const covered = cards.filter((c) => c.top === top).reduce((n, c) => n + c.width, 0);
      return Math.round(covered / document.querySelector('.ideas').clientWidth * 100) / 100;
    })()`);
  await go("three.concept", `document.querySelector('.idea img') && ${loaded}`);
  for (const [width, wanted] of [
    [512, [1, 1, 1]],
    [719, [1, 1, 1]],
    [720, [1, 1, 1]],
    [900, [3]],
    [1440, [3]],
  ]) {
    await size(width);
    same(await rows(), wanted, `three ideas at ${width}`);
    const picks = await js(`[...document.querySelectorAll('.idea')].map((card) =>
      card.clientWidth - card.querySelector('.idea-pick button').offsetWidth)`);
    same(picks, [32, 32, 32], `each Pick fills its card at ${width}`);
  }

  // The bar that leads to the decision goes once the decision is in view.
  await size(420);
  const bar = "getComputedStyle(document.querySelector('.dock')).display";
  await until(`${bar} === 'flex'`, "the bar on top of the page");
  await js("document.getElementById('decision').scrollIntoView()");
  await until(`${bar} === 'none'`, "the bar gone beside the decision");
  await js("scrollTo(0, 0)");
  await until(`${bar} === 'flex'`, "the bar back");

  await go("five.concept", `document.querySelectorAll('.idea').length === 5 && ${loaded}`);
  for (const width of [720, 900, 1440]) {
    await size(width);
    same(await lastRow(), 1, `no hole beside the last of five at ${width}`);
  }

  // The placeholder is read at 4.5:1 or more.
  const ratio = await js(`(() => {
    const light = (colour) => {
      const [r, g, b] = colour.match(/[0-9.]+/g).slice(0, 3).map((v) => {
        const c = v / 255;
        return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
      });
      return 0.2126 * r + 0.7152 * g + 0.0722 * b;
    };
    const field = document.querySelector('.field textarea');
    const ink = light(getComputedStyle(field, '::placeholder').color);
    const ground = light(getComputedStyle(field).backgroundColor);
    return (Math.max(ink, ground) + 0.05) / (Math.min(ink, ground) + 0.05);
  })()`);
  if (ratio < 4.5) throw new Error(`the placeholder reads at ${ratio}`);

  // Documents on paper: the subject before the audience, and no heading twice.
  await go("papers.research", `document.querySelectorAll('.paper .prose').length === 3`);
  same(
    await js("[...document.querySelectorAll('.work h2, .work h3')].map((h) => h.textContent)"),
    ["The subject", "Who watches", "References", "Photo"],
    "the headings of the sheets",
  );
  same(
    await js("[...document.querySelectorAll('.side nav li')].map((li) => li.textContent)"),
    ["The subject", "Who watches", "References", "Photo"],
    "On this page names each sheet by its heading",
  );
  // As drawn: each address reads left to right, letter after letter, and Hebrew right to left.
  same(
    await js(`(() => {
      const places = (node) => [...node.textContent].map((_, i) => {
        const range = document.createRange();
        range.setStart(node, i);
        range.setEnd(node, i + 1);
        const box = range.getBoundingClientRect();
        return { top: Math.round(box.top), left: box.left, width: box.width };
      }).filter((box) => box.width > 0);
      const forward = (boxes) => boxes.every((box, i) => i === 0 ||
        box.top > boxes[i - 1].top + 4 || box.left > boxes[i - 1].left);
      const texts = (element) => {
        const walk = document.createTreeWalker(element, NodeFilter.SHOW_TEXT);
        const found = [];
        while (walk.nextNode()) found.push(walk.currentNode);
        return found;
      };
      const links = [...document.querySelectorAll('.paper a')];
      const hebrew = texts(document.querySelector('.research h4'))
        .find((node) => node.textContent.includes('\\u05e9'));
      const word = places(hebrew).slice(0, 4);
      return [
        links.length,
        links.every((a) => a.textContent === a.getAttribute('href') &&
          forward(texts(a).flatMap(places))),
        word.every((box, i) => i === 0 || box.left < word[i - 1].left),
        /[\\u061c\\u200e\\u200f\\u202a-\\u202e\\u2066-\\u2069]/.test(document.body.textContent),
      ];
    })()`),
    [3, true, true, false],
    "addresses as drawn",
  );
  for (const width of [420, 1360]) {
    await size(width);
    same(
      await js(`Math.round(document.querySelector('.board-head').getBoundingClientRect().left -
        document.querySelector('.paper').getBoundingClientRect().left)`),
      0,
      `the title over its sheets at ${width}`,
    );
    same(
      await js(`[document.querySelectorAll('.paper table th').length,
        document.querySelectorAll('.paper table tbody tr').length,
        document.querySelector('.paper tbody tr:last-child td:last-child').textContent,
        document.documentElement.scrollWidth - document.documentElement.clientWidth]`),
      [3, 2, "fallen | moss", 0],
      `the table at ${width}`,
    );
  }

  // A sketch keeps the film's shape, says where it is, and leaves the number keys alone.
  await size(1440);
  await go(
    "three.concept",
    `document.querySelector('.sketch-toggle:not([disabled])') && ${loaded}`,
  );
  same(
    await js(`(() => {
      const box = document.querySelector('video').closest('.well').getBoundingClientRect();
      const video = document.querySelector('video').getBoundingClientRect();
      return [Math.round(video.width / video.height * 100), Math.round(box.width - video.width) <= 24];
    })()`),
    [80, true],
    "no bars beside a 4:5 sketch",
  );
  same(await js("document.querySelector('.sketch-time').textContent"), "0:00 / 0:03", "its time");
  await js(`document.querySelector('.sketch input').focus(),
    document.activeElement.dispatchEvent(new KeyboardEvent('keydown', { key: '3', bubbles: true }))`);
  await until(
    "document.querySelector('#pick-two-windows[aria-pressed=true]')",
    "picked from the slider",
  );

  // The page never slides sideways, and at the window's first size the whole strip is in view.
  for (const count of [1, 8, 30]) {
    for (const formats of [1, 2]) {
      const film = `many-${count}-${formats}`;
      await go(`${film}.styleframes`, `document.querySelector('.still img') && ${loaded}`);
      for (const [width, height] of [
        [420, 800],
        [900, 800],
        [1280, 800],
        [1360, 880],
      ]) {
        win().setContentSize(width, height);
        await until(`innerWidth === ${width} && innerHeight === ${height}`, `${width}x${height}`);
        await settled();
        same(
          await js(`(scrollTo(9999, 0), [scrollX,
            document.documentElement.scrollWidth - document.documentElement.clientWidth])`),
          [0, 0],
          `${film} sideways at ${width}`,
        );
      }
      if (count > 1) {
        same(
          await js(`(scrollTo(0, 0),
            document.querySelector('.strip').getBoundingClientRect().bottom <= innerHeight)`),
          true,
          `${film}: the whole strip in view at 1360 x 880`,
        );
        // The current thumb comes into view when the arrows move from the page.
        await js(`document.activeElement.blur?.(), document.body.dispatchEvent(
          new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }))`);
        for (let i = 2; i < count; i++) {
          await js(`document.body.dispatchEvent(
            new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }))`);
          await settled();
        }
        await until(
          `(() => {
            const strip = document.querySelector('.strip').getBoundingClientRect();
            const one = document.querySelector('.strip-one[aria-current]').getBoundingClientRect();
            return one.left >= strip.left && one.right <= strip.right;
          })()`,
          `${film}: the last thumb in view`,
        );
      }
    }
  }

  // One picture at a time, moved along the strip, and each seen before Approve.
  await size(1440);
  await go(
    "stills.styleframes",
    `document.querySelectorAll('.still img').length === 4 && ${loaded}`,
  );
  const visible = () =>
    js("[...document.querySelectorAll('.moment:not([hidden])')].map((m) => m.id)");
  const approve = "document.querySelector('.verdicts .primary')";
  const press = (key) =>
    js(`document.activeElement.dispatchEvent(new KeyboardEvent('keydown',
      { key: '${key}', bubbles: true, cancelable: true }))`);
  same(await visible(), ["moment-quay"], "the first picture alone");
  await until(
    `document.getElementById('why-not').textContent.includes('Still to see: Picture 2')`,
    "waiting",
  );
  same(await js(`${approve}.disabled`), true, "Approve before the second picture was seen");
  await press("ArrowRight");
  await until(`!${approve}.disabled`, "approvable once both were seen");
  same(await visible(), ["moment-bell"], "Right moves along the strip");

  // A kept note is read with its picture's number, never its id.
  await js("document.querySelector('[id=\\'note-bell-16x9\\']').click()");
  await until("document.querySelector('#note-text')", "a note form");
  await js(`(() => {
    const e = document.querySelector('#note-text');
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set.call(e, 'Wetter.');
    e.dispatchEvent(new Event('input', { bubbles: true }));
  })()`);
  await js(
    "[...document.querySelectorAll('button')].find((b) => b.textContent === 'Keep note').click()",
  );
  await until("!document.querySelector('.verdicts .secondary').disabled", "the note can be sent");
  await js("document.querySelector('.verdicts .secondary').click()");
  await until(
    "document.querySelector('.decided') && document.querySelector('.notice.yours li')",
    "sent",
  );
  const shown = await js("document.querySelector('.work').textContent");
  if (/bell:|quay:/.test(shown)) throw new Error(`an id is shown: ${shown}`);
  if (!shown.includes("Picture 2")) throw new Error(`the note names no picture: ${shown}`);
};
