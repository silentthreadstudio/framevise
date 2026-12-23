/**
 * Runs a fixture script from a scenario, without blocking. A scenario runs in the app's own main
 * process: stopped there for some 15 s while the app starts, Chromium gives up its network
 * service, starts another, and the page's first load never ends.
 */
const { spawn } = require("node:child_process");

module.exports = (script, ...args) =>
  new Promise((resolve, reject) => {
    const child = spawn(process.env.BUN, [script, ...args], { stdio: "inherit" });
    child.on("error", reject);
    child.on("close", (code, signal) => {
      if (code === 0) resolve();
      else reject(new Error(`${script} ${args.join(" ")} ended with ${code ?? signal}`));
    });
  });
