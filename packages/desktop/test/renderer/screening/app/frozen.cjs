/**
 * The real engine, frozen: as soon as it listens on a press of Start, and before the window loads.
 * The start ends in words, "Connecting" ends in the stopped screen, and a late answer brings the
 * films back.
 */
const { readFileSync, rmSync, writeFileSync } = require("node:fs");
const { join } = require("node:path");
const s = require("./silence.cjs");

const { BUN, DESKTOP, ROOT } = process.env;

module.exports = async ({ app, win }) => {
  const h = require("./lib.cjs")({ app, win });
  const { until, expect, step, click, pause, shot, js, reload } = h;
  s.shortenMain();
  await step("make");
  await step("gates");
  await until("document.querySelector('.home button.film')", "films");
  const first = s.running();
  process.kill(first, "SIGTERM");
  await until(s.stopped, "stopped");
  const lives = () => {
    try {
      return process.kill(first, 0);
    } catch {
      return false;
    }
  };
  while (lives()) await pause(20);

  const sock = join(ROOT, "home", "engine.sock");
  const real = join(ROOT, "real.pid");
  const wrap = join(ROOT, "freeze.sh");
  const main = join(DESKTOP, "../engine/src/main.ts");
  // Stops the engine the moment its socket takes a connection, before it can have answered one.
  const freeze = join(ROOT, "freeze.cjs");
  writeFileSync(
    freeze,
    `const net = require("node:net");
const ask = () => {
  const c = net.connect("${sock}");
  c.on("connect", () => { process.kill(Number(process.argv[2]), "SIGSTOP"); process.exit(0); });
  c.on("error", () => setTimeout(ask, 1));
};
ask();
`,
  );
  writeFileSync(
    wrap,
    `#!/bin/sh
"${BUN}" --no-env-file --config=/dev/null --tsconfig-override=/dev/null "${main}" serve &
P=$!
echo $P > "${real}"
"${BUN}" "${freeze}" $P
wait $P
`,
    { mode: 0o755 },
  );
  rmSync(sock, { force: true });
  process.env.FRAMEVISE_ENGINE = wrap;
  await click(s.button);
  try {
    await until(`${s.byHand}?.includes('framevise status')`, "said the frozen start failed");
    await expect(`${s.button}.textContent === 'Start framevise'`, "the button is offered again");
  } finally {
    const pid = Number(readFileSync(real, "utf8"));
    process.kill(pid, "SIGCONT");
    delete process.env.FRAMEVISE_ENGINE;
  }
  await until(
    `!${s.stopped} && document.querySelector('.home button.film')`,
    "the films, once it answers",
  );

  // Frozen already as the window loads.
  const bar = "document.querySelector('[data-part=bar]')";
  await s.shortenPage(win);
  const pid = s.running();
  process.kill(pid, "SIGSTOP");
  try {
    await reload();
    await until(`${s.stopped} && ${bar}.dataset.engine === 'silent'`, "ended Connecting");
    await expect(
      `document.querySelector('.not-running h1').textContent === 'framevise is not answering' &&
      document.activeElement === document.querySelector('.not-running h1')`,
      "the heading says so, and has the focus",
    );
    await expect(`${s.byHand}.includes('framevise status')`, "with the command");
    for (const width of [420, 1132, 1440]) await shot(`silent-${width}`, width, 860);
    await click(s.button);
    await until(`${s.byHand}?.includes('Nothing new was started')`, "started nothing beside it");
    if (s.running() !== pid) throw new Error("another engine took the home");
    process.kill(pid, 0);
    for (const width of [420, 1132, 1440]) await shot(`silent-held-${width}`, width, 860);
    const sideways = await js("document.documentElement.scrollWidth > innerWidth");
    if (sideways) throw new Error("the screen scrolls sideways");
  } finally {
    process.kill(pid, "SIGCONT");
  }
  await until(
    `!${s.stopped} && ${bar}.dataset.engine === 'online' && document.querySelector('.home button.film')`,
    "came back with a late answer",
  );
};
