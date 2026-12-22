/**
 * Files whose frames are not where their numbers would say, and a film.json rewritten under an open
 * room.
 */
const { readFileSync, writeFileSync } = require("node:fs");
const { join } = require("node:path");

module.exports = async ({ app, win }) => {
  const h = require("./lib.cjs")({ app, win }, "odd.ts");
  const { js, until, expect, step, journal, go, press, pause, both, click, approve } = h;
  const { loaded, readout } = h;
  await until("document.querySelector('.engine-state')", "drawn");
  step("make");
  step("gates");
  await until(
    "document.querySelector('.engine-state').textContent === 'Engine connected'",
    "online",
  );
  const video = "document.querySelector('.screen-video[data-active]')";
  const button = (name) =>
    `[...document.querySelectorAll('.control-row button')].find((b) => b.textContent === '${name}')`;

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
    await expect(`${button("Back 1")}.disabled && ${button("Forward 1")}.disabled`, "no steps");
    await expect("document.querySelector('.scrubber').disabled", "no scrubbing");
    await expect(
      "!document.querySelector('.keys').textContent.includes('one frame')",
      "no step keys",
    );
    // The first seek and the one retry it may make are over.
    await pause(1200);
    const at = await js(`${video}.currentTime`);
    await press("ArrowRight");
    await press("End");
    await pause(300);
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
    await expect(`${button("Back 1")}.disabled && ${button("Forward 1")}.disabled`, "no steps");
    await expect("document.querySelector('.scrubber').disabled", "no scrubbing");
    await expect(`!${approve}.disabled`, `${film} can be approved`);
    await pause(1200);
    const at = await js(`${video}.currentTime`);
    await press("ArrowRight");
    await press("End");
    await pause(300);
    await expect(`${video}.currentTime === ${at}`, `${film} keys do not step`);
    await press(" ");
    await until(`!${video}.paused && ${video}.currentTime > ${at} + 0.2`, `${film} plays`);
    await press(" ");
    await both(`${film}-rate`);
  }

  // film.json rewritten under the open room, at the same length, is not decided on.
  await go("swap.film", `${loaded} && ${readout}?.dataset.frame === '0' && !${approve}.disabled`);
  const json = join(process.env.ROOT, "films", "swap", "film.json");
  const text = readFileSync(json, "utf8");
  const other = text.replace('"fps":30', '"fps":24');
  if (other === text || other.length !== text.length) throw new Error("the fixture's fps moved");
  writeFileSync(json, other);
  await click(approve);
  await until("document.body.innerText.includes('runs at 30 fps')", "read the new film.json");
  await pause(500);
  let entries = [];
  try {
    entries = journal("swap", "film");
  } catch {}
  if (entries.length) throw new Error(`decided on a film.json not shown: ${entries.length}`);
};
