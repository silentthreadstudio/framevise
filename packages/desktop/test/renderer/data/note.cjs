/**
 * Writes an unsent note on a gate, or reads it back, by `NOTE`. With `HOLD` the app then stays open
 * until that file is there, having made `<HOLD>.held`.
 */
const { existsSync, readdirSync, readFileSync, writeFileSync } = require("node:fs");
const { join } = require("node:path");

const { NOTE, HOLD } = process.env;
const WORDS = "Slower before the bell.";

module.exports = async ({ app, win }) => {
  const h = require("../screening/app/lib.cjs")({ app, win }, "films.ts");
  if (NOTE === "write") {
    await h.step("make");
    await h.step("gates");
  }
  await h.go("beat-film.beat", h.loaded);
  if (NOTE === "write") await h.type(".field textarea", WORDS);
  await h.until(
    `document.querySelector('.field textarea')?.value === ${JSON.stringify(WORDS)}`,
    "showed the unsent note",
  );
  // Chromium writes the store a while after the page does.
  win().webContents.session.flushStorageData();
  const store = join(app.getPath("userData"), "Local Storage/leveldb");
  const kept = () =>
    readdirSync(store).some((name) => readFileSync(join(store, name)).includes(WORDS));
  while (!kept()) await h.pause(50);
  if (!HOLD) return;
  console.log("STEP holding the old app open");
  writeFileSync(`${HOLD}.held`, "");
  while (!existsSync(HOLD)) await h.pause(100);
};
