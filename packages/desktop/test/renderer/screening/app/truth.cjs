/**
 * The small pictures read back against the frames: each scene's strip and the box under the pointer
 * show that scene's own pictures, the box says the time of the frame a click opens, leaves the
 * decision uncovered and the names bare, and is put away by Escape from anywhere.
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
  const hover = async (x, y) => {
    send("mouseMove", x, y);
    await pause(40);
  };
  const click = async (x, y) => {
    send("mouseDown", x, y, { button: "left", clickCount: 1, modifiers: ["leftButtonDown"] });
    await pause(50);
    send("mouseUp", x, y, { button: "left", clickCount: 1 });
    await pause(150);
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
    await pause(400);
    // The picture's height moves with the window: the timeline is brought to where it can be reached.
    await js("document.querySelector('.tl-notes').scrollIntoView({ block: 'end' })");
    await pause(150);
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
    const seen = await box();
    const frame = frameAt(x);
    const scene = STARTS.findLastIndex((from) => frame >= from);
    const said = `${moment(frame / FPS)}  Scene ${scene}`;
    check(seen.up && seen.at === said, `at ${x} the box says ${seen.at}, not ${said}`);
    const seconds = frame / FPS;
    const near = picturesOf(scene).sort(
      (a, b) => Math.abs(a / FPS - seconds) - Math.abs(b / FPS - seconds),
    )[0];
    check(
      near === undefined ? seen.none === "No picture of this scene." : seen.frame === near,
      `at ${x}, scene ${scene}, the box shows ${seen.frame ?? seen.none}, not ${near}`,
    );
  }
  for (const share of [0.13, 0.62]) {
    const x = Math.round(track.x + track.w * share);
    await click(x, y);
    const opened = await js("Number(document.querySelector('.readout').dataset.frame)");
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

  await size(1280, 880);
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

  if (wrong.length) throw new Error(`${wrong.length} wrong:\n${wrong.slice(0, 20).join("\n")}`);
};
