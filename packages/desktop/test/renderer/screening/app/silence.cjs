/**
 * What the two silent-engine scenarios share: the stopped screen, and the app's limits made short.
 * Only timers of exactly those lengths are shortened, so a build with no limit still waits.
 */
const { readFileSync } = require("node:fs");
const { join } = require("node:path");

const { ROOT } = process.env;
/** The limits in main/room/start.ts and renderer/app/use-start.ts, and what they become here. */
const SHORT = { 15000: 1500, 20000: 3000, 160000: 3000 };

const lock = join(ROOT, "home", "engine.lock");
const running = () => JSON.parse(readFileSync(lock, "utf8")).pid;
const stopped = "document.querySelector('.not-running')";
const button = `${stopped}?.querySelector('button')`;
const byHand = `${stopped}?.querySelector('.by-hand')?.textContent`;

/** Main's timers, which this scenario runs among. */
function shortenMain() {
  const set = global.setTimeout;
  global.setTimeout = (run, ms, ...rest) => set(run, SHORT[ms] ?? ms, ...rest);
}

/** The page's timers, from the next load on. */
async function shortenPage(win) {
  const debug = win().webContents.debugger;
  debug.attach();
  await debug.sendCommand("Page.enable");
  await debug.sendCommand("Page.addScriptToEvaluateOnNewDocument", {
    source: `{ const set = window.setTimeout.bind(window);
      window.setTimeout = (run, ms, ...rest) => set(run, ${JSON.stringify(SHORT)}[ms] ?? ms, ...rest); }`,
  });
}

module.exports = { lock, running, stopped, button, byHand, shortenMain, shortenPage };
