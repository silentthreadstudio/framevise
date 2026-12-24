/**
 * The small pictures read back against the frames: each scene's strip and the box under the pointer
 * show that scene's own pictures, the box says the time of the frame a click opens, leaves the
 * decision uncovered and the names bare, and is put away by Escape from anywhere. A sheet that fails
 * is asked for again, and no longer once the room is left.
 *
 * Nothing is read after a fixed wait: a hidden window may hold a pointer move back until it next
 * paints, and a picture is cut after the move that asks for it.
 */
/** The scenes' first frames and the one after the last, at 24 frames a second. */
const STARTS = [0, 35, 40, 81, 130, 131, 214, 262, 270];
const FPS = 24;
/** A picture is taken every half second. */
const EVERY = 12;
const FRAMES = STARTS.at(-1);
const picturesOf = (scene) =>
  Array.from({ length: Math.ceil(FRAMES / EVERY) }, (_, i) => i * EVERY).filter(
    (f) => f >= STARTS[scene] && f < STARTS[scene + 1],
  );
const moment = (seconds) => {
  const tenths = Math.floor(seconds * 10 + 1e-6);
  return `0:${String(Math.floor(tenths / 10)).padStart(2, "0")}.${tenths % 10}`;
};

/** The frame number a canvas says from `x0` over `tw` css px: bits, null where not on the canvas. */
const READ = `window.__bits = (c, x0, tw) => {
  const sharp = c.width / c.clientWidth;
  const g = c.getContext('2d');
  return Array.from({ length: 12 }, (_, b) => {
    const x = x0 + (b + 0.5) * tw / 12;
    if (x < 1 || x > c.clientWidth - 1) return null;
    const d = g.getImageData(Math.floor(x * sharp), Math.floor(c.height / 2), 1, 1).data;
    return d[3] < 200 ? 'x' : d[0] > 127 ? 1 : 0;
  });
}; 0`;

