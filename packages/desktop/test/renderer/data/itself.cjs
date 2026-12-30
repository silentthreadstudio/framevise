/**
 * A built app that holds its program starts it unasked. One that closes at once is said to have
 * failed, with why and one button; one that takes its time is waited for, in words, and the films
 * then come by themselves.
 */
const { writeFileSync } = require("node:fs");

module.exports = async ({ app, win }) => {
  const h = require("../screening/app/lib.cjs")({ app, win });
  const screen = "document.querySelector('.not-running')";
  await h.until(`${screen}?.textContent.includes('closed again as soon as')`, "said why");
  await h.expect(`${screen}.querySelectorAll('button').length === 1`, "offered one button");
  await h.shot("itself-failed");
  writeFileSync(process.env.PROGRAM, process.env.WORKING);
  await h.click(`${screen}.querySelector('button')`);
  await h.until(`${screen}?.textContent.includes('can take a minute')`, "said what happens");
  await h.expect(`!${screen}.querySelector('button')`, "with nothing to press");
  await h.expect(
    "document.querySelector('.bar').textContent.includes('framevise is starting')",
    "the bar says the same",
  );
  await h.shot("itself-starting");
  await h.until(
    `!${screen} && document.body.innerText.includes('What do you want to make')`,
    "the films came",
  );
};
