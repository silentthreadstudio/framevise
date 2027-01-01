/**
 * Load again reloads in two revisions, and the first one's reading can finish last. Here the first
 * one's read of the 16x9 file is held back, so it always does: what the room knows of the files on
 * screen must survive it.
 */
module.exports = async ({ app, win }) => {
  const h = require("./lib.cjs")({ app, win }, "odd.ts");
  const { until, expect, step, go, pause, shot, click, approve, loaded, readout, settled } = h;
  await until("document.querySelector('[data-part=bar]')", "drawn");
  await step("make");
  await step("gates");
  await until("document.querySelector('[data-part=bar]').dataset.engine === 'online'", "online");

  let first;
  let hold = false;
  let held = 0;
  /** Lets the first one's reading go on, and says when it is over. */
  let release;
  win().webContents.session.webRequest.onBeforeRequest({ urls: ["http://*/*"] }, (d, done) => {
    if (!hold || d.resourceType !== "xhr" || !d.url.includes("-16x9.mp4")) return done({});
    const revision = new URL(d.url).search;
    first ??= revision;
    if (revision !== first || held > 0) return done({});
    held += 1;
    release = () => {
      const over = new Promise((end) => {
        win().webContents.session.webRequest.onCompleted({ urls: ["http://*/*"] }, (one) => {
          if (one.id === d.id) end();
        });
      });
      done({});
      return over;
    };
  });

  for (const [film, wrong] of [
    ["shape-held", "640 × 640, not the shape"],
    ["rate-held", "runs at 25 fps"],
    ["good-held", undefined],
  ]) {
    hold = false;
    await go(`${film}.film`, `${loaded} && document.querySelector('.load-again')`);
    await step(`whole:${film}`);
    first = undefined;
    held = 0;
    release = undefined;
    hold = true;
    await click("document.querySelector('.load-again')");
    while (!release) await pause(20);
    await until(loaded, "the second one's reading is over");
    await release();
    hold = false;
    await until(loaded, "settled");
    await settled();
    if (wrong) {
      await expect(`${approve}.disabled`, `${film} cannot be approved`);
      await expect(`document.body.innerText.includes('${wrong}')`, `${film} says why`);
    } else {
      await expect(`!${approve}.disabled`, "a good film can be approved");
    }
    const size = film === "shape-held" ? "640 × 640" : "640 × 360";
    const frames = film === "rate-held" ? 75 : 90;
    await expect(
      `document.querySelector('.facts').textContent.includes('${size}')`,
      `${film} still says its size`,
    );
    await expect(`${readout}.dataset.frames === '${frames}'`, `${film} still counts its frames`);
    await expect(
      "document.body.innerText.includes('no sound track')",
      `${film} still says it has no sound`,
    );
    await shot(`${film}-after-load-again`);
  }
};
