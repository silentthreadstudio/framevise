/** From a source checkout the button is there; pressed with nothing that can start, it says why not. */
module.exports = async ({ app, win }) => {
  const h = require("../screening/app/lib.cjs")({ app, win });
  const screen = "document.querySelector('.not-running')";
  await h.until(`${screen}?.querySelector('button')?.textContent === 'Start framevise'`, "offered");
  await h.shot("source-not-running");
  process.env.FRAMEVISE_ENGINE = "/usr/bin/false";
  await h.click(`${screen}.querySelector('button')`);
  await h.until(
    `${screen}.querySelector('.by-hand')?.textContent.includes('did not start')`,
    "said",
  );
  await h.shot("source-did-not-start");
};
