/**
 * Runs a fixture script from a scenario, without blocking. A scenario runs in the app's own main
 * process: stopped there for some 15 s while the app starts, Chromium gives up its network
 * service, starts another, and the page's first load never ends.
 */
const { spawn } = require("node:child_process");
const { basename } = require("node:path");

module.exports = (script, ...args) =>
  new Promise((resolve, reject) => {
    // Said first: a run stopped while it waits here names the script and its step.
    const named = args.filter((arg) => arg !== process.env.ROOT);
    console.log(["STEP", basename(script), ...named].join(" "));
    const child = spawn(process.env.BUN, [script, ...args], { stdio: "inherit" });
    child.on("error", reject);
    child.on("close", (code, signal) => {
      if (code === 0) resolve();
      else reject(new Error(`${script} ${args.join(" ")} ended with ${code ?? signal}`));
    });
  });
