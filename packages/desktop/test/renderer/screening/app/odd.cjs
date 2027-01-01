/**
 * Files whose frames are not where their numbers would say, and a film.json rewritten under an open
 * room.
 */
const { readFileSync, writeFileSync } = require("node:fs");
const { join } = require("node:path");

module.exports = async ({ app, win }) => {
  const h = require("./lib.cjs")({ app, win }, "odd.ts");
  const { js, until, expect, step, journal, go, press, pause, both, click, approve } = h;
  const { loaded, readout, settled } = h;
  await until("document.querySelector('[data-part=bar]')", "drawn");
  await step("make");
  await step("gates");
  await until("document.querySelector('[data-part=bar]').dataset.engine === 'online'", "online");
  const video = "document.querySelector('.screen-video[data-active]')";
  const button = (name) =>
    `[...document.querySelectorAll('.steps button')].find((b) => b.ariaLabel === '${name}')`;

  for (const film of ["offset", "noedit", "trim"]) {
    await go(`${film}.film`, `${loaded} && document.querySelector('.problems')`);
    await expect(`${approve}.disabled`, `${film} cannot be approved`);
    await expect(
      "document.querySelector('.problems').innerText.includes('cannot be stepped exactly')",
      `${film} says why`,
    );
    await expect(
      "document.querySelector('.problems').innerText.includes('Make it again with framevise')",
      `${film} says what to do`,
    );
    // No frame number, anywhere, and nothing that would move by one.
    await expect(`${readout}.textContent === 'No frame numbers'`, `${film} gives no number`);
    await expect(`${readout}.dataset.frame === ''`, `${film} reports none`);
    await expect(
      `${button("Back one frame")}.disabled && ${button("Forward one frame")}.disabled`,
      "no steps",
    );
    await expect("document.querySelector('.scrubber').disabled", "no scrubbing");
    await expect(
      "!document.querySelector('.keys').textContent.includes('one frame')",
      "no step keys",
    );
    // The first seek and the one retry it may make are over.
    await until(`!${video}.seeking`, "it stands");
    await settled();
    const at = await js(`${video}.currentTime`);
    await press("ArrowRight");
    await press("End");
    await settled();
    await expect(`${video}.currentTime === ${at}`, `${film} keys do not step`);
    // It still plays.
    await press(" ");
    await until(`!${video}.paused && ${video}.currentTime > ${at} + 0.2`, `${film} plays`);
    await press(" ");
    await both(`${film}-not-exact`);
  }

  // Frames of uneven length cannot be counted by the rate. That is said and no number is given, but
  // the file plays and can be approved.
  for (const film of ["uneven", "vfrgap"]) {
    await go(`${film}.film`, `${loaded} && ${readout}?.textContent === 'No frame numbers'`);
    await expect(
      "document.querySelector('.facts').textContent.includes('variable frame rate')",
      `${film} says so`,
    );
    await expect(`${readout}.dataset.frame === ''`, `${film} reports no number`);
    await expect(
      `${button("Back one frame")}.disabled && ${button("Forward one frame")}.disabled`,
      "no steps",
    );
    await expect("document.querySelector('.scrubber').disabled", "no scrubbing");
    await expect(`!${approve}.disabled`, `${film} can be approved`);
    await until(`!${video}.seeking`, "it stands");
    await settled();
    const at = await js(`${video}.currentTime`);
    await press("ArrowRight");
    await press("End");
    await settled();
    await expect(`${video}.currentTime === ${at}`, `${film} keys do not step`);
    await press(" ");
    await until(`!${video}.paused && ${video}.currentTime > ${at} + 0.2`, `${film} plays`);
    await press(" ");
    await both(`${film}-rate`);
  }

  // A 25 fps render in a 30 fps film, played and paused while the room is still reading it: the
  // number then given is the file's own.
  let hold = true;
  const waiting = [];
  win().webContents.session.webRequest.onBeforeRequest({ urls: ["http://*/*"] }, (d, done) => {
    if (!hold || d.resourceType !== "xhr" || !d.url.includes("rate-held-16x9.mp4")) return done({});
    // Only the screen's own check is held: the reads that list the files run before it is drawn.
    js("!!document.querySelector('.screen-video')").then((drawn) =>
      drawn && hold ? waiting.push(done) : done({}),
    );
  });
  await go("rate-held.film", `${video}?.readyState >= 2`);
  await settled();
  await press("k");
  await until(`!${video}.paused && ${video}.currentTime > 1`, "plays");
  await press("k");
  await until(`${video}.paused && !${video}.seeking`, "paused");
  while (!waiting.length) await pause(20);
  await expect(`${readout}.dataset.frame === ''`, "no number before the file is read");
  hold = false;
  for (const done of waiting.splice(0)) done({});
  await until(`${readout}.dataset.frame !== '' && ${loaded}`, "numbered once read");
  await until(`!${video}.seeking`, "on its picture");
  await settled();
  // The fixture's strip, 16 blocks of 30 pixels at this width.
  const picture = await js(`(() => {
    const c = document.createElement('canvas');
    c.width = 480; c.height = 30;
    const x = c.getContext('2d', { willReadFrequently: true });
    x.drawImage(${video}, 0, 0, 480, 30, 0, 0, 480, 30);
    let n = 0;
    for (let b = 0; b < 16; b++) if (x.getImageData(b * 30 + 15, 15, 1, 1).data[0] > 128) n |= 1 << b;
    return n;
  })()`);
  const said = await js(`${readout}.dataset.frame`);
  if (!picture || said !== String(picture)) {
    throw new Error(`the readout says frame ${said} over picture ${picture}`);
  }
  await both("late-rate");

  // film.json rewritten under the open room, at the same length, is not decided on.
  await go("swap.film", `${loaded} && ${readout}?.dataset.frame === '0' && !${approve}.disabled`);
  const json = join(process.env.ROOT, "films", "swap", "film.json");
  const text = readFileSync(json, "utf8");
  const other = text.replace('"fps":30', '"fps":24');
  if (other === text || other.length !== text.length) throw new Error("the fixture's fps moved");
  writeFileSync(json, other);
  await click(approve);
  await until("document.body.innerText.includes('runs at 30 fps')", "read the new film.json");
  // A slow machine can only pass here: nothing tells that nothing was decided.
  await pause(500);
  let entries = [];
  try {
    entries = journal("swap", "film");
  } catch {}
  if (entries.length) throw new Error(`decided on a film.json not shown: ${entries.length}`);
};
