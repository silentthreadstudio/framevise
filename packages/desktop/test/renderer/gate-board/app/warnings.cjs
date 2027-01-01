/** A warning taken off the disk while the app is open: the approval is refused and it stays. */
const { existsSync, readFileSync, writeFileSync } = require("node:fs");
const { join } = require("node:path");
const run = require("../../electron-films.cjs");

const ROOT = process.env.ROOT;

module.exports = async ({ app, win }) => {
  const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
  const js = (code) => win().webContents.executeJavaScript(code);
  const until = async (code, what) => {
    console.log(`STEP until ${what}`);
    const end = Date.now() + 25_000;
    while (Date.now() < end) {
      if (await js(`!!(${code})`).catch(() => false)) return;
      await pause(50);
    }
    const page = await js("document.body.innerText").catch(() => "(no page)");
    throw new Error(`never ${what}\n${page}`);
  };
  const warned =
    "document.querySelector('.idea-nosketch')?.textContent === 'This sketch is older than its page.'";
  const approve = "document.querySelector('.verdicts .primary')";

  await until("document.querySelector('[data-part=bar]')", "drawn");
  await run(join(__dirname, "warnings-films.ts"), ROOT);
  await until("document.querySelector('[data-part=bar]').dataset.engine === 'online'", "online");
  app.emit("open-url", { preventDefault() {} }, "framevise://gate/warned-film.concept");
  await until(warned, "warned");

  // Only once it can be approved has the app read every file: one changed earlier does not load.
  await js("document.querySelector('.idea-pick button').click()");
  await until(`!${approve}.disabled`, "approvable once picked");
  const record = join(ROOT, "films/warned-film/sketches/paper/sketch.json");
  const { stale, ...rest } = JSON.parse(readFileSync(record, "utf8"));
  if (stale !== true) throw new Error("the submitted record had no mark");
  writeFileSync(record, JSON.stringify(rest));

  await js(`${approve}.click()`);
  // The app sees the file differs and says so itself.
  await until("/changed since/.test(document.body.innerText)", "refused");
  await until(warned, "warned after the first refusal");

  // Once it has read the files again, his next yes reaches the engine; until then he presses again.
  const asked = "document.body.innerText.includes('Nothing waits for you')";
  await until(
    `${asked} || (() => {
      document.querySelector('.idea-pick button[aria-pressed=false]')?.click();
      const yes = ${approve};
      if (yes && !yes.disabled) yes.click();
      return false;
    })()`,
    "asked again",
  );
  // The step is asked again, so the app has nothing left that waits: no card, and no approval.
  const journal = join(ROOT, "films/warned-film/decisions/concept.json");
  const approved = existsSync(journal) && /"approve"/.test(readFileSync(journal, "utf8"));
  if (approved) throw new Error("the gate was approved");
};