module.exports = async ({ app, win }) => {
  const h = require("./lib.cjs")({ app, win }, "truth-films.ts");
  const { js, until, expect, step, go, pause, press, loaded } = h;
  const wrong = [];
  const check = (ok, what) => ok || wrong.push(what);
  const send = (type, x, y, extra = {}) =>
    win().webContents.sendInputEvent({ type, x: Math.round(x), y: Math.round(y), ...extra });
  /** Waits up to 2 s for `there`, asking for a paint and doing `nudge` while it is not. */
  const settle = async (there, nudge = () => {}) => {
    const late = Date.now() + 2000;
    for (let i = 1; !(await there()) && Date.now() < late; i++) {
      if (i % 4 === 0) {
        await win().webContents.capturePage();
        nudge();
      }
      await pause(20);
    }
  };
  /** Moves the pointer, and waits until the page has had the move. */
  const hover = async (x, y) => {
    const to = [Math.round(x), Math.round(y)];
    await js(
      `window.__moves ??= (addEventListener('pointermove', (e) => { window.__at = e.clientX + ',' + e.clientY; }, true), 1); window.__at = ''; 0`,
    );
    send("mouseMove", ...to);
    await settle(
      async () => (await js("window.__at")) === to.join(),
      () => send("mouseMove", ...to),
    );
  };
  const shownFrame = () => js("Number(document.querySelector('.readout').dataset.frame)");
  /** Clicks, and waits for the film to be on the frame `want`; answers where it is. */
  const click = async (x, y, want) => {
    await hover(x, y);
    send("mouseDown", x, y, { button: "left", clickCount: 1, modifiers: ["leftButtonDown"] });
    send("mouseUp", x, y, { button: "left", clickCount: 1 });
    await settle(async () => (await shownFrame()) === want);
    return shownFrame();
  };
  const rect = (selector) =>
    js(`(() => { const r = document.querySelector(${JSON.stringify(selector)}).getBoundingClientRect();
      return { x: r.left, y: r.top, w: r.width, h: r.height, r: r.right, b: r.bottom }; })()`);
  const box = () =>
    js(`(() => {
      const p = document.querySelector('.preview');
      const c = p.querySelector('canvas');
      const bits = c.hidden ? null : window.__bits(c, 0, c.clientWidth);
      return { up: !p.hidden, at: p.querySelector('.preview-at').textContent,
        none: p.querySelector('.preview-none').textContent,
        frame: bits && bits.reduce((n, v, i) => n + (v === 1 ? 1 << i : 0), 0) };
    })()`);
  const ready = `${loaded} && document.querySelector('.scrubber') && !document.querySelector('.scrubber').disabled`;
  const size = async (width, height) => {
    win().setContentSize(width, height);
    await settle(async () => (await js("innerWidth")) === width);
    await win().webContents.capturePage();
    // The picture's height moves with the window: the timeline is brought to where it can be reached.
    await js("document.querySelector('.tl-notes').scrollIntoView({ block: 'end' })");
  };
  const lane = async () => {
    const track = await rect(".tl-over");
    const notes = await rect(".tl-notes .tl-track");
    return { track, y: notes.y + notes.h / 2 };
  };

  await until("document.querySelector('[data-part=bar]')", "drawn");
  await step("make");
  await step("gates");
  await until("document.querySelector('[data-part=bar]').dataset.engine === 'online'", "online");
  win().setContentSize(1280, 880);
  await go("f24.film", ready);
  // Every scene but the one of 0.07 s has a picture of its own.
  await until("document.querySelectorAll('.scene[data-drawn]').length === 7", "strips drawn");
  await js(READ);

  const strips = await js(`[...document.querySelectorAll('[data-scene]')].map((b) => {
    const c = b.querySelector('canvas');
    const w = c.clientHeight * 284 / 160;
    const tiles = [];
    for (let x = Math.min((c.clientWidth - w) / 2, 0); x < c.clientWidth; x += w) tiles.push(window.__bits(c, x, w));
    return { scene: Number(b.dataset.scene.slice(1)), drawn: b.hasAttribute('data-drawn'), tiles };
  })`);
  for (const { scene, drawn, tiles } of strips) {
    for (const bits of drawn ? tiles : []) {
      const own = picturesOf(scene).some((f) =>
        bits.every((b, k) => b === null || b === ((f >> k) & 1)),
      );
      check(own, `scene ${scene}'s strip shows ${bits.join("")}, none of its pictures`);
    }
  }

  const { track, y } = await lane();
  const frameAt = (x) =>
    Math.min(Math.floor(Math.min(Math.max((x - track.x) / track.w, 0), 1) * FRAMES), FRAMES - 1);
  // The tracks end at the window's edge, and a pointer there is outside it.
  const places = new Set([Math.ceil(track.x), Math.floor(track.r) - 1]);
  for (let x = Math.ceil(track.x); x < track.r - 1; x += 17) places.add(x);
  for (const from of STARTS.slice(1, -1)) {
    const x = Math.round(track.x + (from / FRAMES) * track.w);
    for (const by of [-1, 1]) places.add(x + by);
  }
  for (const x of places) {
    await hover(x, y);
    const frame = frameAt(x);
    const scene = STARTS.findLastIndex((from) => frame >= from);
    const near = picturesOf(scene).sort((a, b) => Math.abs(a - frame) - Math.abs(b - frame))[0];
    let seen;
    await settle(async () => {
      seen = await box();
      return near === undefined || seen.frame === near;
    });
    const said = `${moment(frame / FPS)}  Scene ${scene}`;
    check(seen.up && seen.at === said, `at ${x} the box says ${seen.at}, not ${said}`);
    check(
      near === undefined ? seen.none === "No picture of this scene." : seen.frame === near,
      `at ${x}, scene ${scene}, the box shows ${seen.frame ?? seen.none}, not ${near}`,
    );
    // Each wrong one is waited for: a few say enough.
    if (wrong.length > 4) break;
  }
  for (const share of [0.13, 0.62]) {
    const x = Math.round(track.x + track.w * share);
    const opened = await click(x, y, frameAt(x));
    check(opened === frameAt(x), `a click at ${x} opened ${opened}, not ${frameAt(x)}`);
  }

  for (const name of [".tl-notes .tl-name", ".tl-scenes .tl-name", ".lanes-fold"]) {
    await hover(track.x + track.w / 2, y);
    const column = await rect(name);
    await hover(column.x + column.w / 2, column.y + column.h / 2);
    check(!(await box()).up, `a box is shown over ${name}`);
  }

  // Beside the film the decision is never under the box; below it, the box ends with the tracks.
  for (const [width, height] of [
    [1280, 880],
    [900, 800],
    [420, 860],
  ]) {
    await size(width, height);
    const now = await lane();
    await hover(now.track.r - 1, now.y);
    const found = await js(`(() => {
      const r = (s) => document.querySelector(s).getBoundingClientRect();
      const p = r('.preview');
      const covered = ['.verdicts .primary', '.verdicts .secondary'].filter((s) => {
        const b = r(s);
        return b.left < p.right && b.right > p.left && b.top < p.bottom && b.bottom > p.top;
      });
      return { right: p.right, side: r('.side').left, tracks: r('.tl-over').right, covered };
    })()`);
    const want = width < 900 ? found.tracks : found.side - 8;
    check(
      Math.abs(found.right - want) <= 1,
      `at ${width} the box ends at ${found.right}, not ${want}`,
    );
    if (width >= 900) check(!found.covered.length, `at ${width} the box covers ${found.covered}`);
  }

  // Narrowed with the box up and the pointer still, it moves off the decision.
  await size(1280, 880);
  const wide = await lane();
  await hover(wide.track.r - 1, wide.y);
  win().setContentSize(900, 880);
  const off = () =>
    js(
      `innerWidth === 900 && !document.querySelector('.preview').hidden && document.querySelector('.preview').getBoundingClientRect().right <= document.querySelector('.side').getBoundingClientRect().left - 7`,
    );
  await settle(off);
  check(await off(), "narrowed, the box that is up covers the decision");

  // Over a pin the box says the pin's frame, not the pointer's, and a click opens it.
  await size(1280, 880);
  await js(`(async () => {
    const { origin, token } = await window.framevise.room();
    await fetch(origin + '/room/v0/notes?token=' + encodeURIComponent(token), { method: 'POST',
      headers: { 'content-type': 'application/json' }, body: JSON.stringify({ film: 'f24', time: 4.083, text: 'here' }) });
  })()`);
  await until("document.querySelector('.tl-notes .pin .badge')", "a pin");
  await size(1280, 880);
  const badge = await rect(".tl-notes .pin .badge");
  const at = badge.r - 2;
  // The last frames of its tenth of a second: the pointer on the pin's far side is in the next.
  const pinned = 98;
  const scaled = await lane();
  const under = Math.floor(((at - scaled.track.x) / scaled.track.w) * FRAMES);
  check(
    moment(under / FPS) !== moment(pinned / FPS),
    "the pin's end is too near its frame to tell",
  );
  await hover(at, badge.y + badge.h / 2);
  const onPin = (await box()).at;
  check(onPin.startsWith(`${moment(pinned / FPS)} `), `over the pin the box says ${onPin}`);
  const went = await click(at, badge.y + badge.h / 2, pinned);
  check(went === pinned, `a click on the pin opened ${went}, not ${pinned}`);

  const again = await lane();
  await hover(again.track.x + again.track.w / 2, again.y);
  await js("document.querySelector('.side textarea').focus({ preventScroll: true })");
  await press("Escape");
  check(!(await box()).up, "Escape from the note field leaves the box up");
  await expect("document.activeElement.matches('.side textarea')", "the focus stays");
  await expect(
    "location.hash === '#gate/f24.film' && document.querySelector('.verdicts')",
    "undecided",
  );
  await hover(again.track.x + again.track.w / 2 + 5, again.y);
  check((await box()).up, "the next move does not bring the box back");

  await step("notall");
  await go("f30.film", ready);
  await js("document.activeElement.blur()");
  await press("f");
  await until(
    "document.querySelector('.tl-scenes .tl-name').textContent.includes('no pictures')",
    "told",
  );
  await expect(
    "!document.querySelector('.tl-scenes .tl-name').textContent.includes('coming')",
    "nothing is said to come for a format with no file",
  );

  // A sheet that fails: its pauses are held and run by hand, and every request for it is counted.
  await js(`(() => {
    const held = new Map();
    const [later, never, ask] = [window.setTimeout.bind(window), window.clearTimeout.bind(window), window.fetch.bind(window)];
    let id = 0;
    window.setTimeout = (run, ms, ...rest) =>
      [1000, 4000, 16000].includes(ms) ? (held.set(--id, run), id) : later(run, ms, ...rest);
    window.clearTimeout = (at) => held.delete(at) || never(at);
    window.__pass = () => { const due = [...held]; held.clear(); for (const [, run] of due) run(); };
    window.__sheets = 0;
    window.fetch = (url, init) =>
      String(url).includes('sheet=') ? (window.__sheets++, Promise.reject(new Error('down'))) : ask(url, init);
  })(); 0`);
  const sheets = () => js("window.__sheets");
  const gaveUp =
    "document.querySelector('.tl-scenes .tl-name').textContent.includes('did not load')";
  const pass = async (want) => {
    await js("window.__pass(); 0");
    await settle(async () => (await sheets()) >= want);
  };
  await go("f24.film", ready);
  await until("window.__sheets === 1", "asked for the sheet");
  for (const want of [2, 3, 4]) await pass(want);
  await until(gaveUp, "given up");
  await pass(5);
  check((await sheets()) === 4, `a sheet that fails was asked for ${await sheets()} times, not 4`);

  await js("window.__sheets = 0; 0");
  await go("f30.film", ready);
  await js("document.activeElement.blur()");
  await press("f");
  await until("window.__sheets === 1", "asked for the wide sheet");
  app.applicationMenu.getMenuItemById("all-films").click();
  await until("!document.querySelector('.timeline')", "left the room");
  await js("window.__pass(); window.__pass(); 0");
  check((await sheets()) === 1, `the room left, the sheet was asked for ${await sheets()} times`);

  if (wrong.length) throw new Error(`${wrong.length} wrong:\n${wrong.slice(0, 20).join("\n")}`);
};
