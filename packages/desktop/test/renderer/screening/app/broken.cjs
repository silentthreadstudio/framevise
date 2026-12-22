/**
 * One video that cannot be decoded takes nothing else off the screen: the good format, take and beat
 * keep their size. Measured as laid out, since the elements are in the page either way.
 */
module.exports = async ({ app, win }) => {
  const h = require("./lib.cjs")({ app, win }, "broken.ts");
  const { js, until, step, go, press, click, loaded, both } = h;
  await until("document.querySelector('.engine-state')", "drawn");
  step("make");
  step("gates");
  await until(
    "document.querySelector('.engine-state').textContent === 'Engine connected'",
    "online",
  );

  const frame = () =>
    js(`(() => {
      const box = document.querySelector('.screen-frame').getBoundingClientRect();
      return [Math.round(box.width), Math.round(box.height)];
    })()`);
  const video = () =>
    js(`(() => {
      const v = document.querySelector('.screen-video[data-active]');
      const box = v.getBoundingClientRect();
      return { path: v.dataset.path, seen: v.checkVisibility({ visibilityProperty: true }),
        size: [Math.round(box.width), Math.round(box.height)] };
    })()`);
  /** The good video is on screen, filling a frame of a size worth watching. */
  const watchable = async (what) => {
    const size = await frame();
    const shown = await video();
    const fills = shown.size.every((side, i) => Math.abs(side - size[i]) <= 1);
    if (!(size[0] >= 400 && size[1] >= 200 && shown.seen && fills)) {
      throw new Error(`${what}: frame ${size}, video ${JSON.stringify(shown)}`);
    }
    return size;
  };
  const beat = (id) =>
    `[...document.querySelectorAll('.versions button')].find((b) => b.textContent.startsWith('${id}'))`;

  for (const [gate, away, back] of [
    ["one-format.film", () => press("f"), () => press("f")],
    ["one-take.animatic", () => press("t"), () => press("t")],
    ["one-beat.beat", () => click(beat("b2-turn")), () => click(beat("b1-open"))],
  ]) {
    await go(gate, `${loaded} && document.querySelector('.problems')`);
    await until(
      "document.querySelector('.screen-video[data-active]')?.readyState >= 2",
      `${gate} shows the good one`,
    );
    const good = (await video()).path;
    const size = await watchable(`${gate}, the good one`);
    await both(`${gate}-good`);
    await away();
    await until(
      `document.querySelector('.screen-video[data-active]')?.dataset.path !== '${good}'`,
      `${gate} on the broken one`,
    );
    // The frame stays, in the shape of what was chosen, so the controls under it do not jump away.
    const [wide, high] = await frame();
    if (!(wide >= 150 && high >= 200))
      throw new Error(`${gate}: frame ${size} became ${wide},${high}`);
    await back();
    await until(
      `document.querySelector('.screen-video[data-active]')?.dataset.path === '${good}'`,
      `${gate} back on the good one`,
    );
    await watchable(`${gate}, back`);
  }
};
