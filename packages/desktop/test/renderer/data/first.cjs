/**
 * A built app with no engine in it and none running: no button, the words for what starts one, and
 * the window finding the engine once a film's command has started it.
 */
module.exports = async ({ app, win }) => {
  const h = require("../screening/app/lib.cjs")({ app, win }, "../../data/start.ts");
  const screen = "document.querySelector('.not-running')";
  await h.until(`${screen}?.textContent.includes('cannot start framevise itself')`, "said so");
  await h.expect(`!${screen}.textContent.includes('Start framevise')`, "offered no button");
  await h.expect(`${screen}.textContent.includes('framevise status')`, "gave the command");
  await h.shot("built-not-running");
  await h.step("start");
  await h.until(
    `!${screen} && document.querySelector('.home[data-home=first] .start-step')`,
    "found it",
  );
  await h.shot("no-film");
};
