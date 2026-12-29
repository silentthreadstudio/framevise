/**
 * A start against programs that never answer: one that never listens, and one that takes the
 * connection and says nothing. Both end in words, and the second is not started beside.
 */
const { rmSync, writeFileSync, readFileSync } = require("node:fs");
const { join } = require("node:path");
const s = require("./silence.cjs");

const { BUN, ROOT } = process.env;

module.exports = async ({ app, win }) => {
  const h = require("./lib.cjs")({ app, win });
  const { until, expect, step, click } = h;
  s.shortenMain();
  await step("make");
  await step("gates");
  await until("document.querySelector('.home[data-home=films] .strip-part')", "films");
  process.kill(s.running(), "SIGTERM");
  await until(s.stopped, "stopped");

  const sock = join(ROOT, "home", "engine.sock");
  const pid = join(ROOT, "fake.pid");
  const fake = join(ROOT, "fake.sh");
  process.env.FRAMEVISE_ENGINE = fake;
  const run = (body) => {
    rmSync(sock, { force: true });
    writeFileSync(fake, `#!/bin/sh\necho $$ > "${pid}"\nexec ${body}\n`, { mode: 0o755 });
  };
  const fakePid = () => Number(readFileSync(pid, "utf8"));
  const idle = `${s.button}?.textContent === 'Start framevise'`;
  let last;
  try {
    run("sleep 40");
    await click(s.button);
    await until(`${s.byHand}?.includes('did not start')`, "said a start that never listens failed");
    await expect(idle, "the button is offered again");
    process.kill(fakePid(), "SIGKILL");

    run(`"${BUN}" -e 'require("net").createServer(() => {}).listen("${sock}")'`);
    await click(s.button);
    await until(`${s.byHand}?.includes('did not start') && ${idle}`, "said a silent start failed");
    await expect(`${s.byHand}.includes('framevise status')`, "with the command");
    last = fakePid();

    // It holds its place now: a second press starts nothing and stops nothing.
    rmSync(pid);
    await click(s.button);
    await until(`${s.byHand}?.includes('Nothing new was started')`, "said it does not answer");
    await expect(
      `${s.stopped}.querySelector('h1').textContent === 'framevise is not answering'`,
      "the heading says so",
    );
    if (require("node:fs").existsSync(pid)) throw new Error("a second engine was started");
    process.kill(last, 0);
  } finally {
    try {
      process.kill(last ?? fakePid(), "SIGKILL");
    } catch {}
    delete process.env.FRAMEVISE_ENGINE;
    rmSync(sock, { force: true });
  }
  await click(s.button);
  await until(`!${s.stopped}`, "came back");
};
